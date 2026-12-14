'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeRepo, writeSpec, daysAgo, question, requirement, record, git } = require('./helpers');
const { readModel, areaName } = require('../scaffold/spec/tools/ui-spec');

// A repo without git, removed when the test ends.
function repo(t) {
  const root = makeRepo({ git: false });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const put = (root, dir, { meta, body }) => writeSpec(root, `spec/${dir}/${meta.id}.md`, meta, body);
const feature = (model, area) => model.features.find((f) => f.area === area);

test('areaName makes a readable name', () => {
  assert.equal(areaName('publish'), 'Publish');
  assert.equal(areaName('work-order'), 'Work order');
  assert.equal(areaName(''), 'Other');
});

test('readModel lists open questions with parsed options', (t) => {
  const root = repo(t);
  put(root, 'questions', question('Q-001', 'publish', { title: 'What happens to old versions?', blocking: 'Publishing' }));
  const { questions } = readModel(root);
  assert.equal(questions.length, 1);
  const q = questions[0];
  assert.equal(q.id, 'Q-001');
  assert.equal(q.title, 'What happens to old versions?');
  assert.equal(q.area, 'publish');
  assert.equal(q.blocking, 'Publishing');
  assert.equal(q.status, 'open');
  assert.match(q.why, /re-upload/);
  assert.match(q.situation, /second version/);
  assert.deepEqual(q.options.map(({ k, name }) => ({ k, name })), [{ k: 'A', name: 'Keep all' }, { k: 'B', name: 'Keep newest' }]);
  assert.match(q.options[0].text, /Every version stays/);
  assert.doesNotMatch(q.options[0].text, /Keep newest/);
  assert.match(q.recommendation, /^Option B/);
  assert.doesNotMatch(q.recommendation, /Answer/);
  assert.equal(q.answer, '');
});

test('answered questions are not listed', (t) => {
  const root = repo(t);
  put(root, 'questions', question('Q-001', 'publish', { status: 'answered' }));
  put(root, 'questions', question('Q-002', 'publish'));
  assert.deepEqual(readModel(root).questions.map((q) => q.id), ['Q-002']);
});

test('features groups requirement proposals by area', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-006', 'publish', { title: 'Publish a page', statement: 'Staff can publish a page.' }));
  put(root, 'proposals', requirement('P-007', 'publish'));
  put(root, 'records', record('REQ-001', 'requirement', 'publish'));
  const { features } = readModel(root);
  assert.equal(features.length, 1);
  const f = features[0];
  assert.equal(f.area, 'publish');
  assert.equal(f.name, 'Publish');
  assert.deepEqual(f.proposals.map((p) => p.id), ['P-006', 'P-007']);
  assert.deepEqual(f.agreed.map((r) => r.id), ['REQ-001']);
  const p = f.proposals[0];
  assert.equal(p.title, 'Publish a page');
  assert.equal(p.statement, 'Staff can publish a page.');
  assert.equal(p.approver, '');
  assert.equal(p.ready, true);
  assert.match(p.body, /^## Statement/);
  assert.match(p.body, /## Acceptance/);
  assert.doesNotMatch(p.body, /Proposal notes/);
  assert.doesNotMatch(p.body, /kickoff call/);
});

test('decisions and constraints appear only among the records to look up', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-001', 'publish'));
  put(root, 'proposals', requirement('P-002', 'publish', { type: 'decision' }));
  put(root, 'proposals', requirement('P-003', 'publish', { type: 'constraint' }));
  put(root, 'records', record('DEC-001', 'decision', 'publish'));
  put(root, 'records', record('CON-001', 'constraint', 'publish'));
  put(root, 'records', record('REQ-001', 'requirement', 'publish'));
  const model = readModel(root);
  assert.deepEqual(model.features.flatMap((f) => f.proposals.map((p) => p.id)), ['P-001']);
  assert.deepEqual(model.features.flatMap((f) => f.agreed.map((r) => r.id)), ['REQ-001']);
  assert.deepEqual(model.done.map((r) => r.id), ['REQ-001']);
  assert.deepEqual(model.records.map((r) => r.id).sort(), ['CON-001', 'DEC-001', 'P-001', 'P-002', 'P-003', 'REQ-001']);
  const { records, ...rest } = model;
  assert.doesNotMatch(JSON.stringify(rest), /DEC-|CON-|P-002|P-003/);
});

test('records carry what the lookup shows', (t) => {
  const root = repo(t);
  put(root, 'records', record('REQ-001', 'requirement', 'publish', { status: 'superseded', 'superseded-by': 'REQ-002' }));
  put(root, 'records', record('REQ-002', 'requirement', 'publish', { built: '2026-11-01', revised: '2026-11-05' }));
  put(root, 'records', record('REQ-003', 'requirement', 'publish', { built: '2026-11-05', revised: '2026-11-05' }));
  put(root, 'records', record('DEC-001', 'decision', 'publish', { implements: ['REQ-002'], 'depends-on': ['DEC-002'] }));
  put(root, 'proposals', requirement('P-001', 'publish', { type: 'decision' }));
  const by = Object.fromEntries(readModel(root).records.map((r) => [r.id, r]));
  assert.deepEqual([by['REQ-001'].status, by['REQ-001'].supersededBy], ['superseded', ['REQ-002']]);
  assert.equal(by['REQ-002'].built, '');
  assert.equal(by['REQ-003'].built, '2026-11-05');
  assert.deepEqual([by['DEC-001'].implements, by['DEC-001'].dependsOn, by['DEC-001'].type], [['REQ-002'], ['DEC-002'], 'decision']);
  assert.deepEqual([by['P-001'].kind, by['DEC-001'].kind], ['proposal', 'record']);
  assert.doesNotMatch(by['P-001'].body, /Proposal notes/);
});

test('superseded records are not agreed requirements', (t) => {
  const root = repo(t);
  put(root, 'records', record('REQ-001', 'requirement', 'publish', { status: 'superseded' }));
  const model = readModel(root);
  assert.deepEqual(model.features, []);
  assert.deepEqual(model.done, []);
});

test('open question in area is a blocker', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-001', 'publish'));
  put(root, 'questions', question('Q-002', 'publish', { title: 'Who can publish?' }));
  put(root, 'questions', question('Q-003', 'billing', { title: 'Other area' }));
  assert.deepEqual(feature(readModel(root), 'publish').blockers, [{ id: 'Q-002', title: 'Who can publish?' }]);
});

