'use strict';
// "Get latest" on the page: brings this copy up to date with the shared copy, and carries the
// person's own unsaved changes across. Plain Node, no dependencies. Every git call goes through
// runGit (no prompts, hidden window, a timeout).
//
// The order, so that nothing of the person's is ever lost: check the copy is in a state that can be
// updated, fetch, set unsaved changes aside in a stash, put this copy's saved work on top of the
// shared copy (rebase), put the stash back. A stash is only ever dropped by a successful pop of the
// stash this run made, found by its commit id, never by position alone.
//
// When something clashes, the copy is rolled back to where it was before the click: HEAD, what was
// staged, and every file. When that cannot be done without losing someone's edit, the run stops as
// `stuck` and the stash stays where the developer can find it by its name.
const fs = require('fs');
const path = require('path');
const { runGit } = require('./ui-updates');

const STASH_PREFIX = 'living-spec: get latest';
const FETCH_MS = 120000;
// Rebase, and setting changes aside and putting them back (stash push, pop, reset): these write the
// whole working tree and can take more than the 30 s default on a large or slow disk.
const REBASE_MS = 120000;

const NOT_CONNECTED = 'This copy is not connected to a shared copy.';
const HALF_DONE = 'Something is already half-done in this project. The developer needs to look at it.';
const NO_REACH = "Couldn't reach the shared copy. Nothing was changed.";
const NOTHING = 'There is nothing new to get.';
const BACK_IN_PLACE = ' Your own changes are back in place.';
const SAVED_CLASH = 'Changes you have saved but not shared clash with the shared copy.';
const UNSAVED_CLASH = 'Changes you have not saved clash with the shared copy.';
const WENT_WRONG = 'Something went wrong while getting the latest. Nothing was changed.';
const STUCK_NOTHING_SAVED = 'Nothing of yours was set aside. The developer needs to look at it.';
const ASIDE_FAILED = "Couldn't set your changes aside. Nothing was changed.";
const keptToItself = (file) => `The shared copy now has a file this copy keeps to itself (${file}). The developer needs to look at it.`;

const stuckMessage = (name) => `Your changes are saved in git under '${name}'. The developer needs to look at it.`;

// Files and folders git leaves in its directory while a rebase, merge or cherry-pick is unfinished.
const HALF_DONE_MARKERS = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD'];
const REBASE_MARKERS = ['rebase-merge', 'rebase-apply'];

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const lines = (s) => String(s).split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim() !== '');
const fields = (s) => String(s).split('\0').filter(Boolean);
const unique = (list) => [...new Set(list)];

// What a run that did not change anything looks like.
const result = (outcome, message, extra) => ({
  result: outcome, kind: null, message, files: [], got: 0, gotSpec: 0, before: '', branch: '', ...extra,
});

// The message of the newest stash a run of Get latest left behind, or null. Never rejects.
// git lists a stash made with -m as "On <branch>: <message>"; a branch name cannot hold ':'.
async function leftover(root) {
  try {
    for (const subject of lines(await runGit(root, ['stash', 'list', '--format=%gs']))) {
      const m = /^On [^:]*: (.*)$/.exec(subject);
      if (m && m[1].startsWith(STASH_PREFIX)) return m[1];
    }
  } catch { /* not a repository, or git failed: nothing to report */ }
  return null;
}

// The repo's git directory, or '' outside git. Never rejects.
async function gitDirOf(root) {
  try { return (await runGit(root, ['rev-parse', '--absolute-git-dir'])).trim(); } catch { return ''; }
}
const markersIn = (gitDir) => gitDir !== '' && HALF_DONE_MARKERS.some((m) => fs.existsSync(path.join(gitDir, m)));

// Whether a rebase, merge or cherry-pick is unfinished in this project. Never rejects: false outside git.
async function halfDone(root) {
  return markersIn(await gitDirOf(root));
}

// The stash ids, newest first. Rejects when git fails, so "no stash" is never a guess.
async function stashIds(top) {
  return lines(await runGit(top, ['stash', 'list', '--format=%H'])).map((l) => l.trim());
}

// `stash@{n}` for the stash with this commit id, or '' when it is no longer in the list.
async function stashRef(top, id) {
  const n = (await stashIds(top)).indexOf(id);
  return n < 0 ? '' : `stash@{${n}}`;
}

// After a refused `stash pop --index`: the stash's ref when the attempt changed nothing (git reports
// the copy exactly as before it, and the stash is still listed), else ''. Never rejects.
async function untouched(top, id, statusBefore) {
  try {
    if ((await runGit(top, ['status', '--porcelain', '-uall'])) !== statusBefore) return '';
    return await stashRef(top, id);
  } catch { return ''; }
}

