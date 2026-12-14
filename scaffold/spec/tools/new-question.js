#!/usr/bin/env node
'use strict';
// Creates an empty question for the product owner with the next free Q- number and prints its path.
//
//   node spec/tools/new-question.js "What happens to an invoice that was already sent?" --area invoicing
const fs = require('fs');
const path = require('path');
const { DEFAULT_ROOT, loadDir, list, scalar, idOf, rel, today, parseFlags } = require('./lib');
const { write } = require('./build-index');

const USAGE = 'usage: node spec/tools/new-question.js "<question>" [--area <area>]';
const args = parseFlags(process.argv.slice(2), ['area']);
if (args.help) { console.log(USAGE); process.exit(0); }
const area = args.error ? '' : args.values.area || '';
const title = args.error ? '' : args.words.join(' ').trim();
if (!title) {
  if (args.error) console.error(`error: ${args.error}`);
  console.error(USAGE);
  process.exit(1);
}

const root = DEFAULT_ROOT;
const dir = path.join(root, 'spec', 'questions');
fs.mkdirSync(dir, { recursive: true });

// Numbers are never reused: look at open questions, and at what proposals and records say they answered.
let max = 0;
const note = (id) => { const m = /^Q-(\d+)$/.exec(idOf(id || '')); if (m) max = Math.max(max, Number(m[1])); };
for (const q of loadDir(dir)) note(q.meta && q.meta.id);
for (const folder of ['records', 'proposals']) {
  for (const r of loadDir(path.join(root, 'spec', folder))) for (const a of list(r.meta && r.meta.answers)) note(a);
}

const id = `Q-${String(max + 1).padStart(3, '0')}`;
const template = fs.readFileSync(path.join(root, 'spec', 'templates', 'question.md'), 'utf8').replace(/\r\n/g, '\n');
const text = template
  .replace(/^id: .*$/m, `id: ${id}`)
  .replace(/^title: .*$/m, () => `title: ${scalar(title)}`)
  .replace(/^area:.*$/m, () => `area: ${area ? scalar(area) : ''}`)
  .replace(/^asked: .*$/m, `asked: ${today()}`);

const file = path.join(dir, `${id}.md`);
fs.writeFileSync(file, text);
write(root);
console.log(rel(root, file));