test('proposal with TODO is a draft', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-001', 'publish', { title: 'Finished' }));
  put(root, 'proposals', requirement('P-002', 'publish', { title: 'Unfinished', todo: true }));
  const f = feature(readModel(root), 'publish');
  assert.deepEqual(f.drafts, [{ id: 'P-002', title: 'Unfinished' }]);
  assert.equal(f.proposals.find((p) => p.id === 'P-002').ready, false);
  assert.equal(f.proposals.find((p) => p.id === 'P-001').ready, true);
});

test('features groups empty area as other', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-001', ''));
  put(root, 'questions', question('Q-001', 'search'));
  const model = readModel(root);
  const other = feature(model, '');
  assert.equal(other.name, 'Other');
  assert.equal(other.proposals.length, 1);
  const search = feature(model, 'search');
  assert.equal(search.name, 'Search');
  assert.equal(search.proposals.length, 0);
  assert.deepEqual(search.blockers.map((b) => b.id), ['Q-001']);
});

test('feature state', (t) => {
  const root = repo(t);
  // approved: every ready proposal has an approver (drafts do not count)
  put(root, 'proposals', requirement('P-001', 'a', { approver: 'Ana' }));
  put(root, 'proposals', requirement('P-002', 'a', { approver: 'Ana' }));
  put(root, 'proposals', requirement('P-003', 'a', { todo: true }));
  // waiting: one ready proposal is not approved yet
  put(root, 'proposals', requirement('P-004', 'b', { approver: 'Ana' }));
  put(root, 'proposals', requirement('P-005', 'b'));
  // agreed: nothing proposed, something agreed
  put(root, 'records', record('REQ-001', 'requirement', 'c'));
  // waiting: only an open question
  put(root, 'questions', question('Q-001', 'd'));
  // waiting: only drafts
  put(root, 'proposals', requirement('P-006', 'e', { todo: true }));
  const model = readModel(root);
  assert.equal(feature(model, 'a').state, 'approved');
  assert.equal(feature(model, 'a').approvedCount, 2);
  assert.equal(feature(model, 'b').state, 'waiting');
  assert.equal(feature(model, 'b').approvedCount, 1);
  assert.equal(feature(model, 'c').state, 'agreed');
  assert.equal(feature(model, 'd').state, 'waiting');
  assert.equal(feature(model, 'e').state, 'waiting');
});

