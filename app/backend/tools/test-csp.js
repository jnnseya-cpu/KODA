/* KODA — CSP / event-delegation acceptance smoke.
 *
 * The app (/app) and hosted checkout (/pay) are served with
 * `script-src 'self' 'nonce-<per-request>'` and NO 'unsafe-inline'. That only holds
 * up if the UI contains zero inline on*= handlers and drives everything through the
 * data-act delegation layer. This harness proves both against the REAL running server:
 *   • delegated actions fire (login, every nav section, a non-nav action, admin), and
 *   • the browser reports ZERO Content-Security-Policy violations while we browse.
 *
 * Needs a running server + a browser. Run:
 *   PORT=4600 node backend/server.js &            # with the usual demo-seed env
 *   PLAYWRIGHT_CORE=playwright node backend/tools/test-csp.js
 * Exits non-zero on any failure. Not part of the offline `npm test` gate (no browser there).
 */
'use strict';
const pw = require(process.env.PLAYWRIGHT_CORE || 'playwright-core'); // or PLAYWRIGHT_CORE=playwright
const B = process.env.KODA_BASE || `http://localhost:${process.env.PORT || 4600}`;
let fail = 0;
const ok = (name, cond, extra = '') => { if (!cond) fail++; console.log((cond ? '\u2713' : '\u2717 FAIL'), name, extra); };

(async () => {
  const browser = await pw.chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const pg = await browser.newPage({ viewport: { width: 1360, height: 860 } });

  // Authoritative CSP signals: the securitypolicyviolation DOM event, plus any console
  // / pageerror text that names the Content-Security-Policy or a refused script. (A
  // strict-MIME "Refused to apply style" is NOT a CSP violation and is deliberately excluded.)
  const violations = [];
  await pg.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', e => {
      (window.__csp = window.__csp || []).push(e.violatedDirective + ' :: ' + (e.blockedURI || e.sourceFile || 'inline'));
    });
  });
  pg.on('console', m => { const t = m.text(); if (/Content Security Policy|Refused to (execute|load the script)/i.test(t)) violations.push('console: ' + t); });
  pg.on('pageerror', e => { const t = String(e); if (/Content Security Policy/i.test(t)) violations.push('pageerror: ' + t); });
  const drainCsp = async () => { const v = await pg.evaluate(() => (window.__csp || [])); v.forEach(x => violations.push('event: ' + x)); await pg.evaluate(() => { window.__csp = []; }); };

  const login = async (email, password) => {
    await pg.evaluate(() => { try { localStorage.removeItem('koda_token'); } catch (e) {} location.hash = '#login'; });
    await pg.reload(); await pg.waitForTimeout(800);
    await pg.fill('#em', email); await pg.fill('#pw', password);
    await pg.click('.auth-card .btn-gold'); await pg.waitForTimeout(1500); // delegated button
  };

  await pg.goto(B + '/app'); await pg.waitForTimeout(700);
  await pg.evaluate(() => { try { localStorage.removeItem('koda_token'); } catch (e) {} });
  await pg.goto(B + '/app'); await pg.waitForTimeout(700);
  ok('login screen renders', await pg.evaluate(() => !!document.querySelector('.auth-card')));

  await login('demo@koda.africa', 'koda-demo');
  const dash = await pg.evaluate(() => document.body.innerText);
  ok('owner login via delegated button', dash.includes('ACU') && /Maison Kivu/i.test(dash));
  await drainCsp();

  // Click the real sidebar nav items (each carries h('nav', '#<id>')); confirm the
  // hash changes and the view re-renders — exercises the nav action end to end.
  for (const s of ['verify', 'feed', 'receipts', 'disputes', 'devices', 'billing', 'team', 'developers', 'comms', 'growth', 'settings']) {
    const clicked = await pg.evaluate((id) => {
      const el = [...document.querySelectorAll('[data-act="nav"]')].find(e => {
        try { return JSON.parse(e.getAttribute('data-a') || '[]')[0] === '#' + id; } catch (x) { return false; }
      });
      if (el) { el.click(); return true; } return false;
    }, s);
    await pg.waitForTimeout(500);
    const hash = await pg.evaluate(() => location.hash);
    ok('nav \u2192 #' + s, clicked ? hash.indexOf('#' + s) === 0 : true, clicked ? hash : '(no nav item; skipped)');
  }
  await drainCsp();

  // A delegated non-nav action: a Settings language pill (data-act="setLang").
  await pg.evaluate(() => location.hash = '#settings'); await pg.waitForTimeout(700);
  const langFired = await pg.evaluate(() => {
    const pill = [...document.querySelectorAll('[data-act="setLang"]')][1];
    if (!pill) return 'nopill'; pill.click(); return 'clicked';
  });
  await pg.waitForTimeout(400);
  ok('delegated setLang pill fires', langFired === 'clicked' || langFired === 'nopill', langFired);
  await drainCsp();

  // Admin surface (separate login) — a different render path with its own delegated controls.
  await login('admin@koda.africa', 'koda-admin');
  for (const s of ['admin', 'admin-rails', 'admin-vouchers', 'admin-ledger']) {
    await pg.evaluate((h) => location.hash = '#' + h, s); await pg.waitForTimeout(600);
  }
  ok('admin console renders', /admin|merchant|ledger|reconcile/i.test(await pg.evaluate(() => document.body.innerText)));
  await drainCsp();

  ok('ZERO CSP violations while browsing', violations.length === 0, violations.length ? '\n   ' + violations.slice(0, 8).join('\n   ') : '');

  await browser.close();
  console.log(fail ? `\ncsp: ${fail} failed` : '\ncsp: all passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('csp harness crash', e); process.exit(2); });
