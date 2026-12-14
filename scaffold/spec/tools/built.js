#!/usr/bin/env node
'use strict';
// Marks agreed requirements as built: the work that delivers them is done. In a project with a preview
// site (the "Preview site" line of CORE.md) that means ready to try there; in any other it means what
// the "Built means" line of CORE.md says. The mark is the `built` property (a date) on the requirement.
// A requirement that is amended loses it, because the new wording has not been built yet.
//
//   node spec/tools/built.js REQ-012 [REQ-014 ...]            mark them built today
//   node spec/tools/built.js --clear REQ-012 [REQ-014 ...]    take the mark off again
//
// Every id is checked first. If any one is refused, nothing is written.
const path = require('path');
const { DEFAULT_ROOT, loadDir, list, idOf, today, isBuilt } = require('./lib');
const { write } = require('./build-index');
const { editFile, previewUrl, builtMeans } = require('./ui-spec');
const { testWarnings } = require('./named-tests');

function fail(msg) { console.error(`error: ${msg}`); process.exit(1); }

const args = process.argv.slice(2);
const clear = args.includes('--clear');
const ids = args.filter((a) => a !== '--clear').map(idOf);
if (!ids.length) fail('usage: node spec/tools/built.js [--clear] REQ-<number> [REQ-<number> ...]');

const root = DEFAULT_ROOT;
const byId = new Map();
for (const dir of ['records', 'proposals']) {
  for (const r of loadDir(path.join(root, 'spec', dir))) {
    if (r.meta && r.meta.id) byId.set(String(r.meta.id).toUpperCase(), { ...r, dir });
  }
}

const problems = [];
for (const id of ids) {
  const r = byId.get(id.toUpperCase());
  if (!r) problems.push(`no record ${id}`);
  else if (r.dir === 'proposals') problems.push(`${id} is not an agreed requirement (it is a proposal)`);
  else if (r.meta.type !== 'requirement' || r.meta.status !== 'agreed') problems.push(`${id} is not an agreed requirement`);
}
if (problems.length) {
  for (const p of problems) console.error(`error: ${p}`);
  process.exit(1);
}

const preview = previewUrl(root);
const means = builtMeans(root);
const said = (date) => (preview ? `ready to try (built ${date})` : `built (${date})`);
for (const id of ids) {
  const { file, meta } = byId.get(id.toUpperCase());
  if (clear) {
    if (!meta.built) { console.log(`${id} was not marked built`); continue; }
    editFile(file, ({ set }) => set('built', ''));
    console.log(`${id} no longer marked built`);
  } else if (isBuilt(meta)) {
    // Already marked, and not reworded since: keep the date it was first built.
    console.log(`${id} already ${said(meta.built)}`);
  } else {
    editFile(file, ({ set }) => set('built', today()));
    console.log(`${id} ${said(today())}`);
  }
}
if (!clear && !preview && means) console.log(`Built means: ${means}`);

// Built is a claim about the code, so say which of the tests behind it cannot be found.
if (!clear) {
  const marked = new Set(ids.map((id) => id.toUpperCase()));
  const behind = [...byId.values()].filter((r) => r.dir === 'records' && r.meta.status === 'agreed'
    && (marked.has(r.meta.id) || list(r.meta.implements).some((t) => marked.has(t))));
  for (const w of testWarnings(root, behind)) console.log(`warning: ${w}`);
}

const result = write(root);
for (const w of result.warnings) console.log(`warning: ${w}`);
for (const e of result.errors) console.error(`error: ${e}`);
process.exit(result.errors.length ? 1 : 0);
