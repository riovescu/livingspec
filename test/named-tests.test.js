'use strict';
// The tests a record names are looked for in the repository; a name found nowhere is reported.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeRepo, writeSpec, record, requirement, git } = require('./helpers');
const { missingTests, covering } = require('../scaffold/spec/tools/named-tests');

const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* best effort */ } };
function repo(t, opts) {
  const root = makeRepo(opts);
  t.after(() => rm(root));
  return root;
}
const file = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
const put = (root, dir, { meta, body }) => writeSpec(root, `spec/${dir}/${meta.id}.md`, meta, body);
const run = (root, tool, ...args) => spawnSync(process.execPath, [path.join(root, 'spec', 'tools', tool), ...args], { encoding: 'utf8', windowsHide: true });

test('a name is found in tracked and untracked code, by file name, and by its last part', (t) => {
  const root = repo(t);
  file(root, 'test/a.test.js', "test('ticket-never-logged', () => {});\ntest('it reads (and writes) a [tab]', () => {});\n");
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'tests');
  file(root, 'test/B.cs', 'class InvoiceTests { void Exports_once() {} }');
  file(root, 'test/render-page-matches-preview.mjs', '//');
  const names = ['ticket-never-logged', 'it reads (and writes) a [tab]', 'Invoices.InvoiceTests.Exports_once', 'tests/b.py::Exports_once', 'render-page-matches-preview'];
  assert.deepEqual(missingTests(root, names), { missing: [] });
});

test('the spec folder, Markdown and ignored files do not count', (t) => {
  const root = repo(t);
  file(root, 'spec/records/DEC-001.md', 'only-in-the-record');
  file(root, 'spec/notes.txt', 'only-in-the-spec');
  file(root, 'docs/plan.MD', 'only-in-a-plan');
  file(root, '.gitignore', 'out/\n');
  file(root, 'out/x.js', 'only-in-the-build');
  const names = ['only-in-the-record', 'only-in-the-spec', 'only-in-a-plan', 'only-in-the-build'];
  assert.deepEqual(missingTests(root, names), { missing: names });
});

test('a spec in a subfolder looks in the whole repository', (t) => {
  const repoRoot = repo(t);
  const root = path.join(repoRoot, 'product');
  file(root, 'spec/records/DEC-001.md', 'in-the-record');
  file(repoRoot, 'other/t.js', 'beside-the-product');
  assert.deepEqual(missingTests(root, ['beside-the-product', 'in-the-record']), { missing: ['in-the-record'] });
});

test('outside git it says so instead of reporting every name', (t) => {
  const root = repo(t, { git: false });
  const r = missingTests(root, ['a-test']);
  assert.equal(r.missing, undefined);
  assert.match(r.error, /git/);
  assert.deepEqual(missingTests(root, []), { missing: [] });
});

test('ratify warns about a test that is not there, and still ratifies', (t) => {
  const root = repo(t);
  file(root, 'test/a.js', 'there-it-is');
  put(root, 'proposals', requirement('P-006', 'publish', { type: 'decision', tests: ['there-it-is', 'nowhere-to-be-found'] }));
  put(root, 'proposals', requirement('P-007', 'publish', { type: 'decision', tests: ['there-it-is'] }));
  const r = run(root, 'ratify.js', 'P-006');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^warning: DEC-001 names a test not found in this repository: nowhere-to-be-found\r?$/m);
  assert.doesNotMatch(run(root, 'ratify.js', 'P-007').stdout, /not found in this repository/);
});

test('built warns about the requirement and the decisions that implement it', (t) => {
  const root = repo(t);
  put(root, 'records', record('REQ-001', 'requirement', 'publish', { approver: 'Ana', tests: ['gone-one'] }));
  put(root, 'records', record('DEC-001', 'decision', 'publish', { implements: ['REQ-001'], tests: ['gone-two'] }));
  put(root, 'records', record('DEC-002', 'decision', 'publish', { tests: ['gone-three'] }));
  const r = run(root, 'built.js', 'REQ-001');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /warning: REQ-001 names a test not found in this repository: gone-one/);
  assert.match(r.stdout, /warning: DEC-001 names a test not found in this repository: gone-two/);
  assert.doesNotMatch(r.stdout, /gone-three/);
  assert.doesNotMatch(run(root, 'built.js', '--clear', 'REQ-001').stdout, /not found in this repository/);
});

test('impact --gaps lists the records whose tests are not there', (t) => {
  const root = repo(t);
  put(root, 'records', record('DEC-001', 'decision', 'publish', { tests: ['gone-one', 'gone-two'] }));
  put(root, 'records', record('DEC-002', 'decision', 'publish'));
  const r = run(root, 'impact.js', '--gaps');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Agreed records naming tests that are not in this repository:\r?\n {2}DEC-001 · Title of DEC-001: gone-one, gone-two\r?\n\r?\n/);
});

test('a test says which records it covers, in a comment', (t) => {
  const root = repo(t);
  file(root, 'test/a.test.js', "// covers REQ-001, DEC-002 and CON-003\ntest('a', () => {});\n# Covers: dec-004\n// see REQ-009 for why\n");
  file(root, 'docs/plan.md', 'covers REQ-005');
  file(root, 'spec/notes.txt', 'covers REQ-006');
  const { byId, unchecked } = covering(root);
  assert.deepEqual([...byId.keys()].sort(), ['CON-003', 'DEC-002', 'DEC-004', 'REQ-001']);
  assert.deepEqual(byId.get('REQ-001'), ['test/a.test.js:1']);
  assert.deepEqual(byId.get('DEC-004'), ['test/a.test.js:3']);
  assert.deepEqual(unchecked, []);
  assert.match(covering(repo(t, { git: false })).error, /git/);
});

test('gaps counts a covered record as tested, and reports a test covering a record that is gone', (t) => {
  const root = repo(t);
  put(root, 'records', record('DEC-001', 'decision', 'publish'));
  put(root, 'records', record('DEC-002', 'decision', 'publish'));
  put(root, 'records', record('DEC-003', 'decision', 'publish', { status: 'superseded' }));
  file(root, 'test/a.test.js', '// covers DEC-001\n// covers DEC-003, DEC-099\n');
  const out = run(root, 'impact.js', '--gaps').stdout;
  const part = (title) => out.split(`${title}:`)[1].split(/\r?\n\r?\n/)[0];
  assert.doesNotMatch(part('Agreed records with no tests'), /DEC-001/);
  assert.match(part('Agreed records with no tests'), /DEC-002/);
  const stale = part('Tests that cover a record that is superseded or does not exist');
  assert.match(stale, /DEC-003 · .*\[superseded\]: test\/a\.test\.js:2/);
  assert.match(stale, /DEC-099 \(no such record\): test\/a\.test\.js:2/);
  assert.doesNotMatch(stale, /DEC-001/);
  assert.match(run(root, 'impact.js', 'DEC-001').stdout, /Tests:\r?\n {2}test\/a\.test\.js:1 {2}\(covers DEC-001\)/);
});
