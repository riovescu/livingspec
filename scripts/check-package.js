#!/usr/bin/env node
'use strict';
// A local packaging check, not a replacement for Claude Code's plugin validator
// or a legal/security audit. --release requires explicit release configuration.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const root = path.resolve(__dirname, '..');
const errors = [];
const ensure = (condition, message) => { if (!condition) errors.push(message); };
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const pkg = readJson('package.json');
const plugin = readJson('.claude-plugin/plugin.json');
const market = readJson('.claude-plugin/marketplace.json');
ensure(pkg.version === plugin.version, 'package and plugin versions must match');
ensure(/^\d+\.\d+\.\d+$/.test(pkg.version), 'version must be x.y.z');
ensure(plugin.name === 'living-spec', 'preserve the living-spec command namespace');
ensure(market.name === 'living-spec-marketplace', 'unexpected marketplace namespace');
ensure(market.owner && typeof market.owner.name === 'string', 'marketplace owner is required');
ensure(Array.isArray(market.plugins) && market.plugins.length === 1, 'marketplace must list one plugin');
ensure(market.plugins[0] && market.plugins[0].name === plugin.name && market.plugins[0].source === './', 'marketplace must resolve living-spec from this repository root');
ensure(pkg.bin && pkg.bin['living-spec'] === 'bin/living-spec.js', 'missing CLI entry point');
ensure(!Object.keys(pkg.dependencies || {}).length, 'runtime must not add external dependencies');

for (const file of ['bin/living-spec.js', 'scripts/init.js', 'scripts/session-start.js', 'hooks/hooks.json', 'scaffold/spec/tools/features.js', 'scaffold/spec/tools/ui.js']) {
  ensure(fs.existsSync(path.join(root, file)), `missing ${file}`);
}
const hooks = readJson('hooks/hooks.json');
ensure(hooks.hooks && Array.isArray(hooks.hooks.SessionStart), 'missing SessionStart hook');
const skills = fs.readdirSync(path.join(root, 'skills'));
for (const name of skills) {
  const text = fs.readFileSync(path.join(root, 'skills', name, 'SKILL.md'), 'utf8');
  ensure(new RegExp(`^---\\r?\\nname: ${name}\\r?\\n`).test(text), `skill ${name} has incorrect frontmatter`);
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (['.git', 'node_modules', 'coverage'].includes(entry.name)) return [];
    const file = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) { errors.push(`unsafe package symlink: ${path.relative(root, file)}`); return []; }
    return entry.isDirectory() ? walk(file) : [file];
  });
}
const files = walk(root);
let js = 0;
for (const file of files) {
  const relative = path.relative(root, file).replace(/\\/g, '/');
  ensure(!/^\.env(?:\.|$)/.test(path.basename(file)), `environment file is not distributable: ${relative}`);
  if (file.endsWith('.js')) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', windowsHide: true });
    ensure(result.status === 0, `invalid JavaScript ${relative}: ${result.stderr || result.error || ''}`);
    js++;
  }
  if (/\.(?:js|json|md|html|yml|yaml)$/.test(file)) {
    const text = fs.readFileSync(file, 'utf8');
    ensure(!/(?:sk-[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{30,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/.test(text), `possible credential in ${relative}`);
  }
}

if (process.argv.includes('--release') || process.argv.includes('--npm-release')) {
  ensure(['MIT', 'Apache-2.0'].includes(pkg.license), 'release blocked: choose and apply an open-source license');
  ensure(fs.existsSync(path.join(root, 'LICENSE')), 'release blocked: LICENSE is missing');
  ensure(pkg.repository && typeof pkg.repository.url === 'string', 'release blocked: configure the approved repository URL');
  ensure(plugin.license === pkg.license, 'release blocked: plugin and package licenses must match');
  ensure(typeof plugin.repository === 'string' && pkg.repository &&
    pkg.repository.url.replace(/\.git$/, '') === plugin.repository, 'release blocked: plugin and package repositories must match');
}
if (process.argv.includes('--npm-release')) {
  ensure(pkg.private === false, 'npm release blocked: set private:false only after separately approving npm publication');
}
if (errors.length) {
  for (const error of errors) console.error(`error: ${error}`);
  process.exitCode = 1;
} else {
  const log = process.env.npm_lifecycle_event === 'prepack' ? console.error : console.log;
  log(`Package check passed: ${files.length} files, ${js} JavaScript files, ${skills.length} skills, version ${pkg.version}.`);
  if (pkg.license === 'UNLICENSED') log('Public release is blocked pending a license decision.');
  else if (pkg.private) log('GitHub plugin distribution is configured; npm registry publication remains disabled.');
}
