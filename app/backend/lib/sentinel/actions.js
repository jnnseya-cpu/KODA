// Sentinel — the CLOSED whitelist of self-healing actions.
//
// This file is the security core of the auto-fixer. Design rules, all load-bearing:
//   • Every action is a NAMED, hand-written entry in a frozen registry. There is no
//     dynamic dispatch, no eval/Function, no child_process, no dynamic require, and
//     nothing is ever executed by a name taken from a request, the DB, or any other
//     untrusted source — the engine only ever asks for names this file defines.
//   • run() resolves the name with hasOwnProperty (so "__proto__"/"constructor" can
//     never reach a handler) and refuses anything not in the registry.
//   • Every action is REVERSIBLE and BOUNDED. There is no delete-user-data, no
//     code change, no money mutation, no privilege grant. The worst an attacker who
//     somehow drove this could do is block an IP or quarantine a flagged row — both
//     one UPDATE away from undo.
//   • Every argument is validated/normalised before use; all SQL is parameterised.
//   • Fail-closed: any validation miss or thrown error returns {ok:false}, applies
//     nothing, and the engine records a 'failed'/'skipped' action — never a silent pass.
'use strict';
const { q } = require('../db');

// ── argument validators ───────────────────────────────────────────────────────
const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const IPV6 = /^[0-9a-fA-F:]{2,45}$/;
function isLoopback(ip) { try { return require('../security').isLoopback(ip); } catch { return true; } }
// Never act against our own infrastructure: loopback or RFC1918/unique-local ranges.
function isPrivate(ip) {
  const s = String(ip || '').replace(/^::ffff:/, '');
  if (isLoopback(s)) return true;
  return /^10\./.test(s) || /^192\.168\./.test(s) || /^172\.(1[6-9]|2\d|3[01])\./.test(s) || /^f[cd]/i.test(s);
}
function validIp(ip) {
  const s = String(ip || '').trim();
  if (!s || s.length > 45) return null;
  if (!IPV4.test(s) && !IPV6.test(s)) return null;
  if (isPrivate(s)) return null;                 // refuse to ever block our own ranges
  return s;
}

