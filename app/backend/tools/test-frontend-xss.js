'use strict';
/*
 * Frontend DOM-XSS regression guard.
 *
 * The SPA runs under a CSP that still allows 'unsafe-inline', so an unescaped
 * sink IS exploitable. esc() escapes & < > " but NOT the single quote, and it does
 * nothing to a `javascript:`/`data:` URL scheme. This suite pins the two defenses
 * that close those gaps:
 *   1. the url-scheme allowlist helpers (safeHref / safeUrl / safeColor) behave
 *      correctly against real payloads, and
 *   2. the sinks that were fixed stay fixed — no URL-derived value is interpolated
 *      into a single-quoted inline handler, and every dynamic href/redirect is
 *      routed through a scheme guard.
 *
 * Helpers are pure (no DOM deps), so we lift their source out of the frontend files
 * and eval just the function — no browser or bundler needed (zero-dependency repo).
 */
const fs = require('node:fs');
const path = require('node:path');

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.error('  ✗ ' + msg); } };

const ROOT = path.join(__dirname, '..', '..');
const appJs = fs.readFileSync(path.join(ROOT, 'frontend', 'app.js'), 'utf8');
const payHtml = fs.readFileSync(path.join(ROOT, 'frontend', 'checkout', 'pay.html'), 'utf8');
const kodaJs = fs.readFileSync(path.join(ROOT, 'frontend', 'checkout', 'koda.js'), 'utf8');

// Lift a pure helper (`const/var <name> = (args)=>{...}` or `= function(args){...}`)
// out of source and return the callable. Captures the balanced expression up to the
// statement-terminating `;` at depth 0.
function liftArrow(src, name) {
  const re = new RegExp('(?:const|var|let)\\s+' + name + '\\s*=\\s*', 'g');
  const m = re.exec(src);
  if (!m) throw new Error('could not find ' + name);
  let i = m.index + m[0].length;
  let depth = 0, start = i, body = '';
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '(' || c === '{' || c === '[') depth++;
    else if (c === ')' || c === '}' || c === ']') depth--;
    else if (c === ';' && depth === 0) { body = src.slice(start, i); break; }
  }
  // eslint-disable-next-line no-new-func
  return new Function('return (' + body + ');')();
}

// ── 1. app.js safeHref ────────────────────────────────────────────────────────
const safeHref = liftArrow(appJs, 'safeHref');
ok(safeHref('https://example.com/x') === 'https://example.com/x', 'safeHref keeps https');
ok(safeHref('http://example.com') === 'http://example.com', 'safeHref keeps http');
ok(safeHref('mailto:a@b.com') === 'mailto:a@b.com', 'safeHref keeps mailto');
ok(safeHref('/app/receipts') === '/app/receipts', 'safeHref keeps root-relative');
ok(safeHref('#login') === '#login', 'safeHref keeps in-app hash');
ok(safeHref('?q=1') === '?q=1', 'safeHref keeps query-relative');
ok(safeHref('') === '', 'safeHref keeps empty');
ok(safeHref('javascript:alert(1)') === '#', 'safeHref blocks javascript:');
ok(safeHref('  javascript:alert(1)') === '#', 'safeHref blocks javascript: with leading spaces');
ok(safeHref('JaVaScRiPt:alert(1)') === '#', 'safeHref blocks mixed-case javascript:');
ok(safeHref('java\tscript:alert(1)') === '#', 'safeHref blocks tab-obfuscated javascript:');
ok(safeHref('data:text/html,<script>alert(1)</script>') === '#', 'safeHref blocks data:');
ok(safeHref('vbscript:msgbox(1)') === '#', 'safeHref blocks vbscript:');
ok(safeHref(null) === '', 'safeHref null → empty');

// ── 2. pay.html safeUrl + safeColor (customer-facing, merchant-controlled input) ─
const safeUrl = liftArrow(payHtml, 'safeUrl');
ok(safeUrl('https://shop.example/thanks') === 'https://shop.example/thanks', 'safeUrl keeps https');
ok(safeUrl('http://shop.example') === 'http://shop.example', 'safeUrl keeps http');
ok(safeUrl('javascript:alert(document.cookie)') === '', 'safeUrl blocks javascript:');
ok(safeUrl('data:text/html,x') === '', 'safeUrl blocks data:');
ok(safeUrl('/relative') === '', 'safeUrl rejects relative (redirect must be absolute http(s))');
ok(safeUrl('') === '', 'safeUrl empty → empty');

const safeColor = liftArrow(payHtml, 'safeColor');
ok(safeColor('#E8A11F') === '#E8A11F', 'safeColor keeps hex');
ok(safeColor('#fff') === '#fff', 'safeColor keeps short hex');
ok(safeColor('rgb(10,20,30)') === 'rgb(10,20,30)', 'safeColor keeps rgb()');
ok(safeColor('rebeccapurple') === 'rebeccapurple', 'safeColor keeps named colour');
ok(safeColor('red;} body{background:url(//evil)}') === '', 'safeColor blocks CSS-rule-injection');
ok(safeColor('url(//evil/x)') === '', 'safeColor blocks url() value');
ok(safeColor('expression(alert(1))') === '', 'safeColor blocks expression()');

// ── 3. Sink-pattern invariants (tripwires against regressions) ────────────────
// 3a. No URL-derived value interpolated into a single-quoted inline handler.
ok(!/onclick="doSignup\('\$\{/.test(appJs), 'doSignup no longer interpolates into a single-quoted handler');
ok(!/onclick="doReset\('\$\{/.test(appJs), 'doReset no longer interpolates into a single-quoted handler');
ok(/onclick="doSignup\(\)"/.test(appJs), 'doSignup is called with no interpolated arg');
ok(/onclick="doReset\(\)"/.test(appJs), 'doReset is called with no interpolated arg');

// 3b. Every dynamic href in app.js that carries a non-constant value goes through a guard.
//     (Static SITE-nav `href="${h}"` is a server-authored constant and is exempt.)
const dynHref = appJs.match(/href="\$\{[^}]+\}"/g) || [];
for (const h of dynHref) {
  const constOk = h === 'href="${h}"';               // fixed SITE nav array
  const guarded = /safeHref\(/.test(h);
  ok(constOk || guarded, 'app.js dynamic href is guarded or constant: ' + h);
}

// 3c. The merchant-controlled redirect in pay.html is scheme-filtered before navigation.
ok(/redirect = safeUrl\(redirect\);/.test(payHtml), 'pay.html filters redirect through safeUrl before navigating');
ok(/setProperty\('--brand', bc\)/.test(payHtml), 'pay.html sets --brand only from the validated colour');

// 3d. koda.js only navigates to an http(s) redirect received by postMessage.
ok(/https\?:\\\/\\\/.*test\(String\(d\.redirect\)\)/.test(kodaJs.replace(/\s+/g, ' ')) ||
   /\/\^https\?:\\\/\\\/\/i\.test\(String\(d\.redirect\)\)/.test(kodaJs),
   'koda.js guards the postMessage redirect to http(s)');

console.log(`frontend-xss: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
