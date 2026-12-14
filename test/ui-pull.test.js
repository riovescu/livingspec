'use strict';
// "Get latest" from the page (spec/tools/ui-pull.js), on real temp repos: the runs that go well, then
// clashes, rollback and leftovers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeRepo, git, shared, pushTwo } = require('./helpers');
const {
  getLatest, leftover, halfDone, stuckMessage, STASH_PREFIX,
} = require('../scaffold/spec/tools/ui-pull');

const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* best effort */ } };
const tmp = (t, prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); t.after(() => rm(d)); return d; };
const branchOf = (root) => git(root, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
// Line endings differ between machines (git may check files out with CRLF); the content is what counts.
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
const write = (root, rel, text) => fs.writeFileSync(path.join(root, rel), text);
const stashes = (root) => git(root, 'stash', 'list', '--format=%gs').split('\n').filter(Boolean);
const finished = (steps) => steps.filter((s) => s.state !== 'doing').map((s) => [s.key, s.state]);

test('a clean copy gets the changes', async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  const steps = [];
  const r = await getLatest(root, (s) => steps.push(s));
  assert.equal(r.result, 'done');
  assert.equal(r.kind, null);
  assert.equal(r.got, 2); assert.equal(r.gotSpec, 1);
  assert.equal(r.branch, branchOf(root));
  assert.equal(r.message, `Got 2 changes from ${branchOf(root)} (1 to the spec).`);
  assert.equal(git(root, 'rev-parse', 'HEAD'), git(other, 'rev-parse', 'HEAD'));
  assert.notEqual(r.before, git(root, 'rev-parse', 'HEAD').trim());
  assert.deepEqual(finished(steps), [['check', 'done'], ['aside', 'skipped'], ['bring', 'done'], ['back', 'skipped']]);
  assert.deepEqual(steps.map((s) => s.text), [
    'Checking the shared copy…', 'Checked the shared copy',
    'Setting your unsaved changes aside…', 'No unsaved changes to set aside',
    'Bringing in 2 changes…', 'Brought in 2 changes',
    'Nothing to put back',
  ]);
});

test('unsaved changes are carried across: tracked, staged and new files', async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  write(root, 'spec/GLOSSARY.md', `${read(root, 'spec/GLOSSARY.md')}\nmy edit\n`);
  write(root, 'staged.txt', 'staged\n'); git(root, 'add', 'staged.txt');
  write(root, 'untracked.txt', 'untracked\n');
  const steps = [];
  const r = await getLatest(root, (s) => steps.push(s));
  assert.equal(r.result, 'done');
  assert.ok(read(root, 'spec/GLOSSARY.md').endsWith('my edit\n'));
  assert.equal(read(root, 'staged.txt'), 'staged\n');
  assert.equal(read(root, 'untracked.txt'), 'untracked\n');
  assert.equal(read(root, 'README.md'), 'code\n'); // and what the other copy shared is here
  assert.deepEqual(stashes(root), []);
  assert.ok(r.message.endsWith(' Your own changes are back in place.'));
  assert.equal(r.message, `Got 2 changes from ${branchOf(root)} (1 to the spec). Your own changes are back in place.`);
  assert.equal(steps.find((s) => s.key === 'aside' && s.state === 'done').text, 'Set your unsaved changes aside (3 files)');
  assert.deepEqual(finished(steps), [['check', 'done'], ['aside', 'done'], ['bring', 'done'], ['back', 'done']]);
  assert.equal(steps.find((s) => s.key === 'back' && s.state === 'done').text, 'Put your changes back');
});

test('one unsaved file is "1 file", and one new change is "1 change"', async (t) => {
  const { root, other } = shared(t);
  write(other, 'README.md', 'code\n'); git(other, 'add', '-A'); git(other, 'commit', '-q', '-m', 'code change'); git(other, 'push', '-q');
  write(root, 'untracked.txt', 'x\n');
  const steps = [];
  const r = await getLatest(root, (s) => steps.push(s));
  assert.equal(r.message, `Got 1 change from ${branchOf(root)} (0 to the spec). Your own changes are back in place.`);
  assert.equal(steps.find((s) => s.key === 'aside' && s.state === 'done').text, 'Set your unsaved changes aside (1 file)');
  assert.equal(steps.find((s) => s.key === 'bring' && s.state === 'doing').text, 'Bringing in 1 change…');
});

