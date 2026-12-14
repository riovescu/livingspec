'use strict';
// Links to a ratified proposal follow it to its record.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeRepo, writeSpec, record, requirement, question, git } = require('./helpers');
const lib = require('../scaffold/spec/tools/lib');
const st = require('../scaffold/spec/tools/ui-state');
const { readModel, approveArea, clearStaleApprovals } = require('../scaffold/spec/tools/ui-spec');
const { makeOfficial } = require('../scaffold/spec/tools/ui-official');
const { rewrite } = require('../scaffold/spec/tools/links');
const { build } = require('../scaffold/spec/tools/build-index');

const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* best effort */ } };
function repo(t, opts = { git: false }) {
  const root = makeRepo(opts);
  t.after(() => rm(root));
  return root;
}
const put = (root, dir, { meta, body }) => writeSpec(root, `spec/${dir}/${meta.id}.md`, meta, body);
const text = (root, rel) => fs.readFileSync(path.join(root, 'spec', rel), 'utf8');
const meta = (root, rel) => lib.parse(text(root, rel)).meta;
const decision = (id, extra) => requirement(id, 'publish', { type: 'decision', ...extra });
const ratify = (root, id) => {
  const r = spawnSync(process.execPath, [path.join(root, 'spec', 'tools', 'ratify.js'), id], { encoding: 'utf8', windowsHide: true });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

test('rewrite changes links of every form and nothing else', () => {
  const map = new Map([['P-036', 'DEC-007']]);
  const same = (s) => assert.equal(rewrite(s, map), s);
  assert.equal(rewrite('See [[P-036]] and [[p-036]].', map), 'See [[DEC-007]] and [[DEC-007]].');
  assert.equal(rewrite('[[proposals/P-036|the idea]]', map), '[[records/DEC-007|the idea]]');
  assert.equal(rewrite('[[spec/proposals/P-036.md#Why]]', map), '[[spec/records/DEC-007.md#Why]]');
  assert.equal(rewrite('[[P-036#Why|P-036]] [[P-036|P-036]]', map), '[[DEC-007#Why|P-036]] [[DEC-007|DEC-007]]');
  for (const s of ['P-036 in plain text', '[[P-0361]]', '[[P-037]]', '[[sources/P-036.md]]', '[[XP-036]]', '[P-036](x)']) same(s);
  assert.equal(
    rewrite('---\nid: P-036\nfrom: P-036\norigins: [P-036]\ntitle: P-036\ndepends-on: [P-036, "[[P-036]]", REQ-001]\nimplements:\n  - P-036\n---\nP-036\n', map),
    '---\nid: P-036\nfrom: P-036\norigins: [P-036]\ntitle: P-036\ndepends-on: [DEC-007, "[[DEC-007]]", REQ-001]\nimplements:\n  - DEC-007\n---\nP-036\n');
  const bom = '﻿---\r\nid: X\r\namends: P-036\r\n---\r\n[[P-036]]\r\n';
  assert.equal(rewrite(bom, map), '﻿---\r\nid: X\r\namends: DEC-007\r\n---\r\n[[DEC-007]]\r\n');
});

test('ratifying points links at the new record, in the spec only', (t) => {
  const root = repo(t);
  put(root, 'proposals', decision('P-036', { statement: 'This is [[P-036]].' }));
  put(root, 'proposals', decision('P-037', { statement: 'Rests on [[P-036]].', 'depends-on': ['P-036'] }));
  put(root, 'records', record('DEC-001', 'decision', 'publish', { statement: 'Until [[P-036]].' }));
  put(root, 'questions', question('Q-001', 'publish', { body: '## Situation\n\n[[P-036]]\n' }));
  fs.appendFileSync(path.join(root, 'spec', 'GLOSSARY.md'), '\n**Tab**: see [[P-036]].\n');
  fs.writeFileSync(path.join(root, 'spec', 'CORE.md'), '# Core\r\n\r\n[[P-036]]\r\n');
  fs.writeFileSync(path.join(root, 'spec', 'sources', 'a.md'), '[[P-036]]\n');
  const r = ratify(root, 'P-036');
  assert.equal(r.code, 0, r.err);
  assert.match(text(root, 'records/DEC-002.md'), /This is \[\[DEC-002\]\]\./);
  assert.match(text(root, 'proposals/P-037.md'), /Rests on \[\[DEC-002\]\]\./);
  assert.deepEqual(meta(root, 'proposals/P-037.md')['depends-on'], ['DEC-002']);
  for (const f of ['records/DEC-001.md', 'questions/Q-001.md', 'GLOSSARY.md']) assert.match(text(root, f), /\[\[DEC-002\]\]/, f);
  assert.equal(text(root, 'CORE.md'), '# Core\r\n\r\n[[DEC-002]]\r\n');
  assert.equal(text(root, 'sources/a.md'), '[[P-036]]\n');
  assert.match(r.out, /^relinked spec\/proposals\/P-037\.md$/m);
  assert.equal(ratify(root, 'P-037').code, 0);
});

test('an earlier dangling link is put right by the next ratification', (t) => {
  const root = repo(t);
  put(root, 'records', record('REQ-017', 'requirement', 'publish', { approver: 'Bob', from: 'P-040', origins: ['P-033'] }));
  put(root, 'records', record('REQ-010', 'requirement', 'publish', { approver: 'Bob', statement: 'The General tab, [[P-033]].' }));
  put(root, 'proposals', decision('P-050'));
  assert.ok(build(root).warnings.some((w) => /REQ-010\.md: links \[\[P-033\]\].*REQ-017/.test(w)));
  assert.equal(ratify(root, 'P-050').code, 0);
  assert.match(text(root, 'records/REQ-010.md'), /\[\[REQ-017\]\]/);
  assert.ok(!build(root).warnings.some((w) => /P-033/.test(w)));
});

test('a link to an open proposal, or to one two records claim, is left alone', (t) => {
  const root = repo(t);
  put(root, 'records', record('DEC-001', 'decision', 'publish', { from: 'P-009', statement: '[[P-009]] [[P-060]]' }));
  put(root, 'records', record('DEC-002', 'decision', 'publish', { from: 'P-009' }));
  put(root, 'records', record('DEC-003', 'decision', 'publish', { from: 'P-060' }));
  put(root, 'proposals', decision('P-060'));
  put(root, 'proposals', decision('P-061'));
  const r = ratify(root, 'P-061');
  assert.equal(r.code, 0, r.err);
  assert.match(text(root, 'records/DEC-001.md'), /\[\[P-009\]\] \[\[P-060\]\]/);
  assert.match(r.out, /warning: spec\/records\/DEC-001\.md: links \[\[P-009\]\], which two records/);
});

test('amending never makes a record depend on itself', (t) => {
  const root = repo(t);
  put(root, 'records', record('REQ-005', 'requirement', 'publish', { approver: 'Ana' }));
  put(root, 'proposals', requirement('P-004', 'publish', { approver: 'Ana', amends: 'REQ-005' }));
  put(root, 'proposals', requirement('P-009', 'publish', { approver: 'Ana', amends: 'REQ-005', 'depends-on': ['P-004'] }));
  assert.equal(ratify(root, 'P-004').code, 0);
  const r = ratify(root, 'P-009');
  assert.equal(r.code, 0, r.err);
  assert.equal(meta(root, 'records/REQ-005.md')['depends-on'], undefined);
  assert.deepEqual(meta(root, 'records/REQ-005.md').origins, ['P-105', 'P-004']);
});

test('an approval survives the rewriting of a link, and not a change of wording', (t) => {
  const root = repo(t);
  const store = st.approvalStore(st.sessionDir(root));
  put(root, 'proposals', decision('P-036'));
  const file = put(root, 'proposals', requirement('P-043', 'artifacts', { statement: 'As in [[P-036]].' }));
  assert.deepEqual(approveArea(root, 'artifacts', 'Ana', store), { approved: ['P-043'] });
  assert.equal(ratify(root, 'P-036').code, 0);
  assert.match(text(root, 'proposals/P-043.md'), /\[\[DEC-001\]\]/);
  assert.deepEqual(clearStaleApprovals(root, store), []);
  assert.equal(readModel(root).features[0].proposals[0].approver, 'Ana');
  fs.writeFileSync(file, text(root, 'proposals/P-043.md').replace('As in', 'Unlike'));
  assert.deepEqual(clearStaleApprovals(root, store), ['P-043']);
});

test('ratify works where no page was ever opened, and makes no session folder', (t) => {
  const root = repo(t);
  put(root, 'proposals', decision('P-036'));
  put(root, 'proposals', requirement('P-043', 'artifacts', { approver: 'Ana', statement: 'As in [[P-036]].' }));
  assert.equal(ratify(root, 'P-036').code, 0);
  assert.equal(fs.existsSync(path.join(st.home(), st.projectKey(root))), false);
});

test('a comment that quotes a rewritten link is reported', (t) => {
  const root = repo(t);
  put(root, 'proposals', decision('P-036'));
  const file = put(root, 'records', record('DEC-001', 'decision', 'publish', { statement: 'Until [[P-036]].' }));
  fs.writeFileSync(`${file}.review.yaml`, 'mrsf_version: "1.0"\ndocument: records/DEC-001.md\ncomments:\n  - id: a\n    author: Ana\n    timestamp: 2026-11-22T17:55:13Z\n    text: why\n    selected_text: "Until [[P-036]]."\n    resolved: false\n');
  assert.match(ratify(root, 'P-036').out, /warning: spec\/records\/DEC-001\.md: 1 open comment\(s\) quote a link/);
});

test('make official takes proposals in the order they depend on each other', (t) => {
  const root = repo(t, { git: true });
  put(root, 'proposals', requirement('P-003', 'publish', { approver: 'Ana', 'depends-on': ['P-004'] }));
  put(root, 'proposals', requirement('P-004', 'publish', { approver: 'Ana' }));
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'fixtures');
  const result = makeOfficial(root, 'publish');
  assert.deepEqual(result.failed, []);
  assert.deepEqual(result.made.map((m) => m.proposal), ['P-004', 'P-003']);
  assert.deepEqual(meta(root, 'records/REQ-002.md')['depends-on'], ['REQ-001']);
});

