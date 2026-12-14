'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeRepo } = require('./helpers');
const S = require('../scaffold/spec/tools/ui-state');

const NOW = new Date('2026-11-11T10:00:00.000Z');
let HOME;
const OLD_HOME = process.env.LIVING_SPEC_HOME;

before(() => {
  HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-home-'));
  process.env.LIVING_SPEC_HOME = HOME;
});
after(() => {
  if (OLD_HOME === undefined) delete process.env.LIVING_SPEC_HOME; else process.env.LIVING_SPEC_HOME = OLD_HOME;
  fs.rmSync(HOME, { recursive: true, force: true });
});

// A fresh session directory, removed when the test ends.
function dir(t) {
  const d = fs.mkdtempSync(path.join(HOME, 'session-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const apply = (state, patch) => S.applyPatch(state, patch, NOW);
const fresh = () => S.readState(path.join(HOME, 'does-not-exist'));

test('home uses LIVING_SPEC_HOME, else ~/.living-spec', () => {
  assert.equal(S.home(), HOME);
  delete process.env.LIVING_SPEC_HOME;
  try {
    assert.equal(S.home(), path.join(os.homedir(), '.living-spec'));
  } finally {
    process.env.LIVING_SPEC_HOME = HOME;
  }
});

test('readState returns the default when the file is missing', (t) => {
  assert.deepEqual(S.readState(dir(t)), { agent: { status: 'waiting', handled: 0 }, threads: {}, round: null, terms: [], note: null });
});

test('a patch cannot set pull', () => {
  assert.throws(() => apply(fresh(), { pull: { result: 'done', message: 'x' } }), (x) => x.name === 'PatchError' && /unknown key/.test(x.message));
});

test('threads append and stamp', () => {
  let s = apply(fresh(), { threads: { 'P-006': [{ who: 'user', text: 'a' }] } });
  s = apply(s, { threads: { 'P-006': [{ who: 'agent', text: 'b', at: '2026-01-01T00:00:00.000Z' }] } });
  assert.equal(s.threads['P-006'].length, 2);
  assert.equal(s.threads['P-006'][0].at, NOW.toISOString());
  assert.equal(s.threads['P-006'][1].at, '2026-01-01T00:00:00.000Z');
});

test('a null thread is deleted and other threads are untouched', () => {
  let s = apply(fresh(), { threads: { 'P-006': [{ who: 'user', text: 'a' }], 'Q-002': [{ who: 'user', text: 'b' }] } });
  s = apply(s, { threads: { 'P-006': null } });
  assert.deepEqual(Object.keys(s.threads), ['Q-002']);
});

test('null deletes and agent merges one level', () => {
  let s = apply(fresh(), { agent: { status: 'working' } });
  assert.equal(s.agent.status, 'working');
  assert.equal(s.agent.handled, 0);
  assert.equal(s.agent.since, NOW.toISOString());
  s = apply(s, { note: 'hello' });
  assert.equal(s.note, 'hello');
  s = apply(s, { note: null });
  assert.equal('note' in s, false);
  s = apply(s, { agent: { since: null } });
  assert.equal('since' in s.agent, false);
  assert.equal(s.agent.status, 'working');
});

test('other agent keys do not stamp since', () => {
  const s = apply(fresh(), { agent: { handled: 3 } });
  assert.equal('since' in s.agent, false);
  assert.equal(s.agent.handled, 3);
});

test('round is replaced whole', () => {
  const q = (id) => ({ id, title: `T ${id}`, body: '', options: [{ k: 'A', text: 'x' }], rec: { option: 'A', why: 'w' }, status: 'open' });
  let s = apply(fresh(), { round: { n: 1, questions: [q('a'), q('b')] } });
  s = apply(s, { round: { n: 2, questions: [q('c')] } });
  assert.equal(s.round.n, 2);
  assert.deepEqual(s.round.questions.map((x) => x.id), ['c']);
  s = apply(s, { round: null });
  assert.equal('round' in s, false);
});

test('terms are replaced by name when known and appended when new', () => {
  let s = apply(fresh(), { terms: [{ term: 'Area', def: 'one', avoid: [] }] });
  s = apply(s, { terms: [{ term: 'Area', def: 'two', avoid: ['zone'] }, { term: 'Round', def: 'r', avoid: [] }] });
  assert.deepEqual(s.terms, [{ term: 'Area', def: 'two', avoid: ['zone'] }, { term: 'Round', def: 'r', avoid: [] }]);
});

test('unknown key is rejected', () => {
  assert.throws(() => apply(fresh(), { foo: 1 }), (e) => {
    assert.ok(e instanceof S.PatchError);
    assert.ok(e instanceof Error);
    assert.equal(e.name, 'PatchError');
    assert.match(e.message, /foo/);
    assert.doesNotMatch(e.message, /\n/);
    return true;
  });
});

test('malformed patch shapes are rejected with a PatchError', () => {
  const patches = [[], 'x', null, { agent: 'busy' }, { threads: [] }, { threads: { a: 'x' } }, { terms: {} }, { terms: [{ def: 'x' }] }, { round: 'r' }];
  for (const patch of patches) {
    assert.throws(() => apply(fresh(), patch), S.PatchError, JSON.stringify(patch));
  }
});

test('applyPatch does not mutate its input', () => {
  const s0 = apply(fresh(), { threads: { a: [{ who: 'user', text: 'x' }] }, terms: [{ term: 't', def: 'd', avoid: [] }] });
  const copy = JSON.parse(JSON.stringify(s0));
  const patch = { threads: { a: [{ who: 'agent', text: 'y' }] }, terms: [{ term: 't', def: 'e', avoid: [] }], agent: { status: 'working' }, note: 'n' };
  const patchCopy = JSON.parse(JSON.stringify(patch));
  apply(s0, patch);
  assert.deepEqual(s0, copy);
  assert.deepEqual(patch, patchCopy);
});

test('a __proto__ key cannot reach the prototype', () => {
  const patch = JSON.parse('{"threads":{"__proto__":[{"who":"user","text":"x"}]}}');
  assert.throws(() => apply(fresh(), patch), S.PatchError);
});

test('validateState accepts the default and a full state', () => {
  S.validateState(fresh());
  const s = apply(fresh(), {
    threads: { 'area:publish': [{ who: 'user', text: 'hi' }] },
    round: { n: 1, questions: [{ id: 'a', title: 't', body: 'b', options: [{ k: 'A', text: 'x' }], rec: { text: 'free', why: 'w' }, status: 'open' }] },
    terms: [{ term: 't', def: 'd', avoid: [] }],
    note: 'n',
  });
  S.validateState(s);
});

test('bad who is rejected', (t) => {
  const s = apply(fresh(), { threads: { a: [{ who: 'bot', text: 'x' }] } });
  assert.throws(() => S.validateState(s), (e) => e instanceof S.PatchError && /who/.test(e.message));
  assert.throws(() => S.patchFile(dir(t), JSON.stringify({ threads: { a: [{ who: 'bot', text: 'x' }] } })), S.PatchError);
});

test('validateState rejects the other bad shapes', () => {
  const bad = (patch, re) => assert.throws(() => S.validateState(apply(fresh(), patch)), (e) => e instanceof S.PatchError && re.test(e.message), JSON.stringify(patch));
  const q = { id: 'a', title: 't', rec: { option: 'A', why: 'w' } };
  bad({ agent: { status: 'asleep' } }, /status/);
  bad({ round: { n: 1, questions: [{ ...q, id: undefined }] } }, /id/);
  bad({ round: { n: 1, questions: [{ ...q, title: undefined }] } }, /title/);
  bad({ round: { n: 1, questions: [{ ...q, rec: undefined }] } }, /rec/);
  bad({ terms: [{ term: 't' }] }, /def/);
  bad({ terms: [{ term: 't', def: '' }] }, /def/);
});

test('patchFile writes state.json and reports bytes', (t) => {
  const d = dir(t);
  const r = S.patchFile(d, JSON.stringify({ note: 'hi' }));
  const text = fs.readFileSync(path.join(d, 'state.json'), 'utf8');
  assert.deepEqual(r, { ok: true, bytes: Buffer.byteLength(text) });
  assert.equal(S.readState(d).note, 'hi');
  assert.equal(S.readState(d).agent.status, 'waiting');
  assert.equal(fs.existsSync(path.join(d, 'state.json.tmp')), false);
});

test('patchFile is atomic', (t) => {
  const d = dir(t);
  S.patchFile(d, JSON.stringify({ note: 'keep me', threads: { a: [{ who: 'user', text: 'x' }] } }));
  const before = fs.readFileSync(path.join(d, 'state.json'));
  for (const text of ['{"foo":1}', '{"threads":{"a":[{"who":"bot","text":"x"}]}}', 'not json', '[]', '']) {
    assert.throws(() => S.patchFile(d, text), S.PatchError, text);
    assert.deepEqual(fs.readFileSync(path.join(d, 'state.json')), before);
  }
  assert.equal(fs.existsSync(path.join(d, 'state.json.tmp')), false);
});

test('events get increasing seq and pending skips offline and handled', (t) => {
  const d = dir(t);
  assert.equal(S.appendEvent(d, { text: 'one' }), 1);
  assert.equal(S.appendEvent(d, { text: 'two', offline: true }), 2);
  assert.equal(S.appendEvent(d, { text: 'three' }), 3);
  const all = S.readEvents(d);
  assert.deepEqual(all.map((e) => e.seq), [1, 2, 3]);
  assert.ok(all.every((e) => e.type === 'send' && typeof e.at === 'string' && !Number.isNaN(Date.parse(e.at))));
  assert.equal(S.pendingEvents(d).length, 2);
  S.patchFile(d, JSON.stringify({ agent: { handled: 1 } }));
  assert.deepEqual(S.pendingEvents(d).map((e) => e.seq), [3]);
});

test('appendEvent keeps its own type and the seq follows the highest existing one', (t) => {
  const d = dir(t);
  assert.equal(S.appendEvent(d, { type: 'answered', id: 'Q-1' }), 1);
  fs.appendFileSync(path.join(d, 'events.jsonl'), '{"seq":7,"type":"send"}\n');
  assert.equal(S.appendEvent(d, { type: 'approved' }), 8);
  const e = S.readEvents(d);
  assert.equal(e[0].type, 'answered');
  assert.ok(typeof e[0].at === 'string');
  assert.equal(e[2].type, 'approved');
});

test('readEvents skips unparseable lines and a torn last line does not glue to the next event', (t) => {
  const d = dir(t);
  assert.deepEqual(S.readEvents(d), []);
  fs.writeFileSync(path.join(d, 'events.jsonl'), '{"seq":1,"type":"send"}\nnot json\n\n{"seq":2,"ty');
  assert.deepEqual(S.readEvents(d).map((e) => e.seq), [1]);
  assert.equal(S.appendEvent(d, { text: 'x' }), 2);
  assert.deepEqual(S.readEvents(d).map((e) => e.seq), [1, 2]);
});

test('isListening uses a 30 second heartbeat', (t) => {
  const d = dir(t);
  assert.equal(S.isListening(d, false), false);
  assert.equal(S.isListening(d, true), true);
  S.beat(d);
  const beat = JSON.parse(fs.readFileSync(path.join(d, 'listener.json'), 'utf8'));
  assert.equal(beat.pid, process.pid);
  assert.equal(S.isListening(d, false), true);
  fs.writeFileSync(path.join(d, 'listener.json'), JSON.stringify({ at: new Date(Date.now() - 31000).toISOString(), pid: 1 }));
  assert.equal(S.isListening(d, false), false);
  fs.writeFileSync(path.join(d, 'listener.json'), JSON.stringify({ at: new Date(Date.now() - 20000).toISOString(), pid: 1 }));
  assert.equal(S.isListening(d, false), true);
  fs.writeFileSync(path.join(d, 'listener.json'), 'garbage');
  assert.equal(S.isListening(d, false), false);
});

test('isListening counts a fresh "working" status without a heartbeat (10 minutes)', (t) => {
  const d = dir(t);
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  const write = (agent) => fs.writeFileSync(path.join(d, 'state.json'), JSON.stringify({ agent }));
  write({ status: 'working', since: ago(5 * 60 * 1000), handled: 0 });
  assert.equal(S.isListening(d, false), true);
  write({ status: 'working', since: ago(11 * 60 * 1000), handled: 0 });
  assert.equal(S.isListening(d, false), false);
  write({ status: 'waiting', since: ago(1000), handled: 0 });
  assert.equal(S.isListening(d, false), false);
  write({ status: 'working', handled: 0 });
  assert.equal(S.isListening(d, false), false);
  fs.writeFileSync(path.join(d, 'state.json'), 'not json');
  assert.equal(S.isListening(d, false), false);
});

test('approvalStore returns undefined for a missing id, never null or empty', (t) => {
  const d = dir(t);
  const store = S.approvalStore(d);
  assert.strictEqual(store.get('P-001'), undefined);
  store.set('P-001', 'abc123');
  assert.equal(store.get('P-001'), 'abc123');
  assert.equal(S.approvalStore(d).get('P-001'), 'abc123');
  assert.strictEqual(store.get('P-002'), undefined);
  assert.strictEqual(store.get('constructor'), undefined);
  store.delete('P-001');
  assert.strictEqual(store.get('P-001'), undefined);
  store.delete('P-404');
  fs.writeFileSync(path.join(d, 'approvals.json'), 'garbage');
  assert.strictEqual(store.get('P-001'), undefined);
  store.set('P-003', 'h');
  assert.equal(store.get('P-003'), 'h');
});

test('prefs round-trip through ui.json in the home', () => {
  const file = path.join(HOME, 'ui.json');
  fs.rmSync(file, { force: true });
  assert.deepEqual(S.readPrefs(), { name: '' });
  S.writePrefs({ name: 'Ana' });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { name: 'Ana' });
  assert.deepEqual(S.readPrefs(), { name: 'Ana' });
});

test('projectKey is stable across subdirectories', (t) => {
  const root = makeRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const key = S.projectKey(root);
  assert.equal(S.projectKey(path.join(root, 'spec')), key);
  assert.doesNotMatch(key, /[/\\:]/);
  assert.doesNotMatch(key, /^-/);
  assert.ok(key.length > 0);
});

test('projectKey falls back to the root outside git', (t) => {
  const root = makeRepo({ git: false });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const key = S.projectKey(root);
  assert.equal(key, path.resolve(root).replace(/[/\\:]+/g, '-').replace(/^-+/, ''));
  assert.doesNotMatch(key, /[/\\:]/);
});

test('projectKey turns a Windows path like C:/work/x into C-work-x', { skip: process.platform !== 'win32' }, () => {
  assert.equal(S.projectKey('C:/work/x'), 'C-work-x');
  assert.equal(S.projectKey('C:\\work\\x'), 'C-work-x');
});

test('sessionDir is created under the home, named by the project key', (t) => {
  const root = makeRepo({ git: false });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const d = S.sessionDir(root);
  assert.equal(d, path.join(HOME, S.projectKey(root)));
  assert.ok(fs.statSync(d).isDirectory());
  assert.equal(S.sessionDir(root), d);
});

test('readState fills in defaults after null-deleting patches', (t) => {
  const d = dir(t);
  S.patchFile(d, JSON.stringify({ terms: [{ term: 't', def: 'd', avoid: [] }], threads: { a: [{ who: 'user', text: 'x' }] }, note: 'n', agent: { status: 'working', handled: 4 } }));
  S.patchFile(d, JSON.stringify({ terms: null }));
  assert.deepEqual(S.readState(d).terms, []);
  S.patchFile(d, JSON.stringify({ threads: null }));
  assert.deepEqual(S.readState(d).threads, {});
  S.patchFile(d, JSON.stringify({ note: null }));
  assert.strictEqual(S.readState(d).note, null);
  S.patchFile(d, JSON.stringify({ round: null }));
  assert.strictEqual(S.readState(d).round, null);
  S.patchFile(d, JSON.stringify({ agent: null }));
  const s = S.readState(d);
  assert.equal(s.agent.status, 'waiting');
  assert.equal(s.agent.handled, 0);
  S.validateState(s);
});

test('readState keeps agent fields that are set and fills the missing ones', (t) => {
  const d = dir(t);
  fs.writeFileSync(path.join(d, 'state.json'), JSON.stringify({ agent: { status: 'working' } }));
  assert.deepEqual(S.readState(d).agent, { status: 'working', handled: 0 });
});

test('pendingEvents works after agent is deleted', (t) => {
  const d = dir(t);
  S.appendEvent(d, { text: 'x' });
  S.patchFile(d, JSON.stringify({ agent: null }));
  assert.deepEqual(S.pendingEvents(d).map((e) => e.seq), [1]);
});

test('appendEvent defaults the type when it is undefined or null', (t) => {
  const d = dir(t);
  S.appendEvent(d, { type: undefined, text: 'a' });
  S.appendEvent(d, { type: null, text: 'b' });
  S.appendEvent(d, { type: 'answered' });
  assert.deepEqual(S.readEvents(d).map((e) => e.type), ['send', 'send', 'answered']);
});

test('readEvents returns [] only when the file is missing; other read errors propagate', (t) => {
  const d = dir(t);
  assert.deepEqual(S.readEvents(d), []);
  fs.mkdirSync(path.join(d, 'events.jsonl'));
  assert.throws(() => S.readEvents(d), (e) => e.code === 'EISDIR');
  assert.throws(() => S.appendEvent(d, { text: 'x' }), (e) => e.code === 'EISDIR');
});
