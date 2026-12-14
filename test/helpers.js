'use strict';
// Test fixtures: a throwaway repo with the spec folders and tools, and builders for spec files.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const lib = require('../scaffold/spec/tools/lib');

const SCAFFOLD = path.join(__dirname, '..', 'scaffold', 'spec');

// Nothing a test runs may read or write this computer's real session folders.
if (!process.env.LIVING_SPEC_HOME) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'living-spec-home-'));
  process.env.LIVING_SPEC_HOME = home;
  process.on('exit', () => { try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* best effort */ } });
}

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' });
}

// A temp repo: spec/{records,proposals,questions,sources}, a copy of spec/tools, and the scaffold glossary.
// With `git`, it is also a git repository with one commit and a local identity.
// `dir` puts it in a folder of the caller's choosing.
function makeRepo({ git: useGit = true, dir } = {}) {
  const root = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'living-spec-'));
  for (const d of ['records', 'proposals', 'questions', 'sources']) {
    fs.mkdirSync(path.join(root, 'spec', d), { recursive: true });
  }
  fs.cpSync(path.join(SCAFFOLD, 'tools'), path.join(root, 'spec', 'tools'), { recursive: true });
  fs.copyFileSync(path.join(SCAFFOLD, 'GLOSSARY.md'), path.join(root, 'spec', 'GLOSSARY.md'));
  if (useGit) {
    git(root, 'init', '-q');
    git(root, 'config', 'user.name', 'Test User');
    git(root, 'config', 'user.email', 'test@example.com');
    git(root, 'config', 'commit.gpgsign', 'false');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'initial');
  }
  return root;
}

// Writes a spec file (relative to the repo root) and returns its absolute path.
function writeSpec(root, relPath, meta, body) {
  const file = path.join(root, relPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lib.stringify(meta, body));
  return file;
}

// YYYY-MM-DD, `n` days before today (local time, like lib.today).
function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const pad = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// The builders below return { meta, body }. `extra` holds frontmatter overrides, plus:
//   body       the whole body, replacing the generated one
//   statement  the text of "## Statement"
//   todo       true to leave a TODO placeholder in the Statement
function split(extra) {
  const { body, statement, todo, ...meta } = extra || {};
  return { meta, body, statement, todo };
}

const OPTIONS = '### A. Keep all\n\nEvery version stays. Costs a day of work.\n\n### B. Keep newest\n\nOnly the latest stays. Cheaper, loses history.\n';

function question(id, area, extra) {
  const { meta, body, todo } = split(extra);
  const text = body !== undefined ? body : [
    '## Why we are asking',
    '',
    'Users re-upload documents and we need to know what happens to the old copy.',
    '',
    '## Situation',
    '',
    'A user uploads a second version of a document that already exists.',
    '',
    '## Options',
    '',
    todo ? '### A. TODO short name\n\nTODO What the user sees.\n\n### B. Keep newest\n\nOnly the latest stays.\n' : OPTIONS,
    '## Recommendation',
    '',
    'Option B, because it is the simplest thing that can work.',
    '',
    '## Answer',
    '',
    '_Write here, in your own words._',
    '',
  ].join('\n');
  return {
    meta: { id, type: 'question', status: 'open', title: `Question ${id}`, area, asked: daysAgo(1), blocking: 'The publish screen', ...meta },
    body: text,
  };
}

// A requirement proposal (P- id, type requirement), built from spec/templates/requirement.md.
function requirement(id, area, extra) {
  const { meta, body, statement, todo } = split(extra);
  const text = body !== undefined ? body : [
    '## Statement',
    '',
    todo ? 'TODO Who it is for and what they can do.' : (statement || `Staff can do the thing described by ${id}.`),
    '',
    '## Why',
    '',
    'Today they have to ask someone else to do it.',
    '',
    '## Acceptance',
    '',
    'A member of staff opens the page, does the thing, and sees it done.',
    '',
    '## Out of scope',
    '',
    'Anything for customers.',
    '',
    '## Proposal notes',
    '',
    'Came up in the kickoff call.',
    '',
  ].join('\n');
  return { meta: { id, type: 'requirement', title: `Title of ${id}`, area, ...meta }, body: text };
}

