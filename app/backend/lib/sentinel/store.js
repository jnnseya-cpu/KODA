// Sentinel — persistence for findings + a TAMPER-EVIDENT action log.
//
// Every action the engine takes or proposes is appended to sentinel_actions as a
// hash-chained row: hash = sha256(prev_hash | canonical(row)). Because each row
// commits to the one before it, altering or deleting any historical row breaks the
// chain from that point on, and verifyChain() reports exactly where. This does not
// make the DB unwritable to an attacker with full write access — nothing can — but
// it makes silent tampering with the record detectable, which is the honest goal.
'use strict';
const { q } = require('../db');
const U = require('../util');

const GENESIS = '0'.repeat(64);
const canon = (r) => JSON.stringify([r.seq, r.finding_id || '', r.action, r.args || '', r.status, r.reason || '', r.created_at]);
const rowHash = (prevHash, r) => U.sha256(prevHash + '|' + canon(r));

function recordFinding(f) {
  const id = f.id || U.id('sf');
  q.run(`INSERT INTO sentinel_findings (id,scope,code,severity,subject,merchant_id,evidence) VALUES (?,?,?,?,?,?,?)`,
    id, String(f.scope).slice(0, 24), String(f.code).slice(0, 48), String(f.severity || 'warn').slice(0, 12),
    f.subject != null ? String(f.subject).slice(0, 120) : null,
    f.merchant_id != null ? String(f.merchant_id).slice(0, 64) : null,
    JSON.stringify(f.evidence || {}).slice(0, 1000));
  return id;
}

// Append one action row, linked to the current chain head. Returns the stored row.
function recordAction(a) {
  const head = q.get(`SELECT seq, hash FROM sentinel_actions ORDER BY seq DESC LIMIT 1`);
  const seq = (head ? Number(head.seq) : 0) + 1;
  const prev_hash = head ? head.hash : GENESIS;
  const created_at = U.nowISO ? U.nowISO() : new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const row = {
    seq, finding_id: a.finding_id || null,
    action: String(a.action || 'none').slice(0, 48),
    args: JSON.stringify(a.args || {}).slice(0, 1000),
    status: String(a.status).slice(0, 12),
    reason: a.reason != null ? String(a.reason).slice(0, 300) : null,
    created_at,
  };
  const hash = rowHash(prev_hash, row);
  const id = U.id('sa');
  q.run(`INSERT INTO sentinel_actions (id,seq,finding_id,action,args,status,reason,prev_hash,hash,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
    id, seq, row.finding_id, row.action, row.args, row.status, row.reason, prev_hash, hash, created_at);
  return { id, ...row, prev_hash, hash };
}

// Walk the whole chain in order and re-derive each hash. Returns { ok, length,
// broken_at? } — broken_at is the seq of the first row whose linkage or hash fails.
function verifyChain() {
  const rows = q.all(`SELECT * FROM sentinel_actions ORDER BY seq ASC`);
  let prev = GENESIS;
  for (const r of rows) {
    if (r.prev_hash !== prev) return { ok: false, length: rows.length, broken_at: r.seq, why: 'prev_hash_mismatch' };
    const expect = rowHash(prev, r);
    if (r.hash !== expect) return { ok: false, length: rows.length, broken_at: r.seq, why: 'hash_mismatch' };
    prev = r.hash;
  }
  return { ok: true, length: rows.length };
}

// How many times an action ran with a given status inside a recent window — used by
// the engine's per-action rate caps.
function countActions(action, status, minutes) {
  return q.get(`SELECT COUNT(*) c FROM sentinel_actions WHERE action=? AND status=? AND created_at > datetime('now',?)`,
    action, status, `-${Math.max(1, Number(minutes) || 60)} minutes`).c;
}

function listDrafts(limit = 100) {
  return q.all(`SELECT a.*, f.scope, f.severity, f.code FROM sentinel_actions a
                LEFT JOIN sentinel_findings f ON f.id=a.finding_id
                WHERE a.status='drafted' ORDER BY a.seq DESC LIMIT ?`, Math.max(1, Math.min(500, limit)));
}

function summary() {
  const since = `datetime('now','-24 hours')`;
  return {
    findings_24h: q.get(`SELECT COUNT(*) c FROM sentinel_findings WHERE created_at > ${since}`).c,
    by_status_24h: q.all(`SELECT status, COUNT(*) c FROM sentinel_actions WHERE created_at > ${since} GROUP BY status`),
    by_scope_24h: q.all(`SELECT scope, COUNT(*) c FROM sentinel_findings WHERE created_at > ${since} GROUP BY scope`),
    open_drafts: q.get(`SELECT COUNT(*) c FROM sentinel_actions WHERE status='drafted'`).c,
    chain: verifyChain(),
  };
}

module.exports = { recordFinding, recordAction, verifyChain, countActions, listDrafts, summary, GENESIS };
