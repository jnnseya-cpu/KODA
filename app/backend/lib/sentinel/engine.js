// Sentinel — the orchestrator. Runs detectors, then for each finding decides,
// defensively and fail-closed, whether to AUTO-APPLY a whitelisted reversible fix or
// to DRAFT it for a human. Hardening lives here as much as in actions.js:
//
//   • Auto-apply is OFF unless KODA_SENTINEL_AUTOHEAL=1 (an operator env flag — no API
//     can turn it on). With it off the engine still detects and drafts, applying nothing.
//   • A finding's action must be in the frozen whitelist AND flagged auto; otherwise
//     it is drafted, never run. A proposed action name that isn't whitelisted (however
//     it got there) can never execute.
//   • Per-action rate caps + a global per-scan circuit breaker bound the blast radius:
//     a flood of findings (e.g. from a compromised detector) can never cause more than
//     a fixed number of auto-actions — the overflow is drafted and an alert is raised.
//   • Every decision is written to the tamper-evident action log. Nothing is silent.
//   • A tick never overlaps itself and never throws into boot or the request path.
'use strict';
const store = require('./store');
const actions = require('./actions');
const detectors = require('./detectors');

const ENABLED = () => process.env.KODA_SENTINEL_ENABLE === '1';         // run the background loop at all
const AUTOHEAL = () => process.env.KODA_SENTINEL_AUTOHEAL === '1';      // may it apply fixes (else detect+draft only)
const MAX_PER_SCAN = () => { const n = Number(process.env.KODA_SENTINEL_MAX_PER_SCAN); return Number.isFinite(n) && n > 0 ? n : 50; };

let _running = false;

function tryAlert(severity, title, detail) { try { require('../alerts').alert(severity, title, detail); } catch { /* alerting optional */ } }

// Is this action under its per-action cap right now? Fail-closed: any error → treat as
// over cap (do not apply).
function underCap(name) {
  const s = actions.spec(name);
  if (!s) return false;
  try { return store.countActions(name, 'applied', s.capMinutes) < s.cap; }
  catch { return false; }
}

// Decide + act on ONE finding. `allowApply` folds in the global gates already checked
// by scan(); this function still re-checks every per-finding condition itself.
function handle(finding, allowApply, counters) {
  const findingId = store.recordFinding(finding);
  const name = finding.action;
  const draft = (reason) => {
    store.recordAction({ finding_id: findingId, action: name || 'none', args: finding.args || {}, status: 'drafted', reason });
    if (finding.severity === 'critical' || finding.severity === 'error') tryAlert(finding.severity, `Sentinel draft: ${finding.code}`, { subject: finding.subject, reason });
    counters.drafted++;
  };

  // Gate ladder — any miss drafts the finding instead of acting.
  if (!allowApply) return draft('autoheal_disabled');
  if (finding.auto !== true) return draft('not_auto');
  if (!actions.isWhitelisted(name)) return draft('not_whitelisted');
  if (counters.applied >= MAX_PER_SCAN()) {                      // global circuit breaker
    if (!counters._tripped) { counters._tripped = true; tryAlert('error', 'Sentinel circuit breaker open', { max_per_scan: MAX_PER_SCAN() }); }
    return draft('circuit_open');
  }
  if (!underCap(name)) return draft('rate_capped');

  // Apply.
  const res = actions.run(name, finding.args || {});
  if (res && res.ok) {
    store.recordAction({ finding_id: findingId, action: name, args: finding.args || {}, status: 'applied', reason: JSON.stringify(res.detail || {}).slice(0, 280) });
    counters.applied++;
    if (finding.severity === 'critical' || finding.severity === 'error') tryAlert(finding.severity, `Sentinel auto-fixed: ${finding.code}`, { subject: finding.subject });
  } else {
    store.recordAction({ finding_id: findingId, action: name, args: finding.args || {}, status: 'failed', reason: (res && res.detail != null) ? String(res.detail).slice(0, 280) : 'apply_failed' });
    counters.failed++;
    tryAlert('error', `Sentinel action failed: ${finding.code}`, { subject: finding.subject, detail: res && res.detail });
  }
}

// Run one full scan. Options:
//   apply   — caller intends to auto-apply (still gated by AUTOHEAL() + whitelist + caps)
//   findings — inject a findings list instead of running detectors (tests only)
// Returns a report. Never throws.
function scan({ apply = false, findings = null } = {}) {
  if (_running) return { skipped: 'busy' };
  _running = true;
  const counters = { applied: 0, drafted: 0, failed: 0 };
  try {
    const list = Array.isArray(findings) ? findings : detectors.runAll();
    const allowApply = apply === true && AUTOHEAL() === true;    // fail-closed: both must be true
    for (const f of list) {
      try { handle(f, allowApply, counters); }
      catch (e) { counters.failed++; tryAlert('error', 'Sentinel handler threw', { code: f && f.code, err: String(e && e.message || e) }); }
    }
    return { scanned: list.length, applied: counters.applied, drafted: counters.drafted, failed: counters.failed, autoheal: allowApply };
  } catch (e) {
    return { error: String(e && e.message || e) };
  } finally {
    _running = false;
  }
}

// Background loop. OFF unless KODA_SENTINEL_ENABLE=1, so it never runs in tests/CI or
// surprises a deployment. When on but KODA_SENTINEL_AUTOHEAL≠1 it detects + drafts only.
let _timer = null;
function startSentinel() {
  if (!ENABLED()) return null;
  if (_timer) return _timer;
  const everyMs = Math.max(60000, Number(process.env.KODA_SENTINEL_INTERVAL_MS) || 5 * 60 * 1000);
  const tick = () => { try { scan({ apply: true }); } catch { /* a scan must never destabilise KODA */ } };
  _timer = setInterval(tick, everyMs);
  if (_timer.unref) _timer.unref();
  return _timer;
}
function stopSentinel() { if (_timer) { clearInterval(_timer); _timer = null; } }

function verify() { return store.verifyChain(); }
function summary() { return store.summary(); }

module.exports = { scan, startSentinel, stopSentinel, verify, summary,
  // exposed for operators/tests to undo an auto-action by name+args:
  revert: actions.revert };
