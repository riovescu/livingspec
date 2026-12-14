#!/usr/bin/env node
'use strict';
// Creates an empty proposal with the next free P- number and prints its path.
//
//   node spec/tools/new-proposal.js "Invoice export goes through the outbox" --type decision --area invoicing
const fs = require('fs');
const path = require('path');
const { TYPES, DEFAULT_ROOT, loadDir, scalar, rel, originsOf, parseFlags } = require('./lib');
const { write } = require('./build-index');

const USAGE = 'usage: node spec/tools/new-proposal.js "<title>" [--type requirement|decision|constraint] [--area <area>]';
const args = parseFlags(process.argv.slice(2), ['type', 'area']);
if (args.help) { console.log(USAGE); process.exit(0); }
const type = args.error ? '' : args.values.type || 'decision';
const area = args.error ? '' : args.values.area || '';
const title = args.error ? '' : args.words.join(' ').trim();

if (!title || !TYPES[type]) {
  if (args.error) console.error(`error: ${args.error}`);
  console.error(USAGE);
  process.exit(1);
}

const root = DEFAULT_ROOT;
const proposalsDir = path.join(root, 'spec', 'proposals');
fs.mkdirSync(proposalsDir, { recursive: true });

// Numbers are never reused, not even a discarded proposal's: look at open proposals, at what every record
// came from, at links anywhere, and at the ingest log.
let max = 0;
const note = (id) => { const m = /^P-(\d+)$/.exec(id || ''); if (m) max = Math.max(max, Number(m[1])); };
for (const dir of ['proposals', 'records', 'questions']) {
  for (const f of loadDir(path.join(root, 'spec', dir))) {
    if (f.meta) { note(f.meta.id); originsOf(f.meta).forEach(note); }
    for (const m of fs.readFileSync(f.file, 'utf8').matchAll(/\[\[(?:[^\]|#]*\/)?(P-\d+)/g)) note(m[1]);
  }
}
try {
  for (const m of fs.readFileSync(path.join(root, 'spec', 'sources', 'LOG.md'), 'utf8').matchAll(/\bP-\d+\b/g)) note(m[0]);
} catch { /* nothing ingested yet */ }

const id = `P-${String(max + 1).padStart(3, '0')}`;
const templateName = type === 'requirement' ? 'requirement.md' : 'proposal.md';
const template = fs.readFileSync(path.join(root, 'spec', 'templates', templateName), 'utf8').replace(/\r\n/g, '\n');
const text = template
  .replace(/^id: .*$/m, `id: ${id}`)
  .replace(/^type: .*$/m, `type: ${type}`)
  .replace(/^title: .*$/m, () => `title: ${scalar(title)}`)
  .replace(/^area: .*$/m, () => `area: ${area ? scalar(area) : ''}`);

const file = path.join(proposalsDir, `${id}.md`);
fs.writeFileSync(file, text);
write(root);
console.log(rel(root, file));
