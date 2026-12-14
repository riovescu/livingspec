#!/usr/bin/env node
'use strict';
// The other repositories this spec governs code in. CORE.md names them:
//
//   ## Repositories
//
//   - **backend**: Backend's PHP application.
//
// A name is the repository's folder name, and a `governs` entry carries it: "backend:api/reports/**".
// On a computer, a named repository is the folder of that name beside the spec's repository, unless
// another place was set; that place is kept outside the repo, since it differs per computer.
//
//   node spec/tools/repos.js                      each name and where it is on this computer
//   node spec/tools/repos.js set backend <path>   it is somewhere else here
const fs = require('fs');
const path = require('path');
const { DEFAULT_ROOT } = require('./lib');

// [{ name, about }] from the "## Repositories" section of CORE.md.
function named(root) {
  let text = '';
  try { text = fs.readFileSync(path.join(root, 'spec', 'CORE.md'), 'utf8'); } catch { return []; }
  const lines = text.replace(/^﻿/, '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  const out = [];
  let inside = false;
  for (const line of lines) {
    if (/^##\s/.test(line)) { inside = /^##\s+Repositories\s*$/i.test(line); continue; }
    const m = inside && /^\s*[-*]\s+\*\*([^*]+?)\*\*\s*:?\s*(.*)$/.exec(line);
    if (m && !out.some((r) => r.name.toLowerCase() === m[1].trim().toLowerCase())) out.push({ name: m[1].trim(), about: m[2].trim() });
  }
  return out;
}

// The folder of the repository the spec is in: the nearest one upwards with a .git. Outside git, the root.
function top(root) {
  let dir = path.resolve(root);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return path.resolve(root);
    dir = up;
  }
}

// Where the places set on this computer are kept. Reading never creates the folder.
function storeFile(root) {
  const st = require('./ui-state');
  return path.join(st.home(), st.projectKey(root), 'repos.json');
}
function stored(root) {
  try {
    const v = JSON.parse(fs.readFileSync(storeFile(root), 'utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// [{ name, about, dir }]: dir is null when the repository is not on this computer.
function locate(root) {
  const names = named(root);
  if (!names.length) return [];
  const set = stored(root);
  const beside = path.dirname(top(root));
  return names.map((r) => {
    const key = Object.keys(set).find((k) => k.toLowerCase() === r.name.toLowerCase());
    const dir = key ? path.resolve(String(set[key])) : path.join(beside, r.name);
    return { ...r, dir: isDir(dir) ? dir : null };
  });
}

// The named repository called `name`, however it is capitalised.
function find(root, name) {
  return named(root).find((r) => r.name.toLowerCase() === String(name).toLowerCase()) || null;
}

function setPath(root, name, dir) {
  const repo = find(root, name);
  if (!repo) return { error: `spec/CORE.md does not name "${name}" under "## Repositories"` };
  const abs = path.resolve(String(dir));
  if (!isDir(abs)) return { error: `no such folder: ${abs}` };
  const set = stored(root);
  for (const k of Object.keys(set)) if (k.toLowerCase() === repo.name.toLowerCase()) delete set[k];
  set[repo.name] = abs;
  const file = storeFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(set, null, 2)}\n`);
  return { name: repo.name, dir: abs };
}

// `file` as a forward-slash path inside `dir`, or null when it is not in there.
function inside(dir, file) {
  const r = path.relative(dir, file);
  if (!r || r.startsWith('..') || path.isAbsolute(r)) return null;
  return r.replace(/\\/g, '/');
}

// Which repository an absolute path is in: { repo, path } ('' is the spec's own), or null.
function whose(root, file) {
  const abs = path.resolve(file);
  for (const r of locate(root)) {
    const p = r.dir && inside(r.dir, abs);
    if (p) return { repo: r.name, path: p };
  }
  const p = inside(root, abs);
  return p ? { repo: '', path: p } : null;
}

if (require.main === module) {
  const root = DEFAULT_ROOT;
  const [cmd, name, dir, ...more] = process.argv.slice(2);
  if (cmd === 'set' && name && dir && !more.length) {
    const r = setPath(root, name, dir);
    if (r.error) { console.error(`error: ${r.error}`); process.exit(1); }
    console.log(`${r.name}: ${r.dir}`);
  } else if (cmd) {
    console.error('usage: node spec/tools/repos.js\n       node spec/tools/repos.js set <name> <path>');
    process.exit(cmd === '--help' || cmd === '-h' ? 0 : 1);
  } else {
    const all = locate(root);
    if (!all.length) console.log('spec/CORE.md names no other repositories (a "## Repositories" section with "- **name**: what it is").');
    for (const r of all) console.log(`${r.name}: ${r.dir || 'not on this computer'}`);
  }
}

module.exports = { named, top, locate, find, setPath, whose, inside };
