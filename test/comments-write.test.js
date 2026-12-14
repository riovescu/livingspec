'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeRepo } = require('./helpers');
const comments = require('../scaffold/spec/tools/comments');

const { addComment, readSidecar, threads, allThreads, sidecarOf } = comments;

// The first comment of the example in the sidemark-comments skill.
const EXISTING = [
  'mrsf_version: "1.0"',
  'document: Projects/Plan.md',
  'comments:',
  '  - id: 0818f29c-400a-4124-8420-185d6fdc18fa',
  '    author: Adam',
  '    timestamp: 2026-09-16T08:53:51.151Z',
  '    text: Is this too cliché? See [[Style guide]]',
  '    resolved: false',
  '    line: 7',
  '    end_line: 7',
  '    start_column: 4',
  '    end_column: 15',
  '    selected_text: quick brown',
  '    selected_text_hash: 5b6c8bd1a2a1f4a24d0d0f0bd24e7f6f4e6b5d1c9e0b3a7a7c2c6b0d3a4f9e11',
  '    x_prefix: "The "',
  '    x_suffix: " fox jumps over the "',
  '',
].join('\n');

function noteIn(root, rel = 'proposals/P-006.md') {
  const note = path.join(root, 'spec', ...rel.split('/'));
  fs.mkdirSync(path.dirname(note), { recursive: true });
  fs.writeFileSync(note, '# A note\n');
  return note;
}
const read = (note) => fs.readFileSync(sidecarOf(note), 'utf8');

test('addComment creates a sidecar Sidemark can read', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root);
  const { id } = addComment(note, { author: 'Ana', text: '@claude can we warn before republishing?', kind: 'discuss' });
  const text = read(note);
  assert.ok(text.startsWith('mrsf_version: "1.0"\ndocument: proposals/P-006.md\ncomments:\n'), text);
  assert.ok(text.endsWith('\n'));
  const items = readSidecar(text);
  assert.equal(items.length, 1);
  assert.equal(items[0].id, id);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(items[0].text, '@claude can we warn before republishing?');
  assert.equal(items[0].kind, 'discuss');
  assert.equal(items[0].resolved, false);
  assert.equal(items[0].author, 'Ana');
  assert.equal(items[0].replyTo, '');
  assert.match(items[0].timestamp, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.ok(Math.abs(Date.parse(items[0].timestamp) - Date.now()) < 60000);
  assert.ok(!/^\s+(line|end_line|selected_text|start_column):/m.test(text), 'a root carries no position fields');
  assert.ok(/^ {4}x_living_spec: discuss$/m.test(text));
});

test('addComment appends to an existing sidecar', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root, 'records/REQ-001.md');
  fs.writeFileSync(sidecarOf(note), EXISTING);
  addComment(note, { author: 'Ana', text: '@claude is this still true?', kind: 'change' });
  const text = read(note);
  assert.ok(text.startsWith(EXISTING), 'the existing comment is unchanged byte for byte');
  assert.ok(text.includes('document: Projects/Plan.md'), 'document is left alone');
  const items = readSidecar(text);
  assert.equal(items.length, 2);
  assert.equal(items[0].text, 'Is this too cliché? See [[Style guide]]');
  assert.equal(items[1].kind, 'change');
});

test('reply links to its root', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root);
  const { id } = addComment(note, { author: 'Ana', text: '@claude can we warn before republishing?' });
  addComment(note, { author: 'Claude', text: 'Yes, added a warning.', replyTo: id });
  const items = readSidecar(read(note));
  assert.equal(items[1].replyTo, id);
  assert.equal(items[1].kind, null);
  assert.equal((read(note).match(/x_living_spec:/g) || []).length, 1, 'only the root carries x_living_spec');
  assert.ok(new RegExp(`^ {4}reply_to: ${id}$`, 'm').test(read(note)));
  const th = threads(items);
  assert.equal(th.length, 1);
  assert.equal(th[0].comments.length, 2);
});

