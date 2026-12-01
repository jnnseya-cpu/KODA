// KODA — Sentinel GitHub triage: pure-classifier tests (offline, no network).
// Requiring triage.js runs no IO (CLI is guarded by require.main), so this is safe
// in the gate. It proves the deterministic classification + the safety invariants of
// the generated comment (carries the marker, states no code was changed).
'use strict';
const t = require('./triage');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗ FAIL ' + m); } };

// issue classification
ok(t.classifyIssue({ title: 'App crashes with 500 on login', body: '' }).label === 'triage:bug', 'bug classified');
ok(t.classifyIssue({ title: 'Possible XSS in search box', body: 'reflected' }).kind === 'security', 'security classified (priority)');
ok(t.classifyIssue({ title: 'Please add dark mode', body: 'feature request' }).label === 'triage:enhancement', 'enhancement classified');
ok(t.classifyIssue({ title: 'Typo in README', body: '' }).label === 'triage:docs', 'docs classified');
ok(t.classifyIssue({ title: 'hmm', body: 'thoughts?' }).label === 'triage:needs-triage', 'unknown → needs-triage');
// security takes precedence over generic bug wording
ok(t.classifyIssue({ title: 'security: crash leaks token', body: '' }).kind === 'security', 'security precedence over bug');

// CI failure classification
ok(t.classifyCheckFailure({ name: 'build', logsTail: 'SyntaxError: Unexpected token }' }).cause === 'syntax_error', 'CI syntax error');
ok(t.classifyCheckFailure({ name: 'test', logsTail: '3 failing\n  ✗ FAIL x' }).cause === 'test_failure', 'CI test failure');
ok(t.classifyCheckFailure({ name: 'test', logsTail: 'Cannot find module "foo"' }).cause === 'dependency', 'CI dependency failure');
ok(t.classifyCheckFailure({ name: 'e2e', logsTail: 'ECONNREFUSED 127.0.0.1:4600' }).cause === 'network_flake', 'CI network flake');
ok(t.classifyCheckFailure({ name: 'lint', logsTail: 'ESLint found 4 problems' }).cause === 'lint', 'CI lint failure');
ok(t.classifyCheckFailure({ name: 'x', logsTail: 'totally novel output' }).cause === 'unknown', 'CI unknown → safe default');

// comment safety invariants
const body = t.commentBody(['**Classification:** bug', 'needs repro']);
ok(body.includes(t.MARKER), 'comment carries idempotency marker');
ok(/no code was changed/i.test(body), 'comment states no code was changed (bounded contract)');

console.log(`triage: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
