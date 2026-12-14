#!/usr/bin/env node
'use strict';
// Lists the agreed records that govern the given files.
//
//   node spec/tools/governing.js src/Invoicing/Exporter.cs src/Billing/Totals.cs
//
// A file in another repository that spec/CORE.md names (see repos.js) is given with the name, with
// --repo for all of them, or as a full path:
//
//   node spec/tools/governing.js backend:api/reports/Queue.php
//   node spec/tools/governing.js --repo backend api/reports/Queue.php api/reports/Record.php
const path = require('path');
const { DEFAULT_ROOT, governing, rel, repoOf } = require('./lib');
const repos = require('./repos');

const USAGE = 'usage: node spec/tools/governing.js [--repo <name>] <file> [<file> ...]';
const root = DEFAULT_ROOT;
let files = process.argv.slice(2);
if (files[0] === '--help' || files[0] === '-h') { console.log(USAGE); process.exit(0); }
let all = '';
if (files[0] === '--repo') {
  const repo = files[1] ? repos.find(root, files[1]) : null;
  if (!repo) {
    const names = repos.named(root).map((r) => r.name);
    console.error(files[1] ? `error: spec/CORE.md does not name "${files[1]}" under "## Repositories"${names.length ? ` (it names ${names.join(', ')})` : ''}` : USAGE);
    process.exit(1);
  }
  all = repo.name;
  files = files.slice(2);
}
if (!files.length) { console.error(USAGE); process.exit(1); }

const slashes = (f) => f.replace(/\\/g, '/').replace(/^\.\//, '');
// { repo, path } for one argument; repo '' is the spec's own repository.
function place(f) {
  if (path.isAbsolute(f)) return repos.whose(root, f) || { repo: all, path: all ? slashes(f) : rel(root, f) };
  if (all) return { repo: all, path: slashes(f) };
  const named = repoOf(slashes(f));
  const repo = named.repo && repos.find(root, named.repo);
  return repo ? { repo: repo.name, path: named.glob } : { repo: '', path: slashes(f) };
}

for (const f of files) {
  const at = place(f);
  const hits = governing(root, at.path, at.repo);
  console.log(`${at.repo ? `${at.repo}:` : ''}${at.path}:`);
  if (!hits.length) console.log('  (no agreed record governs this path)');
  for (const r of hits) console.log(`  ${r.meta.id} · ${r.meta.title} · ${rel(root, r.file)}`);
}
