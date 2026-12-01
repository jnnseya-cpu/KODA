// KODA — Sentinel self-healing engine tests. Runs against KODA's own DB (temp dir).
// Proves: detect-only by default, bounded auto-heal when enabled, reversibility,
// the whitelist/prototype-pollution guard, loopback/private-IP protection, the global
// circuit breaker, fail-closed enable gating, and the tamper-evident audit chain.
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.KODA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'koda-sentinel-'));
delete process.env.KODA_SENTINEL_AUTOHEAL;        // start in detect-only mode
delete process.env.KODA_SENTINEL_ENABLE;
const { q } = require('../lib/db');
const engine = require('../lib/sentinel/engine');
const actions = require('../lib/sentinel/actions');
const store = require('../lib/sentinel/store');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗ FAIL ' + m); } };

// ── seed bad state ────────────────────────────────────────────────────────────
q.run("INSERT INTO merchants (id,name) VALUES ('m_s','Sentinel Merchant')");
// expired + active IP blocks
q.run("INSERT INTO blocked_ips (ip,reason,until) VALUES ('198.51.100.7','old',datetime('now','-1 hour'))");
q.run("INSERT INTO blocked_ips (ip,reason,until) VALUES ('198.51.100.8','live',datetime('now','+1 hour'))");
// a stuck (dead) webhook delivery older than the grace window + its endpoint (private URL = no egress)
q.run("INSERT INTO webhook_endpoints (id,merchant_id,url,secret) VALUES ('ep1','m_s','http://10.0.0.1/hook','s3cr3t')");
q.run(`INSERT INTO webhook_deliveries (id,endpoint_id,merchant_id,event,payload,signature,status,attempts,created_at)
       VALUES ('dlv1','ep1','m_s','payment.verified','{}','sig','dead',5,datetime('now','-30 minutes'))`);
// aggregate abuse from one PUBLIC ip (TEST-NET-3) + noise from loopback (must never block)
for (let i = 0; i < 15; i++) q.run("INSERT INTO security_events (id,kind,ip) VALUES (?,?,?)", 'se'+i, 'bad_login', '203.0.113.9');
for (let i = 0; i < 15; i++) q.run("INSERT INTO security_events (id,kind,ip) VALUES (?,?,?)", 'le'+i, 'bad_login', '127.0.0.1');
// duplicate unmatched ledger rows (same merchant+ref): keep earliest, quarantine 2
for (let i = 0; i < 3; i++) q.run(`INSERT INTO sms_ledger (id,merchant_id,operator,raw,ref_code,received_at)
  VALUES (?, 'm_s','orange','raw','DUP1', datetime('now', ?))`, 'sl'+i, `-${10 - i} minutes`);

// ── A) detect-only (autoheal OFF): everything drafted, nothing applied ─────────
const r1 = engine.scan({ apply: true });     // apply requested, but AUTOHEAL env is off → fail-closed
ok(r1.autoheal === false, 'A: autoheal gated off by default (fail-closed)');
ok(r1.applied === 0 && r1.drafted > 0, 'A: detect-only → 0 applied, drafts recorded');
ok(q.get("SELECT COUNT(*) c FROM blocked_ips WHERE ip='198.51.100.7'").c === 1, 'A: expired block NOT pruned');
ok(!q.get("SELECT 1 FROM blocked_ips WHERE ip='203.0.113.9'"), 'A: abusive IP NOT blocked');
ok(q.get("SELECT COUNT(*) c FROM sms_ledger WHERE quarantined=1").c === 0, 'A: no rows quarantined');
ok(q.get("SELECT status FROM webhook_deliveries WHERE id='dlv1'").status === 'dead', 'A: stuck delivery untouched');
ok(store.verifyChain().ok, 'A: audit chain valid');

// ── B) autoheal ON: bounded, reversible fixes applied ─────────────────────────
process.env.KODA_SENTINEL_AUTOHEAL = '1';
const r2 = engine.scan({ apply: true });
ok(r2.autoheal === true && r2.applied > 0, 'B: autoheal on → fixes applied');
ok(!q.get("SELECT 1 FROM blocked_ips WHERE ip='198.51.100.7'"), 'B: expired block pruned');
ok(!!q.get("SELECT 1 FROM blocked_ips WHERE ip='203.0.113.9'"), 'B: abusive public IP auto-blocked');
ok(!q.get("SELECT 1 FROM blocked_ips WHERE ip='127.0.0.1'"), 'B: loopback IP NEVER blocked');
ok(q.get("SELECT COUNT(*) c FROM sms_ledger WHERE quarantined=1").c === 2, 'B: 2 duplicate rows quarantined, earliest kept');
ok(q.get("SELECT quarantined FROM sms_ledger WHERE id='sl0'").quarantined === 0, 'B: earliest duplicate preserved');
ok(q.get("SELECT status FROM webhook_deliveries WHERE id='dlv1'").status !== 'dead', 'B: stuck delivery requeued (no longer dead)');
ok(store.verifyChain().ok, 'B: audit chain still valid after applies');

