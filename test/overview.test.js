'use strict';
// overview.js: the page has every use case, follows spec/overview.json, and refuses what it cannot read.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeRepo, writeSpec, requirement, question } = require('./helpers');

const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* best effort */ } };
const run = (root, ...args) => spawnSync(process.execPath, [path.join(root, 'spec', 'tools', 'overview.js'), ...args], { encoding: 'utf8', windowsHide: true });
const page = (root) => fs.readFileSync(path.join(root, 'spec', 'overview.html'), 'utf8');

const BODY = [
  '## Statement', '', 'Staff can export <a report>. See [[Q-001]].', '',
  '## Acceptance', '', 'One setup for both.', '',
  '### Staff exports', '', '- Who: A member of staff', '- Situation: A report is open.', '- Action: They export it.', '- Result: They get a file.', '',
  '### A customer cannot', '', '- Who: A customer', '- Situation: A report is open.', '- Action: They try to export it.', '- Result: They are refused.', '',
].join('\n');

function repo(t) {
  const root = makeRepo({ git: false });
  t.after(() => rm(root));
  const p1 = requirement('P-001', 'reports', { body: BODY });
  writeSpec(root, 'spec/proposals/P-001.md', p1.meta, p1.body);
  const p2 = requirement('P-002', 'reports');
  writeSpec(root, 'spec/proposals/P-002.md', p2.meta, p2.body);
  const q = question('Q-001', 'reports');
  writeSpec(root, 'spec/questions/Q-001.md', q.meta, q.body);
  return root;
}

test('overview.js writes every use case, the open questions and escaped text', (t) => {
  const root = repo(t);
  const r = run(root);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /2 requirements, 2 use cases, 1 open questions/);
  const html = page(root);
  assert.equal((html.match(/<article class="case"/g) || []).length, 2);
  assert.match(html, /Staff can export &lt;a report&gt;/);
  assert.match(html, /<a class="chip q" href="#Q-001"/);
  assert.match(html, /<h2 id="g0">Requirements<\/h2>/);
  assert.match(html, /No use cases\./); // P-002 has free-text Acceptance
  assert.doesNotMatch(html, /Show use cases of/); // no roles without spec/overview.json
});

test('overview.js follows the title, steps, groups and roles of spec/overview.json', (t) => {
  const root = repo(t);
  fs.writeFileSync(path.join(root, 'spec', 'overview.json'), JSON.stringify({
    title: 'Reports: what they do', lead: 'Export a report.',
    steps: [{ title: 'Open', text: 'Open a report.' }],
    groups: [{ title: 'Export', ids: ['P-001', 'P-404'] }],
    roles: [{ label: 'Customer', match: ['customer'] }, { label: 'Staff' }],
  }));
  assert.equal(run(root).status, 0);
  const html = page(root);
  assert.match(html, /<h1>Reports: what they do<\/h1>/);
  assert.match(html, /<b>1\. Open<\/b>/);
  assert.match(html, /<h2 id="g0">Export<\/h2>[\s\S]*<h2 id="g1">Other<\/h2>[\s\S]*id="P-002"/);
  assert.match(html, /data-role="r1">\s*<div class="who r1">member of staff/);
  assert.match(html, /data-role="r0">\s*<div class="who r0">customer/);
  assert.match(html, /<button data-f="only-r0" aria-pressed="false">Customer<\/button>/);
});

test('overview.js refuses a broken spec/overview.json and an argument, and writes nothing', (t) => {
  const root = repo(t);
  fs.writeFileSync(path.join(root, 'spec', 'overview.json'), '{ nope');
  const bad = run(root);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /overview\.json is not valid JSON/);
  assert.equal(run(root, '--nope').status, 1);
  assert.equal(run(root, '--help').status, 0);
  assert.equal(fs.existsSync(path.join(root, 'spec', 'overview.html')), false);
});
