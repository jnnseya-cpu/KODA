// KODA — regression tests for the security-audit fixes (2026-12). Pure/unit level,
// no server needed. Guards against silent regression of:
//   1. webhook SSRF guard — internal targets blocked in EVERY IPv6 spelling
//   2. networks.setState — column allowlist (no column-name injection)
//   3. newsletter unsubscribe token — timing-safe verification still accepts/rejects
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.KODA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'koda-secfix-'));
const { q } = require('../lib/db');
const webhooks = require('../lib/webhooks');
const networks = require('../lib/networks');
const newsletter = require('../comms/newsletter');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗ FAIL ' + m); } };

// ── 1. SSRF: internal IPs blocked in every spelling, public allowed ───────────
const BLOCK = ['::1', '::', 'fd00::1', 'fe80::1',
  '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:169.254.169.254',
  '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:0a00:0001', '[::ffff:10.0.0.1]',
  '169.254.169.254', '10.0.0.1', '127.0.0.1', '172.16.0.1', '192.168.1.1', '100.64.0.1', 'garbage'];
const ALLOW = ['8.8.8.8', '1.1.1.1', '2606:4700::1111', '2001:db8::1', '::ffff:8.8.8.8', '::ffff:0808:0808'];
for (const ip of BLOCK) ok(webhooks.ipBlocked(ip) === true, `SSRF blocks internal ${ip}`);
for (const ip of ALLOW) ok(webhooks.ipBlocked(ip) === false, `SSRF allows public ${ip}`);
// validWebhookUrl must reject the IPv6-mapped metadata bypass and accept a public https URL
ok(webhooks.validWebhookUrl('http://[::ffff:a9fe:a9fe]/x') === false, 'validWebhookUrl rejects v6-mapped metadata');
ok(webhooks.validWebhookUrl('http://[::ffff:7f00:1]/x') === false, 'validWebhookUrl rejects v6-mapped loopback');
ok(webhooks.validWebhookUrl('https://hooks.example.org/koda') === true, 'validWebhookUrl accepts a public https URL');

// ── 2. networks.setState — column allowlist ───────────────────────────────────
q.run("INSERT INTO merchants (id,name) VALUES ('m_sf','SecFix')");
q.run(`INSERT INTO merchant_network_accounts (id,merchant_id,network_code,activation_status) VALUES ('ma_sf','m_sf','orange_cd','DRAFT')`);
const m = { id: 'm_sf' };
const good = networks.setState(m, 'ma_sf', { activation_status: 'ACTIVE' });
ok(!Array.isArray(good) && good.ok, 'setState accepts a whitelisted column');
ok(q.get("SELECT activation_status s FROM merchant_network_accounts WHERE id='ma_sf'").s === 'ACTIVE', 'setState applied the whitelisted update');
const bad = networks.setState(m, 'ma_sf', { "status=status,activation_status": 'x' }); // injection-shaped key
ok(Array.isArray(bad) && bad[0] === 400 && bad[1].error.code === 'bad_field', 'setState rejects a non-whitelisted/injection-shaped column');
const badid = networks.setState({ id: 'm_sf' }, 'ma_sf', { pass_hash: 'x' }); // a real column, but not allowed here
ok(Array.isArray(badid) && badid[0] === 400, 'setState rejects a real-but-unlisted column');

// ── 3. newsletter unsubscribe token — timing-safe verify still correct ────────
const url = newsletter.unsubUrl('usr_demo');
const tok = new URL(url).searchParams.get('t');
ok(newsletter.verifyUnsub('usr_demo', tok) === true, 'verifyUnsub accepts a valid token');
ok(newsletter.verifyUnsub('usr_demo', tok.slice(0, -1) + (tok.endsWith('a') ? 'b' : 'a')) === false, 'verifyUnsub rejects a tampered token');
ok(newsletter.verifyUnsub('usr_demo', '') === false, 'verifyUnsub rejects an empty token');
ok(newsletter.verifyUnsub('other_user', tok) === false, 'verifyUnsub rejects a token bound to another user');

try { fs.rmSync(process.env.KODA_DATA_DIR, { recursive: true, force: true }); } catch {}
console.log(`security-fixes: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