test('a reply to an id that starts with a digit writes the id plain, as Sidemark does', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root, 'records/REQ-001.md');
  fs.writeFileSync(sidecarOf(note), EXISTING);
  addComment(note, { author: 'Claude', text: 'Agreed.', replyTo: '0818f29c-400a-4124-8420-185d6fdc18fa' });
  assert.match(read(note), /^ {4}reply_to: 0818f29c-400a-4124-8420-185d6fdc18fa$/m);
  assert.equal(threads(readSidecar(read(note)))[0].comments.length, 2);
});

test('a reply to an unknown comment is refused and nothing is written', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root);
  addComment(note, { author: 'Ana', text: '@claude hello' });
  const before = read(note);
  assert.throws(() => addComment(note, { author: 'Claude', text: 'x', replyTo: 'nope' }), /reply/i);
  assert.equal(read(note), before);
});

test('tagged discuss thread is waiting for claude', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root);
  const { id } = addComment(note, { author: 'Ana', text: '@claude can we warn before republishing?', kind: 'discuss' });
  assert.equal(allThreads(root).threads[0].waiting, true);
  addComment(note, { author: 'Claude', text: 'Done.', replyTo: id });
  assert.equal(allThreads(root).threads[0].waiting, false);
});

test('multi-line text round-trips', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root);
  addComment(note, { author: 'Ana', text: 'line one\nline two' });
  const text = read(note);
  assert.ok(/^ {4}text: \|-\n {6}line one\n {6}line two\n/m.test(text), text);
  assert.equal(readSidecar(text)[0].text, 'line one\nline two');
});

test('multi-line text with blank lines, hash lines and colons survives, and later comments still append', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root);
  const body = '@claude two things:\n\n- first\n  nested: yes\n# not a comment';
  addComment(note, { author: 'Ana', text: body });
  addComment(note, { author: 'Ana', text: 'second note' });
  const items = readSidecar(read(note));
  assert.equal(items.length, 2);
  assert.equal(items[0].text, body);
  assert.equal(items[1].text, 'second note');
});

test('text that cannot be a safe block scalar is quoted instead and still round-trips', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root);
  const odd = ['  indented first\nsecond', 'ends with newline\nx\n', 'a\n   \nb', 'tab\there\nx'];
  for (const text of odd) addComment(note, { author: 'Ana', text });
  const items = readSidecar(read(note));
  assert.deepEqual(items.map((i) => i.text), odd);
});

test('single-line text is quoted when YAML would misread it, and reads back as written', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root);
  const cases = [
    '@claude can we warn?',
    'Note: a colon',
    'a # hash',
    ' leading space',
    'trailing space ',
    '*star', '&amp', '!tag', '|pipe', '>gt', "'single'", '"double"', '%pct', '[list]', '{map}',
    'say "hi" and \\ backslash: ok',
    'true', 'null', '123', '2026-11-11', '- dash', '',
    'plain words, nothing special',
    'wikilink [[Style guide]] mid-line',
    'é ü 日本',
  ];
  for (const text of cases) addComment(note, { author: 'Ana', text });
  const raw = read(note);
  assert.deepEqual(readSidecar(raw).map((i) => i.text), cases);
  assert.ok(/^ {4}text: "@claude can we warn\?"$/m.test(raw), 'a leading @ is quoted');
  assert.ok(/^ {4}text: plain words, nothing special$/m.test(raw), 'safe text stays plain');
});

test('the author is quoted when needed too', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root);
  addComment(note, { author: 'Ana: PO', text: 'hello' });
  assert.equal(readSidecar(read(note))[0].author, 'Ana: PO');
});

test('CRLF in, CRLF out', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root, 'records/REQ-001.md');
  const crlf = EXISTING.replace(/\n/g, '\r\n');
  fs.writeFileSync(sidecarOf(note), crlf);
  addComment(note, { author: 'Ana', text: 'line one\nline two' });
  const text = read(note);
  assert.ok(text.startsWith(crlf), 'existing bytes unchanged');
  assert.equal(text.replace(/\r\n/g, '').includes('\n'), false, 'no bare LF');
  assert.equal(readSidecar(text)[1].text, 'line one\nline two');
});

