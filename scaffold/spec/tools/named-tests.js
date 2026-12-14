'use strict';
// Are the tests a record names really there? Looks for each name in the repository's files (tracked and
// untracked, not ignored), outside the spec folder and outside Markdown, where plans quote test names.
// A name not found there is looked for in the other repositories CORE.md names (repos.js), in all of
// their files but Markdown. Only ever a warning: a record is often agreed before its code exists, and a
// test may live in a repository that is not named, or not on this computer.
//
// A test can also say which records it covers, in a comment above it: `// covers REQ-012, DEC-031`.
// covering() finds those lines in the same files, so a record's tests are found without a list kept by hand.
const path = require('path');
const { execFileSync } = require('child_process');
const { list } = require('./lib');
const repos = require('./repos');

const MAX_OUT = 256 * 1024 * 1024;

// git's output; '' when it found nothing (exit 1). Throws on anything else.
function git(cwd, args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: MAX_OUT, windowsHide: true });
  } catch (e) {
    if (e.status === 1) return String(e.stdout || '');
    throw e;
  }
}

// What to look for: the name, or the last part of Class.Method and file::test.
function forms(name) {
  const last = /^[\w.:/\\-]+$/.test(name) ? name.split(/::|\./).pop() : '';
  return last && last !== name && last.length > 3 ? [name, last] : [name];
}

// Every file of the repository but Markdown, and but the spec folder of `dir` when `spec`.
function pathspecs(dir, spec) {
  const prefix = spec ? git(dir, ['rev-parse', '--show-prefix']).trim() : '';
  return ['--', ':(top)', ...(spec ? [`:(top,exclude)${prefix}spec`] : []), ':(top,exclude,icase)*.md'];
}

// Those of `wanted` that are nowhere in the repository `dir` is in. `spec` leaves the spec folder of
// `dir` out. Throws when git cannot tell.
function notIn(dir, wanted, spec) {
  const top = git(dir, ['rev-parse', '--show-toplevel']).trim();
  if (!top) throw new Error('not in git');
  const paths = pathspecs(dir, spec);
  const patterns = [...new Set(wanted.flatMap(forms))].flatMap((p) => ['-e', p]);
  const found = git(top, ['grep', '-hIF', '--untracked', ...patterns, ...paths]);
  const files = git(top, ['ls-files', '--cached', '--others', '--exclude-standard', ...paths]);
  const bases = files.split('\n').map((f) => path.posix.basename(f.trim()));
  return wanted.filter((n) => !forms(n).some((f) => found.includes(f) || bases.some((b) => b.includes(f))));
}

// The names that are nowhere: { missing }, or { error } when git could not tell. When some were not in
// this repository and CORE.md names others, also { also: [names looked in], unchecked: [names that
// could not be looked in] }, each only when it has something.
function missingTests(root, names) {
  const wanted = [...new Set(names.map((n) => String(n).trim()).filter(Boolean))];
  if (!wanted.length) return { missing: [] };
  let missing;
  try {
    missing = notIn(root, wanted, true);
  } catch (e) {
    return { error: e.code === 'ENOENT' ? 'git is not installed' : 'this project is not in git, or git failed' };
  }
  const out = { missing };
  if (!missing.length) return out;
  const also = [];
  const unchecked = [];
  for (const r of repos.locate(root)) {
    try {
      if (!r.dir) throw new Error('not here');
      if (out.missing.length) out.missing = notIn(r.dir, out.missing, false);
      also.push(r.name);
    } catch { unchecked.push(r.name); }
  }
  if (also.length) out.also = also;
  if (unchecked.length) out.unchecked = unchecked;
  return out;
}

// "this repository or backend", and whether every place was looked in.
function looked(r) {
  const where = ['this repository', ...(r.also || [])];
  const last = where.length > 1 ? ` or ${where.pop()}` : '';
  return { where: `${where.join(', ')}${last}`, unchecked: (r.unchecked || []).join(', ') };
}

// One warning line per record that names a test nobody can find. `records`: [{ meta }].
function testWarnings(root, records) {
  const r = missingTests(root, records.flatMap((x) => list(x.meta.tests)));
  if (r.error) return [`could not check the test names (${r.error})`];
  const gone = new Set(r.missing);
  const { where, unchecked } = looked(r);
  return records.flatMap((x) => {
    const names = list(x.meta.tests).map((n) => String(n).trim()).filter((n) => gone.has(n));
    if (!names.length) return [];
    const what = names.length === 1 ? 'a test' : 'tests';
    return [unchecked
      ? `${x.meta.id} names ${what} not in ${where}; could not check ${unchecked}: ${names.join(', ')}`
      : `${x.meta.id} names ${what} not found in ${where}: ${names.join(', ')}`];
  });
}

const COVERS = /\bcovers:?\s+((?:REQ|DEC|CON)-\d+(?:(?:\s*,\s*|\s+and\s+|\s+)(?:REQ|DEC|CON)-\d+)*)/gi;

// The record ids a line of code says it covers: "// covers REQ-012, DEC-031" gives both.
function coveredBy(text) {
  return [...String(text).matchAll(COVERS)].flatMap((m) => m[1].toUpperCase().match(/(?:REQ|DEC|CON)-\d+/g));
}

// The "covers" lines of the repository `dir` is in: [{ id, at }], `at` being path:line with `name:` in front.
function coversIn(dir, spec, name) {
  const top = git(dir, ['rev-parse', '--show-toplevel']).trim();
  if (!top) throw new Error('not in git');
  const out = git(top, ['grep', '-nIzEi', '--untracked', '-e', 'covers:?[[:space:]]+(REQ|DEC|CON)-[0-9]+', ...pathspecs(dir, spec)]);
  const hits = [];
  for (const row of out.split('\n')) {
    const m = /^([^\0]+)\0(\d+)[\0:](.*)$/.exec(row);
    if (!m) continue;
    for (const id of coveredBy(m[3])) hits.push({ id, at: `${name ? `${name}:` : ''}${m[1]}:${m[2]}` });
  }
  return hits;
}

// Where each record is covered, in this repository and the ones CORE.md names:
// { byId: Map(id -> [path:line]), unchecked: [names that could not be looked in] }, or { error }.
function covering(root) {
  let hits;
  try {
    hits = coversIn(root, true, '');
  } catch (e) {
    return { error: e.code === 'ENOENT' ? 'git is not installed' : 'this project is not in git, or git failed' };
  }
  const unchecked = [];
  for (const r of repos.locate(root)) {
    try {
      if (!r.dir) throw new Error('not here');
      hits.push(...coversIn(r.dir, false, r.name));
    } catch { unchecked.push(r.name); }
  }
  const byId = new Map();
  for (const h of hits) byId.set(h.id, [...(byId.get(h.id) || []), h.at]);
  return { byId, unchecked };
}

module.exports = { covering, coveredBy,  missingTests, testWarnings, looked };
