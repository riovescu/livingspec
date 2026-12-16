'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeRepo, writeSpec, question, requirement } = require('./helpers');
const lib = require('../scaffold/spec/tools/lib');
const { readModel, answerQuestion, approveArea, wordingHash, clearStaleApprovals, addTerm } = require('../scaffold/spec/tools/ui-spec');

function repo(t) {
  const root = makeRepo({ git: false });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const put = (root, dir, { meta, body }) => writeSpec(root, `spec/${dir}/${meta.id}.md`, meta, body);
const read = (file) => lib.parse(fs.readFileSync(file, 'utf8'));

test('answer with option writes the Answer section', (t) => {
  const root = repo(t);
  const file = put(root, 'questions', question('Q-001', 'publish'));
  assert.deepEqual(answerQuestion(root, 'Q-001', { option: 'B', text: 'because it is simpler' }), { ok: true });
  const parsed = read(file);
  assert.equal(parsed.meta.status, 'answered');
  assert.match(parsed.body, /## Answer\n\n\*\*B\. Keep newest\*\*\n\nbecause it is simpler\n?$/);
  assert.doesNotMatch(parsed.body, /Write here/);
  assert.match(parsed.body, /## Recommendation/);
  assert.equal(readModel(root).questions.length, 0);
});

test('answer with text only, in a question whose Answer is not last', (t) => {
  const root = repo(t);
  const q = question('Q-001', 'publish');
  q.body += '\n## Later\n\nsomething else\n';
  const file = put(root, 'questions', q);
  assert.deepEqual(answerQuestion(root, 'Q-001', { text: 'Neither, ask Ana.' }), { ok: true });
  const body = read(file).body;
  assert.match(body, /## Answer\n\nNeither, ask Ana\.\n\n## Later\n\nsomething else/);
});

test('answer rejects empty, unknown and already answered', (t) => {
  const root = repo(t);
  const file = put(root, 'questions', question('Q-001', 'publish'));
  const before = fs.readFileSync(file, 'utf8');
  assert.ok(answerQuestion(root, 'Q-001', {}).error);
  assert.ok(answerQuestion(root, 'Q-001', { text: '   ' }).error);
  assert.ok(answerQuestion(root, 'Q-001', { option: 'Z' }).error);
  assert.ok(answerQuestion(root, 'Q-999', { text: 'x' }).error);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(answerQuestion(root, 'Q-001', { option: 'A' }), { ok: true });
  assert.ok(answerQuestion(root, 'Q-001', { option: 'B' }).error);
});

test('answer keeps CRLF files parseable', (t) => {
  const root = repo(t);
  const file = put(root, 'questions', question('Q-001', 'publish'));
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
  assert.deepEqual(answerQuestion(root, 'Q-001', { option: 'A', text: 'ok' }), { ok: true });
  const raw = fs.readFileSync(file, 'utf8');
  assert.match(raw, /\r\n/);
  assert.doesNotMatch(raw, /[^\r]\n/);
  assert.equal(lib.parse(raw).meta.status, 'answered');
});

test('approve sets approver on ready proposals only', (t) => {
  const root = repo(t);
  const a = put(root, 'proposals', requirement('P-001', 'publish'));
  const b = put(root, 'proposals', requirement('P-002', 'publish'));
  const c = put(root, 'proposals', requirement('P-003', 'publish', { approver: 'Bo' }));
  const other = put(root, 'proposals', requirement('P-004', 'billing'));
  const store = new Map();
  const res = approveArea(root, 'publish', 'Ana', store);
  assert.deepEqual(res, { approved: ['P-001', 'P-002'] });
  assert.equal(read(a).meta.approver, 'Ana');
  assert.equal(read(b).meta.approver, 'Ana');
  assert.equal(read(c).meta.approver, 'Bo');
  assert.equal(read(other).meta.approver, undefined);
  const first = readModel(root).features.find((f) => f.area === 'publish').proposals.find((p) => p.id === 'P-001');
  assert.equal(store.get('P-001'), wordingHash(first));
  assert.equal(store.has('P-003'), false);
});

test('approve refuses while a question blocks', (t) => {
  const root = repo(t);
  const f = put(root, 'proposals', requirement('P-001', 'publish'));
  put(root, 'questions', question('Q-001', 'publish', { title: 'Should engineers be able to bring back an earlier save?' }));
  const before = fs.readFileSync(f, 'utf8');
  const store = new Map();
  const res = approveArea(root, 'publish', 'Ana', store);
  assert.match(res.error, /Answer "Should engineers be able to bring back an earlier save\?" first\./);
  assert.doesNotMatch(res.error, /Q-001/);
  assert.equal(fs.readFileSync(f, 'utf8'), before);
  assert.equal(store.size, 0);
});

test('approve refuses while a draft exists', (t) => {
  const root = repo(t);
  const f = put(root, 'proposals', requirement('P-001', 'publish'));
  put(root, 'proposals', requirement('P-002', 'publish', { todo: true, title: 'Restore an old save' }));
  const before = fs.readFileSync(f, 'utf8');
  const res = approveArea(root, 'publish', 'Ana', new Map());
  assert.match(res.error, /Restore an old save/);
  assert.doesNotMatch(res.error, /P-002/);
  assert.equal(fs.readFileSync(f, 'utf8'), before);
});

test('approve rejects an empty name and an area with nothing to approve', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-001', 'publish'));
  assert.ok(approveArea(root, 'publish', '  ', new Map()).error);
  assert.ok(approveArea(root, 'billing', 'Ana', new Map()).error);
});

test('wordingHash ignores line endings and depends on the title', () => {
  const base = wordingHash({ title: 'T', body: '## Statement\n\nStaff can.' });
  assert.match(base, /^[0-9a-f]{64}$/);
  assert.equal(wordingHash({ title: 'T', body: '## Statement\r\n\r\nStaff can.' }), base);
  assert.notEqual(wordingHash({ title: 'U', body: '## Statement\n\nStaff can.' }), base);
});

test('changed wording clears approver', (t) => {
  const root = repo(t);
  const file = put(root, 'proposals', requirement('P-006', 'publish', { statement: 'Staff can publish.' }));
  const store = new Map();
  approveArea(root, 'publish', 'Ana', store);
  assert.deepEqual(clearStaleApprovals(root, store), []);

  // Editing only the notes keeps the approval.
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Came up in the kickoff call.', 'Different note.'));
  assert.deepEqual(clearStaleApprovals(root, store), []);
  assert.equal(read(file).meta.approver, 'Ana');

  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Staff can publish.', 'Staff can publish and unpublish.'));
  assert.deepEqual(clearStaleApprovals(root, store), ['P-006']);
  assert.equal(read(file).meta.approver || undefined, undefined);
  assert.equal(store.has('P-006'), false);
  assert.deepEqual(clearStaleApprovals(root, store), []);
});

test('clearStaleApprovals leaves approvals that have no stored hash', (t) => {
  const root = repo(t);
  const file = put(root, 'proposals', requirement('P-001', 'publish', { approver: 'Bo' }));
  assert.deepEqual(clearStaleApprovals(root, new Map()), []);
  assert.equal(read(file).meta.approver, 'Bo');
});

test('addTerm appends and replaces placeholder', (t) => {
  const root = repo(t);
  const file = path.join(root, 'spec', 'GLOSSARY.md');
  assert.deepEqual(addTerm(root, { term: 'Placeholder', def: 'a line shown where content will go.', avoid: ['artifact', 'artifact line'] }), { ok: true });
  const text = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(text, /No terms yet/);
  assert.match(text, /\n\n\*\*Placeholder\*\*: a line shown where content will go\. _Not:_ artifact, artifact line\.\n$/);
  assert.ok(addTerm(root, { term: 'placeholder', def: 'A line shown where content will go', avoid: ['artifact', 'artifact line'] }).error);
  assert.deepEqual(readModel(root).glossary.map((x) => x.term), ['Placeholder']);
});

test('addTerm adds the period only when missing, and drops Not with no avoid list', (t) => {
  const root = repo(t);
  const file = path.join(root, 'spec', 'GLOSSARY.md');
  addTerm(root, { term: 'One', def: 'first thing', avoid: [] });
  addTerm(root, { term: 'Two', def: 'second thing.', avoid: ['x.'] });
  addTerm(root, { term: 'Three', def: 'third thing', avoid: ['y'] });
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /\*\*One\*\*: first thing\.\n/);
  assert.doesNotMatch(text, /One\*\*.*_Not:_/);
  assert.match(text, /\*\*Two\*\*: second thing\. _Not:_ x\.\n/);
  assert.match(text, /\*\*Three\*\*: third thing _Not:_ y\.\n$/);
  assert.ok(addTerm(root, { term: '', def: 'x', avoid: [] }).error);
  assert.ok(addTerm(root, { term: 'Four', def: '', avoid: [] }).error);
});

test('addTerm keeps CRLF', (t) => {
  const root = repo(t);
  const file = path.join(root, 'spec', 'GLOSSARY.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
  addTerm(root, { term: 'Save', def: 'a kept copy.', avoid: [] });
  const raw = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(raw, /[^\r]\n/);
  assert.match(raw, /\*\*Save\*\*: a kept copy\.\r\n$/);
});

// ---- line-level frontmatter edits: the rest of the file is left byte for byte ----

const TEMPLATES = path.join(__dirname, '..', 'scaffold', 'spec', 'templates');
// A filled-in proposal in the template's shape, with the template's frontmatter comments.
function templateProposal(id, area) {
  return fs.readFileSync(path.join(TEMPLATES, 'requirement.md'), 'utf8').replace(/\r\n/g, '\n')
    .replace('id: P-000', `id: ${id}`)
    .replace(/^title: .*$/m, 'title: Staff can publish a page')
    .replace(/^area: TODO$/m, `area: ${area}`)
    .replace(/\bTODO /g, 'Filled in: ');
}
function templateQuestion(id, area) {
  return fs.readFileSync(path.join(TEMPLATES, 'question.md'), 'utf8').replace(/\r\n/g, '\n')
    .replace('id: Q-000', `id: ${id}`)
    .replace(/^title: .*$/m, 'title: What happens to the old copy?')
    .replace(/^area:$/m, `area: ${area}`)
    .replace(/^### ([AB])\. TODO /gm, '### $1. Option ')
    .replace(/^TODO /gm, 'Filled in: ');
}
// The pairs of lines that differ between two texts of the same line count.
function changed(a, b) {
  const x = a.split('\n');
  const y = b.split('\n');
  assert.equal(y.length, x.length, 'the line count changed');
  return x.map((l, i) => [l, y[i]]).filter(([l, m]) => l !== m);
}
function putRaw(root, dir, id, text) {
  const file = path.join(root, 'spec', dir, `${id}.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

test('approving a template-shaped proposal changes exactly the approver line, keeping its comment', (t) => {
  const root = repo(t);
  const before = templateProposal('P-001', 'publish');
  const file = putRaw(root, 'proposals', 'P-001', before);
  assert.deepEqual(approveArea(root, 'publish', 'Dana', new Map()), { approved: ['P-001'] });
  const diff = changed(before, fs.readFileSync(file, 'utf8'));
  assert.equal(diff.length, 1);
  assert.match(diff[0][0], /^approver:\s+# the product owner's name/);
  assert.match(diff[0][1], /^approver: Dana\s+# the product owner's name\. Set by them, or on their word\. Required to ratify\.$/);
  assert.equal(read(file).meta.approver, 'Dana');
});

test('a name that YAML would misread is quoted', (t) => {
  const root = repo(t);
  const file = putRaw(root, 'proposals', 'P-001', templateProposal('P-001', 'publish'));
  approveArea(root, 'publish', 'Dana: owner', new Map());
  assert.match(fs.readFileSync(file, 'utf8'), /^approver: "Dana: owner"\s+#/m);
  assert.equal(read(file).meta.approver, 'Dana: owner');
});

test('clearing a stale approval changes exactly one line, back to the template line', (t) => {
  const root = repo(t);
  const original = templateProposal('P-001', 'publish');
  const file = putRaw(root, 'proposals', 'P-001', original);
  const store = new Map();
  approveArea(root, 'publish', 'Dana', store);
  const edited = fs.readFileSync(file, 'utf8').replace('Filled in: Who it is for', 'Filled in, changed: Who it is for');
  fs.writeFileSync(file, edited);
  assert.deepEqual(clearStaleApprovals(root, store), ['P-001']);
  const after = fs.readFileSync(file, 'utf8');
  const diff = changed(edited, after);
  assert.equal(diff.length, 1);
  assert.equal(diff[0][1], original.split('\n').find((l) => l.startsWith('approver:')));
  assert.equal(read(file).meta.approver, '');
});

test('approving inserts the approver line before the closing --- when the key is missing', (t) => {
  const root = repo(t);
  const file = put(root, 'proposals', requirement('P-001', 'publish'));
  const before = fs.readFileSync(file, 'utf8');
  approveArea(root, 'publish', 'Dana', new Map());
  const x = before.split('\n');
  x.splice(x.indexOf('---', 1), 0, 'approver: Dana');
  assert.equal(fs.readFileSync(file, 'utf8'), x.join('\n'));
});

test('approve and clear keep CRLF and a BOM', (t) => {
  const root = repo(t);
  const original = `﻿${templateProposal('P-001', 'publish').replace(/\n/g, '\r\n')}`;
  const file = putRaw(root, 'proposals', 'P-001', original);
  const store = new Map();
  approveArea(root, 'publish', 'Dana', store);
  let raw = fs.readFileSync(file, 'utf8');
  assert.ok(raw.startsWith('﻿---\r\n'));
  assert.doesNotMatch(raw, /[^\r]\n/);
  assert.equal(changed(original, raw).length, 1);

  const edited = raw.replace('Filled in: Who it is for', 'Filled in, changed: Who it is for');
  fs.writeFileSync(file, edited);
  assert.deepEqual(clearStaleApprovals(root, store), ['P-001']);
  raw = fs.readFileSync(file, 'utf8');
  assert.ok(raw.startsWith('﻿---\r\n'));
  assert.doesNotMatch(raw, /[^\r]\n/);
  const diff = changed(edited, raw);
  assert.equal(diff.length, 1);
  assert.match(diff[0][1], /^approver:\s+# the product owner's name.*\r$/);
});

test('answering a template question changes only the status line and the Answer section', (t) => {
  const root = repo(t);
  const before = templateQuestion('Q-001', 'publish');
  const file = putRaw(root, 'questions', 'Q-001', before);
  assert.deepEqual(answerQuestion(root, 'Q-001', { option: 'B', text: 'because it is simpler' }), { ok: true });
  const after = fs.readFileSync(file, 'utf8');
  const head = (s) => s.slice(0, s.indexOf('## Answer'));
  const diff = changed(head(before), head(after));
  assert.deepEqual(diff, [['status: open              # open | answered', 'status: answered          # open | answered']]);
  assert.equal(after.slice(after.indexOf('## Answer')), '## Answer\n\n**B. Option short name**\n\nbecause it is simpler\n');
  assert.equal(read(file).meta.status, 'answered');
});

test('answering keeps CRLF and a BOM', (t) => {
  const root = repo(t);
  const before = `﻿${templateQuestion('Q-001', 'publish').replace(/\n/g, '\r\n')}`;
  const file = putRaw(root, 'questions', 'Q-001', before);
  assert.deepEqual(answerQuestion(root, 'Q-001', { option: 'A' }), { ok: true });
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(raw.startsWith('﻿---\r\n'));
  assert.doesNotMatch(raw, /[^\r]\n/);
  const head = (s) => s.slice(0, s.indexOf('## Answer'));
  assert.equal(changed(head(before), head(raw)).length, 1);
  assert.equal(read(file).meta.status, 'answered');
});

test('approve with ids approves only those requirements', (t) => {
  const root = repo(t);
  const a = put(root, 'proposals', requirement('P-001', 'publish'));
  const b = put(root, 'proposals', requirement('P-002', 'publish'));
  put(root, 'proposals', requirement('P-003', 'publish', { todo: true, title: 'Restore an old save' }));
  const store = new Map();
  // A draft elsewhere in the feature does not hold up one requirement.
  assert.deepEqual(approveArea(root, 'publish', 'Ana', store, ['P-001']), { approved: ['P-001'] });
  assert.equal(read(a).meta.approver, 'Ana');
  assert.equal(read(b).meta.approver, undefined);
  assert.deepEqual([...store.keys()], ['P-001']);
  // The draft itself, and an id from another feature, are refused.
  assert.match(approveArea(root, 'publish', 'Ana', store, ['P-003']).error, /Restore an old save/);
  put(root, 'proposals', requirement('P-009', 'billing'));
  assert.match(approveArea(root, 'publish', 'Ana', store, ['P-009']).error, /not one of the new ones/);
  // An open question in the feature holds up each of its requirements.
  put(root, 'questions', question('Q-001', 'publish', { title: 'Who can publish?' }));
  assert.match(approveArea(root, 'publish', 'Ana', store, ['P-002']).error, /Answer "Who can publish\?" first/);
  assert.equal(read(b).meta.approver, undefined);
});
