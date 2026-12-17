#!/usr/bin/env node
'use strict';
// Init comes from this package. Other commands use the project's installed scripts,
// whose __dirname is their authoritative project root. Never run a bundled tool as
// if scaffold/spec were a user's product spec.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PACKAGE_ROOT = path.resolve(__dirname, '..');
const TOOLS = Object.freeze({
  index: 'build-index.js', features: 'features.js', governing: 'governing.js',
  impact: 'impact.js', repos: 'repos.js', 'new-proposal': 'new-proposal.js',
  'new-question': 'new-question.js', ratify: 'ratify.js', built: 'built.js',
  ui: 'ui.js', comments: 'comments.js', sources: 'sources.js', overview: 'overview.js',
});

const HELP = `Living Spec — product agreements and feature workspaces in Git

Usage: living-spec [--cwd <directory>] <command> [arguments]

Commands:
  init [directory]       Install/update spec tooling and Claude Code rules
  index [--check]        Build or validate spec/INDEX.md
  features <operation>  Create/list/show/build/check named features; --json
  governing <files>     Find the agreed records governing code
  impact <record>       Record dependencies and coverage; --gaps
  repos                 Named repositories and local paths
  new-proposal <title>  Draft a proposal; --type, --area
  new-question <title>  Draft a product-owner question; --area
  ratify <proposal>     Ratify a proposal (requires a person's approval)
  built <requirements> Mark confirmed delivered requirements
  ui [operation]        Local product-owner interface and session channel
  comments              Read or manage review threads
  sources               Inspect or record source ingestion
  overview              Build spec/overview.html, a readable page of the requirements

Options:
  --cwd <directory>     Select a project (also accepted after the command)
  --help, -h            Print this help without changing files
  --version, -v         Print the package version

Run init first. Other commands use that project's spec/tools, not the package
scaffold. Run node spec/tools/<tool>.js for each tool's original CLI contract.
features and ui also accept --root <directory>. stdout, stderr, exit codes and
JSON contracts pass through unchanged. No tracker, LLM or hosted service is
required; live interviews and plugin self-update still use Claude Code.
`;

function fail(message) {
  process.stderr.write(`living-spec: ${message}\n`);
  process.exitCode = 1;
}

function findProject(start) {
  let root = path.resolve(start);
  for (;;) {
    try { if (fs.statSync(path.join(root, 'spec', 'records')).isDirectory()) return root; }
    catch { /* continue toward the filesystem root */ }
    const up = path.dirname(root);
    if (up === root) return null;
    root = up;
  }
}

function parse(argv) {
  const args = [];
  let cwd = process.cwd();
  let seenCwd = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') { args.push(...argv.slice(i)); break; }
    if (arg !== '--cwd') { args.push(arg); continue; }
    const value = argv[++i];
    if (seenCwd) throw new Error('duplicate --cwd');
    if (!value || value.startsWith('-')) throw new Error('--cwd needs a directory');
    cwd = path.resolve(value);
    seenCwd = true;
  }
  return { cwd, args };
}

function main(argv) {
  let parsed;
  try { parsed = parse(argv); } catch (error) { return fail(error.message); }
  const { cwd, args } = parsed;
  if (!args.length || args.includes('--help') || args.includes('-h') || args[0] === 'help') {
    process.stdout.write(HELP); return;
  }
  if (args.includes('--version') || args.includes('-v')) {
    const info = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'));
    process.stdout.write(`${info.version}\n`); return;
  }
  const [command, ...forward] = args;
  if (command !== 'init' && !Object.hasOwn(TOOLS, command)) return fail(`unknown command ${command}; use --help`);
  try { if (!fs.statSync(cwd).isDirectory()) return fail(`not a directory: ${cwd}`); }
  catch { return fail(`directory does not exist: ${cwd}`); }

  let script;
  let target = cwd;
  if (command === 'init') {
    script = path.join(PACKAGE_ROOT, 'scripts', 'init.js');
  } else {
    // These two existing tools support an explicit root. Select their script
    // from the same project, and make relative roots independent of child cwd.
    if (command === 'features' || command === 'ui') {
      const positions = forward.map((a, i) => a === '--root' ? i : -1).filter((i) => i >= 0);
      if (positions.length > 1) return fail('duplicate --root');
      if (positions.length) {
        const at = positions[0];
        const value = forward[at + 1];
        if (!value || value.startsWith('-')) return fail('--root needs a directory');
        target = path.resolve(cwd, value);
        forward[at + 1] = target;
      }
    }
    const explicitRoot = forward.includes('--root');
    const root = explicitRoot ? target : findProject(target);
    if (!root || !fs.existsSync(path.join(root, 'spec', 'records'))) {
      return fail('no initialized Living Spec project found; run living-spec init <directory> first');
    }
    target = root;
    script = path.join(root, 'spec', 'tools', TOOLS[command]);
    try { if (!fs.statSync(script).isFile()) return fail(`project tool is missing: ${script}; run init to update tooling`); }
    catch { return fail(`project tool is missing: ${script}; run init to update tooling`); }
  }

  const child = spawn(process.execPath, [script, ...forward], {
    cwd: target, env: { ...process.env, CLAUDE_PROJECT_DIR: target },
    stdio: 'inherit', windowsHide: true,
  });
  const relay = (signal) => {
    try { child.kill(signal); } catch { /* child already stopped */ }
  };
  const onInt = () => relay('SIGINT');
  const onTerm = () => relay('SIGTERM');
  process.on('SIGINT', onInt);
  process.on('SIGTERM', onTerm);
  child.once('error', (error) => fail(error.message));
  child.once('exit', (code, signal) => {
    process.removeListener('SIGINT', onInt);
    process.removeListener('SIGTERM', onTerm);
    process.exitCode = code === null ? (signal === 'SIGINT' ? 130 : 143) : code;
  });
}

module.exports = { findProject, parse, TOOLS };
if (require.main === module) main(process.argv.slice(2));