// The first file this copy ignores (and so keeps to itself) that the shared copy starts tracking:
// bringing the changes in would overwrite it, and a rollback would delete it. '' when there is none.
// Only paths the shared copy adds and that are on disk (or have a file where a folder must go) are
// asked about, so a large ignored folder is never listed in full.
async function ignoredInTheWay(top) {
  const added = fields(await runGit(top, ['diff', '--name-only', '--no-renames', '--diff-filter=A', '-z', 'HEAD', '@{u}']));
  const onDisk = new Set();
  for (const rel of added) {
    const parts = rel.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const sub = parts.slice(0, i).join('/');
      let st;
      try { st = fs.lstatSync(path.join(top, sub)); } catch { break; }
      if (i === parts.length || !st.isDirectory()) { onDisk.add(sub); break; }
    }
  }
  if (onDisk.size === 0) return '';
  const ignored = fields(await runGit(top, ['--literal-pathspecs', 'ls-files', '-o', '-i', '--exclude-standard', '-z', '--', ...onDisk]));
  return ignored[0] || '';
}

// Untracked files git refused to put back over a file now in the way.
const inTheWay = (err) => lines(String((err && err.message) || ''))
  .map((l) => /^(.+) already exists, no checkout$/.exec(l.trim())).filter(Boolean).map((m) => m[1]);

// Files git could not combine (repo-relative, with '/').
async function unmerged(top) {
  return unique(fields(await runGit(top, ['-c', 'core.quotepath=false', 'diff', '--name-only', '--diff-filter=U', '-z'])));
}

// Tracked files that differ from HEAD or the index: [{ xy, path }], both names of a rename.
// Submodules are left out: nothing here ever changes what is inside one.
async function trackedChanges(top) {
  const parts = fields(await runGit(top, ['status', '--porcelain', '-uno', '-z', '--ignore-submodules=all']));
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const xy = parts[i].slice(0, 2);
    out.push({ xy, path: parts[i].slice(3) });
    if (xy[0] === 'R' || xy[0] === 'C') out.push({ xy, path: parts[++i] });
  }
  return out;
}

// The untracked files a stash holds (its third parent): [{ path, oid }], or [] when it holds none.
async function untrackedOf(top, id) {
  const parents = (await runGit(top, ['rev-list', '--parents', '-n', '1', id])).trim().split(/\s+/);
  if (parents.length < 4) return [];
  return fields(await runGit(top, ['ls-tree', '-r', '-z', '--full-tree', `${id}^3`])).map((entry) => {
    const tab = entry.indexOf('\t');
    return { path: entry.slice(tab + 1), oid: entry.slice(0, tab).split(' ')[2] };
  });
}

// Every path the stash would change when put back: tracked (both sides of a rename) and untracked.
async function stashPaths(top, id) {
  const tracked = fields(await runGit(top, ['-c', 'core.quotepath=false', 'diff', '--name-only', '-z', '--no-renames', `${id}^1`, id]));
  return [...tracked, ...(await untrackedOf(top, id)).map((u) => u.path)];
}

// Deletes the untracked files that are in the way of putting the stash back. Only files whose
// content is exactly what the stash holds: anything else was written by someone else meanwhile, and
// then nothing is deleted and this rejects.
async function clearUntracked(top, entries) {
  const found = [];
  for (const { path: rel, oid } of entries) {
    const abs = path.join(top, rel);
    let st;
    try { st = fs.lstatSync(abs); } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') continue;
      throw e;
    }
    if (!st.isFile()) throw new Error(`in the way and not a file: ${rel}`);
    if ((await runGit(top, ['hash-object', '--', rel])).trim() !== oid) throw new Error(`written meanwhile: ${rel}`);
    found.push(abs);
  }
  for (const abs of found) fs.unlinkSync(abs);
}

// Puts the copy back where it was at the click: HEAD at `before`, then this run's stash back with
// what was staged. `expected(path)` says which tracked changes the failed step made; any other
// tracked change is an edit made meanwhile and stops the rollback before anything is reset.
// Resolves true when everything is back; false when it stopped (the stash, if any, stays).
async function rollBack(run, expected = () => false) {
  const { top } = run;
  try {
    if ((await trackedChanges(top)).some((c) => !expected(c.path))) return false;
    if (run.stash && !(await stashRef(top, run.stash))) return false; // not ours to restore any more
    await runGit(top, ['reset', '--hard', '--no-recurse-submodules', '-q', run.before], { timeoutMs: REBASE_MS });
    if (!run.stash) return true;
    await clearUntracked(top, await untrackedOf(top, run.stash));
    const ref = await stashRef(top, run.stash);
    if (!ref) return false;
    await runGit(top, ['stash', 'pop', '--index', ref], { timeoutMs: REBASE_MS });
    return true;
  } catch { return false; }
}

