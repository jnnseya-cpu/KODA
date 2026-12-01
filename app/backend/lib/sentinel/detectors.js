// Sentinel — detectors. Each returns a list of findings; it NEVER changes state.
// A finding may carry a proposed `action`+`args` and `auto:true`, but that is only a
// proposal — the engine independently re-checks the whitelist, caps and enable flag
// before anything runs, and silently drafts anything it won't auto-apply. Detectors
// are read-only and must never throw into the engine (each is wrapped there too).
'use strict';
const { q } = require('../db');

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const LIMIT = 100; // hard cap on findings any one detector may emit per scan

// ── OPERATIONAL ────────────────────────────────────────────────────────────────
// Webhook deliveries stuck in failed/dead past a grace window → requeue (idempotent).
function stuckWebhookDeliveries() {
  const graceMin = num(process.env.KODA_SENTINEL_WEBHOOK_GRACE_MIN, 15);
  const rows = q.all(
    `SELECT id, merchant_id, status, attempts FROM webhook_deliveries
     WHERE status IN ('failed','dead') AND created_at < datetime('now', ?)
     ORDER BY created_at ASC LIMIT ?`, `-${graceMin} minutes`, LIMIT);
  return rows.map((r) => ({
    scope: 'operational', code: 'webhook_delivery_stuck', severity: 'warn',
    subject: r.id, merchant_id: r.merchant_id, evidence: { status: r.status, attempts: r.attempts },
    action: 'requeue_webhook_delivery', args: { id: r.id }, auto: true,
  }));
}

// Expired IP blocks still sitting in the table → prune (pure hygiene).
function expiredBlocks() {
  const n = q.get(`SELECT COUNT(*) c FROM blocked_ips WHERE until < datetime('now')`).c;
  if (!n) return [];
  return [{ scope: 'operational', code: 'expired_blocks_present', severity: 'info',
    subject: null, evidence: { expired: n }, action: 'prune_expired_blocks', args: {}, auto: true }];
}

// ── SECURITY ─────────────────────────────────────────────────────────────────
// Aggregate abuse: one IP tripping many malicious events across kinds inside a short
// window — the slow/distributed pattern the per-request same-kind threshold misses.
// Propose an auto-block for any such IP not already blocked (and not our own range).
function aggregateAbuseIps() {
  const windowMin = num(process.env.KODA_SENTINEL_ABUSE_WINDOW_MIN, 10);
  const threshold = num(process.env.KODA_SENTINEL_ABUSE_THRESHOLD, 12);
  const sec = require('../security');
  const rows = q.all(
    `SELECT ip, COUNT(*) c FROM security_events
     WHERE created_at > datetime('now', ?)
       AND kind IN ('pow_fail','honeypot','injection','bad_login','scan','signup_abuse')
       AND ip IS NOT NULL AND ip <> ''
     GROUP BY ip HAVING c >= ? ORDER BY c DESC LIMIT ?`,
    `-${windowMin} minutes`, threshold, LIMIT);
  const out = [];
  for (const r of rows) {
    if (sec.isLoopback(r.ip)) continue;                 // never our own host
    try { if (sec.isBlocked(r.ip)) continue; } catch { /* treat as not-blocked */ }
    out.push({ scope: 'security', code: 'aggregate_abuse_ip', severity: 'error',
      subject: r.ip, evidence: { events: r.c, window_min: windowMin },
      action: 'block_ip', args: { ip: r.ip, reason: 'sentinel_aggregate' }, auto: true });
  }
  return out;
}

// ── DATA INTEGRITY ────────────────────────────────────────────────────────────
// Duplicate unmatched ledger rows sharing a (merchant, ref_code): keep the earliest,
// propose quarantining the later duplicates (reversible soft flag; never a delete).
function duplicateUnmatchedLedger() {
  const groups = q.all(
    `SELECT merchant_id, ref_code, COUNT(*) c FROM sms_ledger
     WHERE ref_code IS NOT NULL AND ref_code <> '' AND matched_intent_id IS NULL AND quarantined=0
     GROUP BY merchant_id, ref_code HAVING c > 1 LIMIT ?`, LIMIT);
  const out = [];
  for (const g of groups) {
    const rows = q.all(
      `SELECT id FROM sms_ledger WHERE merchant_id=? AND ref_code=? AND matched_intent_id IS NULL AND quarantined=0
       ORDER BY received_at ASC, id ASC`, g.merchant_id, g.ref_code);
    rows.slice(1).forEach((r) => out.push({            // keep rows[0], quarantine the rest
      scope: 'data_integrity', code: 'duplicate_unmatched_ledger', severity: 'warn',
      subject: r.id, merchant_id: g.merchant_id, evidence: { ref_code: g.ref_code, duplicates: g.c },
      action: 'quarantine_ledger_row', args: { id: r.id }, auto: true }));
    if (out.length >= LIMIT) break;
  }
  return out.slice(0, LIMIT);
}

// Money invariant. Drift here is NEVER auto-fixed — it is drafted + alerted for a human.
function ledgerImbalance() {
  let r; try { r = require('../billing').reconcile(); } catch (e) { return []; }
  if (r && r.balanced === false) {
    return [{ scope: 'data_integrity', code: 'ledger_imbalance', severity: 'critical',
      subject: null, evidence: { sum: r.sum }, action: null, auto: false }]; // draft-only: money is never auto-touched
  }
  return [];
}

const DETECTORS = Object.freeze([
  stuckWebhookDeliveries, expiredBlocks, aggregateAbuseIps, duplicateUnmatchedLedger, ledgerImbalance,
]);

// Run every detector; a throwing detector is isolated and skipped, never fatal.
function runAll() {
  const findings = [];
  for (const d of DETECTORS) {
    try { const fs = d(); if (Array.isArray(fs)) findings.push(...fs); }
    catch (e) { /* a broken detector must never stop the others or the engine */ }
  }
  return findings;
}

module.exports = { DETECTORS, runAll,
  stuckWebhookDeliveries, expiredBlocks, aggregateAbuseIps, duplicateUnmatchedLedger, ledgerImbalance };