// ── the registry ──────────────────────────────────────────────────────────────
// Each entry: { scope, reversible, cap, capMinutes, apply(args)->{ok,detail}, revert(args) }.
// cap = max auto-applications allowed in capMinutes (enforced by the engine).
const ACTIONS = Object.freeze({
  // OPERATIONAL — delete blocked_ips rows whose block already expired (pure hygiene;
  // security.isBlocked() lazily does this per-IP anyway, this just keeps the table lean).
  prune_expired_blocks: Object.freeze({
    scope: 'operational', reversible: true, cap: 24, capMinutes: 60,
    apply() {
      const before = q.get(`SELECT COUNT(*) c FROM blocked_ips WHERE until < datetime('now')`).c;
      q.run(`DELETE FROM blocked_ips WHERE until < datetime('now')`);
      return { ok: true, detail: { pruned: before } };
    },
    revert() { return { ok: true, detail: 'expired blocks are recreated on the next offence; nothing to restore' }; },
  }),

  // SECURITY — block an abusive IP that an aggregate detector caught (e.g. a slow,
  // distributed brute force under the per-request threshold). Reversible: unblock.
  block_ip: Object.freeze({
    scope: 'security', reversible: true, cap: 200, capMinutes: 60,
    apply(args) {
      const ip = validIp(args && args.ip);
      if (!ip) return { ok: false, detail: 'invalid_or_protected_ip' };
      const reason = String((args && args.reason) || 'sentinel_auto').slice(0, 40);
      try { require('../security').block(ip, reason); } catch { return { ok: false, detail: 'block_failed' }; }
      const blocked = !!q.get(`SELECT 1 FROM blocked_ips WHERE ip=?`, ip);
      return blocked ? { ok: true, detail: { ip, reason } } : { ok: false, detail: 'not_blocked' };
    },
    revert(args) {
      const ip = validIp(args && args.ip);
      if (!ip) return { ok: false, detail: 'invalid_ip' };
      q.run(`DELETE FROM blocked_ips WHERE ip=?`, ip);
      return { ok: true, detail: { unblocked: ip } };
    },
  }),

  // OPERATIONAL — requeue a stuck webhook delivery (failed/dead) through KODA's own
  // redeliver() primitive: it reuses the stored, already-signed body (idempotent for
  // the receiver) and starts a fresh attempt. Reversible: mark it dead again.
  requeue_webhook_delivery: Object.freeze({
    scope: 'operational', reversible: true, cap: 100, capMinutes: 60,
    apply(args) {
      const id = String((args && args.id) || '').slice(0, 64);
      const d = id && q.get(`SELECT id,status FROM webhook_deliveries WHERE id=?`, id);
      if (!d) return { ok: false, detail: 'delivery_not_found' };
      if (d.status !== 'failed' && d.status !== 'dead') return { ok: false, detail: 'not_stuck' };
      let r; try { r = require('../webhooks').redeliver(id); } catch { return { ok: false, detail: 'redeliver_threw' }; }
      return (r && r.ok) ? { ok: true, detail: { id } } : { ok: false, detail: (r && r.error) || 'redeliver_failed' };
    },
    revert(args) {
      const id = String((args && args.id) || '').slice(0, 64);
      if (!id) return { ok: false, detail: 'no_id' };
      q.run(`UPDATE webhook_deliveries SET status='dead' WHERE id=?`, id);
      return { ok: true, detail: { id, status: 'dead' } };
    },
  }),

  // DATA INTEGRITY — quarantine a flagged SMS-ledger row (a replay/conflict/orphan).
  // Quarantine is a soft, reversible flag KODA already understands; it NEVER deletes.
  // Protected: only an existing, not-already-matched, not-already-quarantined row.
  quarantine_ledger_row: Object.freeze({
    scope: 'data_integrity', reversible: true, cap: 200, capMinutes: 60,
    apply(args) {
      const id = String((args && args.id) || '').slice(0, 64);
      const row = id && q.get(`SELECT id,quarantined,matched_intent_id FROM sms_ledger WHERE id=?`, id);
      if (!row) return { ok: false, detail: 'row_not_found' };
      if (row.quarantined) return { ok: false, detail: 'already_quarantined' };
      if (row.matched_intent_id) return { ok: false, detail: 'matched_row_protected' }; // never quarantine a settled match
      q.run(`UPDATE sms_ledger SET quarantined=1 WHERE id=? AND quarantined=0`, id);
      return { ok: true, detail: { id } };
    },
    revert(args) {
      const id = String((args && args.id) || '').slice(0, 64);
      if (!id) return { ok: false, detail: 'no_id' };
      q.run(`UPDATE sms_ledger SET quarantined=0 WHERE id=?`, id);
      return { ok: true, detail: { id, quarantined: 0 } };
    },
  }),
});

function isWhitelisted(name) {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(ACTIONS, name);
}
function spec(name) { return isWhitelisted(name) ? ACTIONS[name] : null; }

// Execute a whitelisted action. Never throws. Returns {ok, detail}. The engine is
// responsible for cap/enable gating BEFORE calling this; run() is the inner, pure
// executor that still re-checks the name so it is safe to call directly in tests.
function run(name, args) {
  if (!isWhitelisted(name)) return { ok: false, detail: 'unknown_action' };
  const a = ACTIONS[name];
  if (!a.reversible) return { ok: false, detail: 'not_reversible' }; // belt-and-braces: only reversible actions run
  try { return a.apply(args || {}); } catch (e) { return { ok: false, detail: 'threw:' + String(e && e.message || e).slice(0, 80) }; }
}
function revert(name, args) {
  if (!isWhitelisted(name)) return { ok: false, detail: 'unknown_action' };
  try { return ACTIONS[name].revert(args || {}); } catch (e) { return { ok: false, detail: 'threw:' + String(e && e.message || e).slice(0, 80) }; }
}

module.exports = { ACTIONS, isWhitelisted, spec, run, revert, validIp, isPrivate };