test('a file staged as one version and edited to another comes back as both', async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  write(root, 'spec/GLOSSARY.md', 'staged version\n'); git(root, 'add', 'spec/GLOSSARY.md');
  write(root, 'spec/GLOSSARY.md', 'edited version\n');
  assert.match(git(root, 'status', '--porcelain'), /^MM spec\/GLOSSARY\.md$/m);
  const r = await getLatest(root);
  assert.equal(r.result, 'done');
  assert.ok(r.message.endsWith(' Your own changes are back in place.'));
  assert.equal(git(root, 'show', ':spec/GLOSSARY.md').replace(/\r\n/g, '\n'), 'staged version\n');
  assert.equal(read(root, 'spec/GLOSSARY.md'), 'edited version\n');
  assert.match(git(root, 'status', '--porcelain'), /^MM spec\/GLOSSARY\.md$/m);
  assert.equal(read(root, 'README.md'), 'code\n');
  assert.deepEqual(stashes(root), []);
});

test('a staged change that no longer fits as staged still comes back, unstaged', async (t) => {
  const { root, other } = shared(t);
  write(root, 'list.txt', '1\n2\n3\n4\n5\n6\n'); git(root, 'add', 'list.txt'); git(root, 'commit', '-q', '-m', 'list'); git(root, 'push', '-q');
  git(other, 'pull', '-q');
  write(other, 'list.txt', 'ONE\n2\n3\n4\n5\n6\n'); git(other, 'commit', '-q', '-am', 'their line'); git(other, 'push', '-q');
  // Two lines apart: the content combines, but the staged change alone no longer applies on top.
  write(root, 'list.txt', '1\n2\nTHREE\n4\n5\n6\n'); git(root, 'add', 'list.txt');
  const r = await getLatest(root);
  assert.equal(r.result, 'done');
  assert.ok(r.message.endsWith(' Your own changes are back in place.'));
  assert.equal(read(root, 'list.txt'), 'ONE\n2\nTHREE\n4\n5\n6\n');
  assert.match(git(root, 'status', '--porcelain'), /^ M list\.txt$/m);
  assert.deepEqual(stashes(root), []);
});

test('local commits not shared yet are kept on top', async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  write(root, 'mine.txt', 'mine\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'my own commit');
  const r = await getLatest(root);
  assert.equal(r.result, 'done');
  assert.equal(git(root, 'rev-list', '--count', '@{u}..HEAD').trim(), '1');
  assert.equal(git(root, 'rev-list', '--count', 'HEAD..@{u}').trim(), '0');
  assert.equal(read(root, 'mine.txt'), 'mine\n');
  assert.equal(read(root, 'README.md'), 'code\n');
});

test('nothing new', async (t) => {
  const { root } = shared(t);
  const head = git(root, 'rev-parse', 'HEAD').trim();
  const r = await getLatest(root);
  assert.equal(r.result, 'nothing');
  assert.equal(r.message, 'There is nothing new to get.');
  assert.equal(r.before, head);
  assert.equal(r.got, 0);
});

test('no upstream', async (t) => {
  const root = makeRepo(); t.after(() => rm(root));
  const r = await getLatest(root);
  assert.equal(r.result, 'refused');
  assert.equal(r.message, 'This copy is not connected to a shared copy.');
});

test('a detached HEAD is not connected to a shared copy', async (t) => {
  const { root } = shared(t);
  git(root, 'checkout', '-q', '--detach');
  const r = await getLatest(root);
  assert.equal(r.result, 'refused');
  assert.equal(r.message, 'This copy is not connected to a shared copy.');
});

test('a half-done git operation is refused', async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  write(root, 'untracked.txt', 'x\n');
  fs.writeFileSync(path.join(root, '.git', 'MERGE_HEAD'), `${git(root, 'rev-parse', 'HEAD').trim()}\n`);
  const r = await getLatest(root);
  assert.equal(r.result, 'refused');
  assert.equal(r.message, 'Something is already half-done in this project. The developer needs to look at it.');
  assert.deepEqual(stashes(root), []);
  assert.equal(read(root, 'untracked.txt'), 'x\n');
});

