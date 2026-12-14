'use strict';
// new-proposal.js and new-question.js: what they refuse, and the numbers they give.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeRepo, writeSpec, record, PLUGIN } = require('./helpers');

const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* best effort */ } };

function repo(t) {
  const root = makeRepo({ git: false });
  t.after(() => rm(root));
  fs.cpSync(path.join(PLUGIN, 'scaffold', 'spec', 'templates'), path.join(root, 'spec', 'templates'), { recursive: true });
  return root;
}
const run = (root, tool, ...args) => spawnSync(process.execPath, [path.join(root, 'spec', 'tools', tool), ...args], { encoding: 'utf8', windowsHide: true });
const created = (root, dir) => fs.readdirSync(path.join(root, 'spec', dir)).filter((f) => f.endsWith('.md'));

for (const [tool, dir] of [['new-question.js', 'questions'], ['new-proposal.js', 'proposals']]) {
  test(`${tool} --help prints the usage and creates nothing`, (t) => {
    const root = repo(t);
    for (const flag of ['--help', '-h']) {
      const r = run(root, tool, flag);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, new RegExp(`usage: node spec/tools/${tool}`));
    }
    assert.deepEqual(created(root, dir), []);
  });

  test(`${tool} refuses a flag it does not know and a flag without a value`, (t) => {
    const root = repo(t);
    for (const args of [['A title', '--areas', 'publish'], ['A title', '--area'], ['--area', '--type', 'A title'], ['--nope']]) {
      const r = run(root, tool, ...args);
      assert.equal(r.status, 1, args.join(' '));
      assert.match(r.stderr, /usage: node/, args.join(' '));
    }
    assert.deepEqual(created(root, dir), []);
  });

  test(`${tool} takes its flags before or after the title`, (t) => {
    const root = repo(t);
    for (const args of [['What', 'happens', '--area', 'publish'], ['--area', 'publish', 'What happens']]) {
      const r = run(root, tool, ...args);
      assert.equal(r.status, 0, r.stderr);
      const text = fs.readFileSync(path.join(root, r.stdout.trim()), 'utf8');
      assert.match(text, /^title: What happens$/m);
      assert.match(text, /^area: publish$/m);
    }
  });
}

test('a proposal number is never given twice', (t) => {
  const root = repo(t);
  const next = () => path.basename(run(root, 'new-proposal.js', 'A title').stdout.trim(), '.md');
  const drop = (id) => fs.unlinkSync(path.join(root, 'spec', 'proposals', `${id}.md`));
  const rec = (id, extra) => { const r = record(id, 'decision', 'publish', extra); writeSpec(root, `spec/records/${id}.md`, r.meta, r.body); };
  rec('DEC-001', { from: 'P-004' });
  assert.equal(next(), 'P-005'); drop('P-005');
  rec('DEC-001', { from: 'P-004', origins: ['P-011', 'P-002'] });
  assert.equal(next(), 'P-012'); drop('P-012');
  rec('DEC-002', { from: 'P-003', statement: 'See [[proposals/P-020|the idea]], and report P-900.' });
  assert.equal(next(), 'P-021'); drop('P-021');
  fs.writeFileSync(path.join(root, 'spec', 'sources', 'LOG.md'), '- 2026-11-13 · [[sources/a.md]] · 0123456789abcdef · P-030, Q-002\n');
  assert.equal(next(), 'P-031');
});
