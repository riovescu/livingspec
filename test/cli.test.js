'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const CLI = path.join(__dirname, '..', 'bin', 'living-spec.js');
const PACKAGE = path.join(__dirname, '..');
const VERSION = require('../package.json').version;
const { findProject, parse, TOOLS } = require('../bin/living-spec.js');

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'living-spec-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}
function run(cwd, ...args) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', windowsHide: true });
}
function initialized(t) {
  const root = path.join(scratch(t), 'product with spaces');
  fs.mkdirSync(root);
  const r = run(root, 'init', '--json');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).version, VERSION);
  return root;
}
const tree = (root) => fs.readdirSync(root).sort();

test('CLI help and version are side-effect-free even outside a spec', (t) => {
  const root = scratch(t);
  assert.equal(run(root, '--version').stdout.trim(), VERSION);
  for (const args of [[], ['--help'], ['ratify', '--help'], ['ui', '--help']]) {
    const r = run(root, ...args);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Usage: living-spec/);
  }
  assert.deepEqual(tree(root), []);
});

test('CLI does not silently operate on bundled scaffold outside a project', (t) => {
  const root = scratch(t);
  for (const command of Object.keys(TOOLS)) {
    const r = run(root, command);
    assert.equal(r.status, 1, `${command}: ${r.stderr}`);
    assert.match(r.stderr, /no initialized Living Spec project/);
  }
  assert.deepEqual(tree(root), []);
});

test('CLI rejects unknown commands, missing/duplicate cwd and nonexistent paths', (t) => {
  const root = scratch(t);
  assert.match(run(root, 'bogus').stderr, /unknown command/);
  assert.match(run(root, '--cwd').stderr, /needs a directory/);
  assert.match(run(root, '--cwd', root, '--cwd', root, 'index').stderr, /duplicate/);
  assert.match(run(root, '--cwd', path.join(root, 'absent'), 'init').stderr, /does not exist/);
  assert.deepEqual(tree(root), []);
});

test('CLI uses project tools rather than package tools, preserving their version', (t) => {
  const root = initialized(t);
  const script = path.join(root, 'spec', 'tools', 'features.js');
  fs.writeFileSync(script, 'console.log(JSON.stringify({projectTool:true}));\n');
  const r = run(root, 'features', 'list', '--json');
  assert.deepEqual(JSON.parse(r.stdout), { projectTool: true });
});

test('every advertised project command forwards arguments to its own project script', (t) => {
  const root = initialized(t);
  for (const [command, filename] of Object.entries(TOOLS)) {
    fs.writeFileSync(path.join(root, 'spec', 'tools', filename),
      'console.log(JSON.stringify({file:require("path").basename(__filename),args:process.argv.slice(2)}));\n');
    const r = run(root, command, 'argument with spaces', '--example');
    assert.equal(r.status, 0, `${command}: ${r.stderr}`);
    assert.deepEqual(JSON.parse(r.stdout), { file: filename, args: ['argument with spaces', '--example'] });
  }
});

test('CLI preserves stdin, stdout, stderr and a nonzero project-tool exit', (t) => {
  const root = initialized(t);
  fs.writeFileSync(path.join(root, 'spec', 'tools', 'governing.js'),
    'process.stdout.write(require("fs").readFileSync(0,"utf8")); process.stderr.write("diagnostic\\n"); process.exitCode=7;\n');
  const r = spawnSync(process.execPath, [CLI, 'governing'], {
    cwd: root, encoding: 'utf8', windowsHide: true, input: 'input payload\n',
  });
  assert.equal(r.status, 7);
  assert.equal(r.stdout, 'input payload\n');
  assert.equal(r.stderr, 'diagnostic\n');
});

test('CLI init, create, show, build and check work with spaces and JSON', (t) => {
  const root = initialized(t);
  const created = run(root, 'features', 'create', 'F-REPORT-EXPORT', '--title', 'Export a report', '--owner', 'Alice', '--product-owner', 'Bob', '--json');
  assert.equal(created.status, 0, created.stderr);
  assert.deepEqual(JSON.parse(created.stdout), { file: 'spec/features/F-REPORT-EXPORT.json' });
  const shown = run(root, 'features', 'show', 'F-REPORT-EXPORT', '--json');
  assert.equal(shown.status, 0, shown.stderr);
  assert.equal(JSON.parse(shown.stdout).owner, 'Alice');
  const stale = run(root, 'features', 'check', '--json');
  assert.equal(stale.status, 1);
  assert.ok(JSON.parse(stale.stdout).errors.length);
  assert.equal(run(root, 'features', 'build', '--json').status, 0);
  const checked = run(root, 'features', 'check', '--json');
  assert.equal(checked.status, 0, checked.stderr);
  assert.deepEqual(JSON.parse(checked.stdout).errors, []);
  assert.equal(run(root, 'index').status, 0);
  assert.equal(run(root, 'index', '--check').status, 0);
});

test('CLI preserves empty stdout, stderr and exit code on duplicate create', (t) => {
  const root = initialized(t);
  const args = ['features', 'create', 'F-A', '--title', 'A feature', '--owner', 'Alice', '--product-owner', 'Bob', '--json'];
  assert.equal(run(root, ...args).status, 0);
  const failed = run(root, ...args);
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout, '');
  assert.match(failed.stderr, /already exists/);
  const missing = run(root, 'features', 'show', 'F-UNKNOWN', '--json');
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout, '');
  assert.match(missing.stderr, /not found/);
});

test('CLI finds the project above a nested cwd and honors --cwd selection', (t) => {
  const root = initialized(t);
  const nested = path.join(root, 'src', 'deep');
  fs.mkdirSync(nested, { recursive: true });
  assert.equal(findProject(nested), root);
  assert.equal(run(nested, 'features', 'list', '--json').status, 0);
  const elsewhere = scratch(t);
  assert.equal(run(elsewhere, '--cwd', nested, 'features', 'list', '--json').status, 0);
  assert.equal(run(elsewhere, 'features', 'list', '--cwd', nested, '--json').status, 0);
  assert.deepEqual(tree(elsewhere), []);
});

test('CLI --root selects the same project for features and refuses missing tools', (t) => {
  const root = initialized(t);
  const elsewhere = scratch(t);
  assert.equal(run(elsewhere, 'features', 'list', '--root', root, '--json').status, 0);
  assert.match(run(elsewhere, 'features', '--root').stderr, /needs a directory/);
  assert.match(run(elsewhere, 'features', '--root', root, '--root', root).stderr, /duplicate/);
  fs.unlinkSync(path.join(root, 'spec', 'tools', 'features.js'));
  assert.match(run(root, 'features', 'list').stderr, /project tool is missing/);
});

test('CLI parser does not interpret wrapper flags beyond the -- separator', () => {
  assert.deepEqual(parse(['new-proposal', '--', '--cwd', 'text']).args, ['new-proposal', '--', '--cwd', 'text']);
});

test('manifest and marketplace preserve the plugin namespace and synchronized versions', () => {
  assert.equal(require('../.claude-plugin/plugin.json').version, VERSION);
  const market = require('../.claude-plugin/marketplace.json');
  assert.equal(market.plugins[0].source, './');
  assert.equal(market.plugins[0].name, 'living-spec');
  assert.equal(path.resolve(PACKAGE, market.plugins[0].source), PACKAGE);
});