// An agreed record (REQ-, DEC- or CON-), built from spec/templates/record.md.
function record(id, type, area, extra) {
  const { meta, body, statement, todo } = split(extra);
  const text = body !== undefined ? body : [
    '## Statement',
    '',
    todo ? 'TODO what is true.' : (statement || `What is true because of ${id}.`),
    '',
    '## Why',
    '',
    'The situation that forced the question.',
    '',
    '## Acceptance',
    '',
    'How to tell the code satisfies this.',
    '',
  ].join('\n');
  // Every record comes from a proposal of its own: REQ-007 from P-107, DEC-007 from P-207.
  const from = `P-${({ REQ: 100, DEC: 200, CON: 300 }[id.split('-')[0]] || 400) + Number(id.split('-')[1])}`;
  return {
    meta: { id, type, status: 'agreed', title: `Title of ${id}`, area, ratified: daysAgo(1), from, ...meta },
    body: text,
  };
}

const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* best effort */ } };
const tmp = (t, prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); t.after(() => rm(d)); return d; };

// A marketplace repo publishing living-spec 0.7.0, cloned where Claude Code keeps marketplaces; then
// 0.7.1 is published, so only a fetch of the clone sees it. A config dir whose plugin registry points
// at that clone, with the given living-spec entries. The repo's spec tools are 0.6.3.
// `configDir` puts the registry in a folder the caller already has.
function fakeRegistry(t, root, entries, { configDir = tmp(t, 'living-spec-config-') } = {}) {
  const src = path.join(tmp(t, 'living-spec-market-'), 'src');
  const publish = (version) => {
    fs.mkdirSync(path.join(src, '.claude-plugin'), { recursive: true });
    fs.mkdirSync(path.join(src, 'plugins', 'living-spec', '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(src, '.claude-plugin', 'marketplace.json'),
      JSON.stringify({ name: 'mk', plugins: [{ name: 'living-spec', source: './plugins/living-spec' }] }));
    fs.writeFileSync(path.join(src, 'plugins', 'living-spec', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'living-spec', version }));
    git(src, 'add', '-A');
    git(src, 'commit', '-q', '-m', `living-spec ${version}`);
  };
  fs.mkdirSync(src, { recursive: true });
  git(src, 'init', '-q');
  git(src, 'config', 'user.name', 'Market');
  git(src, 'config', 'user.email', 'market@example.com');
  git(src, 'config', 'commit.gpgsign', 'false');
  publish('0.7.0');
  const clone = path.join(configDir, 'plugins', 'marketplaces', 'mk');
  fs.mkdirSync(path.dirname(clone), { recursive: true });
  git(path.dirname(clone), 'clone', '-q', src, clone);
  publish('0.7.1');
  fs.writeFileSync(path.join(configDir, 'plugins', 'installed_plugins.json'),
    JSON.stringify({ version: 2, plugins: { 'other@mk': [{ scope: 'user', version: '9.9.9' }], 'living-spec@mk': entries } }));
  fs.writeFileSync(path.join(configDir, 'plugins', 'known_marketplaces.json'),
    JSON.stringify({ mk: { source: { source: 'github', repo: 'x/y' }, installLocation: clone } }));
  fs.writeFileSync(path.join(root, 'spec', 'tools', 'VERSION'), '0.6.3\n');
  return configDir;
}

// A repo pushed to a bare remote, and a second clone of that remote with a local identity.
function shared(t) {
  const root = makeRepo();
  t.after(() => rm(root));
  const remote = tmp(t, 'living-spec-remote-');
  git(remote, 'init', '-q', '--bare');
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', '-u', 'origin', 'HEAD');
  const other = path.join(tmp(t, 'living-spec-other-'), 'clone');
  git(path.dirname(other), 'clone', '-q', remote, other);
  git(other, 'config', 'user.name', 'Other');
  git(other, 'config', 'user.email', 'other@example.com');
  git(other, 'config', 'commit.gpgsign', 'false');
  return { root, remote, other };
}

// The other clone commits a spec change and a change outside the spec, and pushes both.
function pushTwo(other) {
  fs.mkdirSync(path.join(other, 'spec', 'proposals'), { recursive: true }); // empty folders are not in git
  fs.writeFileSync(path.join(other, 'spec', 'proposals', 'P-100.md'), '---\nid: P-100\n---\n');
  git(other, 'add', '-A');
  git(other, 'commit', '-q', '-m', 'spec change');
  fs.writeFileSync(path.join(other, 'README.md'), 'code\n');
  git(other, 'add', '-A');
  git(other, 'commit', '-q', '-m', 'code change');
  git(other, 'push', '-q');
}

module.exports = { makeRepo, writeSpec, daysAgo, question, requirement, record, git, fakeRegistry, shared, pushTwo, PLUGIN: path.join(__dirname, '..') };
