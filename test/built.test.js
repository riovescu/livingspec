'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { makeRepo, writeSpec, record, requirement, daysAgo } = require('./helpers');
const lib = require('../scaffold/spec/tools/lib');

const tool = (root, name) => path.join(root, 'spec', 'tools', name);
const built = (root, ...args) => spawnSync(process.execPath, [tool(root, 'built.js'), ...args], { encoding: 'utf8', windowsHide: true });
const put = (root, r) => writeSpec(root, `spec/records/${r.meta.id}.md`, r.meta, r.body);
const metaOf = (file) => lib.parse(fs.readFileSync(file, 'utf8')).meta;

function repo() {
  const root = makeRepo({ git: false });
  const f1 = put(root, record('REQ-001', 'requirement', 'publish', { approver: 'Ana' }));
  const f2 = put(root, record('REQ-002', 'requirement', 'publish', { approver: 'Ana' }));
  return { root, f1, f2 };
}

test('marks an agreed requirement built today', () => {
  const { root, f1 } = repo();
  const out = execFileSync(process.execPath, [tool(root, 'built.js'), 'REQ-001'], { encoding: 'utf8', windowsHide: true });
  assert.equal(metaOf(f1).built, lib.today());
  assert.ok(out.includes(`REQ-001 built (${lib.today()})`), out);
  assert.doesNotMatch(out, /ready to try|Built means/);
});

test('with a preview site it says ready to try; with Built means it says what that is', () => {
  const { root } = repo();
  const core = path.join(root, 'spec', 'CORE.md');
  fs.writeFileSync(core, '- **Built means**: released in a tagged version\n');
  let r = built(root, 'REQ-001');
  assert.ok(r.stdout.includes(`REQ-001 built (${lib.today()})`), r.stdout);
  assert.match(r.stdout, /^Built means: released in a tagged version\r?$/m);
  assert.ok(built(root, 'REQ-001').stdout.includes(`REQ-001 already built (${lib.today()})`));
  fs.writeFileSync(core, '- **Preview site**: https://preview.example.com\n- **Built means**: released\n');
  r = built(root, 'REQ-002');
  assert.ok(r.stdout.includes(`REQ-002 ready to try (built ${lib.today()})`), r.stdout);
  assert.doesNotMatch(r.stdout, /Built means/);
  assert.ok(built(root, 'REQ-001').stdout.includes(`REQ-001 already ready to try (built ${lib.today()})`));
});

test('marking twice keeps the first date and one built line', () => {
  const root = makeRepo({ git: false });
  const f1 = put(root, record('REQ-001', 'requirement', 'publish', { approver: 'Ana', built: daysAgo(3) }));
  const r = built(root, 'REQ-001');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(`REQ-001 already built (${daysAgo(3)})`), r.stdout);
  assert.equal(metaOf(f1).built, daysAgo(3));
  assert.equal((fs.readFileSync(f1, 'utf8').match(/^built:/gm) || []).length, 1);
});

test('marking a stale built requirement sets today', () => {
  const root = makeRepo({ git: false });
  const f1 = put(root, record('REQ-001', 'requirement', 'publish', { approver: 'Ana', built: daysAgo(5), revised: daysAgo(2) }));
  const r = built(root, 'REQ-001');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /REQ-001 built \(/);
  assert.equal(metaOf(f1).built, lib.today());
});

test('refuses a proposal, a decision and a superseded requirement', () => {
  const { root } = repo();
  const p = requirement('P-006', 'publish');
  const pf = writeSpec(root, 'spec/proposals/P-006.md', p.meta, p.body);
  const df = put(root, record('DEC-001', 'decision', 'publish'));
  const sup = record('REQ-002', 'requirement', 'publish', { status: 'superseded' });
  const sf = writeSpec(root, 'spec/records/REQ-002.md', sup.meta, sup.body);
  for (const [id, file] of [['P-006', pf], ['DEC-001', df], ['REQ-002', sf]]) {
    const before = fs.readFileSync(file);
    const r = built(root, id);
    assert.equal(r.status, 1, id);
    assert.match(r.stderr, /not an agreed requirement/, id);
    assert.deepEqual(fs.readFileSync(file), before, id);
  }
});

test('refuses all when one id is bad', () => {
  const { root, f1 } = repo();
  const r = built(root, 'REQ-001', 'REQ-099');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no record REQ-099/);
  assert.ok(!metaOf(f1).built);
});

test('keeps CRLF and comments', () => {
  const { root } = repo();
  const file = path.join(root, 'spec', 'records', 'REQ-003.md');
  fs.writeFileSync(file, [
    '---', 'id: REQ-003', 'type: requirement', 'status: agreed', 'title: Three', 'area: publish   # the area',
    'ratified: 2026-01-01', 'approver: Ana', '---', '## Statement', '', 'Staff can do it.', '', '## Why', '', 'Because.', '',
  ].join('\r\n'));
  const r = built(root, 'REQ-003');
  assert.equal(r.status, 0, r.stderr);
  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(metaOf(file).built, lib.today());
  assert.ok(!/(^|[^\r])\n/.test(raw), 'every line ends CRLF');
  assert.match(raw, /area: publish {3}# the area/);
});

test('--clear empties it', () => {
  const { root, f1 } = repo();
  built(root, 'REQ-001');
  const r = built(root, '--clear', 'REQ-001');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /REQ-001 no longer marked built/);
  assert.ok(!metaOf(f1).built);
});

