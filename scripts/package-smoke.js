#!/usr/bin/env node
'use strict';
// Pack and install into a disposable prefix. Never contacts a package registry
// for Living Spec and never installs into a user's normal global prefix.
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const root = path.resolve(__dirname, '..');
const pkg = require('../package.json');
const npmCli = process.env.npm_execpath;
assert.ok(npmCli && fs.existsSync(npmCli), 'Run this script with npm run smoke');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'living-spec-package-smoke-'));
const prefix = path.join(work, 'isolated prefix');
const project = path.join(work, 'product with spaces');
const steps = [];
function invoke(executable, args, cwd = root) {
  const result = spawnSync(executable, args, {
    cwd, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, CLAUDE_PROJECT_DIR: project, LIVING_SPEC_HOME: path.join(work, 'local-state') },
  });
  assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr || result.error || ''}`);
  return result.stdout;
}
function npm(...args) { return invoke(process.execPath, [npmCli, ...args]); }
try {
  fs.mkdirSync(project, { recursive: true });
  const packed = JSON.parse(npm('--silent', 'pack', '--json', '--pack-destination', work));
  assert.equal(packed.length, 1);
  const files = new Set(packed[0].files.map(file => file.path));
  for (const file of ['.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', pkg.bin['living-spec'],
    'scaffold/spec/tools/features.js', 'scaffold/spec/tools/ui.html', 'scaffold/spec/tools/ui-help.md',
    'examples/report-export/spec/features/F-REPORT-EXPORT.json', 'scripts/demo.js']) {
    assert.ok(files.has(file), `missing runtime file: ${file}`);
  }
  assert.ok([...files].every(file => !/^(?:test\/|\.git\/|node_modules\/)/.test(file)));
  steps.push('actual npm pack and runtime inventory');
  npm('install', '--global', '--prefix', prefix, '--ignore-scripts', '--no-audit', '--no-fund', path.join(work, packed[0].filename));
  const moduleRoot = path.join(prefix, process.platform === 'win32' ? 'node_modules' : 'lib/node_modules', ...pkg.name.split('/'));
  const binLink = path.join(prefix, process.platform === 'win32' ? 'living-spec.cmd' : 'bin/living-spec');
  assert.ok(fs.existsSync(binLink), 'npm did not create the CLI entry point');
  const installed = require(path.join(moduleRoot, 'package.json'));
  assert.equal(installed.version, pkg.version);
  const cli = path.join(moduleRoot, installed.bin['living-spec']);
  const run = (...args) => invoke(process.execPath, [cli, ...args], project);
  assert.equal(run('--version').trim(), pkg.version);
  assert.match(run('--help'), /Usage: living-spec/);
  assert.deepEqual(fs.readdirSync(project), []);
  steps.push('isolated local installation and CLI entry point');
  assert.equal(JSON.parse(run('init', '--json')).version, pkg.version);
  for (const dir of ['records', 'proposals', 'questions', 'features', 'feature-views']) {
    assert.ok(fs.statSync(path.join(project, 'spec', dir)).isDirectory(), `init did not create spec/${dir}`);
  }
  run('features', 'create', 'F-SMOKE', '--title', 'Installed package check', '--owner', 'Alice', '--product-owner', 'Bob', '--json');
  const feature = JSON.parse(run('features', 'show', 'F-SMOKE', '--json'));
  assert.equal(feature.id, 'F-SMOKE');
  assert.equal(feature.owner, 'Alice');
  run('features', 'build', '--json');
  assert.deepEqual(JSON.parse(run('features', 'check', '--json')).errors, []);
  run('index');
  run('index', '--check');
  steps.push('installed init, feature JSON, views and index');
  const demo = JSON.parse(invoke(process.execPath, [path.join(moduleRoot, 'scripts', 'demo.js')]));
  assert.equal(demo.result, 'passed');
  assert.equal(demo.implementation_tested, false);
  steps.push('synthetic demo from installed package');
  console.log(JSON.stringify({ result: 'passed', version: pkg.version, runtime_files: files.size, steps }, null, 2));
} finally {
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}
