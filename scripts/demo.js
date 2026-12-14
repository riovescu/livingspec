#!/usr/bin/env node
'use strict';
// Runs only in a new temporary directory. The example records are synthetic;
// this verifies tooling and handoffs, not a PDF implementation or deployment.
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { parse, stringify } = require('../scaffold/spec/tools/lib');
const packageRoot = path.resolve(__dirname, '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'living-spec-demo-'));
const cli = path.join(packageRoot, 'bin', 'living-spec.js');
const steps = [];
function run(...args) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd: root, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, LIVING_SPEC_HOME: path.join(root, '.local-state'), CLAUDE_PROJECT_DIR: root },
  });
  assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr}`);
  steps.push(args.join(' '));
  return result.stdout;
}
try {
  run('init', root, '--json');
  fs.cpSync(path.join(packageRoot, 'examples', 'report-export', 'spec'), path.join(root, 'spec'), { recursive: true });
  const metadataFile = path.join(root, 'spec', 'features', 'F-REPORT-EXPORT.json');
  const metadataBefore = fs.readFileSync(metadataFile, 'utf8');
  const initial = JSON.parse(run('features', 'show', 'F-REPORT-EXPORT', '--json'));
  assert.equal(initial.blockers.length, 1);
  assert.equal(initial.blockers[0].id, 'Q-001');
  assert.equal(initial.requirements[0].status, 'agreed');
  assert.equal(initial.requirements[0].built, '');
  assert.equal(initial.proposals[0].status, 'proposed');
  run('index');
  run('features', 'build', '--json');
  run('features', 'check', '--json');
  const questionFile = path.join(root, 'spec', 'questions', 'Q-001.md');
  const question = parse(fs.readFileSync(questionFile, 'utf8'));
  question.meta.status = 'answered';
  fs.writeFileSync(questionFile, stringify(question.meta,
    question.body.replace('_Awaiting the product owner._', 'Synthetic answer: include the selected report summary; exclude other reports.')));
  const answered = JSON.parse(run('features', 'show', 'F-REPORT-EXPORT', '--json'));
  assert.equal(answered.blockers.length, 0);
  assert.equal(fs.readFileSync(metadataFile, 'utf8'), metadataBefore);
  const stale = spawnSync(process.execPath, [cli, 'features', 'check', '--json'], { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.equal(stale.status, 1);
  assert.ok(JSON.parse(stale.stdout).errors.length);
  steps.push('features check --json -> expected exit 1 (stale views)');
  run('features', 'build', '--json');
  run('index');
  run('features', 'check', '--json');
  run('index', '--check');
  console.log(JSON.stringify({
    result: 'passed', feature: initial.id, synthetic: true,
    initial_blockers: 1, final_blockers: 0, feature_metadata_unchanged: true,
    stale_view_detected: true, implementation_tested: false, commands: steps,
  }, null, 2));
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