// ── C) reversibility ──────────────────────────────────────────────────────────
ok(engine.revert('block_ip', { ip: '203.0.113.9' }).ok && !q.get("SELECT 1 FROM blocked_ips WHERE ip='203.0.113.9'"), 'C: block_ip is reversible');
ok(engine.revert('quarantine_ledger_row', { id: 'sl1' }).ok && q.get("SELECT quarantined FROM sms_ledger WHERE id='sl1'").quarantined === 0, 'C: quarantine is reversible');

// ── D) hardening: whitelist + prototype-pollution guard ───────────────────────
ok(actions.isWhitelisted('block_ip') === true, 'D: known action whitelisted');
ok(actions.isWhitelisted('__proto__') === false && actions.isWhitelisted('constructor') === false, 'D: prototype keys never whitelisted');
ok(actions.run('rm_rf_everything', {}).ok === false, 'D: unknown action never executes');
ok(actions.run('__proto__', {}).ok === false, 'D: prototype-pollution name never executes');
// a crafted non-whitelisted finding is drafted, never run
const before = q.get("SELECT COUNT(*) c FROM sentinel_actions WHERE status='applied'").c;
const rD = engine.scan({ apply: true, findings: [{ scope: 'security', code: 'evil', severity: 'error', subject: 'x', action: 'drop_all_tables', args: {}, auto: true }] });
ok(rD.applied === 0 && rD.drafted === 1, 'D: crafted non-whitelisted finding drafted, not applied');
ok(q.get("SELECT COUNT(*) c FROM sentinel_actions WHERE status='applied'").c === before, 'D: no new applied actions from the crafted finding');

// ── E) loopback/private/garbage IP never blocked (direct action guard) ────────
ok(actions.run('block_ip', { ip: '127.0.0.1' }).ok === false, 'E: block_ip refuses loopback');
ok(actions.run('block_ip', { ip: '10.0.0.5' }).ok === false, 'E: block_ip refuses private range');
ok(actions.run('block_ip', { ip: 'not-an-ip' }).ok === false, 'E: block_ip refuses malformed IP');
ok(actions.run('block_ip', { ip: '8.8.8.8' }).ok === true && q.get("SELECT 1 FROM blocked_ips WHERE ip='8.8.8.8'"), 'E: block_ip accepts a valid public IP');
engine.revert('block_ip', { ip: '8.8.8.8' });

// ── F) global circuit breaker caps blast radius ───────────────────────────────
process.env.KODA_SENTINEL_MAX_PER_SCAN = '2';
const flood = ['45.33.0.1', '45.33.0.2', '45.33.0.3', '45.33.0.4', '45.33.0.5'].map((ip) => ({
  scope: 'security', code: 'aggregate_abuse_ip', severity: 'error', subject: ip, action: 'block_ip', args: { ip, reason: 'flood' }, auto: true }));
const rF = engine.scan({ apply: true, findings: flood });
ok(rF.applied <= 2, 'F: circuit breaker caps auto-actions per scan');
ok(rF.drafted >= 3, 'F: overflow findings drafted, not applied');
delete process.env.KODA_SENTINEL_MAX_PER_SCAN;
['45.33.0.1','45.33.0.2','45.33.0.3','45.33.0.4','45.33.0.5'].forEach((ip) => engine.revert('block_ip', { ip }));

// ── G) fail-closed: apply requested but AUTOHEAL off → nothing runs ────────────
delete process.env.KODA_SENTINEL_AUTOHEAL;
const beforeG = q.get("SELECT COUNT(*) c FROM sentinel_actions WHERE status='applied'").c;
const rG = engine.scan({ apply: true, findings: [{ scope: 'security', code: 'aggregate_abuse_ip', severity: 'error', subject: '8.8.4.4', action: 'block_ip', args: { ip: '8.8.4.4' }, auto: true }] });
ok(rG.autoheal === false && rG.applied === 0, 'G: AUTOHEAL off ⇒ apply requested but nothing runs');
ok(q.get("SELECT COUNT(*) c FROM sentinel_actions WHERE status='applied'").c === beforeG, 'G: no applied rows added while fail-closed');
ok(!q.get("SELECT 1 FROM blocked_ips WHERE ip='8.8.4.4'"), 'G: no side effect while fail-closed');

// ── H) start loop is OFF unless enabled ───────────────────────────────────────
ok(engine.startSentinel() === null, 'H: background loop no-op unless KODA_SENTINEL_ENABLE=1');

// ── I) tamper-evidence: mutating the audit log breaks the chain (run LAST) ─────
ok(store.verifyChain().ok, 'I: chain valid before tamper');
const victim = q.get("SELECT seq FROM sentinel_actions WHERE status='applied' ORDER BY seq ASC LIMIT 1");
q.run("UPDATE sentinel_actions SET status='reverted' WHERE seq=?", victim.seq); // silent tamper
const vv = store.verifyChain();
ok(vv.ok === false && vv.broken_at === victim.seq, 'I: tampered audit row detected at the exact seq');

try { fs.rmSync(process.env.KODA_DATA_DIR, { recursive: true, force: true }); } catch {}
console.log(`sentinel: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