test('the shared copy cannot be reached', async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  write(root, 'untracked.txt', 'x\n');
  git(root, 'remote', 'set-url', 'origin', path.join(tmp(t, 'living-spec-gone-'), 'missing'));
  const r = await getLatest(root);
  assert.equal(r.result, 'failed');
  assert.equal(r.message, "Couldn't reach the shared copy. Nothing was changed.");
  assert.deepEqual(stashes(root), []);
  assert.equal(read(root, 'untracked.txt'), 'x\n');
});

test("a developer's own stash is left alone", async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  write(root, 'spec/GLOSSARY.md', `${read(root, 'spec/GLOSSARY.md')}\nparked\n`);
  git(root, 'stash', 'push', '-m', 'mine');
  const r = await getLatest(root);
  assert.equal(r.result, 'done');
  assert.deepEqual(stashes(root), ['On ' + branchOf(root) + ': mine']);
});

test("a developer's own stash is left alone when unsaved changes are carried across", async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  write(root, 'spec/GLOSSARY.md', `${read(root, 'spec/GLOSSARY.md')}\nparked\n`);
  git(root, 'stash', 'push', '-m', 'mine');
  write(root, 'untracked.txt', 'x\n');
  const r = await getLatest(root);
  assert.equal(r.result, 'done');
  assert.equal(read(root, 'untracked.txt'), 'x\n');
  assert.deepEqual(stashes(root), ['On ' + branchOf(root) + ': mine']);
});

test('a dirty submodule alone stashes nothing', async (t) => {
  const { root, other } = shared(t);
  const sub = makeRepo(); t.after(() => rm(sub));
  git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'vendor/sub');
  git(root, 'commit', '-q', '-m', 'add a submodule');
  git(root, 'push', '-q');
  git(other, 'pull', '-q');
  pushTwo(other);
  write(root, 'spec/GLOSSARY.md', `${read(root, 'spec/GLOSSARY.md')}\nparked\n`);
  git(root, 'stash', 'push', '-m', 'mine');
  write(root, 'vendor/sub/inside.txt', 'edited inside the submodule\n');
  assert.notEqual(git(root, 'status', '--porcelain').trim(), '');
  const steps = [];
  const r = await getLatest(root, (s) => steps.push(s));
  assert.equal(r.result, 'done');
  assert.deepEqual(finished(steps), [['check', 'done'], ['aside', 'skipped'], ['bring', 'done'], ['back', 'skipped']]);
  assert.deepEqual(stashes(root), ['On ' + branchOf(root) + ': mine']);
  assert.equal(read(root, 'vendor/sub/inside.txt'), 'edited inside the submodule\n');
});

// --- Clashes, rollback and leftovers ---

const REQ = 'spec/records/REQ-001.md';
const SAVED = 'Changes you have saved but not shared clash with the shared copy.';
const UNSAVED = 'Changes you have not saved clash with the shared copy.';
const commitAll = (cwd, msg) => { git(cwd, 'add', '-A'); git(cwd, 'commit', '-q', '-m', msg); };

// Where the copy stands: HEAD, what git reports as changed, and every file outside .git with its
// content (ignored files included; CRLF read as LF, as git may check files out either way).
function snapshot(root) {
  const files = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else files[path.relative(root, p).split(path.sep).join('/')] = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
    }
  };
  walk(root);
  return { head: git(root, 'rev-parse', 'HEAD').trim(), status: git(root, 'status', '--porcelain', '-uall'), files };
}

// Stash messages without git's "On <branch>: " in front, only the ones a run of Get latest made.
const ours = (root) => stashes(root).map((s) => s.replace(/^On [^:]*: /, '')).filter((m) => m.startsWith(STASH_PREFIX));
const rebaseOpen = (root) => ['rebase-merge', 'rebase-apply'].some((d) => fs.existsSync(path.join(root, '.git', d)));

