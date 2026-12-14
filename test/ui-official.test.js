'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeRepo, writeSpec, question, requirement, git } = require('./helpers');
const { makeOfficial } = require('../scaffold/spec/tools/ui-official');

function repo(t) {
  const root = makeRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const put = (root, dir, { meta, body }) => writeSpec(root, `spec/${dir}/${meta.id}.md`, meta, body);
const commitAll = (root, msg) => { git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', msg); };
const count = (root) => Number(git(root, 'rev-list', '--count', 'HEAD').trim());

test('ratifies approved proposals and commits only their changes', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-006', 'publish', { approver: 'Ana', title: 'Publish a page' }));
  put(root, 'proposals', requirement('P-007', 'publish', { approver: 'Ana', title: 'Unpublish a page' }));
  put(root, 'questions', question('Q-009', 'other'));
  fs.writeFileSync(path.join(root, 'README.md'), 'hello\n');
  commitAll(root, 'fixtures');
  fs.appendFileSync(path.join(root, 'spec', 'questions', 'Q-009.md'), '\nunrelated edit\n');
  fs.appendFileSync(path.join(root, 'README.md'), 'unrelated edit\n');

  const result = makeOfficial(root, 'publish');
  assert.deepEqual(result.made.map((m) => m.record), ['REQ-001', 'REQ-002']);
  assert.deepEqual(result.made.map((m) => m.proposal), ['P-006', 'P-007']);
  assert.deepEqual(result.made.map((m) => m.title), ['Publish a page', 'Unpublish a page']);
  assert.deepEqual(result.failed, []);
  assert.equal(result.review, false);
  assert.equal(result.commit, git(root, 'rev-parse', '--short', 'HEAD').trim());

  const files = git(root, 'show', '--no-renames', '--name-only', '--pretty=format:', 'HEAD').split('\n').filter(Boolean);
  assert.ok(files.includes('spec/records/REQ-001.md'));
  assert.ok(files.includes('spec/records/REQ-002.md'));
  assert.ok(files.includes('spec/INDEX.md'));
  assert.ok(files.includes('spec/proposals/P-006.md'));
  assert.ok(files.includes('spec/proposals/P-007.md'));
  assert.ok(!files.includes('spec/questions/Q-009.md'));
  assert.ok(!files.includes('README.md'));
  assert.equal(git(root, 'log', '-1', '--format=%s').trim(), 'spec: ratify REQ-001 REQ-002 (Publish)');
  const status = git(root, 'status', '--porcelain');
  assert.match(status, / M README\.md/);
  assert.match(status, / M spec\/questions\/Q-009\.md/);
});

test('a failing proposal is reported in product language and others still land', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-006', 'publish', { approver: 'Ana', 'depends-on': ['[[DEC-099]]'] }));
  put(root, 'proposals', requirement('P-007', 'publish', { approver: 'Ana' }));
  commitAll(root, 'fixtures');

  const result = makeOfficial(root, 'publish');
  assert.equal(result.made.length, 1);
  assert.equal(result.made[0].proposal, 'P-007');
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].proposal, 'P-006');
  assert.equal(result.failed[0].reason, 'it relies on something not yet agreed');
  const sidecar = fs.readFileSync(path.join(root, 'spec', 'proposals', 'P-006.md.review.yaml'), 'utf8');
  assert.match(sidecar, /@claude Making this official failed: /);
  assert.match(sidecar, /DEC-099/);
  // The failure note is not part of the commit.
  const files = git(root, 'show', '--no-renames', '--name-only', '--pretty=format:', 'HEAD').split('\n').filter(Boolean);
  assert.ok(!files.some((f) => f.endsWith('.review.yaml')));
  assert.ok(!files.includes('spec/proposals/P-006.md'));
});

test('maps other failures to product language', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-006', 'publish', { approver: 'Ana', todo: true }));
  commitAll(root, 'fixtures');
  const result = makeOfficial(root, 'publish');
  assert.equal(result.failed[0].reason, 'it still has unfinished parts');
  assert.equal(result.commit, null);
});