test('done lists requirements ratified in the last 14 days', (t) => {
  const root = repo(t);
  put(root, 'records', record('REQ-001', 'requirement', 'publish', { ratified: daysAgo(10) }));
  put(root, 'records', record('REQ-002', 'requirement', 'publish', { ratified: daysAgo(2) }));
  put(root, 'records', record('REQ-003', 'requirement', 'publish', { ratified: daysAgo(30) }));
  put(root, 'records', record('REQ-004', 'requirement', 'publish', { ratified: daysAgo(5) }));
  put(root, 'records', record('DEC-001', 'decision', 'publish', { ratified: daysAgo(1) }));
  const { done } = readModel(root);
  assert.deepEqual(done.map((r) => r.id), ['REQ-002', 'REQ-004', 'REQ-001']);
  assert.equal(done[0].ratified, daysAgo(2));
  assert.equal(done[0].title, 'Title of REQ-002');
  assert.match(done[0].statement, /REQ-002/);
});

test('glossary lists the defined terms', (t) => {
  const root = repo(t);
  assert.deepEqual(readModel(root).glossary, []);
  fs.writeFileSync(path.join(root, 'spec', 'GLOSSARY.md'),
    '# Glossary\n\n**Work order**: a job. _Not:_ ticket.\n**Site visit**: a trip.\nnot a **term**: no.\n');
  assert.deepEqual(readModel(root).glossary.map((x) => x.term), ['Work order', 'Site visit']);
});

test('agreed requirements carry built', (t) => {
  const root = repo(t);
  put(root, 'records', record('REQ-001', 'requirement', 'publish', { built: '2026-11-10' }));
  put(root, 'records', record('REQ-002', 'requirement', 'publish'));
  put(root, 'records', record('REQ-003', 'requirement', 'publish', { ratified: daysAgo(1), built: '2026-11-12' }));
  const model = readModel(root);
  const agreed = feature(model, 'publish').agreed;
  assert.equal(agreed.find((r) => r.id === 'REQ-001').built, '2026-11-10');
  assert.equal(agreed.find((r) => r.id === 'REQ-002').built, '');
  assert.equal(model.done.find((r) => r.id === 'REQ-003').built, '2026-11-12');
});

test('built does not survive a newer revision', (t) => {
  const root = repo(t);
  put(root, 'records', record('REQ-001', 'requirement', 'publish', { built: '2026-11-01', revised: '2026-11-05' }));
  put(root, 'records', record('REQ-002', 'requirement', 'publish', { built: '2026-11-05', revised: '2026-11-05' }));
  put(root, 'records', record('REQ-003', 'requirement', 'publish', { built: '2026-11-01' }));
  const agreed = feature(readModel(root), 'publish').agreed;
  assert.equal(agreed.find((r) => r.id === 'REQ-001').built, '');
  assert.equal(agreed.find((r) => r.id === 'REQ-002').built, '2026-11-05');
  assert.equal(agreed.find((r) => r.id === 'REQ-003').built, '2026-11-01');
});

