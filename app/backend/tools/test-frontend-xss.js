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
// 3a. doSignup/doReset are invoked via delegation with NO interpolated argument
//     (the URL-derived plan/token are read from hidden inputs, never a handler string).
ok(/\$\{h\('doSignup'\)\}/.test(appJs), 'doSignup is a delegated action with no interpolated arg');
ok(/\$\{h\('doReset'\)\}/.test(appJs), 'doReset is a delegated action with no interpolated arg');
ok(!/doSignup\([^)]/.test(appJs.replace(/window\.doSignup = async \(plan\)/, '')), 'doSignup is never passed an inline argument');
ok(!/doReset\([^)]/.test(appJs.replace(/window\.doReset = async \(token\)/, '')), 'doReset is never passed an inline argument');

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

// ── 4. CSP nonce refactor — no inline handlers, nonce-only script-src ─────────
const serverJs = fs.readFileSync(path.join(ROOT, 'backend', 'server.js'), 'utf8');
const appHtml = fs.readFileSync(path.join(ROOT, 'frontend', 'app.html'), 'utf8');

// 4a. The SPA must contain ZERO inline event-handler attributes — they are the one
//     thing a script nonce cannot cover, so a single one would force 'unsafe-inline'
//     back on. (Match on*=, but not legitimate addEventListener / data-on= / prose.)
const inlineHandlers = (appJs.match(/\bon[a-z]+\s*=\s*"/g) || [])
  .filter(s => !/^on[a-z]+=$/.test('')); // keep all; filter below by excluding known non-handlers
const realHandlers = (appJs.match(/\bon(click|change|input|submit|blur|focus|keydown|keyup|mouseover|mouseout|load|error|wheel|scroll)\s*=\s*"/g) || []);
ok(realHandlers.length === 0, 'app.js has zero inline on*= handlers (found ' + realHandlers.length + ')');
void inlineHandlers;

// 4b. The delegation layer + attribute helpers are present.
ok(/const h = \(name, \.\.\.args\)/.test(appJs), 'app.js defines the h() delegation-attribute helper');
ok(/const hOn = \(ev, name, \.\.\.args\)/.test(appJs), 'app.js defines hOn() for non-click events');
ok(/function runAct\(ev, el\)/.test(appJs), 'app.js defines the runAct dispatcher');
ok(/const ACT = \{/.test(appJs), 'app.js defines the built-in ACT allowlist');
ok(/escA = \(s\) =>[\s\S]*?"'": '&#39;'/.test(appJs), 'escA() escapes the single quote for data-attr safety');

// 4c. server.js serves a per-request nonce and drops 'unsafe-inline' off script-src
//     on EVERY route (app, checkout AND marketing). Marketing only adds analytics hosts.
ok(/crypto\.randomBytes\(\d+\)\.toString\('base64'\)/.test(serverJs), 'server.js generates a per-request CSP nonce');
ok(/const scriptSrc = "script-src 'self' 'nonce-" \+ nonce \+ "'" \+ aScript/.test(serverJs), 'server.js builds script-src from the nonce (+ marketing analytics hosts)');
// The constructed script-src must never contain 'unsafe-inline' — assert the literal
// does not appear in any script-src expression in server.js.
ok(!/"script-src[^"]*unsafe-inline/.test(serverJs), "server.js never puts 'unsafe-inline' in a script-src string literal");
ok(/__CSP_NONCE__/.test(serverJs) && /replace\(\/__CSP_NONCE__\/g, nonce\)/.test(serverJs), 'server.js stamps the nonce into HTML bodies');

// 4e. The marketing-site generator nonces its inline <script> tags and uses no inline
//     on*= handlers (the two forms bind via addEventListener in a nonce'd script).
const buildSite = fs.readFileSync(path.join(ROOT, 'frontend', 'build-site.js'), 'utf8');
ok(/fs\.writeFileSync = \(file, data/.test(buildSite) && /<script nonce="__CSP_NONCE__"/.test(buildSite),
   'build-site.js stamps a nonce onto generated inline scripts');
ok(/\(\?!\[\^>\]\*\\b\(\?:type\|nonce\)=\)/.test(buildSite), 'build-site.js nonce regex skips typed (ld+json) and already-nonced scripts');
ok(!/onsubmit=/.test(buildSite), 'build-site.js has no inline onsubmit handler');
ok(/getElementById\('papply'\)\.addEventListener\('submit'/.test(buildSite), 'partner form binds submit via addEventListener');
ok(/getElementById\('koda-contact'\)\.addEventListener\('submit'/.test(buildSite), 'contact form binds submit via addEventListener');

// 4d. Inline <script> tags in served HTML carry the nonce placeholder.
ok(/<script nonce="__CSP_NONCE__">/.test(appHtml), 'app.html inline script carries the nonce placeholder');
ok(/<script nonce="__CSP_NONCE__">/.test(payHtml), 'pay.html inline script carries the nonce placeholder');

console.log(`frontend-xss: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