test('official is idempotent when nothing is approved', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-006', 'publish', { approver: 'Ana' }));
  commitAll(root, 'fixtures');
  assert.equal(makeOfficial(root, 'publish').made.length, 1);
  const before = count(root);
  const again = makeOfficial(root, 'publish');
  assert.deepEqual(again.made, []);
  assert.equal(again.commit, null);
  assert.equal(count(root), before);
});

test('unapproved proposals are left alone', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-006', 'publish', { approver: 'Ana' }));
  put(root, 'proposals', requirement('P-007', 'publish'));
  put(root, 'proposals', requirement('P-008', 'other', { approver: 'Ana' }));
  commitAll(root, 'fixtures');
  const result = makeOfficial(root, 'publish');
  assert.deepEqual(result.made.map((m) => m.proposal), ['P-006']);
  assert.ok(fs.existsSync(path.join(root, 'spec', 'proposals', 'P-007.md')));
  assert.ok(fs.existsSync(path.join(root, 'spec', 'proposals', 'P-008.md')));
});

test('commit: false ratifies without committing', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-006', 'publish', { approver: 'Ana' }));
  commitAll(root, 'fixtures');
  const before = count(root);
  const result = makeOfficial(root, 'publish', { commit: false });
  assert.equal(result.made.length, 1);
  assert.equal(result.commit, null);
  assert.equal(count(root), before);
});

const listed = (root, ...args) => git(root, 'show', '--no-renames', '--name-only', '--pretty=format:', ...args, 'HEAD').split('\n').filter(Boolean);

test('a failing commit is reported, not thrown, and the index is put back', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-006', 'publish', { approver: 'Ana' }));
  commitAll(root, 'fixtures');
  fs.writeFileSync(path.join(root, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho "hook says no" >&2\nexit 1\n', { mode: 0o755 });
  const before = count(root);

  const result = makeOfficial(root, 'publish');
  assert.equal(result.made.length, 1);
  assert.equal(result.commit, null);
  assert.match(result.commitError, /hook says no|pre-commit|hook/i);
  assert.equal(count(root), before);
  assert.equal(git(root, 'diff', '--cached', '--name-only').trim(), '');
  // The ratified files are still there, uncommitted.
  assert.ok(fs.existsSync(path.join(root, 'spec', 'records', 'REQ-001.md')));
});

test('index errors after a successful ratify keep the record, with a warning and a note on it', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-006', 'publish', { approver: 'Ana' }));
  // build-index rejects this question's status, after ratify has already written the record
  put(root, 'questions', question('Q-009', 'other', { status: 'bogus' }));
  commitAll(root, 'fixtures');

  const result = makeOfficial(root, 'publish');
  assert.equal(result.made.length, 1);
  assert.equal(result.made[0].record, 'REQ-001');
  assert.match(result.made[0].warning, /Q-009.*status must be/);
  assert.deepEqual(result.failed, []);
  const note = fs.readFileSync(path.join(root, 'spec', 'records', 'REQ-001.md.review.yaml'), 'utf8');
  assert.match(note, /@claude/);
  assert.match(note, /status must be/);
  // The note is not part of the commit.
  assert.ok(result.commit);
  assert.ok(!listed(root).some((f) => f.endsWith('.review.yaml')));
  assert.ok(listed(root).includes('spec/records/REQ-001.md'));
});

test('files staged before the call stay staged and are not committed', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-006', 'publish', { approver: 'Ana' }));
  put(root, 'questions', question('Q-009', 'other'));
  fs.writeFileSync(path.join(root, 'other.txt'), 'one\n');
  commitAll(root, 'fixtures');
  fs.appendFileSync(path.join(root, 'spec', 'questions', 'Q-009.md'), '\nstaged edit\n');
  fs.appendFileSync(path.join(root, 'other.txt'), 'staged edit\n');
  git(root, 'add', 'spec/questions/Q-009.md', 'other.txt');

  const result = makeOfficial(root, 'publish');
  assert.equal(result.made.length, 1);
  assert.ok(result.commit);
  const files = listed(root);
  assert.ok(!files.includes('spec/questions/Q-009.md'));
  assert.ok(!files.includes('other.txt'));
  assert.deepEqual(git(root, 'diff', '--cached', '--name-only').split('\n').filter(Boolean).sort(), ['other.txt', 'spec/questions/Q-009.md']);
});

