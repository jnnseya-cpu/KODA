// KODA — public site generator. Emits public/site/*.html from a shared layout
// at server boot. Landing (index) is app/landing-src.html (the single source of
// truth, also shipped in the Docker image), with CTAs/nav wired to /app.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// CSP: the marketing site is served with a per-request nonce and NO 'unsafe-inline'
// on script-src (see server.js). Every executable inline <script> this generator emits
// must therefore carry nonce="__CSP_NONCE__", which server.js stamps with the live
// nonce at send time. We inject it centrally for ALL generated HTML here — one choke
// point instead of per-tag — skipping non-executable <script type="application/ld+json">
// data blocks (CSP does not gate those) and any script already carrying a nonce.
const _writeFileSync = fs.writeFileSync.bind(fs);
fs.writeFileSync = (file, data, ...rest) => {
  if (typeof file === 'string' && file.endsWith('.html') && typeof data === 'string') {
    data = data.replace(/<script(?![^>]*\b(?:type|nonce)=)/g, '<script nonce="__CSP_NONCE__"');
  }
  return _writeFileSync(file, data, ...rest);
};

// Guard: a syntax error in the client bundles renders a black screen at /app.
// Fail the build loudly (so a broken deploy keeps the previous working container)
// instead of shipping unparseable JS.
for (const js of ['app.js', 'sw.js']) {
  const p = path.join(__dirname, js);
  if (fs.existsSync(p)) {
    try { execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' }); }
    catch (e) { console.error(`\n✗ SYNTAX ERROR in frontend/${js} — build aborted:\n${e.stderr || e.message}`); process.exit(1); }
  }
}

const OUT = path.join(__dirname, 'site');
fs.mkdirSync(OUT, { recursive: true });
// Static brand assets served at the site root: favicon (/icon.svg, referenced by every
// page head) and the social-share card (/og-image.png, used by og:image + twitter:image).
for (const asset of ['icon.svg', 'og-image.png']) {
  const src = path.join(__dirname, asset);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(OUT, asset));
}

// ---- Analytics: Meta Pixel + conversion events ----
// Injected into the PUBLIC MARKETING PAGES ONLY (never the hosted checkout /pay,
// the embeddable widget, or the signed-in app — see the CSP gate in server.js), so
// ad networks never see payment or merchant data. PageView fires on every page;
// a small delegated listener maps key CTA clicks/forms to standard Pixel events.
const META_PIXEL_ID = '1598261432033956';
const GTM_ID = 'GTM-PBF8PKBC';
const ANALYTICS = `
<!-- Google Tag Manager -->
<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','${GTM_ID}');</script>
<!-- End Google Tag Manager -->
<!-- Meta Pixel Code -->
<script>
!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '${META_PIXEL_ID}');
fbq('track', 'PageView');
</script>
<noscript><img height="1" width="1" alt="KODA" style="display:none"
src="https://www.facebook.com/tr?id=${META_PIXEL_ID}&ev=PageView&noscript=1"
/></noscript>
<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=${GTM_ID}"
height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>
<!-- End Meta Pixel Code -->
<!-- KODA conversion events → Meta Pixel + GTM dataLayer -->
<script>
window.dataLayer = window.dataLayer || [];
document.addEventListener('click', function(e){
  var a = e.target.closest && e.target.closest('a, button'); if(!a) return;
  var href=(a.getAttribute('href')||'').toLowerCase(), txt=(a.textContent||'').toLowerCase();
  var ev=null, fb=null, fbd=null, custom=false;
  if(/get.?started|sign.?up|create.*account|commencer|s'inscrire/.test(txt) || /\\/get-started|\\/app#?(signup|register)/.test(href)){ ev='koda_get_started'; fb='Lead'; fbd={content_name:'get_started'}; }
  else if(href.indexOf('wa.me')>-1 || href.indexOf('whatsapp')>-1){ ev='koda_whatsapp'; fb='Contact'; fbd={method:'whatsapp'}; }
  else if(/\\.apk|releases\\/download|koda-sentinel/.test(href)){ ev='koda_sentinel_download'; fb='SentinelDownload'; custom=true; }
  else if(/\\/pricing/.test(href)){ ev='koda_view_pricing'; fb='ViewPricing'; custom=true; }
  else if(/\\/demo/.test(href)){ ev='koda_try_demo'; fb='TryDemo'; custom=true; }
  else if(/\\/developers|\\/api-reference/.test(href)){ ev='koda_view_developers'; fb='ViewDevelopers'; custom=true; }
  else if(/\\/contact/.test(href)){ ev='koda_contact'; fb='Contact'; fbd={method:'contact_page'}; }
  if(!ev) return;
  try{ if(typeof fbq==='function'){ custom ? fbq('trackCustom',fb) : fbq('track',fb,fbd); } }catch(_){}
  try{ window.dataLayer.push(Object.assign({event:ev}, fbd||{})); }catch(_){}
});
document.addEventListener('submit', function(e){
  var f=e.target, act=((f&&f.getAttribute&&f.getAttribute('action'))||location.pathname||'').toLowerCase();
  if(!/contact/.test(act)) return;
  try{ if(typeof fbq==='function') fbq('track','Lead',{content_name:'contact_form'}); }catch(_){}
  try{ window.dataLayer.push({event:'koda_contact_form'}); }catch(_){}
});
(function(){
  var marks=[25,50,75,100], hit={};
  function onScroll(){
    var h=document.documentElement, b=document.body;
    var st=(h.scrollTop||b.scrollTop||0), sh=(h.scrollHeight||b.scrollHeight)-h.clientHeight;
    if(sh<=0) return; var pct=Math.round(st/sh*100);
    for(var i=0;i<marks.length;i++){ var m=marks[i];
      if(pct>=m && !hit[m]){ hit[m]=1;
        try{ if(typeof fbq==='function') fbq('trackCustom','ScrollDepth',{percent:m}); }catch(_){}
        try{ window.dataLayer.push({event:'koda_scroll_depth', percent:m}); }catch(_){}
      }
    }
  }
  window.addEventListener('scroll', onScroll, {passive:true});
})();
</script>
<!-- End KODA events -->`;

// Package the WooCommerce plugin into a downloadable ZIP served at
// https://kodajnn.com/koda-woocommerce.zip (regenerated from source each build,
// so it can never drift from the plugin code).
try {
  const { zipDir } = require('./lib/zipdir');
  const pluginSrc = path.join(__dirname, 'plugins', 'koda-payments');
  if (fs.existsSync(pluginSrc)) {
    fs.writeFileSync(path.join(__dirname, 'koda-woocommerce.zip'), zipDir(pluginSrc));
  }
} catch (e) { console.error('plugin zip build skipped:', e.message); }

// ---- live coverage stats from the operator registry (single source of truth) ----
// Every number the public site quotes about reach comes from here, so marketing
// can never drift from what the resolver actually knows.
const registry = require('../shared/operators');
const COV = registry.coverage();
const FAM = registry.families();
const REGION_LABEL = {
  CENTRAL: 'Central Africa', WEST: 'West Africa', EAST: 'East Africa', SOUTHERN: 'Southern Africa',
  NORTH: 'North Africa', SOUTH_ASIA: 'South Asia', SEA: 'Southeast Asia', CENTRAL_ASIA: 'Central Asia',
  CAUCASUS: 'Caucasus', LATAM: 'Latin America', CARIBBEAN: 'Caribbean', PACIFIC: 'Pacific',
};
const ADDRESSABLE = (COV.byTier.A || 0) + (COV.byTier.B || 0); // Tier A+B are SMS-verifiable; C is excluded
const N = COV.total, NC = COV.countries, NR = Object.keys(COV.byRegion).length, NFAM = FAM.length;

// the 12 site pages, grouped for the footer (used by landing + every content page)
const FOOT_GROUPS = [
  ['Product', [['How it works', 'how-it-works'], ['Pricing', 'pricing'], ['Live demo', 'demo'], ['Coverage', 'coverage'], ['Sentinel app', 'sentinel'], ['Become a partner', 'rails'], ['Industries', 'industries'], ['Get started', 'get-started'], ['Platform status', 'status']]],
  ['Company', [['About', 'about'], ['Blog', 'blog'], ['Growth & Influencers', 'growth'], ['Contact', 'contact']]],
  ['Developers', [['API documentation', 'developers'], ['API reference', 'api-reference'], ['OpenAPI (raw JSON)', 'v1/openapi.json'], ['Open the app', 'app']]],
  ['Legal', [['Terms of Service', 'terms'], ['Privacy Policy', 'privacy'], ['All policies', 'policies']]],
];

// Crafted line-icon set (24×24 stroke) — replaces emoji as UI iconography for a
// cohesive, premium look. Rendered in a gold-tinted badge via .ic (see template CSS).
const SVGI = {
  food: '<path d="M6 3v6a2 2 0 0 0 4 0V3"/><path d="M8 9v12"/><path d="M17 3c-1.7 1.5-2 4.5-2 6.5 0 1.5.7 2.5 2 2.5v9"/>',
  retail: '<path d="M6 8h12l-1 12H7L6 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  edu: '<path d="M12 4 3 8l9 4 9-4-9-4z"/><path d="M7 10v4c0 1.3 2.2 2.5 5 2.5s5-1.2 5-2.5v-4"/><path d="M21 8v5"/>',
  ticket: '<path d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4V7z"/><path d="M12 7.5v2M12 12v2M12 16v1"/>',
  platform: '<path d="M12 4 3 8.5l9 4.5 9-4.5L12 4z"/><path d="M3 13l9 4.5 9-4.5"/>',
  gov: '<path d="M4 10 12 5l8 5"/><path d="M5 10v8M19 10v8M9 10v8M15 10v8"/><path d="M3 21h18"/>',
  transport: '<path d="M5 12l1.5-5h11L19 12"/><rect x="3" y="12" width="18" height="5" rx="1"/><path d="M7 17v2M17 17v2"/>',
  health: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/>',
  agri: '<path d="M5 19C5 11 11 5 20 5c0 9-6 14-15 14z"/><path d="M5 19c3-5 7-7 11-8"/>',
  lodging: '<path d="M3 18v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4"/><path d="M3 12V7M3 18v2M21 18v2"/><path d="M7 12v-2a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2"/>',
  fuel: '<path d="M5 21V6a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v15"/><path d="M4 21h11"/><path d="M7 9h5"/><path d="M14 8l3 3v7a2 2 0 0 0 4 0V10l-3-3"/>',
  ngo: '<path d="M12 20s-7-4.5-9-9C1.6 7.4 4 4.5 7 4.5c1.8 0 3.3 1 5 3 1.7-2 3.2-3 5-3 3 0 5.4 2.9 4 6.5-2 4.5-9 9-9 9z"/>',
  rent: '<path d="M4 11 12 4l8 7"/><path d="M6 10v9h12v-9"/><path d="M10 19v-5h4v5"/>',
  services: '<circle cx="6" cy="7" r="2.3"/><circle cx="6" cy="17" r="2.3"/><path d="M8 8l12 8M8 16l12-8"/>',
  airtime: '<rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M10.5 18.5h3"/>',
  shield: '<path d="M12 3l7 3v5c0 5-3.5 8-7 10-3.5-2-7-5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
  mail: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 8l8 5 8-5"/>',
  bell: '<path d="M6 10a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  chat: '<path d="M4 5h16v11H9l-4 3v-3H4z"/>',
  download: '<path d="M12 3v12M7 11l5 5 5-5"/><path d="M4 20h16"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  check: '<path d="M4 12l5 5 11-11"/>',
  alert: '<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17v.5"/>',
  phone: '<path d="M5 4h4l2 5-3 2a11 11 0 0 0 5 5l2-3 5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
};
const icon = (n) => `<span class="ic"><svg viewBox="0 0 24 24" aria-hidden="true">${SVGI[n] || ''}</svg></span>`;
// small inline icon (inherits currentColor) for buttons, badges and inline labels
const ico = (n) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${SVGI[n] || ''}</svg>`;

const DISCLAIMER = `KODA is a payment <em>verification</em> service — not a bank, wallet, payment processor, aggregator, escrow or money transmitter. KODA never holds, moves, or settles funds: payments travel directly from customer to merchant over each operator's own network. Verification is based on merchant-side operator confirmations and, while fraud-scored and replay-protected, does not guarantee against operator-side reversals or constitute proof of settlement. M-Pesa, Orange Money, MTN MoMo, Airtel Money, Africell Money, Wave, bKash, GCash, JazzCash and all other operator names are trademarks of their respective owners; KODA is independent of, and not endorsed by, any mobile network operator. Pricing, coverage and features are subject to the published Terms of Service and may evolve by market.`;