test('preview comes from the Preview site line in CORE.md', (t) => {
  const root = repo(t);
  const core = path.join(root, 'spec', 'CORE.md');
  fs.writeFileSync(core, '# Core\n\n- **Preview site**: https://preview.example.com/app (deploys from main)\n');
  assert.equal(readModel(root).preview, 'https://preview.example.com/app');
  fs.writeFileSync(core, '# Core\r\n\r\n- **Preview site**: https://preview.example.com/app\r\n');
  assert.equal(readModel(root).preview, 'https://preview.example.com/app');
});

test('what built means comes from the Built means line in CORE.md', (t) => {
  const root = repo(t);
  const core = path.join(root, 'spec', 'CORE.md');
  assert.equal(readModel(root).builtMeans, '');
  for (const line of ['- **Built means**: released in a tagged version.', '* **Built Means:** `released in a tagged version`', '**Built means**: **released in a tagged version**']) {
    fs.writeFileSync(core, `# Core\r\n\r\n- **Preview site**: _the address._\r\n${line}\r\n`);
    assert.equal(readModel(root).builtMeans, 'released in a tagged version', line);
    assert.equal(readModel(root).preview, '');
  }
  fs.writeFileSync(core, '- **Built means**: _what is true when a requirement is built._\n');
  assert.equal(readModel(root).builtMeans, '', 'the placeholder');
  fs.writeFileSync(core, `- **Built means**: ${'x'.repeat(500)}\n`);
  assert.equal(readModel(root).builtMeans.length, 200);
});

test('the Preview site line is read in the forms people write it', (t) => {
  const root = repo(t);
  const core = path.join(root, 'spec', 'CORE.md');
  const forms = [
    '- **Preview site**: `https://p.example.com`',
    '- **Preview site**: **https://p.example.com**',
    '- **Preview site**: _https://p.example.com_',
    '- **Preview site**: https://p.example.com.',
    '**Preview site**: https://p.example.com',
    '* **Preview site**: https://p.example.com',
    '- **Preview Site**: https://p.example.com',
    '- **Preview site:** https://p.example.com',
  ];
  for (const line of forms) {
    fs.writeFileSync(core, `# Core

${line}
`);
    assert.equal(readModel(root).preview, 'https://p.example.com', line);
  }
});

test('no preview for the placeholder, a missing CORE.md, or a non-http address', (t) => {
  const root = repo(t);
  assert.equal(readModel(root).preview, '');
  const core = path.join(root, 'spec', 'CORE.md');
  fs.copyFileSync(path.join(__dirname, '..', 'scaffold', 'spec', 'CORE.md'), core);
  assert.equal(readModel(root).preview, '');
  fs.writeFileSync(core, '- **Preview site**: javascript:alert(1)\n');
  assert.equal(readModel(root).preview, '');
});

test('makeRepo builds a repo with spec folders, tools and a commit', (t) => {
  const root = makeRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const d of ['records', 'proposals', 'questions', 'sources']) assert.ok(fs.existsSync(path.join(root, 'spec', d)), d);
  assert.ok(fs.existsSync(path.join(root, 'spec', 'tools', 'ratify.js')));
  assert.ok(fs.existsSync(path.join(root, 'spec', 'GLOSSARY.md')));
  assert.match(git(root, 'log', '--format=%an', '-1'), /Test User/);
  assert.equal(git(root, 'status', '--porcelain').trim(), '');
});

test('proposal with TODO only in its notes is a draft', (t) => {
  const root = repo(t);
  const p = requirement('P-001', 'publish', { title: 'Notes unfinished' });
  p.body = p.body.replace('Came up in the kickoff call.', 'TODO Where this came from.');
  put(root, 'proposals', p);
  const f = feature(readModel(root), 'publish');
  assert.deepEqual(f.drafts, [{ id: 'P-001', title: 'Notes unfinished' }]);
  assert.equal(f.proposals[0].ready, false);
  assert.doesNotMatch(f.proposals[0].body, /TODO/);
});
