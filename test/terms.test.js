'use strict';
// Words Claude proposes for the glossary: new ones, new meanings for words it has, and how they are settled.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeRepo, writeSpec, requirement, git } = require('./helpers');
const S = require('../scaffold/spec/tools/ui-state');
const { addTerm, glossaryTerms, meaningNow, proposedTerms, waitingTerms } = require('../scaffold/spec/tools/ui-spec');
const { makeOfficial } = require('../scaffold/spec/tools/ui-official');

const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* best effort */ } };
function repo(t, opts = { git: false }) {
  const root = makeRepo(opts);
  t.after(() => rm(root));
  return root;
}
const file = (root) => path.join(root, 'spec', 'GLOSSARY.md');
const read = (root) => fs.readFileSync(file(root), 'utf8');
const GLOSSARY = '# Glossary\n\n**Job**: a project.\n\n**Building**: one building of a job. It holds one set\nof calculations. _Not:_ house, block.\n\n## More\n**Tab**: a place.\n**Hold**: to be the one.\n';
const put = (root, { meta, body }) => writeSpec(root, `spec/proposals/${meta.id}.md`, meta, body);
const states = (root, terms) => proposedTerms(glossaryTerms(root), terms).map((x) => [x.term, x.state]);

test('the glossary is read with meanings, over several lines', (t) => {
  const root = repo(t);
  fs.writeFileSync(file(root), GLOSSARY);
  assert.deepEqual(glossaryTerms(root).map(({ term, def, avoid }) => ({ term, def, avoid })), [
    { term: 'Job', def: 'a project.', avoid: [] },
    { term: 'Building', def: 'one building of a job. It holds one set of calculations.', avoid: ['house', 'block'] },
    { term: 'Tab', def: 'a place.', avoid: [] },
    { term: 'Hold', def: 'to be the one.', avoid: [] },
  ]);
});

test('a new meaning takes the place of the old one', (t) => {
  for (const eol of ['\n', '\r\n']) {
    const root = repo(t);
    fs.writeFileSync(file(root), GLOSSARY.replace(/\n/g, eol));
    assert.deepEqual(addTerm(root, { term: 'building', def: 'one building, with $& tabs', avoid: ['house'] }), { ok: true });
    const want = GLOSSARY.replace(/\*\*Building[\s\S]*?block\.\n/, () => '**Building**: one building, with $& tabs _Not:_ house.\n');
    assert.equal(read(root), want.replace(/\n/g, eol));
  }
});

test('the same meaning is refused, however it is written', (t) => {
  const root = repo(t);
  fs.writeFileSync(file(root), GLOSSARY);
  assert.match(addTerm(root, { term: 'Building', def: 'One building of a  job. It holds one set of calculations', avoid: ['block', 'House.'] }).error, /already in the glossary/);
  assert.equal(read(root), GLOSSARY);
});

test('a proposed word is new, a new meaning, settled or overtaken', (t) => {
  const root = repo(t);
  fs.writeFileSync(file(root), GLOSSARY);
  const was = (term) => meaningNow(glossaryTerms(root), term);
  assert.equal(was('Nothing'), '');
  assert.deepEqual(states(root, [{ term: 'Page', def: 'x' }]), [['Page', 'new']]);
  assert.deepEqual(states(root, [{ term: 'Tab', def: 'another place' }]), [['Tab', 'changed']], 'one without was');
  assert.deepEqual(states(root, [{ term: 'Tab', def: 'A place' }]), []);
  const tab = { term: 'Tab', def: 'another place', was: was('Tab') };
  const page = { term: 'Page', def: 'x', was: '' };
  assert.deepEqual(states(root, [tab, page]), [['Tab', 'changed'], ['Page', 'new']]);
  fs.writeFileSync(file(root), GLOSSARY.replace('a place', 'somewhere') + '\n**Page**: y.\n');
  assert.deepEqual(states(root, [tab, page]), [['Tab', 'outdated'], ['Page', 'outdated']]);
  assert.deepEqual(waitingTerms(glossaryTerms(root), [tab, page]), []);
  assert.deepEqual(proposedTerms(glossaryTerms(root), [tab])[0], { term: 'Tab', def: 'another place', state: 'outdated', current: { def: 'somewhere.', avoid: [] } });
});