// Both copies have the record `rel`; the other copy changes its first line and shares that.
function clash(t, rel = REQ) {
  const s = shared(t);
  fs.mkdirSync(path.dirname(path.join(s.root, rel)), { recursive: true });
  write(s.root, rel, 'one\ntwo\n'); commitAll(s.root, 'add the record'); git(s.root, 'push', '-q');
  git(s.other, 'pull', '-q');
  write(s.other, rel, 'theirs\ntwo\n'); commitAll(s.other, 'their edit'); git(s.other, 'push', '-q');
  return s;
}

// The other copy adds `rel`; this copy has an untracked file of the same name.
function untrackedClash(t, rel = 'spec/new.md') {
  const s = shared(t);
  fs.mkdirSync(path.dirname(path.join(s.other, rel)), { recursive: true });
  write(s.other, rel, 'theirs\n'); commitAll(s.other, 'their new file'); git(s.other, 'push', '-q');
  fs.mkdirSync(path.dirname(path.join(s.root, rel)), { recursive: true });
  write(s.root, rel, 'mine\n');
  return s;
}

// The saved-clash case: this copy commits its own first line, and has one unsaved edit elsewhere.
function savedClash(t) {
  const s = clash(t);
  write(s.root, REQ, 'mine\ntwo\n'); commitAll(s.root, 'my edit');
  write(s.root, 'spec/GLOSSARY.md', `${read(s.root, 'spec/GLOSSARY.md')}\nunsaved\n`);
  return s;
}

test('saved changes that clash: nothing changes', async (t) => {
  const { root } = savedClash(t);
  const before = snapshot(root);
  const steps = [];
  const r = await getLatest(root, (s) => steps.push(s));
  assert.equal(r.result, 'conflict');
  assert.equal(r.kind, 'saved');
  assert.deepEqual(r.files, [REQ]);
  assert.equal(r.message, SAVED);
  assert.equal(r.before, before.head);
  assert.deepEqual(snapshot(root), before);
  assert.equal(rebaseOpen(root), false);
  assert.deepEqual(stashes(root), []);
  assert.deepEqual(finished(steps), [['check', 'done'], ['aside', 'done'], ['bring', 'failed']]);
});

test('unsaved changes that clash: nothing changes', async (t) => {
  const { root } = clash(t);
  write(root, REQ, 'mine\ntwo\n');
  write(root, 'untracked.txt', 'kept\n');
  const before = snapshot(root);
  const steps = [];
  const r = await getLatest(root, (s) => steps.push(s));
  assert.equal(r.result, 'conflict');
  assert.equal(r.kind, 'unsaved');
  assert.deepEqual(r.files, [REQ]);
  assert.equal(r.message, UNSAVED);
  assert.equal(r.before, before.head);
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(stashes(root), []);
  assert.deepEqual(finished(steps), [['check', 'done'], ['aside', 'done'], ['bring', 'done'], ['back', 'failed']]);
});

test('an untracked file the shared copy also adds', async (t) => {
  const { root } = untrackedClash(t);
  const before = snapshot(root);
  const r = await getLatest(root);
  assert.equal(r.result, 'conflict');
  assert.equal(r.kind, 'unsaved');
  assert.deepEqual(r.files, ['spec/new.md']);
  assert.equal(r.message, UNSAVED);
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(stashes(root), []);
});

test('staged changes come back staged after a rollback', async (t) => {
  const { root } = clash(t);
  write(root, REQ, 'mine\ntwo\n');
  write(root, 'staged.txt', 'staged\n'); git(root, 'add', 'staged.txt');
  write(root, 'spec/GLOSSARY.md', `${read(root, 'spec/GLOSSARY.md')}\nstaged edit\n`); git(root, 'add', 'spec/GLOSSARY.md');
  const before = snapshot(root);
  assert.match(before.status, /^A {2}staged\.txt$/m);
  assert.match(before.status, /^M {2}spec\/GLOSSARY\.md$/m);
  const r = await getLatest(root);
  assert.equal(r.result, 'conflict');
  assert.equal(r.kind, 'unsaved');
  assert.deepEqual(snapshot(root), before);
});

