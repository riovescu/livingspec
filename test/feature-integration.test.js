'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const { makeRepo, writeSpec, question, record, requirement, PLUGIN } = require('./helpers');
const { readModel } = require('../scaffold/spec/tools/ui-spec');
const { build: buildIndex } = require('../scaffold/spec/tools/build-index');
const { buildViews } = require('../scaffold/spec/tools/features');

function repo(t) {
  const root = makeRepo({ git: false });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
function put(root, dir, value) {
  return writeSpec(root, `spec/${dir}/${value.meta.id}.md`, value.meta, value.body);
}
function metadata(root, id = 'F-TABS', extra = {}) {
  const value = { id, title: 'Independent tabs', owner: 'Alice', product_owner: 'Bob', requirements: ['REQ-019'], decisions: ['DEC-007'], open_questions: ['Q-010'], work_items: [], ...extra };
  const file = path.join(root, 'spec', 'features', `${id}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
  return file;
}
function fixtures(root) {
  put(root, 'records', record('REQ-019', 'requirement', 'artifacts', { approver: 'Bob', built: '2026-01-02', ratified: '2026-01-01' }));
  put(root, 'records', record('DEC-007', 'decision', 'storage', { implements: ['REQ-019'], governs: ['src/store/**'] }));
  put(root, 'questions', question('Q-010', 'opening', { blocking: 'Opening from a placeholder' }));
  metadata(root);
}

// Run the page's actual functions with a minimal browser, without opening or driving the PO page.
function pageFunctions(model, hash = '#feature/F-TABS') {
  const text = fs.readFileSync(path.join(PLUGIN, 'scaffold', 'spec', 'tools', 'ui.html'), 'utf8');
  const raw = /<script>([\s\S]*?)<\/script>/.exec(text)[1];
  const injection = 'window.__featureTest = { workspaceView, workspaceLink, navHtml, hashOf, parseHash, validSel, chatCtx, findRecords, findSel, setModel: (m) => { M = m; } };\n})();';
  const script = raw.replace(/\}\)\(\);\s*$/, injection);
  assert.notEqual(script, raw, 'test exports inserted before the page closure');
  const app = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], innerHTML: '' };
  const ctx = {
    console, URLSearchParams, URL, setTimeout: () => 0, clearTimeout() {},
    document: { getElementById: (id) => id === 'app' ? app : null, createElement: () => ({}), head: { appendChild() {} } },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { hash, search: '?t=test' }, history: { replaceState() {} }, addEventListener() {},
  };
  ctx.window = ctx;
  vm.runInNewContext(script, ctx);
  ctx.__featureTest.setModel({ spec: model, state: {}, listening: false, project: 'Test' });
  return { api: ctx.__featureTest, ctx };
}

test('readModel preserves legacy area groups and adds cross-area named features', (t) => {
  const root = repo(t);
  fixtures(root);
  const model = readModel(root);
  assert.deepEqual(model.features.map(f => f.area), ['artifacts', 'opening']);
  assert.equal(model.features[0].agreed[0].id, 'REQ-019');
  assert.equal(model.featureWorkspaces.length, 1);
  const f = model.featureWorkspaces[0];
  assert.equal(f.id, 'F-TABS');
  assert.equal(f.owner, 'Alice');
  assert.deepEqual(f.areas, ['artifacts', 'opening', 'storage']);
  assert.deepEqual(f.blockers.map(q => q.id), ['Q-010']);
  assert.equal(f.requirements[0].built, '2026-01-02');
  assert.deepEqual(model.featureErrors, []);
});

test('projects without feature metadata retain their index and approval groups', (t) => {
  const root = repo(t);
  put(root, 'proposals', requirement('P-001', 'publish', { approver: 'Bob' }));
  const model = readModel(root);
  assert.equal(model.features[0].state, 'approved');
  assert.deepEqual(model.featureWorkspaces, []);
  assert.deepEqual(model.featureErrors, []);
  assert.doesNotMatch(buildIndex(root).text, /Features \(coordination/);
});

test('invalid feature metadata is visible in UI and index validation', (t) => {
  const root = repo(t);
  fixtures(root);
  metadata(root, 'F-BROKEN', { title: '' });
  const model = readModel(root);
  assert.equal(model.featureWorkspaces.length, 1, 'valid features remain readable');
  assert.ok(model.featureErrors.length);
  const index = buildIndex(root);
  assert.ok(index.errors.length);
  assert.match(index.text, /Features \(coordination only, not agreed records\)/);
  assert.match(index.text, /F-TABS/);
  const { api } = pageFunctions(model);
  assert.match(api.navHtml({ kind: 'feature', id: 'F-TABS' }), /role="alert"/);
});

test('named feature UI has separate navigation, owners, records and blockers without approval controls', (t) => {
  const root = repo(t);
  fixtures(root);
  const model = readModel(root);
  const { api } = pageFunctions(model);
  const f = model.featureWorkspaces[0];
  const html = api.workspaceView(f);
  assert.match(html, /Feature · F-TABS/);
  assert.match(html, /Owner: Alice · Product owner: Bob/);
  assert.match(html, /Open blockers/);
  assert.match(html, /Opening from a placeholder/);
  assert.match(html, /#q=Q-010/);
  assert.match(html, /#r=REQ-019/);
  assert.match(html, /#r=DEC-007/);
  assert.doesNotMatch(html, /data-act="(?:approve|official|approve-one|send)"/);
  assert.equal(api.chatCtx({ kind: 'feature', id: 'F-TABS' }), null);
  const nav = api.navHtml({ kind: 'feature', id: 'F-TABS' });
  assert.match(nav, /class="h">Features/);
  assert.match(nav, /class="h">Areas/);
  assert.match(nav, /#feature\/F-TABS/);
  assert.match(nav, /#f=artifacts/);
  assert.equal(api.hashOf({ kind: 'feature', id: 'F-TABS' }), '#feature/F-TABS');
  assert.equal(api.parseHash().id, 'F-TABS');
  assert.equal(api.validSel({ kind: 'feature', id: 'F-TABS' }), true);
  assert.equal(api.validSel({ kind: 'feature', id: 'F-NOPE' }), false);
});

test('answered questions remain visible but are not links to an open question or blockers', (t) => {
  const root = repo(t);
  fixtures(root);
  put(root, 'questions', question('Q-010', 'opening', { status: 'answered' }));
  const model = readModel(root);
  const f = model.featureWorkspaces[0];
  assert.deepEqual(f.blockers, []);
  const html = pageFunctions(model).api.workspaceView(f);
  assert.match(html, /answered/);
  assert.match(html, /No linked open questions/);
  assert.doesNotMatch(html, /#q=Q-010/);
});

test('feature UI escapes metadata and allows only safe tracker links', (t) => {
  const root = repo(t);
  fixtures(root);
  metadata(root, 'F-TABS', { title: '<script>alert(1)</script>', owner: '<img src=x onerror=1>', work_items: [{ id: 'T-1', title: '<b>Save</b>', repository: '<i>backend</i>', url: 'https://tracker.example/t?x=1&y=2' }] });
  const model = readModel(root);
  const f = model.featureWorkspaces[0];
  const { api } = pageFunctions(model);
  const html = api.workspaceView(f);
  assert.doesNotMatch(html, /<script>|<img src=x|<b>Save<\/b>|<i>backend<\/i>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.match(html, /https:\/\/tracker.example\/t\?x=1&amp;y=2/);
  f.work_items[0].url = 'javascript:alert(1)';
  assert.doesNotMatch(api.workspaceView(f), /href="javascript:/);
});

test('init creates feature folders and preserves metadata while refreshing derived views', (t) => {
  const root = repo(t);
  fixtures(root);
  const file = path.join(root, 'spec', 'features', 'F-TABS.json');
  const before = fs.readFileSync(file, 'utf8');
  const recordPath = path.join(root, 'spec', 'records', 'REQ-019.md');
  const recordBefore = fs.readFileSync(recordPath, 'utf8');
  const result = spawnSync(process.execPath, [path.join(PLUGIN, 'scripts', 'init.js'), root, '--json'], { encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(fs.readFileSync(recordPath, 'utf8'), recordBefore);
  assert.equal(fs.statSync(path.join(root, 'spec', 'feature-views')).isDirectory(), true);
  assert.match(fs.readFileSync(path.join(root, 'spec', 'FEATURES.md'), 'utf8'), /F-TABS/);
  assert.match(fs.readFileSync(path.join(root, 'spec', 'feature-views', 'F-TABS.md'), 'utf8'), /Independent tabs/);
  assert.deepEqual(buildViews(root, { check: true }).errors, []);
  assert.match(fs.readFileSync(path.join(root, 'spec', 'INDEX.md'), 'utf8'), /coordination only/);
});

test('init creates empty feature folders without adding metadata or a second spec', (t) => {
  const root = repo(t);
  const result = spawnSync(process.execPath, [path.join(PLUGIN, 'scripts', 'init.js'), root, '--json'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.statSync(path.join(root, 'spec', 'features')).isDirectory(), true);
  assert.deepEqual(fs.readdirSync(path.join(root, 'spec', 'features')), []);
  assert.equal(fs.existsSync(path.join(root, 'spec', 'FEATURES.md')), false);
  assert.equal(fs.existsSync(path.join(root, 'spec', 'templates', 'feature.json')), true);
});

test('find navigates to a named feature by ID or title while keeping record and question lookup', (t) => {
  const root = repo(t);
  fixtures(root);
  metadata(root, 'F-REPORT-EXPORT', { title: 'Building calculations' });
  const { api } = pageFunctions(readModel(root));
  for (const query of ['F-REPORT-EXPORT', 'f report export', 'f-report', 'Building calculations']) {
    const matches = api.findRecords(query);
    assert.equal(matches[0].id, 'F-REPORT-EXPORT', query);
    assert.equal(api.findSel(matches[0]).kind, 'feature');
    assert.equal(api.hashOf(api.findSel(matches[0])), '#feature/F-REPORT-EXPORT');
  }
  const record = api.findRecords('req 19')[0];
  assert.equal(record.id, 'REQ-019');
  assert.equal(api.findSel(record).kind, 'r');
  const question = api.findRecords('Q-010')[0];
  assert.equal(question.id, 'Q-010');
  assert.equal(api.findSel(question).kind, 'q');
});

test('generated views preserve readable HTML entities while escaping Markdown syntax', (t) => {
  const root = repo(t);
  fixtures(root);
  metadata(root, 'F-TABS', { title: 'Owner\'s & <script> "text" #note' });
  assert.deepEqual(buildViews(root).errors, []);
  const markdown = fs.readFileSync(path.join(root, 'spec', 'feature-views', 'F-TABS.md'), 'utf8');
  assert.ok(markdown.includes('Owner&#39;s &amp; &lt;script&gt; &quot;text&quot; \\#note'));
  assert.doesNotMatch(markdown, /&\\#39;/, 'numeric entity must not become visible entity text');
  assert.doesNotMatch(markdown, /<script>/);
});