test('a link that follows its proposal to the record is not a change', (t) => {
  const root = repo(t);
  fs.writeFileSync(file(root), '**Tab**: see [[P-036]].\n');
  const was = meaningNow(glossaryTerms(root), 'Tab');
  fs.writeFileSync(file(root), '**Tab**: see [[DEC-007]].\n');
  assert.deepEqual(states(root, [{ term: 'Tab', def: 'other', was }]), [['Tab', 'changed']]);
});

test('patch keeps what the glossary said, and drops one word', (t) => {
  const root = repo(t);
  const d = S.sessionDir(root);
  t.after(() => rm(d));
  const patch = (terms) => S.patchFile(d, JSON.stringify({ terms }), { meaningNow: (x) => `now ${x}` });
  patch([{ term: 'A', def: 'a', was: 'forged' }, { term: 'B', def: 'b' }]);
  assert.deepEqual(S.readState(d).terms.map((x) => x.was), ['now A', 'now B']);
  patch([{ term: 'A', drop: true }, { term: 'Never', drop: true }]);
  assert.deepEqual(S.readState(d).terms.map((x) => x.term), ['B']);
});

function official(t) {
  const root = repo(t, { git: true });
  fs.writeFileSync(file(root), GLOSSARY);
  put(root, requirement('P-006', 'publish', { approver: 'Ana' }));
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'fixtures');
  return root;
}
const committed = (root) => git(root, 'show', '--no-renames', '--name-only', '--pretty=format:', 'HEAD').split('\n').filter(Boolean);
const TERMS = [{ term: 'Tab', def: 'another place' }, { term: 'Page', def: 'what people read' }];

test('make official agrees the words with it, in the same commit', (t) => {
  const root = official(t);
  const r = makeOfficial(root, 'publish', { terms: TERMS });
  assert.deepEqual(r.terms, ['Tab', 'Page']);
  assert.ok(committed(root).includes('spec/GLOSSARY.md'));
  assert.match(read(root), /\*\*Tab\*\*: another place\.\n[\s\S]*\*\*Page\*\*: what people read\.\n/);
  assert.equal(git(root, 'status', '--porcelain').trim(), '');
});

test('a glossary somebody is editing stays out of the commit', (t) => {
  const root = official(t);
  fs.appendFileSync(file(root), '\n**Draft**: being written.\n');
  const r = makeOfficial(root, 'publish', { terms: TERMS });
  assert.ok(r.commit);
  assert.deepEqual(r.terms, ['Tab', 'Page']);
  assert.ok(!committed(root).includes('spec/GLOSSARY.md'));
  assert.match(read(root), /\*\*Draft\*\*/);
});

test('no words are agreed when nothing was made official', (t) => {
  const root = official(t);
  put(root, requirement('P-006', 'publish', { approver: 'Ana', 'depends-on': ['DEC-099'] }));
  const r = makeOfficial(root, 'publish', { terms: TERMS });
  assert.equal(r.failed.length, 1);
  assert.deepEqual(r.terms, []);
  assert.equal(read(root), GLOSSARY);
});

test('ratify in the terminal prints the words still waiting', (t) => {
  const root = repo(t);
  fs.writeFileSync(file(root), GLOSSARY);
  const d = S.sessionDir(root);
  t.after(() => rm(d));
  fs.writeFileSync(path.join(d, 'state.json'), JSON.stringify({ terms: [{ term: 'Tab', def: 'another place', avoid: ['card'] }, { term: 'Job', def: 'x', was: 'old' }, { term: 'Hold', def: 'To be the one' }] }));
  put(root, requirement('P-006', 'publish', { type: 'decision' }));
  const r = spawnSync(process.execPath, [path.join(root, 'spec', 'tools', 'ratify.js'), 'P-006'], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^pending term: Tab: another place _Not:_ card \(the glossary says: a place\.\)\r?$/m);
  assert.match(r.stdout, /^outdated term: Job: x/m);
  assert.doesNotMatch(r.stdout, /term: Hold/);
});