test('--clear on a requirement that is not built says so', () => {
  const { root } = repo();
  const r = built(root, '--clear', 'REQ-001');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /REQ-001 was not marked built/);
});

test('the index marks built requirements', () => {
  const { root } = repo();
  built(root, 'REQ-001');
  const index = fs.readFileSync(path.join(root, 'spec', 'INDEX.md'), 'utf8');
  assert.match(index, /REQ-001 · requirement · .* · built/);
  assert.ok(!/REQ-002 .* · built/.test(index));
});

test('--gaps lists agreed requirements not built yet', () => {
  const { root } = repo();
  built(root, 'REQ-001');
  const out = execFileSync(process.execPath, [tool(root, 'impact.js'), '--gaps'], { encoding: 'utf8', windowsHide: true });
  const section = out.split('Agreed requirements not built yet:')[1];
  assert.ok(section, 'has the section');
  const lines = section.split('\n\n')[0];
  assert.match(lines, /REQ-002/);
  assert.ok(!/REQ-001/.test(lines));
});

test('amending a built requirement clears built', () => {
  const root = makeRepo({ git: false });
  const f1 = put(root, record('REQ-001', 'requirement', 'publish', { approver: 'Ana', built: daysAgo(3) }));
  const p = requirement('P-010', 'publish', { amends: 'REQ-001', approver: 'Ana' });
  writeSpec(root, 'spec/proposals/P-010.md', p.meta, p.body);
  const r = spawnSync(process.execPath, [tool(root, 'ratify.js'), 'P-010'], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  const m = metaOf(f1);
  assert.ok(!m.built);
  assert.equal(m.revised, lib.today());
});

const index = (root) => fs.readFileSync(path.join(root, 'spec', 'INDEX.md'), 'utf8');
const validate = (root) => spawnSync(process.execPath, [tool(root, 'build-index.js')], { encoding: 'utf8', windowsHide: true });
const gaps = (root) => execFileSync(process.execPath, [tool(root, 'impact.js'), '--gaps'], { encoding: 'utf8', windowsHide: true });

test('a requirement revised after it was built is not built: no index mark, a warning', () => {
  const root = makeRepo({ git: false });
  put(root, record('REQ-001', 'requirement', 'publish', { approver: 'Ana', built: '2026-11-01', revised: '2026-11-05' }));
  const r = validate(root);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /warning: .*REQ-001: built 2026-11-01 is older than revised 2026-11-05; the new wording has not been marked built/);
  assert.match(index(root), /REQ-001 · requirement/);
  assert.ok(!/REQ-001 .* · built/.test(index(root)));
});

test('a requirement built on or after its revision keeps the index mark', () => {
  const root = makeRepo({ git: false });
  put(root, record('REQ-001', 'requirement', 'publish', { approver: 'Ana', built: '2026-11-05', revised: '2026-11-05' }));
  const r = validate(root);
  assert.doesNotMatch(r.stdout, /older than revised/);
  assert.match(index(root), /REQ-001 .* · built/);
});

test('--gaps lists a requirement revised after it was built', () => {
  const root = makeRepo({ git: false });
  put(root, record('REQ-001', 'requirement', 'publish', { approver: 'Ana', built: '2026-11-01', revised: '2026-11-05' }));
  const section = gaps(root).split('Agreed requirements not built yet:')[1].split('\n\n')[0];
  assert.match(section, /REQ-001/);
});

test('validate warns when built is not a date', () => {
  const root = makeRepo({ git: false });
  put(root, record('REQ-001', 'requirement', 'publish', { approver: 'Ana', built: 'yesterday' }));
  const r = validate(root);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /warning: .*REQ-001: built "yesterday" is not a date \(YYYY-MM-DD\)/);
});

test('validate warns when built is on a record that is not a requirement', () => {
  const root = makeRepo({ git: false });
  put(root, record('DEC-001', 'decision', 'publish', { built: '2026-11-01', governs: ['src/**'] }));
  const r = validate(root);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /warning: .*DEC-001: built only applies to requirements/);
});

test('amending keeps where the record came from', () => {
  const root = makeRepo({ git: false });
  const file = put(root, record('DEC-001', 'decision', 'publish', { from: 'P-002', origins: ['P-001'] }));
  const p = requirement('P-010', 'publish', { type: 'decision', amends: 'DEC-001' });
  writeSpec(root, 'spec/proposals/P-010.md', p.meta, p.body);
  const r = spawnSync(process.execPath, [tool(root, 'ratify.js'), 'P-010'], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(metaOf(file).from, 'P-010');
  assert.deepEqual(metaOf(file).origins, ['P-001', 'P-002']);
});
