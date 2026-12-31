// KODA — application server. Zero npm dependencies: node:http + node:sqlite.
// Serves: /app/* + /v1/* API (routes.js), the SPA (public/), the public site
// (public/site/*, generated at boot), and the PWA assets.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

// Fail CLOSED on the dev signing secret — BEFORE touching the DB or seeding, and
// independent of NODE_ENV. A single unset NODE_ENV must never let the app boot with
// a publicly-known JWT secret (forgeable sessions). Local dev opts in explicitly.
const PROD = process.env.NODE_ENV === 'production';
const usingDevSecret = !process.env.KODA_JWT_SECRET || process.env.KODA_JWT_SECRET.includes('dev-secret');
if (usingDevSecret && process.env.KODA_ALLOW_DEV_SECRET !== '1') {
  console.error('FATAL: set KODA_JWT_SECRET (or KODA_ALLOW_DEV_SECRET=1 for local dev only). Refusing to run with a known dev secret.');
  process.exit(1);
}

require('./lib/db');            // init schema
require('./seed');              // idempotent demo seed
require('../frontend/build-site'); // generate public site pages at boot

const indexnow = require('./lib/indexnow'); // instant search-engine indexing (IndexNow)
const registerRoutes = require('./routes');

if (PROD) {
  // not fatal, but checkout_url links break without it — warn loudly
  if (!process.env.KODA_PUBLIC_URL) {
    console.warn('WARN: KODA_PUBLIC_URL is unset — checkout links will point at localhost. Set it to your public domain.');
  }
}
const QUIET = !!process.env.KODA_QUIET;

// one-line report of which external channels are live vs sandbox
function providerReport() {
  const on = (v) => (v ? 'live' : 'sandbox');
  return {
    ai_gateway: on(process.env.ANTHROPIC_API_KEY || process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY),
    whatsapp: on(process.env.META_WA_TOKEN && process.env.META_WA_PHONE_ID),
    email: on(process.env.BREVO_API_KEY),
    push: on(process.env.FCM_KEY),
    sms_fallback: on(process.env.SMS_GATEWAY_KEY),
  };
}

const PORT = process.env.PORT || 4600;
const PUBLIC = path.join(__dirname, '..', 'frontend');
const SHARED = path.join(__dirname, '..', 'shared');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon',
  '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8',
};