const rebaseOpen = (run) => REBASE_MARKERS.some((m) => run.gitDir && fs.existsSync(path.join(run.gitDir, m)));

// Gets the latest from the shared copy. Reports each step to onStep({ key, state, text }) and
// resolves with { result, kind, message, files, got, gotSpec, before, branch }. Never rejects.
async function getLatest(root, onStep = () => {}) {
  const step = (key, state, text) => {
    try { onStep({ key, state, text }); } catch { /* a listener that fails must not stop the run */ }
  };
  // What the run has done so far, for putting things back: `name` once a stash was asked for,
  // `stash` the id of the one made (''), `known` once it is certain whether one was made.
  const run = { root, top: root, gitDir: '', before: '', branch: '', name: '', stash: '', known: false };
  try {
    return await pull(run, step);
  } catch {
    // Something failed that has no step of its own.
    const base = { before: run.before, branch: run.branch };
    if (!run.name) return result('failed', WENT_WRONG, base);
    if (!run.known) return result('stuck', stuckMessage(run.name), base);
    if (await rollBack(run)) return result('failed', WENT_WRONG, base);
    return stuck(run);
  }
}

// The run stopped half-way: the stash (if one was made) stays, under the name the message gives.
function stuck(run) {
  return result('stuck', run.stash ? stuckMessage(run.name) : STUCK_NOTHING_SAVED, { before: run.before, branch: run.branch });
}

