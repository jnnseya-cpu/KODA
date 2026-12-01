// KODA — Sentinel GitHub triage. Automated issue/PR/CI triage that stays inside the
// "bounded + draft the rest" contract: it DIAGNOSES and, with --apply, performs only
// additive, reversible actions (add a triage label, post ONE diagnostic comment). It
// NEVER merges, pushes code, closes issues, or edits anyone else's content. A real
// code fix is only ever SUGGESTED in the comment — never applied automatically.
//
// Safety:
//   • Dry-run by default — prints what it would do and touches nothing. --apply posts.
//   • Scoped to one repo (default: the KODA repo); refuses to act without --apply.
//   • Uses `gh api` via execFileSync with ARRAY args (no shell) — no command injection.
//   • Idempotent: skips an item that already carries the triage marker comment.
//   • --max bounds how many items it will touch in a run.
//   • Classifiers are pure + deterministic (no network, no model) and unit-tested.
'use strict';
const { execFileSync } = require('node:child_process');

const DEFAULT_REPO = 'jnnseya-cpu/KODA';
const MARKER = '<!-- koda-sentinel-triage -->';

// ── pure classifiers (offline, deterministic, unit-tested) ─────────────────────
const RULES = [
  { label: 'security', kind: 'security', re: /\b(security|vuln(erabilit|)|exploit|cve-?\d|injection|xss|csrf|rce|auth bypass|token leak|secret leak)\b/i,
    diagnosis: 'Possible security issue — prioritise. Do not post exploit details publicly; verify privately.' },
  { label: 'bug', kind: 'bug', re: /\b(crash|error|exception|stack ?trace|500\b|fails?|broken|regression|cannot|does ?n.?t work|unexpected)\b/i,
    diagnosis: 'Looks like a bug report. Needs a reproduction, expected-vs-actual, and the failing area identified.' },
  { label: 'enhancement', kind: 'enhancement', re: /\b(feature|request|would be nice|please add|support for|enhancement|proposal)\b/i,
    diagnosis: 'Feature request / enhancement. Needs scoping against the roadmap before work.' },
  { label: 'docs', kind: 'docs', re: /\b(docs?|documentation|readme|typo|wording|unclear)\b/i,
    diagnosis: 'Documentation issue. Low-risk; a doc PR likely resolves it.' },
];

// classifyIssue(issue) -> { label, kind, diagnosis }. Falls back to needs-triage.
function classifyIssue(issue = {}) {
  const hay = `${issue.title || ''}\n${issue.body || ''}`;
  for (const r of RULES) if (r.re.test(hay)) return { label: 'triage:' + r.label, kind: r.kind, diagnosis: r.diagnosis };
  return { label: 'triage:needs-triage', kind: 'unknown', diagnosis: 'Could not auto-classify. A human should label and scope this.' };
}

// Map a CI failure signature (from a job-log tail) to a diagnosis + a suggested, NON-
// APPLIED fix direction. Pure string matching over the tail text.
const CI_SIGNATURES = [
  { re: /SyntaxError|Unexpected token|Unexpected identifier/i, cause: 'syntax_error', suggest: 'A syntax error broke the build. Check the file/line in the trace; `node -c <file>` locally.' },
  { re: /\b(\d+) (?:failing|failed)\b|✗ FAIL|assert(ionError)?|expected .* to (?:equal|be)/i, cause: 'test_failure', suggest: 'Tests failed. Re-run the named suite locally and fix the assertion before re-pushing.' },
  { re: /Cannot find module|MODULE_NOT_FOUND|npm ERR!|ERESOLVE|peer dep/i, cause: 'dependency', suggest: 'Dependency/module resolution failed. Verify package.json and the install step.' },
  { re: /ETIMEDOUT|ECONNREFUSED|ENOTFOUND|socket hang up|network/i, cause: 'network_flake', suggest: 'Likely a network flake in CI. Re-run the job once before investigating code.' },
  { re: /ESLint|eslint|lint(ing)? error|Prettier/i, cause: 'lint', suggest: 'Lint failure. Run the linter locally and apply the fixes.' },
  { re: /out of memory|heap|ENOSPC|no space left/i, cause: 'resources', suggest: 'Resource exhaustion in CI (memory/disk). Reduce the job footprint or split it.' },
];
function classifyCheckFailure({ name = '', logsTail = '' } = {}) {
  for (const s of CI_SIGNATURES) if (s.re.test(logsTail)) return { check: name, cause: s.cause, suggest: s.suggest };
  return { check: name, cause: 'unknown', suggest: 'CI failed for an unrecognised reason. Read the full log; do not retry blindly.' };
}

function commentBody(diagnosisLines) {
  return `${MARKER}\n**KODA Sentinel — automated triage**\n\n` +
    diagnosisLines.map((l) => `- ${l}`).join('\n') +
    `\n\n_This is an automated diagnosis. No code was changed. A maintainer reviews and decides the fix._`;
}

// ── gh IO (array args, no shell) ───────────────────────────────────────────────
function gh(args) { return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }); }
function ghJson(apiPath) { try { return JSON.parse(gh(['api', apiPath])); } catch (e) { return { _error: String(e && e.message || e).slice(0, 200) }; }}

