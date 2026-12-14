'use strict';
// Rounds: the ids Claude's questions get, what a patch may not lose, and what is open.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../scaffold/spec/tools/ui-state');
const { withQuestions } = require('../scaffold/spec/tools/ui');

function dir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'living-spec-round-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const q = (title, extra) => ({ title, rec: { option: 'A', why: 'w' }, options: [{ k: 'A', text: 'One' }, { k: 'B', text: 'Two' }], ...extra });
const patch = (d, p) => S.patchFile(d, JSON.stringify(p));
const ask = (d, ...questions) => patch(d, { round: { questions } }).round;
const refused = (d, p, re) => {
  const before = fs.readFileSync(path.join(d, 'state.json'));
  assert.throws(() => patch(d, p), (e) => e instanceof S.PatchError && re.test(e.message) && !/\n/.test(e.message));
  assert.deepEqual(fs.readFileSync(path.join(d, 'state.json')), before);
};
const answer = (d, ...ids) => S.appendEvent(d, { type: 'send', actions: ids.map((id) => ({ type: 'round-answer', q: id, option: 'A' })) });
const open = (d) => S.openQuestions(S.readState(d), S.readEvents(d)).map((x) => x.id);
const live = (d) => S.readState(d).round.questions;

test('new questions get ids that are never used again', (t) => {
  const d = dir(t);
  assert.deepEqual(ask(d, q('one'), q('two')), { n: 1, ids: ['R1-1', 'R1-2'] });
  answer(d, 'R1-1', 'R1-2');
  assert.deepEqual(ask(d, q('three')), { n: 2, ids: ['R2-1'] });
  answer(d, 'R2-1');
  patch(d, { round: null });
  assert.equal(S.readState(d).round, null);
  assert.deepEqual(ask(d, q('one')), { n: 3, ids: ['R3-1'] });
});

test('the counter is the tool’s own', (t) => {
  const d = dir(t);
  ask(d, q('one'));
  refused(d, { roundN: 1 }, /unknown key/);
});

test('a question is kept by its id and title; another may not take its id', (t) => {
  const d = dir(t);
  ask(d, q('one'), q('two'));
  assert.deepEqual(ask(d, q('one', { id: 'R1-1', status: 'answered', answer: 'A' }), q('two', { id: 'R1-2' })), { n: 1, ids: ['R1-1', 'R1-2'] });
  refused(d, { round: { questions: [q('another', { id: 'R1-1' }), q('two', { id: 'R1-2' })] } }, /R1-1 is already the question "one"/);
  refused(d, { round: { questions: [q('two', { id: 'R1-2' }), q('new', { id: 'R5-1' })] } }, /R5-1 is not in the live round/);
  refused(d, { round: { questions: [q('two', { id: 'R1-2' }), q('two', { id: 'R1-2' })] } }, /twice/);
});

test('sending the same patch again changes nothing', (t) => {
  const d = dir(t);
  const p = { round: { questions: [q('one'), q('two')] } };
  const first = patch(d, p).round;
  assert.deepEqual(patch(d, p).round, first);
  assert.equal(S.readState(d).roundN, 1);
});

test('a round of new and kept questions', (t) => {
  const d = dir(t);
  ask(d, q('one'), q('two'));
  answer(d, 'R1-1');
  assert.deepEqual(ask(d, q('two', { id: 'R1-2' }), q('three'), q('four')), { n: 2, ids: ['R1-2', 'R2-1', 'R2-2'] });
});

test('an open question of the product owner keeps its own id', (t) => {
  const d = dir(t);
  assert.deepEqual(ask(d, q('a', { id: 'Q-005' }), q('b')), { n: 1, ids: ['Q-005', 'R1-1'] });
  answer(d, 'R1-1');
  assert.equal(ask(d, q('c')).n, 2, 'a Q- question may go: it is in spec/questions');
});