// ---- tiny router ----
const routes = [];
const method = (m) => (p, h) => routes.push({ m, p: pattern(p), h });
const router = { get: method('GET'), post: method('POST'), put: method('PUT'), patch: method('PATCH'), delete: method('DELETE') };
function pattern(p) {
  const keys = [];
  const re = new RegExp('^' + p.replace(/:[^/]+/g, (s) => { keys.push(s.slice(1)); return '([^/]+)'; }) + '$');
  return { re, keys };
}
registerRoutes(router);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  // production: enforce HTTPS behind the load balancer
  if (process.env.NODE_ENV === 'production' && req.headers['x-forwarded-proto'] === 'http') {
    res.writeHead(301, { location: `https://${req.headers.host}${req.url}` });
    return res.end();
  }
  const t0 = performance.now();
  const reqId = Math.random().toString(36).slice(2, 10);
  // Per-request CSP nonce. The app (/app) and hosted checkout (/pay) are served with
  // `script-src 'self' 'nonce-<this>'` and NO 'unsafe-inline', so a missed DOM-XSS sink
  // cannot run script: inline <script> must carry this nonce, and the app uses zero
  // inline on*= handlers (event delegation instead). HTML bodies get the nonce stamped
  // in below, where they write it as nonce="__CSP_NONCE__".
  const nonce = crypto.randomBytes(16).toString('base64');
  const send = (code, body, headers = {}) => {
    const ctHeader = headers['content-type'] || headers['Content-Type'] || '';
    const isHtml = ctHeader.includes('text/html');
    let data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    if (isHtml && data != null) data = String(data).replace(/__CSP_NONCE__/g, nonce); // stamp the per-request nonce into inline <script> tags
    // Content-Security-Policy. script-src drops 'unsafe-inline' everywhere and uses a
    // per-request nonce instead — no inline script runs unless it carries this nonce, so
    // a missed DOM-XSS sink cannot execute. The marketing site additionally allowlists its
    // analytics hosts (Meta Pixel + Google tag); their inline bootstraps carry the nonce,
    // the hosts cover the scripts those bootstraps inject (nonce + host coexist), and GTM
    // propagates the nonce to its own injected tags. style-src keeps 'unsafe-inline'
    // (thousands of inline style attributes, which a nonce cannot cover; style injection
    // cannot execute script, and the risky CSS sinks are guarded at the source).
    // frame-ancestors is the important framing control: 'self' locks the app/site against
    // clickjacking, but the hosted checkout (/pay) + widget MUST be embeddable in a
    // merchant's cross-origin page, so those get frame-ancestors *.
    const embeddable = url.pathname === '/pay' || url.pathname.startsWith('/pay/') || url.pathname === '/js/koda.js';
    // Analytics (Meta Pixel + Google tag) run ONLY on the public marketing site — never
    // on the hosted checkout, the embeddable widget, the signed-in app, or the API — so ad
    // networks never see payment or merchant data. Allow their hosts only on those pages.
    const pth = url.pathname;
    const marketing = !embeddable
      && !pth.startsWith('/app')
      && !pth.startsWith('/v1')
      && !pth.startsWith('/api')
      && !pth.startsWith('/webhooks')
      && !pth.startsWith('/healthz');
    const aScript = marketing ? ' https://connect.facebook.net https://www.googletagmanager.com' : '';
    const aImg = marketing ? ' https://www.facebook.com https://www.google-analytics.com https://www.googletagmanager.com' : '';
    const aConnect = marketing ? ' https://www.facebook.com https://connect.facebook.net https://www.google-analytics.com https://region1.google-analytics.com https://www.googletagmanager.com' : '';
    // Nonce-only everywhere; marketing additionally allowlists its analytics hosts (aScript).
    const scriptSrc = "script-src 'self' 'nonce-" + nonce + "'" + aScript;
    const cspBase = "default-src 'self'; base-uri 'self'; object-src 'none'; img-src 'self' data:" + aImg + "; "
      + "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; "
      + scriptSrc + "; connect-src 'self'" + aConnect;
    res.writeHead(code, {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'x-request-id': reqId,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'permissions-policy': 'camera=(self), geolocation=()',
      'content-security-policy': cspBase + (embeddable ? '; frame-ancestors *' : "; frame-ancestors 'self'"),
      ...(embeddable ? {} : { 'x-frame-options': 'SAMEORIGIN' }), // omit XFO on embeddable pages so the widget can iframe them
      ...(process.env.NODE_ENV === 'production' ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' } : {}),
      ...headers,
    });
    res.end(data);
    try { require('./lib/metrics').status(code); } catch { /* metrics must never break a response */ }
    if (!QUIET && (url.pathname.startsWith('/v1') || url.pathname.startsWith('/app/') || url.pathname.startsWith('/webhooks')))
      console.log(`${new Date().toISOString()} ${req.method} ${url.pathname} ${code} ${(performance.now() - t0).toFixed(1)}ms ${reqId}`);
  };

  // observability: machine-readable metrics for an external uptime/APM probe.
  // Operational + treasury-reconciliation internals are not public: when KODA_METRICS_TOKEN
  // is set, require it (Authorization: Bearer <token> or ?token=). Left open only if no
  // token is configured, and even then the financial reconcile detail is withheld unless
  // authorised. /healthz and /readyz remain open for liveness probes.
  if (url.pathname === '/metrics') {
    const wantTok = process.env.KODA_METRICS_TOKEN || '';
    const authz = req.headers['authorization'] || '';
    const given = authz.startsWith('Bearer ') ? authz.slice(7) : (url.searchParams.get('token') || '');
    const authed = wantTok ? (given && require('./lib/util').safeEqual(given, wantTok)) : false;
    if (wantTok && !authed) return send(401, { error: { code: 'unauthorized', message: 'metrics token required' } });
    const snap = require('./lib/metrics').snapshot();
    let ledger = null; if (authed) { try { ledger = require('./lib/billing').reconcile(); } catch {} }
    return send(200, { ok: true, ...snap, ledger_balanced: ledger ? ledger.balanced : undefined });
  }

  if (req.method === 'OPTIONS') {
    return send(204, '', { 'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE', 'access-control-allow-headers': 'authorization,content-type,x-api-key' });
  }

  // API routes
  const match = routes.find(r => r.m === req.method && r.p.re.test(url.pathname));
  if (match) {
    // SecurityAgent edge gate: turn away an auto-blocked source early.
    const security = require('./lib/security');
    // Stamp a trusted client IP over any client-sent value FIRST, so a spoofed
    // X-Forwarded-For cannot forge loopback (bypassing the human gate / rate limits)
    // downstream. Every clientIp() read below and in routes now sees this value.
    let _cip = security.trustedClientIp(req.headers, req.socket.remoteAddress);
    // A request carrying ANY forwarding header arrived through a proxy — it is never a
    // genuine local call, so it must not inherit the loopback dev/test exemption even
    // if the forwarded value claims loopback. Key it under a non-loopback sentinel.
    if ((req.headers['x-forwarded-for'] || req.headers['x-real-ip']) && security.isLoopback(_cip)) _cip = 'proxied';
    req.headers['x-koda-client-ip'] = _cip;
    const _ip = security.clientIp(req.headers) || req.socket.remoteAddress || '';
    if (security.isBlocked(_ip)) return send(403, { error: { code: 'blocked', message: 'Access temporarily blocked by KODA SecurityAgent.' } });
    let body = {};
    let rawBody = Buffer.alloc(0);
    if (req.method !== 'GET') {
      const chunks = [];
      for await (const c of req) { chunks.push(c); if (Buffer.concat(chunks).length > 2e6) return send(413, { error: 'payload_too_large' }); }
      rawBody = Buffer.concat(chunks);
      try { body = rawBody.length ? JSON.parse(rawBody.toString()) : {}; }
      catch { return send(400, { error: 'invalid_json' }); }
    }
    // passive injection scan — records (and may auto-block on repeats); never alters the response.
    if (security.scanInput(body)) security.record('injection', _ip, { path: url.pathname });
    const m = url.pathname.match(match.p.re);
    const params = Object.fromEntries(match.p.keys.map((k, i) => [k, m[i + 1]]));
    try {
      const out = await match.h({ params, body, rawBody, query: Object.fromEntries(url.searchParams), headers: req.headers });
      if (Array.isArray(out) && typeof out[0] === 'number') return send(out[0], out[1], out[2] || {});
      return send(200, out ?? { ok: true });
    } catch (e) {
      console.error('route error', url.pathname, reqId, e);
      require('./lib/alerts').alert('error', 'route 500', { path: url.pathname, reqId, msg: String(e && e.message || e) });
      return send(500, { error: 'internal', request_id: reqId });
    }
  }

  // hosted customer checkout page: /pay/:id → frontend/checkout/pay.html
  if (url.pathname === '/pay' || url.pathname.startsWith('/pay/')) {
    const ph = path.join(PUBLIC, 'checkout', 'pay.html');
    if (fs.existsSync(ph)) return send(200, fs.readFileSync(ph), { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
  }
  // drop-in website widget: /js/koda.js → frontend/checkout/koda.js
  if (url.pathname === '/js/koda.js') {
    const wj = path.join(PUBLIC, 'checkout', 'koda.js');
    if (fs.existsSync(wj)) return send(200, fs.readFileSync(wj), { 'content-type': 'text/javascript', 'cache-control': 'public, max-age=600' });
  }

  // shared modules served to the browser (UMD)
  if (url.pathname.startsWith('/shared/')) {
    const sp = path.join(SHARED, path.normalize(url.pathname.slice(8)).replace(/^([.][.][/\\])+/, ''));
    if (sp.startsWith(SHARED) && fs.existsSync(sp) && fs.statSync(sp).isFile())
      return send(200, fs.readFileSync(sp), { 'content-type': 'text/javascript' });
  }
  // static files (SPA + site + PWA)
  let file = url.pathname === '/' ? '/site/index.html' : url.pathname;
  if (file === '/app' || file.startsWith('/app/')) file = '/app.html'; // SPA catch-all
  const fp = path.join(PUBLIC, path.normalize(file).replace(/^([.][.][/\\])+/, ''));
  if (fp.startsWith(PUBLIC) && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
    return send(200, fs.readFileSync(fp), { 'content-type': MIME[path.extname(fp)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  }
  // sitemap.xml / robots.txt at site root (SEO)
  if (file === '/sitemap.xml' || file === '/robots.txt') {
    const sf = path.join(PUBLIC, 'site', file.slice(1));
    if (fs.existsSync(sf)) return send(200, fs.readFileSync(sf), { 'content-type': file.endsWith('.xml') ? 'application/xml' : 'text/plain' });
  }
  // IndexNow ownership key file at /<key>.txt (proves we own the domain)
  if (file === indexnow.KEY_PATH) return send(200, indexnow.KEY, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=86400' });
  // pretty URLs for site pages incl. /blog and /blog/<slug>: → /site/<path>.html
  const rel = path.normalize(file).replace(/^\/|\/$/g, '');
  const page = path.join(PUBLIC, 'site', rel + '.html');
  if (page.startsWith(PUBLIC) && fs.existsSync(page)) {
    return send(200, fs.readFileSync(page), { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=600' });
  }
  send(404, { error: 'not_found', path: url.pathname });
});

// graceful shutdown: stop accepting, checkpoint WAL, exit
function shutdown(sig) {
  if (!QUIET) console.log(`\n  ${sig} — shutting down gracefully…`);
  server.close(() => {
    try { require('./lib/db').db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// operational self-monitoring: periodic ledger reconcile → alert on drift.
require('./lib/alerts').startSelfMonitor();

// invisible Trend Intelligence background loop: OFF unless KODA_TREND_ENABLE=1,
// draft-only, never user-facing. Guarded so it can never destabilise boot.
try { require('./lib/trend/agent').startTrendLoop(); } catch { /* trend layer optional */ }

// Sentinel self-healing engine: OFF unless KODA_SENTINEL_ENABLE=1. Even when on it
// only AUTO-APPLIES fixes with KODA_SENTINEL_AUTOHEAL=1 — otherwise it detects and
// drafts for a human. Guarded so a scan can never destabilise boot.
try { require('./lib/sentinel/engine').startSentinel(); } catch { /* sentinel optional */ }

server.listen(PORT, () => {
  if (QUIET) return;
  const V = require('../shared/version');
  const p = providerReport();
  console.log(`\n  KODA platform running  ·  v${V.app} (api ${V.api}, ${V.channel})  ·  node ${process.version}`);
  console.log(`  → Public site    http://localhost:${PORT}/`);
  console.log(`  → App (SPA/PWA)  http://localhost:${PORT}/app`);
  console.log(`  → API            http://localhost:${PORT}/v1/ping   ·   ops: /healthz /readyz /version`);
  console.log(`  → Channels       ai:${p.ai_gateway} whatsapp:${p.whatsapp} email:${p.email} push:${p.push} sms:${p.sms_fallback}`);
  if (!PROD) console.log(`  → Demo login     demo@koda.africa / koda-demo   ·   Admin: admin@koda.africa / koda-admin`);
  console.log('');
  indexnow.autosubmit(); // announce all sitemap URLs to IndexNow (production only)
  try { require('./lib/fx_live').start(); } catch { /* fx refresh optional */ } // keep USD→local rates fresh
  try { require('./comms/newsletter').start(); } catch { /* newsletter optional */ } // weekly product newsletter
  // Revenue integrity: expired paid plans must fall back to marché so lapsed
  // merchants stop enjoying paid quota for free. Sweep on boot + hourly.
  try {
    const engine = require('./lib/engine');
    const sweep = () => {
      try { const n = engine.downgradeExpiredPlans(); if (n) console.log(`  → plan sweep    downgraded ${n} expired plan(s)`); } catch { /* sweep optional */ }
      try { const p = engine.pruneStaleReplayMarkers(2); if (p) console.log(`  → replay sweep  pruned ${p} stale unmatched marker(s)`); } catch { /* prune optional */ }
    };
    sweep();
    setInterval(sweep, 60 * 60 * 1000).unref();
  } catch { /* plan sweep optional */ }
});