test('works when the spec lives in a subfolder of the git repository', (t) => {
  const inner = makeRepo({ git: false });
  const outer = fs.mkdtempSync(path.join(require('os').tmpdir(), 'living-spec-outer-'));
  t.after(() => { fs.rmSync(inner, { recursive: true, force: true }); fs.rmSync(outer, { recursive: true, force: true }); });
  const root = path.join(outer, 'app');
  fs.cpSync(inner, root, { recursive: true });
  git(outer, 'init', '-q');
  git(outer, 'config', 'user.name', 'Test User');
  git(outer, 'config', 'user.email', 'test@example.com');
  git(outer, 'config', 'commit.gpgsign', 'false');
  put(root, 'proposals', requirement('P-006', 'publish', { approver: 'Ana' }));
  fs.writeFileSync(path.join(outer, 'README.md'), 'hello\n');
  commitAll(outer, 'fixtures');
  fs.appendFileSync(path.join(outer, 'README.md'), 'unrelated\n');
  fs.appendFileSync(path.join(root, 'spec', 'GLOSSARY.md'), '\nunrelated\n');

  const result = makeOfficial(root, 'publish');
  assert.equal(result.made.length, 1);
  assert.ok(result.commit);
  const files = listed(outer);
  assert.deepEqual(files.sort(), ['app/spec/INDEX.md', 'app/spec/proposals/P-006.md', 'app/spec/records/REQ-001.md']);
  assert.match(git(outer, 'status', '--porcelain'), / M README\.md/);
  assert.match(git(outer, 'status', '--porcelain'), / M app\/spec\/GLOSSARY\.md/);
});

test('a proposal or question written while ratify runs is not committed', (t) => {
  const root = repo(t);
  const { runRatify } = require('../scaffold/spec/tools/ui-official');
  put(root, 'proposals', requirement('P-006', 'publish', { approver: 'Ana', answers: ['[[Q-005]]'] }));
  put(root, 'questions', question('Q-005', 'publish', { status: 'answered' }));
  put(root, 'questions', question('Q-009', 'other'));
  fs.writeFileSync(path.join(root, 'spec', 'proposals', 'P-006.md.review.yaml'), 'mrsf_version: "1.0"\ndocument: P-006.md\ncomments: []\n');
  fs.writeFileSync(path.join(root, 'spec', 'questions', 'Q-005.md.review.yaml'), 'mrsf_version: "1.0"\ndocument: Q-005.md\ncomments: []\n');
  commitAll(root, 'fixtures');

  // Claude or Obsidian writes while ratify runs: a new proposal, and an edit to an unrelated question.
  const result = makeOfficial(root, 'publish', {
    runRatify: (r, id) => {
      const run = runRatify(r, id);
      put(root, 'proposals', requirement('P-050', 'publish', { title: 'Written meanwhile' }));
      fs.appendFileSync(path.join(root, 'spec', 'questions', 'Q-009.md'), '\nwritten meanwhile\n');
      return run;
    },
  });
  assert.equal(result.made.length, 1);
  assert.ok(result.commit);
  const files = listed(root).sort();
  assert.deepEqual(files, [
    'spec/INDEX.md',
    'spec/proposals/P-006.md',
    'spec/proposals/P-006.md.review.yaml',
    'spec/questions/Q-005.md',
    'spec/questions/Q-005.md.review.yaml',
    'spec/records/REQ-001.md',
    'spec/records/REQ-001.md.review.yaml',
  ]);
  const status = git(root, 'status', '--porcelain', '--untracked-files=all');
  assert.match(status, /\?\? spec\/proposals\/P-050\.md/);
  assert.match(status, / M spec\/questions\/Q-009\.md/);
});

test('failure notes are developer threads: tagged @claude, no x_living_spec kind', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-006', 'publish', { approver: 'Ana', todo: true }));
  commitAll(root, 'fixtures');
  makeOfficial(root, 'publish');
  const sidecar = fs.readFileSync(path.join(root, 'spec', 'proposals', 'P-006.md.review.yaml'), 'utf8');
  assert.match(sidecar, /@claude Making this official failed: /);
  assert.doesNotMatch(sidecar, /x_living_spec/);
});