test('a patch cannot lose a question nobody answered', (t) => {
  const d = dir(t);
  ask(d, q('one'), q('two'));
  answer(d, 'R1-1');
  refused(d, { round: null }, /R1-2 \("two"\) is still unanswered/);
  refused(d, { round: { questions: [q('three')] } }, /"drop":\["R1-2"\]/);
  assert.deepEqual(patch(d, { round: { drop: ['R1-2'], questions: [q('three')] } }).round.ids, ['R2-1']);
  assert.equal('drop' in S.readState(d).round, false);
  patch(d, { round: { drop: ['R2-1'] } });
  assert.equal(S.readState(d).round, null);
});

test('drop alone keeps the other questions', (t) => {
  const d = dir(t);
  ask(d, q('one'), q('two'));
  assert.deepEqual(patch(d, { round: { drop: ['R1-1'] } }).round, { n: 1, ids: ['R1-2'] });
});

test('a question marked answered may go, whoever answered it', (t) => {
  const d = dir(t);
  ask(d, q('one'));
  ask(d, q('one', { status: 'answered', answer: 'in the terminal' }));
  patch(d, { round: null });
  assert.equal(S.readState(d).round, null);
});

test('an answer from before a question was asked does not count', (t) => {
  const d = dir(t);
  answer(d, 'R1-1');
  fs.writeFileSync(path.join(d, 'state.json'), JSON.stringify({ round: { n: 1, questions: [{ id: 'R1-1', title: 'old', rec: {} }] }, roundN: 1 }));
  assert.deepEqual(open(d), [], 'a question without askedSeq takes any answer');
  assert.deepEqual(ask(d, q('new')).ids, ['R2-1']);
  assert.deepEqual(open(d), ['R2-1']);
});

test('a question kept open after its answer was handled is asked again', (t) => {
  const d = dir(t);
  ask(d, q('one'));
  const seq = answer(d, 'R1-1');
  assert.deepEqual(open(d), []);
  patch(d, { round: { questions: [q('one', { id: 'R1-1' })] }, agent: { handled: seq } });
  assert.deepEqual(open(d), ['R1-1']);
  answer(d, 'R1-1');
  assert.deepEqual(open(d), []);
});

test('askedSeq is the tool’s and about is checked', (t) => {
  const d = dir(t);
  answer(d, 'Q-001');
  ask(d, q('one', { askedSeq: 99, about: ['P-012', 'area:publish'] }));
  assert.equal(live(d)[0].askedSeq, 1);
  refused(d, { round: { questions: [q('one', { id: 'R1-1', about: 'P-012' })] } }, /about must be a list/);
  refused(d, { round: { drop: 'R1-1' } }, /drop must be a list/);
  refused(d, { round: { questions: ['x'] } }, /must be an object/);
  refused(d, { round: 'r' }, /round in a patch/);
});

test('an answer carries the question and the words of its option', () => {
  const state = { round: { n: 4, questions: [{ id: 'R4-1', title: 'Keep it?', options: [{ k: 'A', text: 'Yes' }] }, { id: 'R4-2', title: 'Why?' }] } };
  const a = (extra) => withQuestions([{ type: 'round-answer', q: 'R4-1', option: 'A', ...extra }], state);
  assert.deepEqual(a({ text: 'sure', question: 'forged' }), [{ type: 'round-answer', q: 'R4-1', n: 4, question: 'Keep it?', option: 'A', choice: 'Yes', text: 'sure' }]);
  assert.deepEqual(a({ seen: 'Yes' }).length, 1);
  assert.equal(a({ seen: 'No' }), null, 'the option says something else now');
  assert.equal(a({ option: 'Z' }), null);
  assert.equal(a({ q: 'R3-1' }), null);
  assert.deepEqual(withQuestions([{ type: 'round-answer', q: 'R4-2', text: 'Because' }], state), [{ type: 'round-answer', q: 'R4-2', n: 4, question: 'Why?', text: 'Because' }]);
  assert.deepEqual(withQuestions([{ type: 'discuss', item: 'R4-2', text: '?' }, { type: 'change', item: 'P-001', text: 'x', more: 1 }], state),
    [{ type: 'discuss', item: 'R4-2', question: 'Why?', text: '?' }, { type: 'change', item: 'P-001', text: 'x' }]);
  assert.equal(withQuestions([{ type: 'round-answer', q: 'R4-1', option: 'A' }], { round: null }), null);
});