async function pull(run, step) {
  const { root } = run;
  step('check', 'doing', 'Checking the shared copy…');
  const refuse = (outcome, message) => {
    step('check', 'failed', 'Checking the shared copy failed');
    return result(outcome, message, { before: run.before, branch: run.branch });
  };

  // Refusals: a stash an earlier run left, nothing to update from, or an unfinished git operation.
  // A rebase in progress leaves HEAD detached, so the unfinished-operation check comes before the
  // upstream one.
  try { run.before = (await runGit(root, ['rev-parse', '--verify', '-q', 'HEAD'])).trim(); } catch { run.before = ''; }
  const left = await leftover(root);
  if (left !== null) return refuse('refused', stuckMessage(left));
  // halfDone(), keeping the git directory for later.
  run.gitDir = await gitDirOf(root);
  if (markersIn(run.gitDir)) return refuse('refused', HALF_DONE);
  let remote = '';
  try {
    const branch = (await runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    if (branch && branch !== 'HEAD') run.branch = branch;
    if (!run.branch) throw new Error('detached');
    const upstream = (await runGit(root, ['rev-parse', '--abbrev-ref', '@{u}'])).trim();
    try { remote = (await runGit(root, ['config', '--get', `branch.${run.branch}.remote`])).trim(); } catch { /* use the upstream's name */ }
    if (!remote) remote = upstream.split('/')[0];
  } catch {
    return refuse('refused', NOT_CONNECTED);
  }

  try { await runGit(root, ['fetch', '--quiet', remote], { timeoutMs: FETCH_MS }); } catch {
    return refuse('failed', NO_REACH);
  }
  // From here on every git call runs at the top of the repo, so paths are repo-relative.
  run.top = (await runGit(root, ['rev-parse', '--show-toplevel'])).trim();
  const { top, branch } = run;
  run.before = (await runGit(top, ['rev-parse', 'HEAD'])).trim();
  const got = Number((await runGit(top, ['rev-list', '--count', 'HEAD..@{u}'])).trim()) || 0;
  const gotSpec = Number((await runGit(root, ['rev-list', '--count', 'HEAD..@{u}', '--', 'spec'])).trim()) || 0;
  const base = { before: run.before, branch };
  if (got > 0) {
    const ignored = await ignoredInTheWay(top);
    if (ignored) return refuse('failed', keptToItself(ignored));
  }
  step('check', 'done', 'Checked the shared copy');
  if (got === 0) return result('nothing', NOTHING, base);

  // Set unsaved changes aside. A stash was made only if refs/stash moved: a dirty submodule alone,
  // or a developer's own earlier stash, must not be mistaken for ours.
  step('aside', 'doing', 'Setting your unsaved changes aside…');
  const unsaved = lines(await runGit(top, ['status', '--porcelain', '-uall'])).length;
  const stashBefore = (await stashIds(top))[0] || '';
  run.name = `${STASH_PREFIX} ${new Date().toISOString()}`;
  let asideError = null;
  try { await runGit(top, ['stash', 'push', '--include-untracked', '-m', run.name], { timeoutMs: REBASE_MS }); } catch (e) { asideError = e; }
  const stashNow = (await stashIds(top))[0] || '';
  if (stashNow !== '' && stashNow !== stashBefore) run.stash = stashNow;
  run.known = true;
  if (asideError) {
    step('aside', 'failed', 'Setting your unsaved changes aside failed');
    if (run.stash && !(await rollBack(run))) return stuck(run);
    return result('failed', ASIDE_FAILED, base);
  }
  if (run.stash) step('aside', 'done', `Set your unsaved changes aside (${count(unsaved, 'file', 'files')})`);
  else step('aside', 'skipped', 'No unsaved changes to set aside');

  // Put saved work on top of the shared copy. If it stops on a clash: note the files, stop the
  // rebase (unless something else edited a file meanwhile), roll back.
  step('bring', 'doing', `Bringing in ${count(got, 'change', 'changes')}…`);
  try { await runGit(top, ['rebase', '@{u}'], { timeoutMs: REBASE_MS }); } catch {
    step('bring', 'failed', `Bringing in ${count(got, 'change', 'changes')} failed`);
    let files = [];
    try {
      files = await unmerged(top);
      if (rebaseOpen(run)) {
        const meanwhile = (await trackedChanges(top)).some((c) => c.xy[1] !== ' ' && !files.includes(c.path));
        if (meanwhile) return stuck(run);
        await runGit(top, ['rebase', '--abort']);
      }
      if (!(await rollBack(run))) return stuck(run);
    } catch { return stuck(run); }
    return files.length ? result('conflict', SAVED_CLASH, { ...base, kind: 'saved', files }) : result('failed', WENT_WRONG, base);
  }
  step('bring', 'done', `Brought in ${count(got, 'change', 'changes')}`);

  // Put unsaved changes back: only the stash this run made, found by its id wherever it now is.
  if (!run.stash) {
    step('back', 'skipped', 'Nothing to put back');
    return result('done', `Got ${count(got, 'change', 'changes')} from ${branch} (${gotSpec} to the spec).`, { ...base, got, gotSpec });
  }
  step('back', 'doing', 'Putting your changes back…');
  // After the rebase the tree is clean; a tracked change now was made by someone else meanwhile, and
  // putting the stash back (or rolling back) could overwrite it.
  const ref = await stashRef(top, run.stash);
  if (!ref || (await trackedChanges(top)).length > 0) {
    step('back', 'failed', 'Putting your changes back failed');
    return stuck(run);
  }
  // Back with what was staged (--index). git refuses that outright when a staged change no longer
  // applies on top of what came in; only when the refusal changed nothing are the changes put back
  // without their staging. Anything left behind counts as a failed pop.
  const statusBefore = await runGit(top, ['status', '--porcelain', '-uall']);
  let popError = null;
  try { await runGit(top, ['stash', 'pop', '--index', ref], { timeoutMs: REBASE_MS }); } catch (e) { popError = e; }
  const plainRef = popError ? await untouched(top, run.stash, statusBefore) : '';
  if (plainRef) {
    popError = null;
    try { await runGit(top, ['stash', 'pop', plainRef], { timeoutMs: REBASE_MS }); } catch (e) { popError = e; }
  }
  if (popError) {
    step('back', 'failed', 'Putting your changes back failed');
    let files = inTheWay(popError);
    try {
      files = unique([...(await unmerged(top)), ...files]);
      // With nothing clashing the failed pop changed nothing, so no tracked change is expected.
      const touched = new Set(files.length ? [...files, ...(await stashPaths(top, run.stash))] : []);
      if (!(await rollBack(run, (p) => touched.has(p)))) return stuck(run);
    } catch { return stuck(run); }
    return files.length ? result('conflict', UNSAVED_CLASH, { ...base, kind: 'unsaved', files }) : result('failed', WENT_WRONG, base);
  }
  step('back', 'done', 'Put your changes back');
  return result('done', `Got ${count(got, 'change', 'changes')} from ${branch} (${gotSpec} to the spec).${BACK_IN_PLACE}`,
    { ...base, got, gotSpec });
}

module.exports = {
  getLatest, leftover, halfDone, stuckMessage,
  STASH_PREFIX, HALF_DONE, FETCH_MS, REBASE_MS,
};