test('make official still ends when proposals depend on each other in a circle', (t) => {
  const root = repo(t, { git: true });
  put(root, 'proposals', requirement('P-003', 'publish', { approver: 'Ana', 'depends-on': ['P-004'] }));
  put(root, 'proposals', requirement('P-004', 'publish', { approver: 'Ana', 'depends-on': ['P-003'] }));
  assert.equal(makeOfficial(root, 'publish').failed.length, 2);
});

test('make official commits a relinked file only when it was clean', (t) => {
  const root = repo(t, { git: true });
  put(root, 'proposals', requirement('P-003', 'publish', { approver: 'Ana' }));
  put(root, 'records', record('DEC-001', 'decision', 'other', { statement: '[[P-003]]' }));
  put(root, 'records', record('DEC-002', 'decision', 'other', { statement: '[[P-003]]' }));
  put(root, 'proposals', decision('P-008', { statement: '[[P-003]]', area: 'other' }));
  put(root, 'proposals', decision('P-009', { statement: '[[P-003]]', area: 'other' }));
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'fixtures');
  for (const f of ['records/DEC-002.md', 'proposals/P-009.md']) fs.appendFileSync(path.join(root, 'spec', f), '\nSomebody is writing here.\n');
  const result = makeOfficial(root, 'publish');
  assert.ok(result.commit);
  const files = git(root, 'show', '--no-renames', '--name-only', '--pretty=format:', 'HEAD').split('\n').filter(Boolean);
  assert.ok(files.includes('spec/records/DEC-001.md'));
  assert.ok(files.includes('spec/proposals/P-008.md'));
  assert.ok(!files.includes('spec/records/DEC-002.md'));
  assert.ok(!files.includes('spec/proposals/P-009.md'));
  for (const f of ['records/DEC-002.md', 'proposals/P-009.md']) assert.match(text(root, f), /\[\[REQ-001\]\][\s\S]*Somebody/, f);
});