function listOpenIssues(repo) {
  const data = ghJson(`repos/${repo}/issues?state=open&per_page=50`);
  if (!Array.isArray(data)) return [];
  return data.filter((i) => !i.pull_request);                    // /issues includes PRs; drop them
}
function listOpenPRs(repo) {
  const data = ghJson(`repos/${repo}/pulls?state=open&per_page=50`);
  return Array.isArray(data) ? data : [];
}
function failingChecks(repo, sha) {
  const data = ghJson(`repos/${repo}/commits/${sha}/check-runs`);
  const runs = (data && Array.isArray(data.check_runs)) ? data.check_runs : [];
  return runs.filter((r) => r.conclusion === 'failure' || r.conclusion === 'timed_out');
}
function alreadyTriaged(repo, number) {
  const data = ghJson(`repos/${repo}/issues/${number}/comments?per_page=100`);
  return Array.isArray(data) && data.some((c) => typeof c.body === 'string' && c.body.includes(MARKER));
}
function ensureLabel(repo, name) {
  try { execFileSync('gh', ['api', '-X', 'POST', `repos/${repo}/labels`, '-f', `name=${name}`, '-f', 'color=ededed'], { encoding: 'utf8' }); }
  catch { /* 422 already exists — fine */ }
}
function addLabel(repo, number, label) {
  ensureLabel(repo, label);
  try { execFileSync('gh', ['api', '-X', 'POST', `repos/${repo}/issues/${number}/labels`, '-f', `labels[]=${label}`], { encoding: 'utf8' }); return true; }
  catch { return false; }
}
function postComment(repo, number, body) {
  try { execFileSync('gh', ['api', '-X', 'POST', `repos/${repo}/issues/${number}/comments`, '-f', `body=${body}`], { encoding: 'utf8' }); return true; }
  catch { return false; }
}

// ── run ────────────────────────────────────────────────────────────────────────
function run(opts = {}) {
  const repo = opts.repo || DEFAULT_REPO;
  const apply = opts.apply === true;
  const max = Math.max(1, Math.min(50, Number(opts.max) || 10));
  const report = { repo, apply, issues: [], prs: [], acted: 0, skipped: 0 };

  for (const issue of listOpenIssues(repo)) {
    if (report.acted >= max) break;
    const c = classifyIssue(issue);
    const item = { number: issue.number, title: issue.title, ...c, action: apply ? 'pending' : 'dry-run' };
    if (apply) {
      if (alreadyTriaged(repo, issue.number)) { item.action = 'skipped:already-triaged'; report.skipped++; }
      else {
        const labelled = addLabel(repo, issue.number, c.label);
        const commented = postComment(repo, issue.number, commentBody([`**Classification:** ${c.kind}`, c.diagnosis]));
        item.action = (labelled || commented) ? 'triaged' : 'failed';
        if (labelled || commented) report.acted++;
      }
    }
    report.issues.push(item);
  }

  for (const pr of listOpenPRs(repo)) {
    if (report.acted >= max) break;
    const sha = pr.head && pr.head.sha; if (!sha) continue;
    const fails = failingChecks(repo, sha);
    if (!fails.length) continue;
    const diags = fails.map((f) => classifyCheckFailure({ name: f.name, logsTail: (f.output && (f.output.summary || f.output.title)) || '' }));
    const item = { number: pr.number, title: pr.title, failing: diags, action: apply ? 'pending' : 'dry-run' };
    if (apply) {
      if (alreadyTriaged(repo, pr.number)) { item.action = 'skipped:already-triaged'; report.skipped++; }
      else {
        const commented = postComment(repo, pr.number, commentBody(diags.map((d) => `**CI \`${d.check}\`** (${d.cause}): ${d.suggest}`)));
        item.action = commented ? 'triaged' : 'failed';
        if (commented) report.acted++;
      }
    }
    report.prs.push(item);
  }
  return report;
}

// CLI entry — only runs when invoked directly, so requiring this file for its pure
// classifiers (tests) never performs any IO.
if (require.main === module) {
  const argv = process.argv.slice(2);
  const opts = { apply: argv.includes('--apply') };
  const ri = argv.indexOf('--repo'); if (ri >= 0 && argv[ri + 1]) opts.repo = argv[ri + 1];
  const mi = argv.indexOf('--max'); if (mi >= 0 && argv[mi + 1]) opts.max = argv[mi + 1];
  if (!execFileSync('bash', ['-lc', 'command -v gh || true'], { encoding: 'utf8' }).trim()) {
    console.error('gh CLI not found — GitHub triage needs `gh api` access.'); process.exit(2);
  }
  const rep = run(opts);
  console.log(JSON.stringify(rep, null, 2));
  if (!opts.apply) console.log('\n(dry-run — nothing was posted. Re-run with --apply to add labels + diagnostic comments.)');
}

module.exports = { classifyIssue, classifyCheckFailure, commentBody, run, MARKER, DEFAULT_REPO };