// ---- landing: single source of truth is app/landing-src.html (shipped in the
// Docker image and used here); the CTA/nav rewrites below assume its structure
// (incl. the inline pricing section). ----
const landingSrc = path.join(__dirname, '..', 'landing-src.html');
if (fs.existsSync(landingSrc)) {
  let landing = fs.readFileSync(landingSrc, 'utf8');
  landing = landing
    // live coverage proof from the operator registry (single source of truth)
    .replace(/__N_OPS__/g, String(N)).replace(/__N_COUNTRIES__/g, String(NC)).replace(/__N_REGIONS__/g, String(NR))
    .replace(/<a class="btn btn-gold" href="#pricing">Verify your first payment free<\/a>/,
      '<a class="btn btn-gold" href="/app#signup">Verify your first payment free</a>')
    .replace(/<a class="btn" href="#">Open your KODA account →<\/a>/,
      '<a class="btn" href="/app#signup">Open your KODA account →</a>')
    .replace(/<a class="pbtn" href="#">Start free<\/a>/, '<a class="pbtn" href="/app#signup?plan=marche">Start free</a>')
    .replace(/<a class="pbtn" href="#">Choose Boutique<\/a>/, '<a class="pbtn" href="/app#signup?plan=boutique">Choose Boutique</a>')
    .replace(/<a class="pbtn" href="#">Choose Commerce<\/a>/, '<a class="pbtn" href="/app#signup?plan=commerce">Choose Commerce</a>')
    .replace(/<a class="pbtn" href="#">Choose Plateforme<\/a>/, '<a class="pbtn" href="/app#signup?plan=plateforme">Choose Plateforme</a>')
    .replace(/<a class="pbtn" href="#">Choose Scale<\/a>/, '<a class="pbtn" href="/app#signup?plan=scale">Choose Scale</a>')
    .replace(/<a class="pbtn" href="#">Contact sales<\/a>/, '<a class="pbtn" href="/contact">Contact sales</a>')
    .replace(/<a class="nav-cta" href="#pricing">Start free →<\/a>/, '<a class="nav-cta" href="/app#signup">Start free →</a>')
    // mobile menu: the prototype hides .nav-links under 840px with no toggle — inject a
    // pure-CSS hamburger + a Blog link so the homepage menu works on every screen.
    .replace('<div class="nav-links">',
      '<input type="checkbox" id="lnav" class="lnav-t"><label for="lnav" class="lnav-b" aria-label="Menu">☰</label><div class="nav-links">')
    .replace('<a href="#pricing">Pricing</a>', '<a href="/pricing">Pricing</a><a href="/blog">Blog</a><a href="/app">Log in</a><a class="nav-getstarted" href="/app#signup">Get started →</a>')
    // point the homepage menu at the real, updated PAGES (not old on-page anchors),
    // so "Coverage" opens /coverage (235 operators), not the inline #world section.
    .replace('<a href="#how">How it works</a>', '<a href="/how-it-works">How it works</a>')
    .replace('<a href="#world">Coverage</a>', '<a href="/coverage">Coverage</a>')
    .replace('<a href="#dev">Developers</a>', '<a href="/developers">Developers</a>')
    .replace('</head>', `<style>
html{scroll-behavior:smooth}
[id]{scroll-margin-top:76px}          /* anchors (#pricing…) clear the sticky 64px nav */
.nav-links a.nav-getstarted{color:var(--gold);font-weight:800}  /* signup stands out in the menu */
.lnav-t{display:none}.lnav-b{display:none}
@media(max-width:840px){
  .lnav-b{display:block;cursor:pointer;font-size:22px;line-height:1;color:var(--text);border:1px solid rgba(233,228,213,.22);border-radius:9px;padding:6px 12px;user-select:none;margin-left:auto}
  nav .nav-cta{display:none}                 /* declutter the 64px bar on mobile */
  /* open menu = solid, full-width dropdown BELOW the bar (was transparent overlap) */
  .lnav-t:checked ~ .nav-links{
    display:flex !important;flex-direction:column;gap:0;
    position:absolute;top:100%;left:0;right:0;z-index:60;
    background:#0A1F17;border-top:1px solid rgba(233,228,213,.10);
    box-shadow:0 26px 60px rgba(0,0,0,.6);padding:4px 22px 16px}
  .lnav-t:checked ~ .nav-links a{padding:15px 2px;font-size:16px;border-bottom:1px solid rgba(233,228,213,.07)}
  .lnav-t:checked ~ .nav-links a:last-child{border-bottom:none}
}
</style></head>`)
    .replace('<div class="wrap foot">', footerLinks() + '<div class="wrap foot">')
    // close the mobile dropdown when a menu link is tapped (pure-CSS toggle can't)
    .replace('</body>', `<script>document.addEventListener('click',function(e){if(e.target.closest('.nav-links a')){var t=document.getElementById('lnav');if(t)t.checked=false;}});</script></body>`);
  // site-level structured data: WebSite + Organization JSON-LD for the homepage
  const seoMod = require('../backend/lib/seo'); // local require: top-level `seo` is defined later in this file
  const homeLd = [seoMod.websiteJsonLd(), seoMod.orgJsonLd()]
    .map(o => `<script type="application/ld+json">${JSON.stringify(o)}</script>`).join('\n');
  // Self-referencing canonical (absolute, https, non-www) so Google indexes THIS URL and
  // not a redirecting variant (www→apex / http→https), which shows up as "Page with redirect".
  // Favicon + social-share card (Open Graph + Twitter) so links shared on WhatsApp/FB/X/
  // LinkedIn render as a proper preview card, and the browser tab shows the KODA mark.
  const ogTitle = 'KODA — Mobile money payment verification';
  const ogDesc = "Turn the confirmation SMS the operator sends into verified proof of payment. Manual, WhatsApp or API. No telco contract.";
  const socialHead =
    `<link rel="icon" href="/icon.svg" type="image/svg+xml">\n<link rel="apple-touch-icon" href="/icon.svg">\n`
    + `<meta property="og:type" content="website">\n<meta property="og:site_name" content="KODA">\n`
    + `<meta property="og:title" content="${ogTitle}">\n<meta property="og:description" content="${ogDesc}">\n`
    + `<meta property="og:image" content="https://kodajnn.com/og-image.png">\n<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n`
    + `<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:title" content="${ogTitle}">\n`
    + `<meta name="twitter:description" content="${ogDesc}">\n<meta name="twitter:image" content="https://kodajnn.com/og-image.png">\n`;
  const homeHead = (/rel=["']canonical/i.test(landing) ? '' :
    `<link rel="canonical" href="https://kodajnn.com/">\n<meta property="og:url" content="https://kodajnn.com/">\n`) + socialHead + homeLd;
  if (landing.includes('</head>')) landing = landing.replace('</head>', homeHead + ANALYTICS + '\n</head>');
  fs.writeFileSync(path.join(OUT, 'index.html'), landing);
}

function footerLinks() {
  return `<div class="wrap" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:26px;padding-top:52px;padding-bottom:38px;border-bottom:1px solid var(--line);margin-bottom:34px">
  ${FOOT_GROUPS.map(([title, links]) => `<div>
    <div style="font-family:var(--mono);font-size:10.5px;letter-spacing:.2em;text-transform:uppercase;color:var(--gold);margin-bottom:12px;font-weight:600">${title}</div>
    ${links.map(([label, p]) => `<a href="/${p}" style="display:block;color:var(--text-dim,#9BA79B);font-size:13.5px;padding:4.5px 0;text-decoration:none">${label}</a>`).join('')}
  </div>`).join('')}
</div>
<div class="wrap" style="padding-top:0;padding-bottom:26px">
  <p style="font-size:11.5px;line-height:1.75;color:rgba(155,167,155,.75);max-width:980px"><b style="color:#9BA79B">Disclaimer.</b> ${DISCLAIMER}</p>
</div>`;
}

// ---- shared layout for content pages ----
function page({ title, kicker, lead, body, lang = 'en', seoManaged = false }) {
  // Per-page meta description from the lead (tags stripped, ≤160 chars) so every content
  // page has its own search snippet + social description instead of none.
  const metaDesc = String(lead || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 160).replace(/"/g, '&quot;');
  // Pages that inject their own seoHead() (blog posts, blog index, city pages) set
  // seoManaged:true so we DON'T also emit description/og/twitter here — otherwise every
  // such page ships two competing <meta description> + og:title tags.
  const metaBlock = seoManaged ? '' : `<meta name="description" content="${metaDesc}">
<meta property="og:description" content="${metaDesc}">
<meta name="twitter:description" content="${metaDesc}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="KODA">
<meta property="og:title" content="${title.replace(/"/g, '&quot;')} — KODA">
<meta property="og:image" content="https://kodajnn.com/og-image.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="https://kodajnn.com/og-image.png">
`;
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title} — KODA</title>${ANALYTICS}
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icon.svg">
${metaBlock}<link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,100..900&family=IBM+Plex+Mono:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--ink:#081813;--ink2:#0C231C;--gold:#E8A11F;--paper:#F5EFDF;--text:#E9E4D5;--dim:#9BA79B;--line:rgba(233,228,213,.12);
--mono:'IBM Plex Mono',monospace;--disp:'Archivo','Helvetica Neue',system-ui,sans-serif}
*{margin:0;padding:0;box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{background:var(--ink);color:var(--text);font-family:var(--disp);line-height:1.65;font-size:16px;overflow-x:hidden}
/* fine film grain — the crafted, non-flat finish premium sites use */
body::after{content:"";position:fixed;inset:0;pointer-events:none;z-index:0;opacity:.04;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")}
.nav,.wrap,footer{position:relative;z-index:1}
img,svg,video,iframe{max-width:100%}
a{color:var(--gold);text-decoration:none;overflow-wrap:anywhere}
/* premium depth + motion on cards and buttons (site-wide) */
.card{box-shadow:0 1px 0 rgba(255,255,255,.02) inset, 0 12px 34px -18px rgba(0,0,0,.55);transition:transform .18s ease, border-color .18s ease, box-shadow .18s ease}
.card:hover{transform:translateY(-2px);border-color:var(--line-strong);box-shadow:0 1px 0 rgba(255,255,255,.03) inset, 0 22px 48px -20px rgba(0,0,0,.6)}
.nav .cta,.pbtn,.btn{transition:transform .16s ease, background .16s ease, border-color .16s ease, color .16s ease}
.nav .cta:hover,.pbtn:hover{transform:translateY(-1px)}
a:focus-visible,button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid var(--gold);outline-offset:2px;border-radius:6px}
/* crafted icon badges (replace emoji) */
.ic-h{display:flex;align-items:center;gap:13px;margin-bottom:4px}
.ic-h h3{margin:0}
.ic{width:42px;height:42px;flex-shrink:0;display:grid;place-items:center;border-radius:12px;background:linear-gradient(180deg,rgba(232,161,31,.15),rgba(232,161,31,.04));border:1px solid rgba(232,161,31,.24)}
.ic svg{width:22px;height:22px;stroke:var(--gold);fill:none;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.ico{width:1.05em;height:1.05em;vertical-align:-.16em;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;margin-right:.4em}
.nav{display:flex;align-items:center;gap:22px;padding:16px 28px;border-bottom:1px solid var(--line);background:rgba(8,24,19,.9);position:sticky;top:0;z-index:50;backdrop-filter:blur(10px)}
.logo{display:flex;align-items:center;gap:9px;font-weight:900;letter-spacing:.12em;color:var(--text)}
.logo i{width:24px;height:24px;border-radius:6px;background:var(--gold);display:grid;place-items:center;color:var(--ink);font-style:normal;font-family:var(--mono);font-weight:700;font-size:13px}
.navlinks{margin-left:auto;display:flex;align-items:center;gap:22px;flex-wrap:wrap}
.nav a.lnk{color:var(--dim);font-size:13px;font-weight:600}
.nav a.lnk:hover{color:var(--text)}
.nav .cta{border:1px solid var(--gold);border-radius:8px;padding:8px 16px;font-family:var(--mono);font-size:12.5px;color:var(--gold)}
.navtoggle{display:none}
.burger{display:none;margin-left:auto;cursor:pointer;font-size:20px;color:var(--text);border:1px solid var(--line);border-radius:8px;padding:4px 11px;user-select:none}
@media(max-width:820px){
  .burger{display:block}
  .navlinks{display:none;flex-basis:100%;flex-direction:column;align-items:flex-start;gap:14px;margin-top:14px}
  .navtoggle:checked ~ .navlinks{display:flex}
  .nav{flex-wrap:wrap}
  .nav .cta{margin-top:4px}
}
.wrap{max-width:880px;margin:0 auto;padding:64px 24px}
.kicker{font-family:var(--mono);font-size:12px;letter-spacing:.22em;text-transform:uppercase;color:var(--gold);margin-bottom:14px;font-weight:600}
h1{font-size:clamp(32px,4.5vw,50px);font-weight:900;line-height:1.05;letter-spacing:-.01em;margin-bottom:16px}
.lead{font-size:18px;color:var(--dim);margin-bottom:40px;max-width:640px}
h2{font-size:24px;font-weight:800;margin:42px 0 12px}
h3{font-size:17px;font-weight:800;margin:26px 0 8px}
p{margin-bottom:14px;color:#C9C4B2;font-size:15.5px}
ul,ol{margin:0 0 16px 22px;color:#C9C4B2;font-size:15.5px}li{margin-bottom:6px}
table{width:100%;border-collapse:collapse;font-size:14px;margin:16px 0}
th{font-family:var(--mono);font-size:10.5px;letter-spacing:.14em;text-transform:uppercase;color:var(--dim);text-align:left;padding:9px 10px;border-bottom:1px solid var(--line)}
td{padding:10px;border-bottom:1px solid var(--line);color:#C9C4B2;vertical-align:top}
code,pre{font-family:var(--mono);font-size:13px}
pre{background:var(--ink2);border:1px solid var(--line);border-radius:10px;padding:16px 18px;overflow-x:auto;margin:14px 0;line-height:1.7;color:#B9CFC1}
.card{background:var(--ink2);border:1px solid var(--line);border-radius:12px;padding:22px;margin:14px 0}
.badge{display:inline-block;font-family:var(--mono);font-size:10px;font-weight:700;letter-spacing:.08em;padding:3px 9px;border-radius:99px;background:rgba(232,161,31,.13);color:var(--gold);text-transform:uppercase;margin-left:6px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}@media(max-width:700px){.grid{grid-template-columns:1fr}}
/* fit every screen: notch-safe insets + wide tables scroll instead of stretching the page */
.nav{padding-left:max(28px,env(safe-area-inset-left));padding-right:max(28px,env(safe-area-inset-right));padding-top:max(16px,env(safe-area-inset-top))}
.wrap{padding-left:max(24px,env(safe-area-inset-left));padding-right:max(24px,env(safe-area-inset-right))}
@media(max-width:700px){table{display:block;overflow-x:auto;-webkit-overflow-scrolling:touch;max-width:100%;white-space:nowrap}}
footer{border-top:1px solid var(--line);padding:34px max(28px,env(safe-area-inset-right)) max(34px,calc(env(safe-area-inset-bottom) + 12px)) max(28px,env(safe-area-inset-left));font-family:var(--mono);font-size:11.5px;color:var(--dim);display:flex;gap:16px;flex-wrap:wrap}
footer a{color:var(--dim)}
.ok{color:#23B884}.warn{color:var(--gold)}
</style></head><body>
<nav class="nav">
  <a class="logo" href="/"><i>✓</i>KODA</a>
  <input type="checkbox" id="navtoggle" class="navtoggle">
  <label for="navtoggle" class="burger" aria-label="Menu">☰</label>
  <div class="navlinks">
    <a class="lnk" href="/how-it-works">How it works</a>
    <a class="lnk" href="/coverage">Coverage</a>
    <a class="lnk" href="/industries">Industries</a>
    <a class="lnk" href="/developers">Developers</a>
    <a class="lnk" href="/growth">Growth</a>
    <a class="lnk" href="/blog">Blog</a>
    <a class="lnk" href="/status">Status</a>
    <a class="cta" href="/app#signup">Get started →</a>
  </div>
</nav>
<div class="wrap">
  <div class="kicker">${kicker}</div>
  <h1>${title}</h1>
  <p class="lead">${lead}</p>
  ${body}
</div>
<footer style="display:block;padding:0 28px 34px">
  <div style="max-width:880px;margin:0 auto;display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:26px;padding:44px 0 32px;border-bottom:1px solid var(--line);margin-bottom:26px">
  ${FOOT_GROUPS.map(([t, links]) => `<div>
    <div style="font-size:10.5px;letter-spacing:.2em;text-transform:uppercase;color:var(--gold);margin-bottom:12px;font-weight:600">${t}</div>
    ${links.map(([label, p]) => `<a href="/${p}" style="display:block;color:var(--dim);font-size:13.5px;padding:4.5px 0">${label}</a>`).join('')}
  </div>`).join('')}
  </div>
  <p style="max-width:880px;margin:0 auto 22px;font-size:11px;line-height:1.75;color:rgba(155,167,155,.75);font-family:var(--disp)"><b style="color:var(--dim)">Disclaimer.</b> ${DISCLAIMER}</p>
  <div style="max-width:880px;margin:0 auto 14px;display:flex;gap:18px;flex-wrap:wrap;font-size:12.5px">
    <a href="tel:+243828139153" style="color:var(--dim)">${ico('phone')}+243 828 139 153</a>
    <a href="https://wa.me/243828139153" target="_blank" rel="noopener" style="color:var(--dim)">WhatsApp</a>
    <a href="mailto:koda@kodajnn.com" style="color:var(--dim)">koda@kodajnn.com</a>
    <span style="color:var(--dim)">Kinshasa, DR Congo</span>
  </div>
  <div style="max-width:880px;margin:0 auto;display:flex;gap:16px;flex-wrap:wrap">
    <span>© 2026 Groupe Nseya Digital / JNN Global Ltd.</span>
    <span style="margin-left:auto;color:var(--gold)">le code confirme le cash.</span>
  </div>
</footer>
</body></html>`;
}

const pages = {
  'rails': page({
    title: 'Sell KODA in your area. Keep up to 25%.',
    kicker: 'Partner programme · Distributors & Resellers',
    lead: 'Merchants everywhere need KODA to get paid safely — verification credit (ACU) and monthly plans. Buy at wholesale, sell both to the shops around you, and keep the margin. Prepaid, no inventory risk, and you\'re paid the moment they pay you.',
    body: `
<div class="card" style="border-color:var(--gold);background:linear-gradient(180deg,rgba(232,161,31,.08),transparent)">
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px">
    <div>
      <div style="font-family:var(--mono);font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--gold);font-weight:600;margin-bottom:6px">Reseller</div>
      <div style="font-size:34px;font-weight:900;line-height:1;color:var(--text)">+25%</div>
      <p style="margin:8px 0 0;font-size:13.5px">Every <b style="color:var(--text)">$100</b> of voucher inventory (at 80% wholesale) resells for <b style="color:var(--text)">$125</b> — you keep <b style="color:var(--text)">$25</b>. Sell PINs from a kiosk, by SMS, or printed. No device needed.</p>
    </div>
    <div>
      <div style="font-family:var(--mono);font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--gold);font-weight:600;margin-bottom:6px">Distributor</div>
      <div style="font-size:34px;font-weight:900;line-height:1;color:var(--text)">+17.6%</div>
      <p style="margin:8px 0 0;font-size:13.5px">Every <b style="color:var(--text)">$100</b> of float (at 85% wholesale) resells for <b style="color:var(--text)">$117.65</b> — you keep <b style="color:var(--text)">$17.65</b>. Sell face-to-face; the sale settles the instant the customer pays you.</p>
    </div>
  </div>
  <p style="margin:16px 0 0;font-size:13px;color:var(--dim)">Sell <b style="color:var(--text)">ACU credit</b> or <b style="color:var(--text)">monthly plans</b> — buy inventory at wholesale (80% reseller · 85% distributor), resell at the list price and keep the <b style="color:var(--text)">15–20% spread</b>. Scale it: a reseller moving <b style="color:var(--text)">$1,000</b> a week keeps <b style="color:var(--text)">$200</b>. (Merchants who can pay KODA directly get the lower direct price; the agent list price is the convenience premium for cash.)</p>
  <div style="margin-top:16px"><a class="cta" href="#apply" style="display:inline-block">Become a partner →</a></div>
</div>

<div class="card" style="border-color:rgba(232,161,31,.4)">
  <div class="ic-h" style="margin-top:0">${icon('shield')}<h3 style="margin:0">Zero risk — you can't lose money you didn't spend</h3></div>
  <p style="margin-bottom:0"><b style="color:var(--text)">KODA never holds or moves the cash — and you never front more than you sell.</b> Your inventory is prepaid credit that only converts when a real merchant buys it. A distributor can never settle more than the float they paid for; a voucher can never be worth more than it was signed for. No stock to spoil, no chargebacks, no telco contract.</p>
</div>

<h2>Distributor (KD) <span class="badge">Rail 4b · pay an agent</span></h2>
<p>A trusted field agent or shop holds <b style="color:var(--text)">prepaid float</b> and resells <b style="color:var(--text)">ACU credit or a monthly plan</b> to merchants nearby. The merchant pays the agent by mobile money; the agent's phone confirms it; the credit or subscription lands automatically.</p>
<div class="card">
  <h3 style="margin-top:0">How you get started</h3>
  <ol>
    <li><b style="color:var(--text)">Apply below</b> — we set you up as a distributor in your area.</li>
    <li><b style="color:var(--text)">Install <a href="/sentinel">Sentinel</a></b> on the phone that receives payments — it confirms each sale for you automatically.</li>
    <li><b style="color:var(--text)">Buy your first float</b> at wholesale (85% of retail). You're live the same day.</li>
  </ol>
  <h3>How a sale works</h3>
  <ol>
    <li>A merchant asks to buy ACU credit or a monthly plan from you.</li>
    <li>They <b style="color:var(--text)">pay you directly</b> by mobile money — the cash is yours.</li>
    <li>Your Sentinel confirms the payment → the merchant is credited (or their plan activates) <b style="color:var(--text)">instantly</b>, and your margin is yours to keep.</li>
  </ol>
</div>

<h2>Reseller &amp; vouchers <span class="badge">Rail 4a · redeem a PIN</span></h2>
<p>A legal reseller prepurchases inventory and issues <b style="color:var(--text)">voucher batches</b> — signed, single-use PINs, like airtime scratch cards. A merchant types the PIN and gets <b style="color:var(--text)">ACU credit — or a 30-day subscription</b>. No device needed to redeem.</p>
<div class="card">
  <h3 style="margin-top:0">How you get started</h3>
  <ol>
    <li><b style="color:var(--text)">Apply below</b> — we set you up with a self-service Reseller console. No device needed.</li>
    <li><b style="color:var(--text)">Buy inventory</b> at wholesale (80% of retail) — a prepaid balance you draw from as you sell.</li>
    <li><b style="color:var(--text)">Issue voucher PINs</b> and sell them — from a kiosk, by SMS, or printed. Each PIN is single-use and can't be copied.</li>
  </ol>
  <h3>How a sale works</h3>
  <ol>
    <li>You hand a merchant a PIN when they pay you — the cash is yours.</li>
    <li>They enter it in the KODA app (Billing → Redeem voucher).</li>
    <li>They <b style="color:var(--text)">instantly</b> get ACU credit or a 30-day plan, and your margin is yours to keep. A PIN works exactly once.</li>
  </ol>
</div>

<h2>Your pricing</h2>
<p>You buy verification credit (ACU) below the price merchants pay, and keep the difference on every sale.</p>
<table>
  <tr><th>&nbsp;</th><th>You pay / ACU</th><th>You keep per $100 sold</th></tr>
  <tr><td>Distributor wholesale</td><td class="mono">$0.0531</td><td class="ok">$15.00</td></tr>
  <tr><td>Reseller wholesale</td><td class="mono">$0.0500</td><td class="ok">$20.00</td></tr>
  <tr><td>Retail — what merchants pay you</td><td class="mono">$0.0625</td><td>—</td></tr>
</table>
<p style="font-size:13px;color:var(--dim)">Resell at KODA's retail price, or set your own street price and keep even more. Prices are per ACU; a typical payment verification is 1 ACU.</p>

<h2>Which rail, when</h2>
<table>
  <tr><th>&nbsp;</th><th>Distributor (KD)</th><th>Reseller / voucher</th></tr>
  <tr><td><b style="color:var(--text)">Best for</b></td><td>In-person agents in a market or street.</td><td>Retail &amp; kiosk distribution — printed or SMS PINs.</td></tr>
  <tr><td><b style="color:var(--text)">Merchant pays</b></td><td>The agent, by mobile money.</td><td>Whoever sold them the PIN — off-platform.</td></tr>
  <tr><td><b style="color:var(--text)">Needs a device</b></td><td>Yes — the KD's Sentinel confirms.</td><td>No — redemption is just the PIN.</td></tr>
  <tr><td><b style="color:var(--text)">Settles</b></td><td>Live &amp; automatic on SMS confirmation.</td><td>Instantly when the PIN is entered.</td></tr>
  <tr><td><b style="color:var(--text)">Inventory unit</b></td><td>Prepaid float (a running balance).</td><td>Signed vouchers (discrete PINs).</td></tr>
  <tr><td><b style="color:var(--text)">Kill switch</b></td><td>Freeze the KD.</td><td>Void the batch / suspend the reseller.</td></tr>
</table>

<style>
.applyf label{display:grid;gap:5px;font-size:12px;color:var(--dim);font-family:var(--mono);letter-spacing:.02em}
.applyf input,.applyf select,.applyf textarea{background:var(--ink2);border:1px solid var(--line);border-radius:8px;color:var(--text);padding:11px 12px;font-size:14px;font-family:var(--disp);width:100%;box-sizing:border-box}
.applyf input:focus,.applyf select:focus,.applyf textarea:focus{outline:2px solid var(--gold);outline-offset:1px;border-color:var(--gold)}
.applyf .submit{background:var(--gold);color:var(--ink);border:none;border-radius:9px;padding:12px 22px;font-weight:800;font-size:14px;cursor:pointer;font-family:var(--disp)}
.applyf .submit:disabled{opacity:.6;cursor:default}
.applyf .hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
@media(max-width:560px){.applyf .row2{grid-template-columns:1fr!important}}
</style>
<div class="card" id="apply" style="margin-top:24px;border-color:var(--gold);scroll-margin-top:84px">
  <h3 style="margin-top:0;font-size:22px">Apply to become a partner</h3>
  <p style="max-width:58ch">Tell us where you are and how you'd like to sell. We'll reach out to set you up — most partners are live the same day their first wholesale payment clears.</p>
  <form class="applyf" id="papply" style="display:grid;gap:14px;max-width:600px;margin-top:6px">
    <input class="hp" type="text" name="company" tabindex="-1" autocomplete="off" aria-hidden="true">
    <div class="row2" style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
      <label>Your name*<input name="name" required maxlength="120" placeholder="e.g. Amina Kabeya"></label>
      <label>Phone / WhatsApp / email*<input name="contact" required maxlength="160" placeholder="+243 …"></label>
      <label>City<input name="city" maxlength="80" placeholder="Kinshasa"></label>
      <label>Country<input name="country" maxlength="2" placeholder="CD"></label>
    </div>
    <label>How do you want to sell?
      <select name="kind">
        <option value="either">Either — recommend what fits me</option>
        <option value="distributor">Distributor — sell in person (needs a phone)</option>
        <option value="reseller">Reseller — sell voucher PINs (no device)</option>
      </select>
    </label>
    <label>Anything else? <span style="opacity:.7">(optional)</span>
      <textarea name="message" rows="3" maxlength="2000" placeholder="Where you'd sell, how many merchants near you, etc."></textarea>
    </label>
    <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
      <button class="submit" type="submit" id="papply-btn">Submit application</button>
      <span id="papply-msg" role="status" aria-live="polite" style="font-size:13.5px"></span>
      <a class="lnk" href="/app#signup" style="margin-left:auto">Already a merchant? Open the app</a>
    </div>
  </form>
</div>
<script>
function kodaPartnerApply(e){
  e.preventDefault();
  var f=e.target,btn=document.getElementById('papply-btn'),msg=document.getElementById('papply-msg');
  var body={};new FormData(f).forEach(function(v,k){body[k]=v;});
  btn.disabled=true;msg.style.color='var(--dim)';msg.textContent='Sending…';
  fetch('/v1/partner/apply',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
    .then(function(r){return r.json().then(function(d){return {ok:r.ok,d:d};});})
    .then(function(x){
      if(x.ok){f.reset();msg.style.color='#23B884';msg.textContent='✓ Thanks — your application is in. We\\'ll be in touch shortly.';btn.textContent='Submitted ✓';}
      else{btn.disabled=false;msg.style.color='#e2685a';msg.textContent='✗ '+((x.d&&x.d.error&&x.d.error.message)||'Please check your details and try again.');}
    })
    .catch(function(){btn.disabled=false;msg.style.color='#e2685a';msg.textContent='✗ Network error — please try again.';});
  return false;
}
document.getElementById('papply').addEventListener('submit', kodaPartnerApply);
</script>
`,
  }),
  'pricing': page({
    title: 'Free until your merchant actually gets paid.', kicker: 'Pricing',
    lead: 'One ladder, all five doors. Every plan includes a monthly verification quota at no per-use cost — the same whether a human clicked Verify or a webhook fired. Failed matches, rejections, expired intents: free.',
    body: `
<style>
/* Matches the homepage (#pricing) card design so both surfaces look identical. */
.plans{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;align-items:stretch;margin:8px 0 22px}
@media(max-width:1080px){.plans{grid-template-columns:repeat(3,1fr)}}
@media(max-width:700px){.plans{grid-template-columns:1fr}}
.plan{border:1px solid var(--line);border-radius:14px;padding:26px 20px;display:flex;flex-direction:column;background:var(--ink2)}
.plan.hot{border-color:var(--gold);background:linear-gradient(180deg,rgba(232,161,31,.09),var(--ink2) 45%);position:relative}
.plan.hot::before{content:"MOST CHOSEN";position:absolute;top:-11px;left:50%;transform:translateX(-50%);font-family:var(--mono);font-size:9.5px;letter-spacing:.22em;background:var(--gold);color:var(--ink);padding:4px 11px;border-radius:99px;font-weight:700;white-space:nowrap}
.plan h3{font-size:16px;font-weight:800;letter-spacing:.02em;margin:0}
.plan .pr{font-size:30px;font-weight:900;margin:10px 0 2px}
.plan .pr small{font-size:13px;color:var(--dim);font-weight:600}
.plan .per{font-family:var(--mono);font-size:11px;color:var(--dim);margin-bottom:16px;letter-spacing:.04em}
.plan ul{list-style:none;font-size:12.8px;color:var(--dim);flex:1;padding:0;margin:0}
.plan li{padding:6.5px 0 6.5px 18px;position:relative;border-top:1px dashed var(--line)}
.plan li::before{content:"✓";position:absolute;left:0;color:#23B884;font-family:var(--mono);font-size:11px}
.plan .pbtn{margin-top:18px;text-align:center;font-family:var(--mono);font-size:12.5px;font-weight:600;border:1px solid var(--line);border-radius:8px;padding:11px;transition:.15s;display:block}
.plan .pbtn:hover{border-color:var(--gold);color:var(--gold)}
.plan.hot .pbtn{background:var(--gold);color:var(--ink);border-color:var(--gold)}
.plan.hot .pbtn:hover{background:#F5B93E}
.moral{margin:6px 0 22px;text-align:center;font-size:19px;font-weight:800}
.moral em{color:var(--gold);font-style:normal}
.moral small{display:block;font-family:var(--mono);font-weight:500;font-size:12.5px;color:var(--dim);margin-top:8px;letter-spacing:.06em}
</style>
<div class="plans">
  <div class="plan"><h3>Marché</h3><div class="pr">$0</div><div class="per">forever · manual door only</div>
    <ul><li>10 verifications/mo</li><li>Verify Console + Live Feed (Door 1)</li><li>1 Sentinel device · replay protection</li><li>Daily digest</li><li>Chat, API, USSD &amp; SMS: paid plans</li></ul>
    <a class="pbtn" href="/app#signup?plan=marche">Start free</a></div>
  <div class="plan"><h3>Boutique</h3><div class="pr">$5<small>/mo</small></div><div class="per">85 verifs · $0.0588/verif</div>
    <ul><li>Manual + Chat + API</li><li>2 devices · 3 team seats</li><li>Customer receipts</li><li>Web widget + webhooks</li><li>Reconciliation</li></ul>
    <a class="pbtn" href="/app#signup?plan=boutique">Choose Boutique</a></div>
  <div class="plan hot"><h3>Commerce</h3><div class="pr">$20<small>/mo</small></div><div class="per">360 verifs · $0.0556/verif</div>
    <ul><li>Everything in Boutique</li><li>5 devices · 10 seats</li><li>Vision + screenshot forensics</li><li>Dispute assistant</li><li>Priority parsing · WhatsApp SLA</li></ul>
    <a class="pbtn" href="/app#signup?plan=commerce">Choose Commerce</a></div>
  <div class="plan"><h3>Plateforme</h3><div class="pr">$100<small>/mo</small></div><div class="per">1,900 verifs · $0.0526/verif</div>
    <ul><li>Everything in Commerce</li><li>Unlimited devices</li><li>Highest throughput (100 req/s)</li><li>SLA-backed response times</li></ul>
    <a class="pbtn" href="/app#signup?plan=plateforme">Choose Plateforme</a></div>
  <div class="plan"><h3>Scale</h3><div class="pr">$400<small>/mo</small></div><div class="per">8,000 verifs · $0.05/verif</div>
    <ul><li>Everything in Plateforme</li><li>Sub-merchant API + scoped keys</li><li>Trust-score API</li><li>Re-billing endpoints</li><li>Distributor / reseller access</li></ul>
    <a class="pbtn" href="/app#signup?plan=scale">Choose Scale</a></div>
  <div class="plan"><h3>Enterprise / Gov</h3><div class="pr">Custom</div><div class="per">committed volume</div>
    <ul><li>In-country residency (dedicated deployment)</li><li>Dedicated corridor models</li><li>White-label (+20%)</li><li>Targeted 99.9% SLA, credited if missed</li><li>Annual contract</li></ul>
    <a class="pbtn" href="/contact">Talk to us</a></div>
</div>
<div class="moral">"Pay only when your merchant gets paid." <em>— the moral centre of the pricing.</em>
  <small>Volume discount: $0.0588/verif (Boutique) down to $0.05 (Scale) — included and overage · prepaid top-ups verified by the engine itself</small></div>
<p><b>Pay-as-you-go:</b> prepaid ACU packs from <b>$62.50 → 1,000 ACU</b> ($312.50 → 5,000 · $1,250 → 20,000), topped up via mobile money and verified by KODA's own engine. ACU powers pay-as-you-go verification (for sellers with no plan) and AI features (screenshot reading, dispute assistant). Plans run <b>$0.0588/verif at Boutique down to $0.05 at Scale</b> (included and overage) — the bigger the plan, the lower the rate; pay-as-you-go without a plan is $0.0625, so a plan always saves.</p>
<p style="color:var(--dim);font-size:12.5px">Pay KODA directly by card or mobile money for the prices above. <b style="color:var(--text)">No card or bank?</b> A local KODA agent can set you up and activate any plan with cash — find one near you.</p>
<p style="color:var(--dim);font-size:13.5px">Prices in USD, billed monthly, and a paid plan activates the moment KODA confirms your mobile-money payment. Upgrade, downgrade or cancel anytime — no lock-in. Already have an account? Choose or change your plan in <a href="/app#pricing">the app → Plans &amp; pricing</a>.</p>`,
  }),
  'about': page({
    title: 'The SMS was always the API.', kicker: 'About KODA',
    lead: 'KODA turns the confirmation SMS every mobile money operator already sends merchants into structured payment truth — with no telco contract, anywhere on Earth.',
    body: `
<p>Every conventional mobile-money "integration" negotiates B2B API access with each operator: 6–18 months per telco, per country, contracts, and frequent flat rejection for SMEs. Which is why most mobile-money commerce worldwide still ends with <em>"send me a screenshot."</em></p>
<p>KODA doesn't integrate with operators. A 6&nbsp;MB app on the merchant's own phone (KODA Sentinel) reads what the operator already sends — reference, amount, sender, running balance — structures it, and turns it into verifiable truth delivered through five doors: a <b>Verify Console</b> for merchants who never write code, <b>WhatsApp</b> for sellers who live in the chat, a <b>3-endpoint API</b> for platforms, and <b>USSD</b> + <b>inbound SMS</b> for feature phones.</p>
<h2>What we are / are not</h2>
<div class="grid">
<div class="card"><h3 class="ok">KODA is</h3><ul><li>Payment Verification-as-a-Service</li><li>A truth layer between "customer says paid" and "merchant knows paid"</li><li>Operator-agnostic and border-agnostic by construction</li></ul></div>
<div class="card"><h3 class="warn">KODA is not</h3><ul><li>A wallet, aggregator, or payout rail</li><li>An escrow or settlement system</li><li>Dependent on any telco contract, anywhere</li></ul></div>
</div>
<p>KODA never touches, holds, routes, or settles funds — which keeps the verification layer outside EME/PSP licensing scope while BitriPay handles everything rail-side downstream.</p>
<h2>The company</h2>
<p>KODA is built by <b>Groupe Nseya Digital / JNN Global Ltd</b> within the BitriPay ecosystem, launched from Kinshasa with worldwide coverage waves — DRC → Africa core → South Asia → SE Asia & Pacific → MENA & Horn → LatAm. The registry already spans <b>${N} operators in ${NC} countries across ${NR} regions</b>. <a href="/coverage">See coverage →</a></p>`,
  }),

  'how-it-works': page({
    title: 'Eight steps. Under a minute.', kicker: 'How it works',
    lead: 'Your customer pays exactly the way they paid yesterday. The only thing that changes: you finally know — instantly, provably, in your language.',
    body: `
<pre>[1] A payment obligation exists (intent, chat order, or just your ledger)
[2] Customer pays the normal way — USSD (*144#, *1122#…) or operator app
[3] Operator fires the confirmation SMS to YOUR SIM
    → Sentinel captures, parses on-device, pushes a signed record (~2–4 s)
[4] The reference code travels to KODA
    → typed at checkout · dropped in WhatsApp · pasted in your Console
[5] KODA checks the code against the operator's own record — and refuses anything that doesn't line up
[6] The fraud engine scores the match. Clean → confirm · unsure → challenge · risky → reject
[7] The verdict lands where you live: webhook · ✅ in the chat · green card in the Console
[8] Elapsed: customer-side ~30–60 s. KODA's share: &lt; 10 s.</pre>
<h2>The fraud engine — built to be lied to</h2>
<p>KODA's truth is <b>merchant-side, operator-issued, device-attested</b> — it comes from the network's own confirmation, not from anything the buyer can type or edit. A code works <b>once and never again</b>, across every door. Forged, edited or replayed messages are caught and quarantined, and the merchant is alerted — the checks themselves stay under the hood.</p>
<h2>Every door your customer can reach</h2>
<p>The customer pays and confirms however they can — KODA meets them there:</p>
<ul>
<li><b>Smartphone checkout</b> — the hosted page auto-renders in the customer's own device language and shows only networks that actually resolve to you.</li>
<li><b>WhatsApp</b> — a code dropped in the chat is verified in-channel <em>(rolling out — KODA runs one shared WhatsApp Business number; availability by market)</em>.</li>
<li><b>USSD &amp; inbound SMS</b> — for feature phones and <b>low- or no-internet zones</b>, the customer confirms by dialling a code or texting it in — no app, no data, no smartphone on the buyer's side <em>(rolling out with partner aggregators; a telco shortcode is required)</em>.</li>
<li><b>Manual Verify Console</b> — you paste the code yourself; works entirely offline-of-the-customer.</li>
</ul>
<h2>Worldwide by construction</h2>
<p>Coverage is a <b>parsing template, not a contract</b>. KODA already knows <b>${N} operators across ${NC} countries and ${NR} world regions</b> — M-Pesa, Orange Money, MTN MoMo, Airtel, Wave, bKash, JazzCash, GCash and beyond. Because one brand shares one SMS grammar, <b>${NFAM} template families</b> unlock that whole map: pack a family once, and every country it operates in comes online together. Any operator that sends a merchant confirmation SMS can join the Community Template Program — send 5 sample SMS, get a live pack within days. <a href="/coverage">See full coverage →</a></p>
<h2>You only ever see what's real</h2>
<p>A network appears to your customer <em>only</em> when KODA supports it <b>and</b> you have an active, ownership-verified, healthy receiving account on it. KODA's <b>Network Intelligence layer</b> resolves every payment method down to exactly one account it can actually verify — no dead options, no "operator not available after you paid".</p>
<h2>What "verified" means — and what it doesn't</h2>
<p>We keep this honest so you can too:</p>
<div class="grid">
<div class="card"><h3 class="ok">${ico('check')}Verified means</h3><ul>
<li>The operator's <b>own confirmation SMS</b> for this payment reached your phone.</li>
<li>The customer's code <b>matches</b> it — amount, reference and window line up.</li>
<li>The code has <b>never been used before</b> (single-use forever).</li>
<li>It passed the <b>fraud checks</b>.</li>
</ul></div>
<div class="card"><h3 class="warn">${ico('alert')}Verified does not mean</h3><ul>
<li>A guarantee the payment <b>can never be reversed</b> by the operator — no one downstream of the operator can promise that.</li>
<li>That KODA moved or holds your money — <b>it never touches funds</b>; they go straight to your mobile-money account.</li>
<li>Proof of settlement. KODA confirms the operator <b>says</b> you were paid — instantly and fraud-checked — it doesn't replace the operator's rails.</li>
</ul></div>
</div>
<h2>How strongly it's confirmed — three honest tiers</h2>
<p>Not every “verified” is equal, and KODA refuses to pretend otherwise. Every receipt carries its <b>confirmation level</b> — a plain label for how the operator's SMS actually reached us — so you always know exactly how much a given receipt proves:</p>
<table>
<tr><th>Tier</th><th>Strength</th><th>How it's earned</th></tr>
<tr><td><b>Operator cross-confirmed</b></td><td class="ok">Strongest</td><td>The operator's own API independently agreed the transaction is real — a second, telco-side check layered on top of the SMS.</td></tr>
<tr><td><b>Device-anchored</b></td><td class="ok">Strong</td><td>The confirmation SMS was captured by the attested KODA&nbsp;Sentinel app on the merchant's own SIM and passed the balance-chain test — nothing the merchant can hand-edit.</td></tr>
<tr><td><b>Self-reported</b></td><td class="warn">Honest-light</td><td>The SMS was relayed device-less — pasted into the Console or forwarded over WhatsApp/SMS. Still matched, single-use-locked and fraud-checked, but the text is as the merchant provided it, so it never wears the device-anchored badge.</td></tr>
</table>
<p>The verdict, the money path and the fraud checks are identical across all three — this label is purely about <b>provenance</b>. A hand-typed message can never masquerade as a device-captured one; you see the difference on every receipt.</p>
<p>For large or unusual payments, use the <b>“needs review”</b> band before releasing goods — KODA makes you <em>first to know</em>; you choose the risk you take. <b>The code confirms the cash — it doesn't guarantee the cash can't be clawed back.</b></p>
<p><a href="/app#signup">Verify your first payment free →</a></p>`,
  }),

  'coverage': page({
    title: `${N} operators. ${NC} countries. One engine.`, kicker: 'Global coverage',
    lead: `KODA's reach is a parsing map, not a pile of telco contracts. The registry below is the single source of truth the platform actually resolves against — ${N} mobile-money operators across ${NC} countries and ${NR} world regions, including the low- and no-internet corridors most rails ignore.`,
    body: `
<div class="grid">
<div class="card"><h3>${N}</h3><p>Operators in the registry</p></div>
<div class="card"><h3>${NC}</h3><p>Countries across ${NR} world regions</p></div>
<div class="card"><h3>${ADDRESSABLE}</h3><p>SMS-verifiable operators (Tier A + B)</p></div>
<div class="card"><h3>${NFAM}</h3><p>Template families that unlock them all</p></div>
</div>
<h2>Why families, not countries, are the unit</h2>
<p>One brand almost always uses <b>one message format</b> across every market it runs in. M-Pesa's confirmation looks the same in Kenya, Tanzania, DRC and five other markets — so adding it once lights up all of them at once. That is why <b>${NFAM} families cover ${N} operators</b>: coverage compounds. The most valuable families first:</p>
<table>
<tr><th>Family</th><th>Tier</th><th>Countries it unlocks</th></tr>
${FAM.filter(f => f.tier !== 'C').slice(0, 12).map(f =>
  `<tr><td>${f.family.replace(/_/g, ' ')}</td><td>${f.tier}</td><td>${f.countries}</td></tr>`).join('\n')}
</table>
<h2>Coverage by region</h2>
<table>
<tr><th>Region</th><th>Operators known</th></tr>
${Object.entries(COV.byRegion).sort((a, b) => b[1] - a[1]).map(([r, n]) =>
  `<tr><td>${REGION_LABEL[r] || r}</td><td>${n}</td></tr>`).join('\n')}
</table>
<h2>How we classify an operator</h2>
<table>
<tr><th>Tier</th><th>What it means</th><th>KODA</th></tr>
<tr><td><b>A — SMS-native</b></td><td>Sends a merchant confirmation SMS with reference, amount and sender — fully verifiable, with our strongest fraud protection.</td><td class="ok">Verifiable · ${COV.byTier.A}</td></tr>
<tr><td><b>B — hybrid</b></td><td>SMS plus app/push; usually verifiable via the SMS the merchant SIM still receives, sometimes with a lighter trust band.</td><td class="warn">Verifiable · ${COV.byTier.B}</td></tr>
<tr><td><b>C — bank-rail / app-push</b></td><td>No merchant SMS at all (pure app or bank rail — e.g. UPI). Nothing for KODA to read.</td><td>Excluded · ${COV.byTier.C}</td></tr>
</table>
<p>The resolver <b>refuses</b> to connect a Tier-C network rather than pretend it can verify one — honesty is enforced in code, not in copy.</p>
<h2>LIVE vs. template-ready</h2>
<p>An operator KODA has a hand-tuned pack for is <b>LIVE</b> (${COV.packed} today and climbing). The rest are <b>template-ready</b>: a multilingual generic parser (FR · EN · PT · ID · MS) already structures their SMS at a lower trust band — verifications route through the challenge path until a precise pack is published. Nothing is silently claimed as fully supported when it isn't.</p>
<h2>Low- and no-internet zones</h2>
<p>Where smartphones and data are scarce, the customer never needs either. They pay by <b>USSD</b> and confirm by <b>dialling a code or sending an inbound SMS</b>; the merchant's KODA Sentinel SIM does the rest. The buyer side stays 100% feature-phone and offline-capable. <em>(These doors are rolling out with partner aggregators — a telco shortcode is required to switch them on in a market.)</em></p>
<h2>Add your operator</h2>
<p>Missing from the map? Send five sample confirmation SMS through the <b>Community Template Program</b> and we publish a live pack within days — no telco meeting, ever. <a href="/contact">Submit samples →</a></p>
<p><a href="/app#signup">Start verifying free →</a></p>`,
  }),

  'industries': page({
    title: 'Anywhere money meets a merchant.', kicker: 'Industries',
    lead: 'One engine, five doors — Manual, WhatsApp, API, USSD and inbound SMS — deployed across commerce, education, transport, health, agriculture, ticketing, field sales and government.',
    body: `
<div class="grid">
<div class="card"><div class="ic-h">${icon('food')}<h3>Restaurants & delivery</h3></div><p>Orders verified before the kitchen fires. No more "I sent a screenshot" at the counter.</p></div>
<div class="card"><div class="ic-h">${icon('retail')}<h3>Retail & Scan-to-pay</h3></div><p>In-store checkout confirmation without POS-telco integration — the counter sees "paid" the moment the operator SMS lands.</p></div>
<div class="card"><div class="ic-h">${icon('edu')}<h3>Schools & education</h3></div><p>School-fee invoices matched to payments automatically; course unlocks on verified payment.</p></div>
<div class="card"><div class="ic-h">${icon('ticket')}<h3>Events & ticketing</h3></div><p>QR tickets issued only on verified payment; replay-locked codes kill duplicate-ticket fraud.</p></div>
<div class="card"><div class="ic-h">${icon('platform')}<h3>Marketplaces & platforms</h3></div><p>Sub-merchant API, scoped keys, trust scores and re-billing — one platform deal onboards thousands of merchants at wholesale rates.</p></div>
<div class="card"><div class="ic-h">${icon('gov')}<h3>Utilities, MFIs & Gov</h3></div><p>Bulk reconciliation, in-country residency, dedicated corridor models and audit-grade decision traces for every verification.</p></div>
<div class="card"><div class="ic-h">${icon('transport')}<h3>Transport & mobility</h3></div><p>Fares confirmed before the ride — taxis, boda-boda, minibus and inter-city. USSD and inbound-SMS doors serve drivers and riders on feature phones.</p></div>
<div class="card"><div class="ic-h">${icon('health')}<h3>Health & pharmacies</h3></div><p>Consultation and prescription fees verified before dispensing; clean, disputable records for clinics, pharmacies and community health funds.</p></div>
<div class="card"><div class="ic-h">${icon('agri')}<h3>Agriculture & cooperatives</h3></div><p>Input sales, produce buying and member dues reconciled in the field — offline-capable over USSD where connectivity is thin.</p></div>
<div class="card"><div class="ic-h">${icon('lodging')}<h3>Hospitality & lodging</h3></div><p>Bookings and deposits verified before check-in; no more no-show screenshots for guesthouses, lodges and tour operators.</p></div>
<div class="card"><div class="ic-h">${icon('fuel')}<h3>Fuel, energy & PAYG</h3></div><p>Pump payments and pay-as-you-go solar / LPG / water top-ups confirmed instantly at the point of sale.</p></div>
<div class="card"><div class="ic-h">${icon('ngo')}<h3>NGOs & humanitarian</h3></div><p>Cash-transfer disbursements and donations reconciled with audit-grade traces for every payment — reporting donors can trust.</p></div>
<div class="card"><div class="ic-h">${icon('rent')}<h3>Rent & real estate</h3></div><p>Rent, deposits and agency fees matched to the right tenant automatically, across an entire portfolio.</p></div>
<div class="card"><div class="ic-h">${icon('services')}<h3>Services & trades</h3></div><p>Deposit-before-work for salons, repairs, tailors and freelancers — the code confirms the cash before the job starts.</p></div>
<div class="card"><div class="ic-h">${icon('airtime')}<h3>Airtime & digital resellers</h3></div><p>The distributor tree: prepaid ACU, airtime and game-credit resellers whose own incoming top-ups are verified by the same engine.</p></div>
</div>
<p style="margin-top:20px"><a href="/contact">Talk to us about your industry →</a></p>`,
  }),

  'developers': page({
    title: 'Three endpoints. One coffee.', kicker: 'Developers',
    lead: 'Connect your systems to KODA. Create intents, verify codes, receive signed webhooks — over a simple, key-authenticated REST API. Calls are metered against your plan; verifications draw down prepaid ACU.',
    body: `
<div class="grid">
<div class="card"><h3>1 · Get a key</h3><p>Sign in → <b>Developers → Create API key</b>. The secret is shown once.</p></div>
<div class="card"><h3>2 · Authenticate</h3><p>Send <code>Authorization: Bearer sk_…</code> (or <code>X-API-Key</code>) on every request.</p></div>
</div>
<div class="card"><h3>3 · Call the engine</h3><p>Hit the endpoints below. Watch usage and ACU in your dashboard.</p></div>
<h2>Base URL & authentication</h2>
<pre>Base URL   https://kodajnn.com/v1
Sandbox    https://kodajnn.com/v1
Auth       Authorization: Bearer sk_live_xxx    (or)  X-API-Key: sk_live_xxx

curl -H "Authorization: Bearer sk_test_..." https://kodajnn.com/v1/ping</pre>
<h2>Endpoints</h2>
<table>
<tr><th>Method</th><th>Path</th><th>Description</th></tr>
<tr><td>GET</td><td><code>/ping</code></td><td>Verify a key and see the merchant it unlocks.</td></tr>
<tr><td>POST</td><td><code>/intents</code></td><td>Create a payment intent (amount, currency, operators, expiry).</td></tr>
<tr><td>GET</td><td><code>/intents/{id}</code></td><td>Poll intent status.</td></tr>
<tr><td>POST</td><td><code>/intents/{id}/verify</code></td><td>Submit the customer's reference code or screenshot.</td></tr>
<tr><td>POST</td><td><code>/intents/{id}/cancel</code></td><td>Cancel an awaiting intent.</td></tr>
<tr><td>GET</td><td><code>/checkout/{id}?cs=</code></td><td>Customer-facing intent read, authorised by the intent's own <code>client_secret</code> — no API key. Powers the hosted page &amp; widget.</td></tr>
<tr><td>POST</td><td><code>/checkout/{id}/verify</code></td><td>The customer submits their SMS code; on success returns the <code>redirect</code> so the order moves forward automatically.</td></tr>
<tr><td>GET</td><td><code>/receipts</code></td><td>Filterable ledger of verified payments with audit traces.</td></tr>
<tr><td>POST</td><td><code>/sandbox/sms</code></td><td>Inject an operator-formatted SMS and watch KODA structure it.</td></tr>
<tr><td>GET</td><td><code>/billing/balance</code></td><td>Prepaid ACU balance. <em>(read:usage)</em></td></tr>
<tr><td>GET</td><td><code>/agents</code></td><td>List the AI agents you can run and their ACU cost. <em>(read:agents)</em></td></tr>
<tr><td>POST</td><td><code>/agents/{type}/run</code></td><td>Run a KODA agent — reconciliation report, trust lookup, dispute evidence, or screenshot extraction. Consumes prepaid ACU. <em>(run:agents)</em></td></tr>
<tr><td>GET</td><td><code>/usage</code></td><td>Your monthly quota, usage and ACU balance. <em>(read:usage)</em></td></tr>
</table>
<h2>Scopes</h2>
<table>
<tr><th>Scope</th><th>Grants</th></tr>
<tr><td><code>read:receipts</code></td><td>Read the verified-payments ledger</td></tr>
<tr><td><code>read:agents</code></td><td>List the AI agent catalogue</td></tr>
<tr><td><code>run:agents</code></td><td>Run AI agents (consumes ACU)</td></tr>
<tr><td><code>read:usage</code></td><td>Read API usage & ACU balance</td></tr>
<tr><td><code>write:intents</code></td><td>Create payment intents. <b>Publishable <code>pk_</code> keys get only this scope</b> — safe to ship in the browser: they can start a payment, never read your data.</td></tr>
<tr><td><code>*</code></td><td>Full account scope (sk_ keys). Restricted <code>rk_live_</code> keys default to read-only — e.g. a read-only reconciliation key for your accountant.</td></tr>
</table>
<h2>Drop-in checkout — pay by mobile money, automatically</h2>
<p>Add "Pay by mobile money" to any website or marketplace. The customer picks their operator, pays, pastes the SMS code they received into a KODA panel, and KODA verifies it — <b>then the order moves forward on its own</b>. Two integration paths:</p>
<h3>1 · Hosted checkout (recommended)</h3>
<p>Your server creates the intent with your <b>secret</b> key and gets back a <code>checkout_url</code> + <code>client_secret</code>. Send the customer to the URL, or open it in the widget overlay:</p>
<p><code>amount</code> is an integer in the currency's <b>minor unit</b> — the same convention as Stripe. <code>589</code> USD means <b>$5.89</b>. Zero-decimal currencies have no fractional part, so the amount is the whole number: <code>25000</code> CDF is 25 000 FC. KODA shows the customer the natural amount and matches it against the operator SMS.</p>
<pre>// your server (secret key) — never exposes anything to the browser
POST /v1/intents  { "amount": 25000, "currency": "CDF",   // 25 000 FC
  "operators": ["orange_cd","mpesa_cd"],
  "metadata": { "order_id": "CMD-1042" },
  "success_url": "https://shop.example.com/order/success" }
→ { "intent_id": "int_…", "client_secret": "cs_…",
    "checkout_url": "https://kodajnn.com/pay/int_…?cs=cs_…" }
// USD example: { "amount": 589, "currency": "USD" }  → the customer pays $5.89</pre>
<pre>&lt;script src="https://kodajnn.com/js/koda.js"&gt;&lt;/script&gt;
&lt;script&gt;
  Koda.checkout({
    checkoutUrl: '&lt;checkout_url from your server&gt;',
    onVerified: function (r) { window.location = '/order/success'; }
  });
&lt;/script&gt;</pre>
<h3>2 · Publishable key (front-end only)</h3>
<p>No backend call needed — a <code>pk_</code> key can only create intents, so it is safe in the page. The widget creates the intent and opens the overlay for you:</p>
<pre>&lt;script src="https://kodajnn.com/js/koda.js"&gt;&lt;/script&gt;
&lt;button
  data-koda-key="pk_live_…"
  data-koda-amount="25000"
  data-koda-currency="CDF"
  data-koda-operators="orange_cd,mpesa_cd"
  data-koda-order="CMD-1042"
  data-koda-success-url="https://shop.example.com/order/success"&gt;
  Payer par mobile money
&lt;/button&gt;</pre>
<pre>// or call it directly
Koda.pay({ key: 'pk_live_…', amount: 25000, currency: 'CDF',
  operators: ['orange_cd','mpesa_cd'], orderId: 'CMD-1042',
  successUrl: 'https://shop.example.com/order/success',
  onVerified: function (r) { /* r.receipt_id, r.amount — advance the order */ } });</pre>
<p>Behind the scenes the money path is unchanged: the code is matched against the Sentinel SIM ledger, scored by the fraud engine, checked for replay, and a signed <code>payment.verified</code> webhook fires to your server — the browser hand-off is a convenience on top, never the source of truth.</p>
<h2>Limits & pricing</h2>
<ul>
<li>Your plan includes a <b>monthly verification quota at no per-use cost</b>; failed matches, rejections and expired intents are always free. <b>Prepaid ACU</b> is drawn only by AI features (Vision, agents, disputes) and by verifications beyond your quota (overage).</li>
<li>Per-key rate limits (Free 2 rps · Boutique 10 · Commerce 25 · Plateforme 100 · Scale 250); exceed and you get HTTP 429 with <code>Retry-After</code>.</li>
<li>Agent runs (<code>run:agents</code>) consume prepaid ACU at the agent's published rate; an empty balance returns HTTP 402 — after a 72 h merchant-protective grace buffer.</li>
<li>Keys are environment-scoped (test/live), scope-restricted where you want them, and revocable instantly.</li>
</ul>
<h2>Sandbox magic references</h2>
<pre>TEST-OK-25000   → instant payment.verified
TEST-LATE-90    → verifies after 90 s (payment.verified.late)
TEST-REPLAY     → code_already_used
TEST-SUFFIX     → msisdn_suffix_mismatch → challenge flow</pre>
<p>Human-readable <a href="/api-reference"><b>API reference →</b></a> · machine-readable contract: <a href="/v1/openapi.json"><code>/v1/openapi.json</code></a> (import into Postman or generate an SDK). North-star: <b>first verified payment &lt; 10 minutes from signup.</b></p>
<h2>Use it from any stack</h2>
<p>Door 3 is plain HTTPS — it works in <b>any</b> website or app. Ready-made drop-ins and snippets:</p>
<ul>
<li><b>WooCommerce / WordPress</b> — <a href="/koda-woocommerce.zip"><b>download the KODA Payments plugin</b></a>, upload it in <em>Plugins → Add New → Upload</em>, then <b>Connect with KODA</b> in one click (no code, no secrets to paste). Dokan / WCFM multivendor supported.</li>
<li><b>Flutter / Dart</b> — POST <code>/v1/intents</code> then open the <code>checkout_url</code> in a WebView.</li>
<li><b>Native Android / iOS</b> — same REST call from your backend; open <code>checkout_url</code> in a Custom Tab / SFSafariViewController.</li>
<li><b>Node / PHP / Python / Laravel</b> — one POST to create the intent, verify the signed webhook (<code>x-koda-signature</code> = HMAC-SHA256 of the raw body).</li>
</ul>
<p><a href="/app#signup">Create your sandbox account →</a></p>`,
  }),

  'api-reference': page({
    title: 'API Reference', kicker: 'Developers',
    lead: 'Every KODA endpoint, rendered live from the OpenAPI contract. Door 3 (API mode) — create intents, submit codes, receive HMAC-signed webhooks. Works from any website or app: WooCommerce, Flutter, native, Node, PHP.',
    body: `
<p>This page renders the <b>live</b> spec from <a href="/v1/openapi.json"><code>/v1/openapi.json</code></a> — the same contract your SDK generators and Postman consume, here made human-readable. <a href="/v1/openapi.json">Open the raw JSON →</a></p>
<div class="card"><h3>WooCommerce store? One-click plugin</h3>
<p>No code — <a href="/koda-woocommerce.zip"><b>Download the WooCommerce plugin →</b></a> then in WordPress: <em>Plugins → Add New → Upload Plugin</em> and activate. In <em>WooCommerce → Settings → Payments → KODA</em>, click <b>Connect with KODA</b> — a scoped, revocable key and webhook are provisioned automatically (no secrets to paste). Prefer manual? You can still enter your API key + webhook secret by hand. Works with multivendor stores (Dokan / WCFM).</p></div>
<div class="card"><h3>Base URL &amp; authentication</h3>
<pre>Base   https://kodajnn.com/v1
Auth   Authorization: Bearer sk_live_xxx      (or)  X-API-Key: sk_live_xxx
Test   use an sk_test_ key — same host, sandbox behaviour
Keys   KODA dashboard → Developers → Create key</pre></div>
<div id="apiref"><p style="color:var(--dim)">Loading the live API spec…</p></div>
<h2>Webhooks — verify the signature</h2>
<p>KODA POSTs a JSON body with header <code>x-koda-signature</code> = <code>HMAC-SHA256(raw_body, your_webhook_secret)</code> (hex). Always verify before acting. On <code>payment.verified</code>, fulfil the order in <code>metadata.order_id</code>.</p>
<pre>// Node
const sig = req.headers['x-koda-signature'];
const expected = crypto.createHmac('sha256', SECRET).update(rawBody).digest('hex');
if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return res.sendStatus(401);</pre>
<pre># PHP
$expected = hash_hmac('sha256', $raw, $secret);
if (!hash_equals($expected, $_SERVER['HTTP_X_KODA_SIGNATURE'])) http_response_code(401);</pre>
<h2>Flutter / Dart — create an intent, open checkout</h2>
<pre>final res = await http.post(
  Uri.parse('https://kodajnn.com/v1/intents'),
  headers: {'Authorization': 'Bearer \$apiKey', 'Content-Type': 'application/json'},
  body: jsonEncode({'amount': 25000, 'currency': 'CDF',
    'operators': ['orange_cd','mpesa_cd'],
    'metadata': {'order_id': 'CMD-1042'}}),
);
final url = jsonDecode(res.body)['checkout_url'];   // open in a WebView</pre>
<style>
.mrow{display:flex;gap:12px;align-items:flex-start;padding:11px 12px;border:1px solid var(--line);border-radius:9px;margin:8px 0;background:var(--ink2)}
.m{font-family:var(--mono);font-size:10.5px;font-weight:700;letter-spacing:.06em;padding:4px 9px;border-radius:6px;min-width:52px;text-align:center}
.m.get{background:rgba(35,184,132,.15);color:#23B884}
.m.post{background:rgba(232,161,31,.16);color:var(--gold)}
.m.del{background:rgba(220,80,60,.16);color:#e8705f}
.mp{font-family:var(--mono);font-size:13.5px;color:var(--text);word-break:break-all}
.ms{font-size:13px;color:var(--dim);margin-top:3px}
.scope{font-family:var(--mono);font-size:9.5px;color:var(--gold);border:1px solid rgba(232,161,31,.3);border-radius:99px;padding:2px 7px;margin-left:6px;white-space:nowrap}
.grp{font-family:var(--mono);font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--gold);margin:26px 0 4px}
</style>
<script>
(function(){
  var el=document.getElementById('apiref');
  fetch('/v1/openapi.json').then(function(r){return r.json();}).then(function(spec){
    var paths=spec.paths||{}, groups={}, order=[];
    Object.keys(paths).forEach(function(p){
      var seg=(p.split('/')[1]||'general');
      if(!groups[seg]){groups[seg]=[];order.push(seg);}
      groups[seg].push(p);
    });
    var html='';
    order.forEach(function(g){
      html+='<div class="grp">'+g+'</div>';
      groups[g].forEach(function(p){
        var ops=paths[p];
        Object.keys(ops).forEach(function(method){
          var o=ops[method]||{};
          var cls=method==='get'?'get':(method==='delete'?'del':'post');
          var scope=o['x-scope']?'<span class="scope">'+o['x-scope']+'</span>':'';
          html+='<div class="mrow"><div class="m '+cls+'">'+method.toUpperCase()+'</div>'+
                '<div><div class="mp">'+p+scope+'</div><div class="ms">'+((o.summary||'').replace(/</g,'&lt;'))+'</div></div></div>';
        });
      });
    });
    el.innerHTML=html||'<p>No endpoints found.</p>';
  }).catch(function(){
    el.innerHTML='<p class="warn">Could not load the live spec here. View it directly at <a href="/v1/openapi.json">/v1/openapi.json</a>.</p>';
  });
})();
</script>`,
  }),

  'sentinel': page({
    title: 'Get KODA Sentinel', kicker: 'Sentinel app',
    lead: 'Sentinel is the free Android app that turns a merchant\'s SIM phone into a verification endpoint. It reads the mobile-money payment confirmation and forwards it to KODA — so every payment on that SIM is verified automatically. It comes in two builds; pick the one that fits.',
    body: `
<div class="card"><h3>Choose your build — both are free, both verify the same way</h3>
<p style="font-size:13.5px;color:var(--dim);margin:0 0 14px">They differ only in <b>how the phone reads the payment</b> and <b>how easily they install</b>. You can even run one on some phones and the other on others.</p>
<div class="grid">
  <div style="border:1px solid var(--gold);border-radius:12px;padding:18px;display:flex;flex-direction:column">
    <span class="badge" style="align-self:flex-start;margin:0 0 8px">Recommended · most secure</span>
    <div class="ic-h" style="margin-bottom:8px">${icon('chat')}<h3 style="margin:0">SMS build</h3></div>
    <ul style="margin:0 0 14px 18px">
      <li><b>Most reliable &amp; hardest to fake</b> — reads the real operator SMS, telephony-gated, with our strongest fraud protection.</li>
      <li>Recovers payments missed during a reboot; works even if notifications are off.</li>
      <li><b>Needs the Play Protect step</b> below (one minute, once).</li>
      <li>Use for all real merchants and high-value tills.</li>
    </ul>
    <a class="btn btn-gold" style="margin-top:auto" href="https://github.com/jnnseya-cpu/KODA/releases/download/sentinel-latest/koda-sentinel.apk">${ico('download')}Download SMS build</a>
  </div>
  <div style="border:1px solid var(--line);border-radius:12px;padding:18px;display:flex;flex-direction:column">
    <span class="badge" style="align-self:flex-start;margin:0 0 8px;background:rgba(155,167,155,.14);color:var(--dim)">Easy install · fallback</span>
    <div class="ic-h" style="margin-bottom:8px">${icon('bell')}<h3 style="margin:0">Notification build</h3></div>
    <ul style="margin:0 0 14px 18px">
      <li><b>Installs easily</b> — no SMS permission, so Play Protect rarely blocks it.</li>
      <li>Reads the operator <b>payment notification</b> (hardened: only the phone’s real SMS app / operator apps are trusted).</li>
      <li>Going to the <b>Google Play Store</b> (auto-updates) — coming soon.</li>
      <li>Use when the SMS build won’t install, or for quick pilots. Keep operator notifications on.</li>
    </ul>
    <a class="btn btn-ghost" style="margin-top:auto" href="https://github.com/jnnseya-cpu/KODA/releases/download/sentinel-latest/koda-sentinel-notify.apk">${ico('download')}Download notification build</a>
  </div>
</div>
<p style="font-size:12.5px;color:var(--dim);margin-top:12px">Recommendation: install the <b>SMS build</b> — it’s the most secure and reliable. Only fall back to the notification build if the SMS build won’t install on a given phone. The steps below work for either file.</p></div>
<div class="card"><h3>Install &amp; pair (about 3 minutes)</h3>
<p style="font-size:13.5px;color:var(--dim);margin:0 0 12px">You'll need the Android phone that holds the SIM you receive money on (Android 8.0 / 2017 or newer), and you must be signed in to your KODA account. These steps work for <b>either</b> build above.</p>
<ol style="margin-top:8px;line-height:1.7">
<li><b>Download a build.</b> Tap one of the two download buttons above on the phone itself. When it finishes, open it by tapping the notification, or find the <code>.apk</code> file in your <b>Files</b> app under <b>Downloads</b> and tap it.</li>
<li><b>Allow the install.</b> Android will warn that the file is from an "unknown source" (normal for any app not from Google Play). Tap <b>Settings</b> on that prompt, turn on <b>Allow from this source</b>, then press <b>Back</b> and tap <b>Install</b>. You can turn that setting back off afterwards.</li>
<li><b>Open KODA Sentinel</b> once it finishes installing (tap <b>Open</b>, or find the ✓ Sentinel icon in your app drawer). The server is already set to <code>https://kodajnn.com</code> — leave it exactly as it is.</li>
<li><b>Get your pairing token from KODA.</b> On any device, sign in at <a href="/app#login">kodajnn.com/app</a> → open the left-hand menu → <b>Sentinel devices</b>. Choose the operator this SIM belongs to (Orange Money, M-Pesa, Airtel Money, Africell…), give the phone a label like "Front till", then tap <b>Enroll a device</b>. A pairing token starting with <code>dvk_…</code> appears — tap <b>Copy</b>.</li>
<li><b>Pair the phone.</b> Back in the Sentinel app, paste that <code>dvk_…</code> token into the field labelled <b>"…or paste the pairing token"</b>, then tap <b>PAIR THIS PHONE</b>. The status should change to <b>Paired ✅</b>. (If you have KODA open on the same phone, you can instead tap <b>Scan QR</b> and point it at the QR code shown on the Enroll screen.)</li>
<li><b>Grant the SMS permission</b> when Android asks. Sentinel needs this to read the operator's payment confirmations. It reads <em>only</em> mobile-money SMS — enforced by an on-device sender filter — and never your personal messages, contacts, or anything else.</li>
<li><b>Confirm it's working.</b> The app's main screen should show <b>Paired</b> and <b>Listening</b>. In KODA → <b>Sentinel devices</b>, the phone now shows as <b>online</b> with a recent heartbeat. You're done.</li>
</ol>
<p style="font-size:13px;color:var(--dim);margin-top:10px">Requires Android 8.0+ (2017 or newer). One phone can hold two SIMs (dual-SIM) and Sentinel reads both — so you rarely need one phone per number.</p></div>

<div class="card"><h3>Keep Sentinel running (important — do this once)</h3>
<p style="font-size:13.5px;color:var(--dim);margin:0 0 10px">Android aggressively "sleeps" background apps to save battery. If it sleeps Sentinel, payments stop being read automatically until you re-open the app. Turn that off once and it will run reliably, including after a reboot:</p>
<ol style="line-height:1.7">
<li><b>Disable battery optimization for Sentinel:</b> phone <b>Settings → Apps → KODA Sentinel → Battery</b>, and choose <b>Unrestricted</b> (or "Don't optimize" / "Allow background activity").</li>
<li><b>Allow auto-start</b> if your phone has it (common on Tecno, Infinix, Xiaomi, Oppo, Samsung): <b>Settings → Apps → KODA Sentinel → Auto-launch / Autostart → On</b>.</li>
<li><b>Keep the phone powered and online:</b> leave it charging near the till on Wi-Fi or mobile data. Sentinel uses very little data (just the payment SMS).</li>
</ol></div>

<div class="card"><h3>"App blocked" / "App not installed" (Play Protect)</h3>
<p style="font-size:13.5px;color:var(--dim);margin:0 0 10px"><b>Mostly affects the SMS build.</b> The <b>notification build</b> has no SMS permission, so Play Protect rarely blocks it — if the SMS build is blocked and shows <b>"App not installed"</b> ("Application non installée"), either switch to the notification build above, or turn Play Protect's scan off for a minute, install, then turn it back on:</p>
<ol style="line-height:1.7">
<li>Open the <b>Play Store</b> → tap your <b>profile picture</b> (top-right) → <b>Play Protect</b>.</li>
<li>Tap the <b>⚙ Settings</b> (gear, top-right) → turn <b>OFF</b> "<b>Scan apps with Play Protect</b>" ("Analyser les applications par Play Protect").</li>
<li>Go back to <b>Files → Downloads</b>, tap the KODA Sentinel <code>.apk</code> → <b>Install</b>. It now installs.</li>
<li>Open Sentinel, pair and grant the SMS permission. You can then turn Play Protect back <b>ON</b> — the app stays installed and running.</li>
</ol>
<p style="font-size:12.5px;color:var(--dim);margin-top:8px">Still "App not installed" with Play Protect off? <b>Uninstall any older "KODA Sentinel"</b> first (a different signature blocks the update), make sure there's free storage, and <b>re-download</b> the APK (an interrupted download won't install).</p></div>
<div class="card"><h3>If something else doesn't work</h3>
<ul style="line-height:1.7">
<li><b>"Install blocked":</b> repeat step 2 — the "Allow from this source" switch must be on for the app you're installing <em>from</em> (usually Files or Chrome).</li>
<li><b>Token rejected / "already used":</b> pairing tokens are single-use. Go back to <b>Sentinel devices → Enroll a device</b> and generate a fresh <code>dvk_…</code>.</li>
<li><b>Paired but payments aren't verifying:</b> make sure the SIM that receives the money is in <em>this</em> phone, that you granted the SMS permission (step 6), and that battery optimization is off (above). As a fallback you can always confirm a payment by pasting the operator SMS into <b>Verify console</b> in KODA.</li>
<li><b>Phone shows "offline" in KODA:</b> open the Sentinel app once to wake it, and complete the "Keep Sentinel running" steps so it stays online.</li>
</ul>
<p style="font-size:13px;color:var(--dim);margin-top:8px">The app then runs quietly in the background and keeps working after a reboot.</p></div>
<div class="card"><h3>What it does — and what it never does</h3>
<ul>
<li><b>Reads</b> the confirmation SMS your operator (Orange, M-Pesa, Airtel, Africell…) sends when you receive money, and forwards it to KODA over an encrypted connection.</li>
<li><b>Ignores</b> every other SMS — personal messages never leave the phone (filtered on-device by sender).</li>
<li><b>Never</b> reads contacts, sends SMS, or touches your money. KODA only <em>confirms</em> payments; funds stay on your mobile-money account.</li>
</ul></div>
<div class="card"><h3>Coming to Google Play</h3>
<p>Because Sentinel reads payment SMS, Google Play requires a special permissions review before listing. We're completing that submission. In the meantime this direct download is the official, safe way to install — it's the same signed app that will appear on Play.</p></div>
<p><a href="/guide-test">Guide de test (français) →</a> · <a href="/how-it-works">How verification works →</a> · <a href="/app#signup">Create your KODA account →</a></p>`,
  }),

  'guide-test': page({
    lang: 'fr',
    title: 'Tester KODA en 5 étapes', kicker: 'Guide pilote · Kinshasa',
    lead: 'Ce guide vous accompagne pour installer l\'application KODA Sentinel, jumeler votre téléphone et vérifier votre premier paiement mobile money. Comptez 10 minutes. Vous avez besoin d\'un téléphone Android (2017 ou plus récent) avec la SIM sur laquelle vous recevez l\'argent.',
    body: `
<div class="card"><h3>Étape 1 · Créer votre compte KODA</h3>
<ol>
<li>Sur votre téléphone, ouvrez <a href="/app#signup"><b>kodajnn.com/app</b></a>.</li>
<li>Appuyez sur <b>« Créer un compte »</b> et remplissez : nom du commerce, votre nom, e-mail, numéro mobile money, mot de passe.</li>
<li><em>Ou</em>, si KODA vous a déjà créé un compte : appuyez sur <b>« Se connecter »</b> avec l'e-mail et le mot de passe reçus.</li>
</ol></div>

<div class="card"><h3>Étape 2 · Télécharger l'application Sentinel</h3>
<p style="font-size:13px;color:var(--dim);margin:0 0 10px">Deux versions existent. Recommandée : la <b>version SMS</b> (bouton or) — la plus fiable et la plus sûre ; elle demande l'étape Play Protect. La <b>version notification</b> (bouton clair) est un secours plus facile à installer, à utiliser seulement si la version SMS ne s'installe pas.</p>
<div style="display:flex;gap:10px;flex-wrap:wrap">
<a class="btn btn-gold" href="https://github.com/jnnseya-cpu/KODA/releases/download/sentinel-latest/koda-sentinel.apk">${ico('download')}Version SMS (recommandée)</a>
<a class="btn btn-ghost" href="https://github.com/jnnseya-cpu/KODA/releases/download/sentinel-latest/koda-sentinel-notify.apk">${ico('download')}Version notification (secours)</a>
</div>
<ol style="margin-top:12px">
<li>Ouvrez le fichier téléchargé.</li>
<li>Si Android affiche <b>« source inconnue »</b>, appuyez sur <b>Paramètres → Autoriser cette source</b>, puis revenez et installez.</li>
<li>Sentinel lit <b>uniquement</b> les SMS de paiement des opérateurs — jamais vos messages personnels.</li>
</ol>
<div style="background:var(--ink2);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin-top:10px">
<b style="color:var(--gold)">⚠ « Application non installée » ou « Appli bloquée » (Play Protect) ?</b>
<p style="margin:8px 0 0">C'est normal : Sentinel lit les SMS de paiement et n'est pas encore sur le Play Store, donc <b>Play Protect</b> le bloque. Désactivez l'analyse une minute, installez, puis réactivez :</p>
<ol style="margin:8px 0 0">
<li>Ouvrez le <b>Play Store</b> → touchez votre <b>photo de profil</b> (en haut à droite) → <b>Play Protect</b>.</li>
<li>Touchez <b>⚙ Paramètres</b> (roue dentée) → <b>désactivez</b> « <b>Analyser les applications par Play Protect</b> ».</li>
<li>Revenez dans <b>Mes fichiers → Téléchargements</b>, touchez le fichier <code>.apk</code> KODA Sentinel → <b>Installer</b>. Ça s'installe.</li>
<li>Ouvrez Sentinel, jumelez et autorisez les SMS. Vous pouvez ensuite <b>réactiver</b> Play Protect — l'app reste installée.</li>
</ol>
<p style="margin:8px 0 0;font-size:13px;color:var(--dim)">Toujours « non installée » ? <b>Désinstallez toute ancienne « KODA Sentinel »</b>, vérifiez l'espace de stockage, et <b>retéléchargez</b> le fichier (un téléchargement coupé ne s'installe pas).</p>
</div></div>

<div class="card"><h3>Étape 3 · Obtenir le code de jumelage</h3>
<ol>
<li>Dans l'app KODA (<a href="/app">kodajnn.com/app</a>) → menu de gauche → <b>« Sentinel devices » (Appareils)</b>.</li>
<li>Choisissez votre opérateur (Orange Money, M-Pesa, Airtel Money, Africell) puis appuyez <b>« Enroll a device » (Enrôler)</b>.</li>
<li>Un <b>jeton de jumelage</b> apparaît (il commence par <code>dvk_…</code>). Appuyez sur <b>« Copy token »</b>.</li>
</ol></div>

<div class="card"><h3>Étape 4 · Jumeler le téléphone</h3>
<ol>
<li>Ouvrez l'application <b>KODA Sentinel</b>.</li>
<li>Le serveur est déjà réglé sur <code>https://kodajnn.com</code> — ne changez rien.</li>
<li>Collez le jeton <code>dvk_…</code> dans le champ <b>« …or paste the pairing token »</b>.</li>
<li>Appuyez sur <b>« PAIR THIS PHONE »</b>.</li>
<li><b>Autorisez la permission SMS</b> quand Android le demande.</li>
<li>Le statut passe à <b>« Paired »</b> (jumelé). ✅ C'est bon.</li>
</ol></div>

<div class="card"><h3>Étape 5 · Vérifier un vrai paiement</h3>
<ol>
<li>Demandez à quelqu'un de vous envoyer un <b>petit montant</b> (ex. 500 FC) par mobile money sur cette SIM.</li>
<li>Le SMS de confirmation de l'opérateur arrive → Sentinel l'envoie automatiquement à KODA.</li>
<li>Dans l'app KODA → <b>« Live payments feed » (Flux)</b> : le paiement apparaît, structuré.</li>
<li>Allez dans <b>« Verify » (Vérifier)</b>, collez le <b>code de transaction</b> du SMS, appuyez sur <b>Vérifier</b>.</li>
<li>Verdict <b class="ok">vert ✓ « PAIEMENT VÉRIFIÉ »</b> en ~3 secondes. 🎉</li>
</ol>
<p style="font-size:13px;color:var(--dim)">La boucle est bouclée : un vrai paiement, capté par le téléphone, vérifié par KODA.</p></div>

<div class="card"><h3>Un souci ?</h3>
<ul>
<li><b>Statut « Not paired » ?</b> Vérifiez que vous avez bien collé le jeton complet (<code>dvk_…</code>) et que le serveur est <code>https://kodajnn.com</code>.</li>
<li><b>Le paiement n'apparaît pas dans le flux ?</b> Ouvrez Sentinel une fois pour qu'il se réveille, vérifiez que la permission SMS est accordée, et que le téléphone a du réseau/data.</li>
<li><b>Besoin d'aide ?</b> Contactez KODA : <a href="/contact">kodajnn.com/contact</a>.</li>
</ul></div>
<p><a href="/sentinel">← Sentinel download page</a></p>`,
  }),

  'growth': page({
    title: 'Grow KODA. Unlock rewards.', kicker: 'Growth & Influencers',
    lead: 'Refer paying merchants, collect ACU and privileges, then unlock 1% lifetime commission after 20 paid referrals. This is not a loose referral scheme — it is a controlled growth engine. Cash commission unlocks only after real paid growth.',
    body: `
<h2>The reward ladder</h2>
<table>
<tr><th>Paid referrals</th><th>Status</th><th>Reward</th></tr>
<tr><td>1</td><td>Starter</td><td>ACU bonus</td></tr>
<tr><td>5</td><td>Connector</td><td>More ACU + badge</td></tr>
<tr><td>10</td><td>Builder</td><td>Premium feature access</td></tr>
<tr><td>20</td><td><b>Verified Growth Referrer</b></td><td><b>Unlock 1% commission</b></td></tr>
<tr><td>50</td><td>Power Referrer</td><td>Higher privileges</td></tr>
<tr><td>100</td><td>Elite Referrer</td><td>Partner status</td></tr>
</table>
<div class="grid">
<div class="card"><h3>Normal Referrer</h3><p>ACU, badges, feature privileges, priority support, early access and status upgrades. No cash until 20 paid referrals.</p></div>
<div class="card"><h3>Verified Growth Referrer</h3><p>1% lifetime commission, unlocked after 20 paid referrals — no monthly cap, a $25,000 per-customer lifetime cap, fraud checks, refund deductions and KYC apply.</p></div>
</div>
<div class="card"><h3>Approved Influencer</h3><p>1% lifetime commission immediately on verified net revenue — no monthly cap, $25,000/customer lifetime cap, strict fraud and quality checks. <a href="/contact">Apply here</a>.</p></div>
<h2>Margin protection — what pays</h2>
<p>Commission is paid only on <b>Verified Net Revenue</b> = customer payment received − tax − payment fees − refunds − chargebacks − discounts − credits − free ACU − promotional value − fraud deductions.</p>
<p><b>Never on:</b> free users, free trials, free ACU, refunded payments, failed payments, chargebacks, self-referrals, existing KODA customers, duplicate accounts, fake users, or internal accounts.</p>
<h2>Anti-fraud & payouts</h2>
<p>Every referral carries a KODA Trust Score; signals like same device, same IP, same payment card, same mobile money account or VPN abuse hold or block it. Reward path: <code>Pending → Verified → Approved → Paid</code>. Risk path: <code>Held → Rejected → Reversed</code>.</p>
<ul>
<li>$25 minimum payout · 30–45 day validation · KYC required</li>
<li>Chargebacks deducted from future earnings</li>
<li>Manual review above $1,000 · executive approval above $5,000</li>
<li>Account suspension for fraud</li>
</ul>
<p><a href="/app#signup">Join the KODA Growth Partner Programme →</a></p>`,
  }),

  // NOTE: the real /blog index is generated further below from the POSTS corpus
  // (it overwrites OUT/blog.html), so there is no hand-written 'blog' page here.

  'contact': page({
    title: 'Talk to a human.', kicker: 'Contact',
    lead: 'WhatsApp first, or send us a message — it lands straight in our inbox. Commerce+ plans get SLA-backed response times.',
    body: `
<div class="grid">
<div class="card"><div class="ic-h">${icon('chat')}<h3>WhatsApp — fastest</h3></div><p><a href="https://wa.me/243828139153" target="_blank" rel="noopener"><b>+243 828 139 153</b></a><br>FR · EN · Lingala · Swahili · Wolof · Twi<br>Merchants, developers &amp; support.</p></div>
<div class="card"><div class="ic-h">${icon('mail')}<h3>Email</h3></div><p><a href="mailto:koda@kodajnn.com"><code>koda@kodajnn.com</code></a><br>Sales, platforms, partnerships, legal &amp; compliance — one inbox, we route it.</p></div>
</div>

<div class="card" style="margin-top:16px">
<h3>Send us a message</h3>
<p style="color:var(--dim);font-size:14px;margin-bottom:14px">Fill this in and it goes to <code>koda@kodajnn.com</code>. We reply to the email you give us.</p>
<form id="koda-contact" novalidate>
  <div style="display:grid;gap:12px;max-width:560px">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <label style="display:block">Your name
        <input name="name" required maxlength="120" autocomplete="name" style="width:100%;margin-top:5px;padding:11px 12px;background:var(--ink2);border:1px solid var(--line);border-radius:9px;color:var(--text);font-size:14px">
      </label>
      <label style="display:block">Your email
        <input name="email" type="email" required maxlength="160" autocomplete="email" style="width:100%;margin-top:5px;padding:11px 12px;background:var(--ink2);border:1px solid var(--line);border-radius:9px;color:var(--text);font-size:14px">
      </label>
    </div>
    <label style="display:block">Topic
      <select name="topic" style="width:100%;margin-top:5px;padding:11px 12px;background:var(--ink2);border:1px solid var(--line);border-radius:9px;color:var(--text);font-size:14px">
        <option>Sales &amp; getting started</option>
        <option>Developer / API &amp; plugins</option>
        <option>Platforms &amp; enterprise</option>
        <option>Partnerships &amp; influencers</option>
        <option>Legal &amp; compliance</option>
        <option>Support</option>
        <option>Other</option>
      </select>
    </label>
    <label style="display:block">Message
      <textarea name="message" required maxlength="5000" rows="5" style="width:100%;margin-top:5px;padding:11px 12px;background:var(--ink2);border:1px solid var(--line);border-radius:9px;color:var(--text);font-size:14px;resize:vertical"></textarea>
    </label>
    <!-- honeypot: hidden from humans, catches bots -->
    <input name="company" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">
    <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
      <button type="submit" id="koda-contact-btn" style="background:var(--gold);color:var(--ink);border:0;border-radius:9px;padding:12px 22px;font-weight:800;font-size:14px;cursor:pointer">Send message</button>
      <span id="koda-contact-status" style="font-size:13.5px" aria-live="polite"></span>
    </div>
  </div>
</form>
</div>
<script>
function kodaContactSubmit(e){
  e.preventDefault();
  var f = e.target, btn = document.getElementById('koda-contact-btn'), st = document.getElementById('koda-contact-status');
  var body = { name:f.name.value, email:f.email.value, topic:f.topic.value, message:f.message.value, company:f.company.value };
  if(!body.name.trim() || !body.message.trim()){ st.style.color='#E0563B'; st.textContent='Please add your name and a message.'; return false; }
  btn.disabled = true; var old = btn.textContent; btn.textContent = 'Sending…'; st.textContent='';
  fetch('/v1/contact', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(body) })
    .then(function(r){ return r.json().then(function(d){ return { ok:r.ok, d:d }; }); })
    .then(function(res){
      if(res.ok && res.d.ok){ f.reset(); st.style.color='#23B884'; st.textContent='✓ Sent — we\\'ll reply to your email shortly.'; }
      else { st.style.color='#E0563B'; st.textContent = (res.d.error && (res.d.error.code||res.d.error)) ? 'Could not send: '+(res.d.error.code||res.d.error) : 'Could not send — please WhatsApp us instead.'; }
    })
    .catch(function(){ st.style.color='#E0563B'; st.textContent='Network error — please WhatsApp us at +243 828 139 153.'; })
    .finally(function(){ btn.disabled=false; btn.textContent=old; });
  return false;
}
document.getElementById('koda-contact').addEventListener('submit', kodaContactSubmit);
</script>
<p style="margin-top:18px">Groupe Nseya Digital / JNN Global Ltd · Kinshasa, DRC · <a href="/app#signup">or just start free — no card required</a>.</p>`,
  }),

  'get-started': page({
    title: 'From zero to verified in 10 minutes.', kicker: 'Get started',
    lead: 'Pick your door. Same engine, same account, same ledger — graduate whenever you want.',
    body: `
<div class="card"><h3>Door 1 — Manual (no code, ever)</h3>
<ol><li><a href="/app#signup">Create your free Marché account</a> (10 verifications/month).</li>
<li>Install KODA Sentinel on the phone that receives your payments (enrol code in Devices).</li>
<li>Customer pays → paste their code in the Verify Console → green card in ~3 seconds.</li></ol></div>
<div class="card"><h3>Door 2 — WhatsApp</h3>
<ol><li>Add KODA's number to the conversation with your customer.</li>
<li>Customer drops their code in the chat.</li><li>KODA replies "✅ Paiement confirmé" in-channel.</li></ol></div>
<div class="card"><h3>Door 3 — API</h3>
<ol><li>Create a <code>sk_test</code> key in Developers.</li>
<li><code>POST /v1/intents</code> → customer pays → <code>POST /v1/intents/{id}/verify</code>.</li>
<li>Receive the signed <code>payment.verified</code> webhook. Sandbox magic ref: <code>TEST-OK-25000</code>.</li></ol></div>
<p><a href="/app#signup">Open your KODA account →</a> · <a href="/developers">Read the API docs →</a></p>`,
  }),

  'terms': page({
    title: 'Terms of Service', kicker: 'Legal',
    lead: 'The short version: KODA verifies payment facts. We never hold your money, we only charge when verification succeeds, and your ledger is yours.',
    body: `
<h2>1. The service</h2><p>KODA provides Payment Verification-as-a-Service: structuring merchant-side operator confirmations and matching customer-submitted references against them. KODA is not a payment processor, wallet, aggregator, escrow or money transmitter; funds move operator → merchant exactly as without KODA.</p>
<h2>2. Accounts & keys</h2><p>You are responsible for your credentials, API keys and team seats. Keys can be rotated and revoked instantly; notify us of suspected compromise.</p>
<h2>3. Billing</h2><p>Each plan includes a monthly verification quota at no per-use cost; failed matches, rejections and expired intents are free. Verifications beyond the quota, and AI features (Vision, agents, disputes), draw on prepaid ACU — topped up via mobile money and verified by KODA's own engine, with a small goodwill credit buffer so a live checkout is never cut off the moment your balance reaches zero.</p>
<h2>4. Acceptable use</h2><p>No use for money laundering, fraud, sanctioned activity or any unlawful commerce. Fraud and velocity controls apply to all tiers. We may suspend accounts pending investigation of abuse.</p>
<h2>5. Honest limitations</h2><p>Verification latency floors are set by operator SMS delivery, not by KODA. KODA verifies payments, not business ethics, and cannot prevent operator-side reversals — it makes you first to know. See the full limitations list in the product documentation.</p>
<h2>6. Liability</h2><p>Service provided "as is" within the SLA of your plan (Commerce+: targeted 99.9% API availability, credited if missed). Aggregate liability is capped at fees paid in the preceding 12 months.</p>
<h2>7. Governing law</h2><p>Democratic Republic of the Congo, with per-market annexes where local law requires. Disputes go to good-faith negotiation first.</p>`,
  }),

  'privacy': page({
    title: 'Privacy Policy', kicker: 'Legal',
    lead: 'Operator-payment capture only — SMS or notification, scoped in code to known mobile-money operators. Masked numbers everywhere except the fraud pipeline. Your data is your leverage, not our product.',
    body: `
<h2>What we collect</h2><ul>
<li><b>Operator payment confirmations only.</b> The Sentinel app captures a mobile-money payment confirmation the merchant themselves receives, in one of two ways depending on the build:
  <ul>
  <li><b>SMS build</b> (side-loaded): the receiver is scoped to operator sender IDs; non-payment SMS are never read or transmitted, enforced at code level.</li>
  <li><b>Notification build</b> (Google Play): a NotificationListenerService reads <b>only</b> notifications that resolve to a known mobile-money operator — verified against the operator's own app package or the phone's real default SMS app. Every other notification is ignored and never read, stored, or transmitted. The app requests Notification access only after a prominent in-app disclosure, and holds no SMS permission at all.</li>
  </ul>
  From either build, only the fields needed to verify the payment (reference, amount, operator, timestamp) are extracted and sent, encrypted in transit, to the merchant's paired KODA account.</li>
<li>Account data: business name, contact details, mobile money number (KYB-light).</li>
<li>Usage & device telemetry: parse health, heartbeats, attestation results.</li></ul>
<h2>How we use it</h2><ul>
<li>Verification, fraud scoring, reconciliation and the audit trail — the product itself.</li>
<li>Customer msisdn is masked everywhere outside the fraud pipeline.</li>
<li>Communications per the event catalogue; mandatory service notices bypass marketing opt-outs, never marketing.</li></ul>
<h2>Where it lives</h2><p>Managed cloud hosting in a primary region, with per-market in-country residency available on Enterprise engagements where mandated. Append-only event store: every verification is replayable for disputes and regulators.</p>
<h2>Your rights</h2><p>Access, export (machine-readable), correction and deletion via Settings or <code>koda@kodajnn.com</code>. DPIA published. Consent copy written by humans, French first.</p>`,
  }),

  'policies': page({
    title: 'All policies', kicker: 'Legal & trust centre',
    lead: 'Every policy that governs the platform, in one place.',
    body: `
<table>
<tr><th>Policy</th><th>Covers</th><th></th></tr>
<tr><td>Terms of Service</td><td>The service contract, billing, SLA, acceptable use</td><td><a href="/terms">Read →</a></td></tr>
<tr><td>Privacy Policy</td><td>Operator-payment capture (SMS or notification), masking, residency, your rights</td><td><a href="/privacy">Read →</a></td></tr>
<tr><td>Growth Partner Terms</td><td>Referral ladder, Verified Net Revenue, anti-fraud, payouts</td><td><a href="/growth">Read →</a></td></tr>
<tr><td>SLA (Commerce+)</td><td>targeted 99.9% API availability · p95 &lt; 5 s KODA-side · credited if missed</td><td><a href="/terms">Read →</a></td></tr>
<tr><td>Data Processing Addendum</td><td>Controller/processor roles, sub-processors, residency</td><td><a href="/contact">Request →</a></td></tr>
<tr><td>Responsible Disclosure</td><td>Security reports: <code>koda@kodajnn.com</code> — safe harbour for good-faith research</td><td><a href="/contact">Report →</a></td></tr>
<tr><td>API Deprecation Policy</td><td>Versioned API, 12-month windows, no breaking changes inside a version</td><td><a href="/developers">Read →</a></td></tr>
<tr><td>Platform Disclaimer</td><td>Not a bank or money transmitter; no fund custody; verification ≠ settlement; operator trademarks</td><td>Footer of every page</td></tr>
</table>
<h2>Platform disclaimer</h2>
<p style="font-size:14px;color:var(--dim)">${DISCLAIMER}</p>`,
  }),

  'status': page({
    title: 'Platform status', kicker: 'Radical transparency',
    lead: 'Live API health, plus the coverage and parse-accuracy targets KODA holds its LIVE operator packs to. As real traffic builds, measured per-operator telemetry publishes here — no invented numbers in the meantime.',
    body: `
<div class="card"><h3 id="api-status">◔ Checking API…</h3>
<p class="mono" id="api-detail" style="font-family:var(--mono);font-size:12.5px;color:var(--dim)"></p></div>
<h2>Registry coverage</h2>
<p>KODA's resolver currently knows <b>${N} operators across ${NC} countries and ${NR} regions</b> — ${ADDRESSABLE} of them SMS-verifiable (Tier A + B), ${COV.packed} on hand-tuned LIVE packs with the rest on the multilingual generic parser. Full breakdown on the <a href="/coverage">coverage page</a>.</p>
<h2>LIVE operator packs <span class="badge">${COV.packed} today</span></h2>
<p style="font-family:var(--mono);font-size:12px;color:var(--dim)">These are the hand-tuned packs (built from a real sample SMS) that auto-verify hands-free. The accuracy figure is each pack's <b>target</b>; live measured parse rates publish here as verification volume accumulates.</p>
<table>
<tr><th>Operator</th><th>Corridor</th><th>Target accuracy</th><th>Status</th></tr>
<tr><td>Orange Money</td><td>DRC</td><td class="ok">≥99%</td><td class="ok">● LIVE pack</td></tr>
<tr><td>M-Pesa (Vodacom)</td><td>DRC</td><td class="ok">≥99%</td><td class="ok">● LIVE pack</td></tr>
<tr><td>Airtel Money</td><td>DRC</td><td class="ok">≥98%</td><td class="ok">● LIVE pack</td></tr>
<tr><td>Africell Money</td><td>DRC</td><td class="ok">≥97%</td><td class="ok">● LIVE pack</td></tr>
<tr><td>MTN MoMo</td><td>GH</td><td class="ok">≥98%</td><td class="ok">● LIVE pack</td></tr>
<tr><td>Wave</td><td>SN</td><td class="ok">≥99%</td><td class="ok">● LIVE pack</td></tr>
</table>
<p style="font-family:var(--mono);font-size:12px;color:var(--dim)">Target SLA (Commerce+): 99.9% API availability · KODA-side p95 &lt; 5 s — the operator's SMS delivery clock is separate from ours. Availability credits apply per your plan agreement.</p>
<script>
fetch('/healthz').then(r=>r.json()).then(d=>{
  document.getElementById('api-status').innerHTML='<span class="ok">●</span> API operational';
  document.getElementById('api-detail').textContent='koda-api · '+d.time;
}).catch(()=>{
  document.getElementById('api-status').innerHTML='<span class="warn">●</span> API unreachable from this page';
});
</script>`,
  }),
};

for (const [name, html] of Object.entries(pages)) {
  // Every content page gets a self-referencing canonical (+ og:url/robots) so Google
  // indexes the canonical https, non-www, no-trailing-slash URL instead of flagging a
  // redirecting variant as "Page with redirect". (The blog index is re-emitted with its
  // own seoHead further below, so skipping a double tag there is fine.)
  const u = `https://kodajnn.com/${name}`;
  const head = `<link rel="canonical" href="${u}">\n`
    + `<meta property="og:url" content="${u}">\n`
    + `<meta property="og:type" content="website">\n`
    + `<meta name="robots" content="index,follow,max-image-preview:large">`;
  const out = /rel=["']canonical/i.test(html) ? html
    : html.replace(/<title>([^<]*)<\/title>/, (m) => `${m}\n${head}`);
  fs.writeFileSync(path.join(OUT, `${name}.html`), out);
}

// ---- /demo: interactive 5-door simulator. Self-contained, client-side only:
// it carries a small demo-only reader for the sample SMS shapes it shows. KODA's
// production parser is NOT shipped here — the real engine runs server-side and
// never reaches the browser, so view-source reveals no operator packs. ----
try {
  const demoSrcPath = path.join(__dirname, 'demo-src.html');
  if (fs.existsSync(demoSrcPath)) {
    let demo = fs.readFileSync(demoSrcPath, 'utf8');
    // /demo ships self-contained, so it never went through page(): give it the same
    // canonical + social card the generated pages get, so it self-canonicalises and
    // renders a preview when shared on WhatsApp/social.
    const demoHead = `<link rel="canonical" href="https://kodajnn.com/demo">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<meta property="og:type" content="website">
<meta property="og:site_name" content="KODA">
<meta property="og:title" content="KODA — live 5-door verification demo">
<meta property="og:description" content="Watch KODA verify a mobile-money payment across all five doors, plus a fraud lab — a live interactive demo in your browser.">
<meta property="og:url" content="https://kodajnn.com/demo">
<meta property="og:image" content="https://kodajnn.com/og-image.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="https://kodajnn.com/og-image.png">
<meta name="robots" content="index,follow,max-image-preview:large">`;
    if (demo.includes('</head>')) demo = demo.replace('</head>', ANALYTICS + '\n' + demoHead + '\n</head>');
    fs.writeFileSync(path.join(OUT, 'demo.html'), demo);
  }
} catch (e) { console.error('demo page build skipped:', e.message); }

// ---- SEO blog: crawlable posts + index, interlinked, JSON-LD, sitemap, robots ----
const seo = require('../backend/lib/seo');
// KODA_BUILD_DATE may be a git/CI stamp, unset, or a placeholder like 'unknown';
// only trust it if it parses to a real date, else use a stable fallback.
const BUILD_NOW = Number.isFinite(new Date(process.env.KODA_BUILD_DATE).getTime())
  ? process.env.KODA_BUILD_DATE : '2026-08-03T08:00:00Z';
const dates = seo.postDates(BUILD_NOW);
const posts = seo.allPosts();
const blogDir = path.join(OUT, 'blog');
fs.mkdirSync(blogDir, { recursive: true });

// each post is a full standalone SEO page (reusing the content-page layout shell)
function blogPage({ title, headExtra, kicker, lead, bodyHtml, lang = 'en' }) {
  const shell = page({ title, kicker, lead, body: bodyHtml, seoManaged: true, lang });
  // inject SEO head just before </head>-equivalent: our page() has no <head>, it inlines <style>; add meta after <title>
  return shell.replace(/<title>[^<]*<\/title>/, m => m + '\n' + headExtra);
}
for (const p of posts) {
  const r = seo.renderPost(p, dates[p.slug]);
  const fr = p.lang === 'fr';
  const T = fr
    ? { reads: 'lectures', cta: 'Vérifiez votre premier paiement gratuitement →', all: '← tous les articles', kicker: 'Blog KODA' }
    : { reads: 'reads', cta: 'Verify your first payment free →', all: '← all articles', kicker: 'KODA Blog' };
  const viewsBadge = `<p style="font-size:13px;color:var(--dim);margin:0 0 18px">${ico('eye')}<span id="koda-blog-views">—</span> ${T.reads}</p>`;
  const viewsBeacon = `<script>
(function(){try{
  fetch('/v1/blog/view',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({slug:${JSON.stringify(p.slug)}})})
  .then(function(res){return res.json();})
  .then(function(d){var el=document.getElementById('koda-blog-views'); if(el&&d&&typeof d.views==='number') el.textContent=d.views.toLocaleString();})
  .catch(function(){});
}catch(_){}})();
</script>`;
  const altToggle = r.altLink
    ? `<p style="font-family:var(--mono);font-size:12px;margin:0 0 14px"><a href="/blog/${r.altLink.slug}">${r.altLink.lang === 'fr' ? 'Lire en français →' : 'Read in English →'}</a></p>`
    : '';
  const body = `${altToggle}${viewsBadge}\n${r.bodyHtml}\n${r.faqHtml}\n${r.relatedHtml}\n<p style="margin-top:26px"><a href="/get-started">${T.cta}</a> · <a href="/blog">${T.all}</a></p>${viewsBeacon}`;
  const html = blogPage({ title: p.title, headExtra: r.head, kicker: T.kicker, lead: p.description, bodyHtml: body, lang: fr ? 'fr' : 'en' })
    .replace(/<h1>[^<]*<\/h1>/, `<h1>${p.title.replace(/&/g, '&amp;')}</h1>`);
  fs.writeFileSync(path.join(blogDir, `${p.slug}.html`), html);
}
// blog index
const indexBody = `<div class="grid" style="grid-template-columns:1fr">${posts.map(p =>
  `<div class="card"><h3><a href="/blog/${p.slug}">${p.title.replace(/&/g, '&amp;')}</a></h3><p>${p.description}</p>
   <span style="font-family:var(--mono);font-size:11px;color:var(--dim)">${(p.tags || []).join(' · ')}</span></div>`).join('')}</div>`;
fs.writeFileSync(path.join(OUT, 'blog.html'),
  page({ title: 'Blog — mobile money payment verification', kicker: 'KODA Blog', seoManaged: true,
    lead: 'Guides on verifying mobile money payments, stopping fraud, and getting paid with certainty across Africa.', body: indexBody })
    .replace(/<title>[^<]*<\/title>/, m => m + '\n' + seo.seoHead({ title: 'KODA Blog — mobile money payment verification', description: 'Guides on verifying mobile money payments, stopping screenshot fraud, and reconciliation for African merchants.', path: '/blog', jsonld: [seo.orgJsonLd()] })));

// ---- SEO city × operator landing pages (organic long-tail acquisition) ----
// One crawlable page per (city, operator) for searches like "vérifier Orange Money
// Kinshasa". Free inbound over months; each links straight into free signup.
const SEO_CITIES = [
  ['Kinshasa', 'CD'], ['Lubumbashi', 'CD'], ['Goma', 'CD'], ['Bukavu', 'CD'], ['Kisangani', 'CD'],
  ['Matadi', 'CD'], ['Mbuji-Mayi', 'CD'], ['Kananga', 'CD'], ['Kolwezi', 'CD'], ['Likasi', 'CD'],
];
const SEO_OPERATORS = ['Orange Money', 'M-Pesa', 'Airtel Money', 'Afrimoney'];
const slugify = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const cityPages = [];
for (const [city] of SEO_CITIES) {
  for (const op of SEO_OPERATORS) {
    const slug = `verifier-${slugify(op)}-${slugify(city)}`;
    const title = `Vérifier un paiement ${op} à ${city}`;
    const lead = `Vous êtes commerçant à ${city} et vous acceptez ${op} ? Vérifiez chaque paiement en 3 secondes contre votre propre SMS opérateur — fini les faux screenshots. Gratuit pour commencer, sans contrat télécom.`;
    const faqs = [
      [`Comment vérifier un paiement ${op} à ${city} ?`, `Collez le code du client (ou transférez le SMS ${op}) dans KODA. Le paiement est vérifié en ~3 secondes contre le SMS de confirmation reçu sur votre téléphone, et le code est verrouillé pour toujours.`],
      [`KODA est-il gratuit ?`, `Oui — 10 vérifications par mois, gratuites pour toujours. Vous ne payez que si votre activité grandit.`],
      [`Dois-je changer de numéro ${op} ?`, `Non. Vous gardez votre numéro et votre compte ${op}. KODA lit uniquement le SMS de confirmation, avec votre accord.`],
    ];
    const body = `
      <p>${lead}</p>
      <h2>Comment ça marche à ${city}</h2>
      <ol><li>Votre client paie sur ${op} comme d'habitude, à votre numéro marchand.</li>
      <li>Collez son code ou transférez le SMS ${op} à KODA.</li>
      <li>KODA vérifie contre le vrai SMS opérateur et verrouille le code — verdict en 3 secondes.</li></ol>
      <h2>Pourquoi les commerçants de ${city} choisissent KODA</h2>
      <ul><li>✓ Zéro faux screenshot — la preuve, c'est le SMS de l'opérateur.</li>
      <li>✓ Protection anti-rejeu : un code utilisé une fois est mort pour toujours.</li>
      <li>✓ Cinq portes : Console, WhatsApp, API, USSD, SMS — même sur téléphone simple.</li>
      <li>✓ Gratuit pour commencer, aucun contrat télécom.</li></ul>
      <div class="card"><b>Commencez gratuitement à ${city}</b><p style="margin:8px 0 0">Vérifiez votre premier paiement ${op} en 10 minutes.</p>
        <p style="margin-top:10px"><a class="badge" style="font-size:13px;padding:9px 16px" href="/app#signup">Créer un compte gratuit →</a></p></div>
      <h2>Questions fréquentes</h2>
      ${faqs.map(([q, a]) => `<h3>${q}</h3><p>${a}</p>`).join('')}`;
    const jsonld = [seo.orgJsonLd(), {
      '@context': 'https://schema.org', '@type': 'FAQPage',
      mainEntity: faqs.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
    }];
    const html = page({ title, kicker: `KODA · ${city}`, lead, body, lang: 'fr', seoManaged: true })
      .replace(/<title>[^<]*<\/title>/, m => m + '\n' + seo.seoHead({ title: `${title} — KODA`, description: lead.slice(0, 155), path: '/' + slug, jsonld }));
    fs.writeFileSync(path.join(OUT, `${slug}.html`), html);
    cityPages.push('/' + slug);
  }
}

// sitemap + robots at site root (served by the server) — inject the city pages too
let sm = seo.sitemap(dates);
sm = sm.replace('</urlset>', cityPages.map(u => `  <url><loc>${seo.SITE}${u}</loc><priority>0.5</priority></url>`).join('\n') + '\n</urlset>');
fs.writeFileSync(path.join(OUT, 'sitemap.xml'), sm);
fs.writeFileSync(path.join(OUT, 'robots.txt'), seo.robots());

module.exports = { generated: Object.keys(pages).length, posts: posts.length, seo_city_pages: cityPages.length };