test('a staged change that clashes with the shared copy: nothing changes', async (t) => {
  const { root } = clash(t);
  write(root, REQ, 'mine\ntwo\n'); git(root, 'add', REQ);
  write(root, 'untracked.txt', 'kept\n');
  const before = snapshot(root);
  assert.match(before.status, /^M {2}spec\/records\/REQ-001\.md$/m);
  const r = await getLatest(root);
  assert.equal(r.result, 'conflict');
  assert.equal(r.kind, 'unsaved');
  assert.deepEqual(r.files, [REQ]);
  assert.equal(r.message, UNSAVED);
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(stashes(root), []);
});

test('an untracked file in the way, with a staged change elsewhere: nothing changes', async (t) => {
  const { root } = untrackedClash(t);
  write(root, 'spec/GLOSSARY.md', `${read(root, 'spec/GLOSSARY.md')}\nstaged edit\n`); git(root, 'add', 'spec/GLOSSARY.md');
  const before = snapshot(root);
  assert.match(before.status, /^M {2}spec\/GLOSSARY\.md$/m);
  const r = await getLatest(root);
  assert.equal(r.result, 'conflict');
  assert.equal(r.kind, 'unsaved');
  assert.deepEqual(r.files, ['spec/new.md']);
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(stashes(root), []);
});

test('file names with spaces and accents are listed as they are', async (t) => {
  const rel = 'spec/records/REQ 012 é.md';
  const { root } = clash(t, rel);
  write(root, rel, 'mine\ntwo\n');
  const before = snapshot(root);
  const r = await getLatest(root);
  assert.equal(r.result, 'conflict');
  assert.equal(r.kind, 'unsaved');
  assert.deepEqual(r.files, [rel]);
  assert.deepEqual(snapshot(root), before);
});

test('root is a subfolder of the repo', async (t) => {
  const { root } = untrackedClash(t, 'product/spec/new.md');
  write(root, 'notes.txt', 'at the top of the repo\n');
  const before = snapshot(root);
  const r = await getLatest(path.join(root, 'product'));
  assert.equal(r.result, 'conflict');
  assert.equal(r.kind, 'unsaved');
  assert.deepEqual(r.files, ['product/spec/new.md']);
  assert.deepEqual(snapshot(root), before);
});

test('root is a subfolder: untracked files put back by a clash are cleared across the whole repo', async (t) => {
  const { root } = clash(t);
  fs.mkdirSync(path.join(root, 'product'));
  write(root, REQ, 'mine\ntwo\n');
  write(root, 'notes.txt', 'at the top of the repo\n');
  write(root, 'product/draft.md', 'in the subfolder\n');
  const before = snapshot(root);
  const r = await getLatest(path.join(root, 'product'));
  assert.equal(r.result, 'conflict');
  assert.equal(r.kind, 'unsaved');
  assert.deepEqual(r.files, [REQ]);
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(stashes(root), []);
});

// This copy ignores secret.env and holds its own; the shared copy starts tracking a secret.env.
// With `clash`, this copy also has an unsaved edit to README.md that clashes with the shared copy.
function ignoredOverlap(t, { clash: withClash }) {
  const { root, other } = shared(t);
  write(root, '.gitignore', 'secret.env\n'); write(root, 'README.md', 'base\n');
  commitAll(root, 'ignore the secret'); git(root, 'push', '-q');
  git(other, 'pull', '-q');
  write(root, 'secret.env', 'MINE\n');
  write(other, 'secret.env', 'THEIRS\n'); git(other, 'add', '-f', 'secret.env');
  if (withClash) write(other, 'README.md', 'theirs\n');
  commitAll(other, 'share the secret'); git(other, 'push', '-q');
  if (withClash) write(root, 'README.md', 'mine\n');
  return root;
}

