#!/usr/bin/env node
'use strict';
// Walks the record graph.
//
//   node spec/tools/impact.js DEC-019     what DEC-019 rests on, and what would be affected if it changed
//   node spec/tools/impact.js --gaps      coverage gaps across the whole spec
const fs = require('fs');
const path = require('path');
const { DEFAULT_ROOT, list, rel, graph, globToRegex, idOf, isBuilt } = require('./lib');
const { missingTests, looked, covering } = require('./named-tests');

const root = DEFAULT_ROOT;
const g = graph(root);
const arg = process.argv[2];
const line = (r) => `${r.meta.id} · ${r.meta.title}${r.meta.status === 'superseded' ? ' [superseded]' : ''}`;

if (!arg) {
  console.error('usage: node spec/tools/impact.js <record id> | --gaps');
  process.exit(1);
}

if (arg === '--gaps') {
  const agreed = g.records.filter((r) => r.meta.status === 'agreed');
  const section = (title, rows, more = () => '') => {
    console.log(`${title}:`);
    if (!rows.length) console.log('  (none)');
    for (const r of rows) console.log(`  ${line(r)}${more(r)}`);
    console.log('');
  };
  section('Requirements with no agreed decision implementing them',
    agreed.filter((r) => r.meta.type === 'requirement' && !g.incoming(r.meta.id, 'implements').some((x) => x.meta.status === 'agreed')));
  section('Agreed requirements not built yet',
    agreed.filter((r) => r.meta.type === 'requirement' && !isBuilt(r.meta)));
  section('Decisions that implement no requirement',
    agreed.filter((r) => r.meta.type === 'decision' && !list(r.meta.implements).length));
  // A record has tests when it names some, or when a test says in a comment that it covers the record.
  const cov = covering(root);
  const covered = cov.byId || new Map();
  const notLooked = (cov.unchecked || []).length ? ` (could not look in ${cov.unchecked.join(', ')})` : '';
  section(`Agreed records with no tests${notLooked}`,
    agreed.filter((r) => !list(r.meta.tests).length && !covered.has(r.meta.id)));
  const stale = [...covered.keys()].filter((id) => !g.byId.has(id) || g.byId.get(id).meta.status !== 'agreed').sort();
  console.log('Tests that cover a record that is superseded or does not exist:');
  if (!stale.length) console.log('  (none)');
  for (const id of stale) console.log(`  ${g.byId.has(id) ? line(g.byId.get(id)) : `${id} (no such record)`}: ${covered.get(id).join(', ')}`);
  console.log('');
  const named = agreed.filter((r) => list(r.meta.tests).length);
  const found = missingTests(root, named.flatMap((r) => list(r.meta.tests)));
  if (found.error) console.log(`Agreed records naming tests that are not in this repository:\n  (could not check: ${found.error})\n`);
  else {
    const gone = (r) => list(r.meta.tests).map((n) => String(n).trim()).filter((n) => found.missing.includes(n));
    const at = looked(found);
    section(`Agreed records naming tests that are not in ${at.where}${at.unchecked ? ` (could not check ${at.unchecked})` : ''}`,
      named.filter((r) => gone(r).length), (r) => `: ${gone(r).join(', ')}`);
  }
  section('Agreed records that govern no code',
    agreed.filter((r) => r.meta.type !== 'requirement' && !list(r.meta.governs).length));
  section('Agreed records resting on a superseded record',
    agreed.filter((r) => ['implements', 'depends-on'].some((k) => list(r.meta[k]).some((t) => g.byId.has(t) && g.byId.get(t).meta.status === 'superseded'))));
  process.exit(0);
}

const id = idOf(arg);
const rec = g.byId.get(id);
if (!rec) { console.error(`error: no record ${id}`); process.exit(1); }

console.log(`${line(rec)}`);
console.log(`  ${rel(root, rec.file)}\n`);

const out = (title, ids) => {
  console.log(`${title}:`);
  if (!ids.length) console.log('  (none)');
  for (const t of ids) console.log(`  ${g.byId.has(t) ? line(g.byId.get(t)) : `${t} (unknown)`}`);
};
out('Implements', list(rec.meta.implements));
out('Depends on', list(rec.meta['depends-on']));

console.log('\nAffected if this record changes (agreed records that implement or depend on it):');
const deps = g.dependants(id).sort((a, b) => a.depth - b.depth || a.record.meta.id.localeCompare(b.record.meta.id));
if (!deps.length) console.log('  (none)');
for (const d of deps) console.log(`  ${'  '.repeat(d.depth - 1)}${line(d.record)}  (${d.via})`);

// Code and tests behind this record and everything affected.
const all = [rec, ...deps.map((d) => d.record)];
const globs = [...new Set(all.flatMap((r) => list(r.meta.governs)))];
const tests = [...new Set(all.flatMap((r) => list(r.meta.tests)))];
console.log('\nCode governed by this record and the affected ones:');
if (!globs.length) console.log('  (none)');
for (const gl of globs) console.log(`  ${gl}`);
console.log('\nTests:');
const cov = covering(root);
const covers = all.flatMap((r) => ((cov.byId && cov.byId.get(r.meta.id)) || []).map((at) => `${at}  (covers ${r.meta.id})`));
if (!tests.length && !covers.length) console.log('  (none)');
for (const t of [...tests, ...covers]) console.log(`  ${t}`);
