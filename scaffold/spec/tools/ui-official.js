'use strict';
// "Approve and make official" from the web page: runs ratify for each approved requirement of an
// area, then commits ONLY the paths that ratify changed. Other uncommitted work is never touched.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { DEFAULT_ROOT, loadDir, list, idOf } = require('./lib');
const { readModel, areaName, addTerm } = require('./ui-spec');
const { write: writeIndex } = require('./build-index');
const { addComment, sidecarOf } = require('./comments');

const git = (root, args) => execFileSync('git', ['--literal-pathspecs', ...args], { cwd: root, stdio: 'pipe', encoding: 'utf8', windowsHide: true });

// The product-language reason for a ratify failure, from its error text.
function reasonOf(text) {
  if (/TODO/.test(text)) return 'it still has unfinished parts';
  if (/conflicts with/.test(text)) return 'it contradicts something already agreed';
  if (/unknown record|superseded/.test(text)) return 'it relies on something not yet agreed';
  return 'it needs the developer to look at it';
}

// Every path under spec/ that git reports as changed or untracked, with a hash of its current bytes
// (null when the file is missing). Paths are relative to `root`. Returns null outside a git repository.
function snapshot(root) {
  let out;
  let prefix;
  try {
    out = git(root, ['status', '--porcelain', '-z', '--untracked-files=all', '--', 'spec']);
    prefix = git(root, ['rev-parse', '--show-prefix']).trim();
  } catch {
    return null;
  }
  const snap = new Map();
  const tokens = out.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (entry.length < 4) continue;
    if (/[RC]/.test(entry.slice(0, 2))) i++; // a rename or copy is followed by its old path
    const p = entry.slice(3);
    const local = prefix && p.startsWith(prefix) ? p.slice(prefix.length) : p;
    let hash = null;
    try { hash = crypto.createHash('sha1').update(fs.readFileSync(path.join(root, local))).digest('hex'); } catch { /* missing or unreadable */ }
    snap.set(local, hash);
  }
  return snap;
}

const isTracked = (root, p) => {
  try { git(root, ['ls-files', '--error-unmatch', '--', p]); return true; } catch { return false; }
};

// What ratify can write: anything under spec/records, the index build-index rebuilds,
// and the given proposal and question files with their sidecars (`files` relative to root, "/"-separated).
// A path outside this set changed by someone else meanwhile (Claude, Obsidian) is never committed. Neither
// is a file in which ratify only rewrote a link (`relinked`), when somebody already had changes in it.
function ratifyCanTouch(files, own, relinked, before) {
  const named = new Set(['spec/INDEX.md']);
  for (const f of files) { named.add(f); named.add(sidecarOf(f)); }
  return (p) => {
    if (named.has(p) || own.has(p)) return true;
    if (relinked.has(p)) return !before.has(p);
    return p.startsWith('spec/records/');
  };
}

// The approved proposals with those another one rests on first, by number otherwise.
function inOrder(approved, dependsOn) {
  const left = approved.slice().sort((a, b) => idNumber(a.id) - idNumber(b.id));
  const out = [];
  while (left.length) {
    const free = left.findIndex((p) => !(dependsOn.get(p.id) || []).some((d) => d !== p.id && left.some((x) => x.id === d)));
    out.push(...left.splice(Math.max(free, 0), 1)); // in a circle: ratify says what is wrong
  }
  return out;
}

function pathsToCommit(root, before, after, allowed) {
  const paths = [];
  for (const [p, hash] of after) {
    if (before.has(p) && before.get(p) === hash) continue;
    if (!allowed(p)) continue;
    if (hash === null && !isTracked(root, p)) continue;
    paths.push(p);
  }
  return paths;
}

// One ratify run, as a child process: { status, stdout, stderr, error }.
function runRatify(root, id) {
  return spawnSync(process.execPath, [path.join(root, 'spec', 'tools', 'ratify.js'), id], { cwd: root, encoding: 'utf8', windowsHide: true });
}

const idNumber = (id) => Number(/\d+/.exec(id)) || 0;