for (const withClash of [true, false]) {
  test(`a file this copy ignores that the shared copy starts tracking stops the run${withClash ? ', with a clash' : ''}`, async (t) => {
    const root = ignoredOverlap(t, { clash: withClash });
    const before = snapshot(root);
    const r = await getLatest(root);
    assert.equal(r.result, 'failed');
    assert.equal(r.message, 'The shared copy now has a file this copy keeps to itself (secret.env). The developer needs to look at it.');
    assert.equal(r.before, before.head);
    assert.deepEqual(snapshot(root), before);
    assert.equal(fs.readFileSync(path.join(root, 'secret.env'), 'utf8'), 'MINE\n');
    assert.deepEqual(stashes(root), []);
  });
}

test('an edit to a file the stash changes, made just before it is put back, is kept', async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  write(root, 'spec/GLOSSARY.md', 'my unsaved edit\n');
  const r = await getLatest(root, (s) => {
    if (s.key === 'back' && s.state === 'doing') write(root, 'spec/GLOSSARY.md', 'edited while away\n');
  });
  assert.equal(r.result, 'stuck');
  assert.equal(read(root, 'spec/GLOSSARY.md'), 'edited while away\n');
  assert.equal(ours(root).length, 1);
  assert.equal(r.message, stuckMessage(ours(root)[0]));
});

test('ignored files are never touched', async (t) => {
  const { root, other } = shared(t);
  write(root, '.gitignore', 'secret.env\n'); commitAll(root, 'ignore the secret'); git(root, 'push', '-q');
  git(other, 'pull', '-q');
  const secret = Buffer.from('KEY=1\r\nOTHER=2\n');
  fs.writeFileSync(path.join(root, 'secret.env'), secret);
  pushTwo(other);
  write(root, 'untracked.txt', 'x\n');
  const done = await getLatest(root);
  assert.equal(done.result, 'done');
  assert.deepEqual(fs.readFileSync(path.join(root, 'secret.env')), secret);

  write(other, 'README.md', 'theirs\n'); commitAll(other, 'their readme'); git(other, 'push', '-q');
  write(root, 'README.md', 'mine\n');
  const before = snapshot(root);
  const r = await getLatest(root);
  assert.equal(r.result, 'conflict');
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(fs.readFileSync(path.join(root, 'secret.env')), secret);
});

// The saved-clash case, with something writing a tracked file while the changes are set aside.
async function stuckRun(t) {
  const { root } = savedClash(t);
  const r = await getLatest(root, (s) => {
    if (s.key === 'bring' && s.state === 'doing') write(root, 'spec/GLOSSARY.md', 'edited while away\n');
  });
  return { root, r };
}

test('an edit made while the changes are set aside is kept', async (t) => {
  const { root, r } = await stuckRun(t);
  assert.equal(r.result, 'stuck');
  assert.equal(read(root, 'spec/GLOSSARY.md'), 'edited while away\n');
  const left = ours(root);
  assert.equal(left.length, 1);
  assert.equal(stashes(root).length, 1);
  assert.equal(r.message, stuckMessage(left[0]));
  assert.equal(r.message, `Your changes are saved in git under '${left[0]}'. The developer needs to look at it.`);
});

test('a leftover stash blocks the next run', async (t) => {
  const { root } = await stuckRun(t);
  const [name] = ours(root);
  assert.equal(await leftover(root), name);
  const before = snapshot(root);
  const r = await getLatest(root);
  assert.equal(r.result, 'refused');
  assert.equal(r.message, stuckMessage(name));
  assert.equal(r.before, before.head);
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(ours(root), [name]);
});

test('an edit made while the changes are put back is kept, outside the clashing files', async (t) => {
  const { root } = clash(t);
  write(root, REQ, 'mine\ntwo\n');
  const r = await getLatest(root, (s) => {
    if (s.key === 'back' && s.state === 'doing') write(root, 'spec/GLOSSARY.md', 'edited while away\n');
  });
  assert.equal(r.result, 'stuck');
  assert.equal(read(root, 'spec/GLOSSARY.md'), 'edited while away\n');
  assert.equal(ours(root).length, 1);
  assert.equal(r.message, stuckMessage(ours(root)[0]));
});