test('an empty comments list and a missing comments key are both handled', () => {
  const root = makeRepo({ git: false });
  const a = noteIn(root, 'records/A.md');
  fs.writeFileSync(sidecarOf(a), 'mrsf_version: "1.0"\ndocument: records/A.md\ncomments: []\n');
  addComment(a, { author: 'Ana', text: 'one' });
  assert.equal(readSidecar(read(a)).length, 1);
  assert.ok(!/comments: \[\]/.test(read(a)));

  const b = noteIn(root, 'records/B.md');
  fs.writeFileSync(sidecarOf(b), 'mrsf_version: "1.0"\ndocument: records/B.md\n');
  addComment(b, { author: 'Ana', text: 'one' });
  assert.equal(readSidecar(read(b)).length, 1);
});

test('a sidecar that is not shaped like Sidemark is left alone', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root);
  const odd = 'mrsf_version: "1.0"\ndocument: proposals/P-006.md\ncomments: nonsense\n';
  fs.writeFileSync(sidecarOf(note), odd);
  assert.throws(() => addComment(note, { author: 'Ana', text: 'x' }), /sidecar/i);
  assert.equal(read(note), odd);
});

test('document is relative to the nearest spec folder; without one it is the basename', () => {
  const root = makeRepo({ git: false });
  const deep = noteIn(root, 'sources/2026/call.md');
  addComment(deep, { author: 'Ana', text: 'x' });
  assert.match(read(deep), /^document: sources\/2026\/call\.md$/m);

  const loose = fs.mkdtempSync(path.join(os.tmpdir(), 'no-spec-'));
  const note = path.join(loose, 'notes', 'plan.md');
  fs.mkdirSync(path.dirname(note));
  fs.writeFileSync(note, '# x\n');
  addComment(note, { author: 'Ana', text: 'x' });
  assert.match(read(note), /^document: plan\.md$/m);
});

test('a kind other than discuss or change is refused', () => {
  const root = makeRepo({ git: false });
  const note = noteIn(root);
  assert.throws(() => addComment(note, { author: 'Ana', text: 'x', kind: 'shout' }), /kind/);
  assert.equal(fs.existsSync(sidecarOf(note)), false);
});

test('readSidecar unquotes single-line values and dedents block scalars in sidecars written by others', () => {
  const text = [
    'mrsf_version: "1.0"', 'document: a.md', 'comments:',
    '  - id: one', '    author: "Ana"', "    text: 'it''s here'", '    resolved: false', '    x_living_spec: "change"',
    '  - id: two', '    author: Ana', '    text: |', '      first', '', '      third', '    resolved: true',
    '  - id: three', '    author: Ana', '    text: |-', '      only', '',
  ].join('\n');
  const items = readSidecar(text);
  assert.equal(items[0].text, "it's here");
  assert.equal(items[0].author, 'Ana');
  assert.equal(items[0].kind, 'change');
  assert.equal(items[1].text, 'first\n\nthird\n');
  assert.equal(items[1].resolved, true);
  assert.equal(items[2].text, 'only');
  assert.equal(items[2].kind, null);
});

test('the listing names the kind of a page thread', (t) => {
  const root = makeRepo({ git: false });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  addComment(noteIn(root), { author: 'Ana', text: '@claude can we warn first?', kind: 'discuss' });
  addComment(noteIn(root, 'proposals/P-007.md'), { author: 'Ana', text: '@claude say page', kind: 'change' });
  addComment(noteIn(root, 'proposals/P-008.md'), { author: 'Ana', text: '@claude plain', kind: null });
  const out = require('child_process').execFileSync(process.execPath, [path.join(root, 'spec', 'tools', 'comments.js')], { encoding: 'utf8' });
  const lines = out.trim().split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^spec\/proposals\/P-006\.md · comment .* · 1 comment\(s\), tagged by Ana · discuss$/);
  assert.match(lines[1], /^spec\/proposals\/P-007\.md · .* · change$/);
  assert.match(lines[2], /^spec\/proposals\/P-008\.md · .*tagged by Ana$/);
});