// `terms` are the words agreed along with it: written to the glossary once something was made official, and in
// the same commit unless somebody already had changes in the glossary.
function makeOfficial(root = DEFAULT_ROOT, area, { commit = true, runRatify: ratify = runRatify, terms = [] } = {}) {
  const key = String(area || '').trim();
  const feature = readModel(root).features.find((f) => f.area === key);
  const proposals = loadDir(path.join(root, 'spec', 'proposals')).filter((p) => p.meta && p.meta.id);
  const dependsOn = new Map(proposals.map((p) => [p.meta.id, ['depends-on', 'implements', 'supersedes', 'amends'].flatMap((k) => list(p.meta[k]))]));
  const approved = inOrder(feature ? feature.proposals.filter((p) => p.approver) : [], dependsOn);
  const files = new Map(proposals.map((p) => [p.meta.id, p.file]));
  const answersOf = new Map(proposals.map((p) => [p.meta.id, list(p.meta.answers).map(idOf)]));
  // Read before ratify runs: ratify deletes the questions a proposal answers.
  const questionFiles = new Map(loadDir(path.join(root, 'spec', 'questions')).filter((q) => q.meta && q.meta.id).map((q) => [q.meta.id, q.file]));
  const local = (f) => path.relative(root, f).split(path.sep).join('/');
  const touched = [];
  const own = new Set(); // the records made, changed or superseded here, with their sidecars
  const relinked = new Set();

  const result = { made: [], failed: [], review: false, terms: [], commit: null };
  if (!approved.length) return result;

  const before = commit ? snapshot(root) : null;
  const notes = [];
  for (const p of approved) {
    const run = ratify(root, p.id);
    const stdout = run.stdout || '';
    const stderr = run.stderr || '';
    const created = /^(?:created|amended) (REQ-\d+):/m.exec(stdout);
    if (created) {
      const entry = { proposal: p.id, record: created[1], title: p.title };
      if (files.has(p.id)) touched.push(local(files.get(p.id)));
      for (const m of stdout.matchAll(/^superseded ((?:REQ|DEC|CON)-\d+)\r?$/gm)) own.add(`spec/records/${m[1]}.md`);
      own.add(`spec/records/${created[1]}.md`).add(sidecarOf(`spec/records/${created[1]}.md`));
      for (const m of stdout.matchAll(/^relinked (spec\/.+?)\r?$/gm)) relinked.add(m[1]);
      for (const q of answersOf.get(p.id) || []) if (questionFiles.has(q)) touched.push(local(questionFiles.get(q)));
      // The record is written, but the index rebuild reported errors: keep it, and say so.
      if (run.status !== 0) {
        const raw = (stderr.trim() || 'the index rebuild reported errors').trim();
        entry.warning = raw;
        notes.push({ file: path.join(root, 'spec', 'records', created[1] + '.md'), text: `@claude The record was made official, but rebuilding the index reported: ${raw}` });
      }
      result.made.push(entry);
      if (/REVIEW NEEDED/.test(stdout)) result.review = true;
    } else {
      const raw = (stderr.trim() || stdout.trim() || (run.error && run.error.message) || 'ratify failed').trim();
      result.failed.push({ proposal: p.id, title: p.title, reason: reasonOf(`${stderr}\n${stdout}`) });
      notes.push({ file: files.get(p.id), text: `@claude Making this official failed: ${raw}` });
    }
  }

  if (result.made.length && terms.length) {
    for (const t of terms) if (addTerm(root, t).ok) result.terms.push(t.term);
    relinked.add('spec/GLOSSARY.md');
    try { writeIndex(root); } catch { /* the next build says what is out of date */ }
  }

  // The after snapshot comes before the failure notes, so those stay out of the commit.
  const after = before && result.made.length ? snapshot(root) : null;
  for (const n of notes) {
    if (!n.file) continue;
    // A note that cannot be written (an odd sidecar) must not lose the result.
    // A plain @claude thread for Claude and the developer, without a page kind: the page already told the owner.
    try { addComment(n.file, { author: 'living-spec', kind: null, text: n.text }); } catch { /* the reason is still in the result */ }
  }

  if (commit && result.made.length && before && after) {
    const paths = pathsToCommit(root, before, after, ratifyCanTouch(touched, own, relinked, before));
    if (paths.length) {
      const ids = [...new Set(result.made.map((m) => m.record))];
      try {
        git(root, ['add', '-A', '--', ...paths]);
        git(root, ['commit', '-q', '-m', `spec: ratify ${ids.join(' ')} (${areaName(key)})`, '--', ...paths]);
        result.commit = git(root, ['rev-parse', '--short', 'HEAD']).trim();
      } catch (e) {
        // A hook, a lock, a missing identity or signing can stop the commit. Put the index back as it was.
        try { git(root, ['reset', '-q', '--', ...paths]); } catch { /* nothing more to undo */ }
        result.commit = null;
        result.commitError = String((e.stderr || '').trim() || (e.stdout || '').trim() || e.message);
      }
    }
  }
  return result;
}

module.exports = { makeOfficial, runRatify };