test('an untracked file written again while the changes are set aside is kept', async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  write(root, 'notes.txt', 'first\n');
  const r = await getLatest(root, (s) => {
    if (s.key === 'bring' && s.state === 'doing') write(root, 'notes.txt', 'written meanwhile\n');
  });
  assert.equal(r.result, 'stuck');
  assert.equal(read(root, 'notes.txt'), 'written meanwhile\n');
  assert.equal(ours(root).length, 1);
  assert.equal(r.message, stuckMessage(ours(root)[0]));
});

test('leftover is null in a clean repo and outside git', async (t) => {
  const root = makeRepo(); t.after(() => rm(root));
  assert.equal(await leftover(root), null);
  write(root, 'spec/GLOSSARY.md', 'parked\n');
  git(root, 'stash', 'push', '-q', '-m', 'mine');
  assert.equal(await leftover(root), null); // a developer's own stash is not a leftover
  assert.equal(await leftover(tmp(t, 'living-spec-nogit-')), null);
});

test('setting the changes aside fails: nothing was changed', async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  write(root, 'untracked.txt', 'x\n');
  write(root, 'spec/GLOSSARY.md', `${read(root, 'spec/GLOSSARY.md')}\nmine\n`);
  const lock = path.join(root, '.git', 'index.lock');
  const before = snapshot(root);
  const r = await getLatest(root, (s) => {
    if (s.key === 'aside' && s.state === 'doing') fs.writeFileSync(lock, '');
  });
  fs.rmSync(lock, { force: true });
  assert.equal(r.result, 'failed');
  assert.equal(r.message, "Couldn't set your changes aside. Nothing was changed.");
  assert.equal(r.before, before.head);
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(stashes(root), []);
});

test('an unexpected failure before anything is set aside is a result, not a crash', async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  write(root, 'untracked.txt', 'x\n');
  const index = path.join(root, '.git', 'index');
  const saved = fs.readFileSync(index);
  const before = snapshot(root);
  const r = await getLatest(root, (s) => {
    if (s.key === 'aside' && s.state === 'doing') fs.writeFileSync(index, 'not an index');
  });
  fs.writeFileSync(index, saved);
  assert.equal(r.result, 'failed');
  assert.equal(r.message, 'Something went wrong while getting the latest. Nothing was changed.');
  assert.equal(r.before, before.head);
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(stashes(root), []);
});

test('a listener that throws does not stop the run', async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  write(root, 'untracked.txt', 'x\n');
  const r = await getLatest(root, () => { throw new Error('page gone'); });
  assert.equal(r.result, 'done');
  assert.equal(read(root, 'untracked.txt'), 'x\n');
  assert.deepEqual(stashes(root), []);
});

test("this run's changes are found by id when another stash lands on top meanwhile", async (t) => {
  const { root, other } = shared(t); pushTwo(other);
  write(root, 'untracked.txt', 'mine\n');
  const r = await getLatest(root, (s) => {
    if (s.key === 'bring' && s.state === 'doing') {
      write(root, 'theirs.txt', 'someone else\n');
      git(root, 'stash', 'push', '-q', '--include-untracked', '-m', 'someone else');
    }
  });
  assert.equal(r.result, 'done');
  assert.equal(read(root, 'untracked.txt'), 'mine\n');
  assert.equal(fs.existsSync(path.join(root, 'theirs.txt')), false);
  assert.deepEqual(stashes(root), ['On ' + branchOf(root) + ': someone else']);
});

test('stuckMessage names the saved changes', () => {
  assert.equal(stuckMessage('living-spec: get latest 2026-11-17T10:00:00.000Z'),
    "Your changes are saved in git under 'living-spec: get latest 2026-11-17T10:00:00.000Z'. The developer needs to look at it.");
});

test('halfDone tells whether a git operation is unfinished', async (t) => {
  const root = makeRepo(); t.after(() => rm(root));
  assert.equal(await halfDone(root), false);
  const marker = path.join(git(root, 'rev-parse', '--absolute-git-dir').trim(), 'MERGE_HEAD');
  fs.writeFileSync(marker, `${git(root, 'rev-parse', 'HEAD').trim()}\n`);
  assert.equal(await halfDone(root), true);
  fs.unlinkSync(marker);
  assert.equal(await halfDone(root), false);
  assert.equal(await halfDone(tmp(t, 'living-spec-nogit-')), false);
});
