'use strict';
// init.js looks at the shared copy before it writes: a copy that is behind is not updated.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeRepo, git, PLUGIN } = require('./helpers');

const INIT = path.join(PLUGIN, 'scripts', 'init.js');
const VERSION = JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).version;
const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* best effort */ } };
const tmp = (t, prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); t.after(() => rm(d)); return d; };
const stamp = (root) => path.join(root, 'spec', 'tools', 'VERSION');

function init(root, ...flags) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [INIT, root, ...flags], { encoding: 'utf8', env });
  let json = null;
  try { json = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { /* not --json */ }
  return { code: r.status, out: r.stdout, err: r.stderr, json };
}

// A repo pushed to a bare remote, and a second clone of it.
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
  return { root, other };
}
function push(other, file, text) {
  fs.mkdirSync(path.dirname(path.join(other, file)), { recursive: true });
  fs.writeFileSync(path.join(other, file), text);
  git(other, 'add', '-A');
  git(other, 'commit', '-q', '-m', `change ${file}`);
  git(other, 'push', '-q');
}

test('init runs when this copy has everything the shared copy has', (t) => {
  const { root } = shared(t);
  const r = init(root, '--json');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.result, 'done');
  assert.equal(r.json.version, VERSION);
  assert.equal(fs.readFileSync(stamp(root), 'utf8').trim(), VERSION);
});

test('init stops when the shared copy has changes this copy lacks', (t) => {
  const { root, other } = shared(t);
  push(other, 'README.md', 'code\n');
  const r = init(root, '--json');
  assert.equal(r.code, 4);
  assert.deepEqual(r.json, { result: 'behind', behind: 1, version: VERSION });
  assert.match(r.err, /1 change behind the shared copy/);
  assert.equal(fs.existsSync(stamp(root)), false);
  assert.equal(fs.existsSync(path.join(root, 'CLAUDE.md')), false);
});

test('init stops when the shared copy was already updated to this version', (t) => {
  const { root, other } = shared(t);
  push(other, 'spec/tools/VERSION', `${VERSION}\n`);
  const r = init(root);
  assert.equal(r.code, 3);
  assert.match(r.out, new RegExp(`already updated to living-spec ${VERSION.replace(/\./g, '\\.')}`));
  assert.equal(fs.existsSync(stamp(root)), false);
});

test('init --force runs on a copy that is behind', (t) => {
  const { root, other } = shared(t);
  push(other, 'README.md', 'code\n');
  assert.equal(init(root, '--force').code, 0);
  assert.equal(fs.readFileSync(stamp(root), 'utf8').trim(), VERSION);
});

test('init runs with no shared copy, outside git, and when the shared copy cannot be reached', (t) => {
  const plain = makeRepo();
  const noGit = makeRepo({ git: false });
  t.after(() => { rm(plain); rm(noGit); });
  assert.equal(init(plain).code, 0);
  assert.equal(init(noGit).code, 0);
  const { root } = shared(t);
  git(root, 'remote', 'set-url', 'origin', 'http://127.0.0.1:1/none.git');
  const r = init(root);
  assert.equal(r.code, 0);
  assert.match(r.out, /could not reach the shared copy/);
});

test('init takes its flags in any position', (t) => {
  const root = makeRepo({ git: false });
  t.after(() => rm(root));
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
  const r = spawnSync(process.execPath, [INIT, '--json'], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout.trim().split('\n').pop()).result, 'done');
});

// Obsidian rewrites spec/.obsidian/workspace*.json on every click; init keeps them out of the way of Get latest.
const IGNORE_LINE = 'spec/.obsidian/workspace*.json';
// A repo that ignores nothing but what its own .gitignore says: the machine's global ignore rules must not decide these tests.
function ignoreRepo(t) {
  const root = makeRepo();
  t.after(() => rm(root));
  git(root, 'config', 'core.excludesFile', os.devNull);
  return root;
}

test('init ignores the Obsidian workspace files', (t) => {
  const root = ignoreRepo(t);
  const r = init(root, '--json');
  assert.equal(r.code, 0, r.err);
  assert.equal(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), `${IGNORE_LINE}\n`);
  assert.equal(r.out.trim().split('\n').length, 1, 'the --json stdout is still one line');
  assert.deepEqual(Object.keys(r.json).sort(), ['created', 'replaced', 'result', 'version']);
  assert.equal(git(root, 'check-ignore', 'spec/.obsidian/workspace.json').trim(), 'spec/.obsidian/workspace.json');
});

test('init keeps an existing .gitignore and adds the line once', (t) => {
  const root = ignoreRepo(t);
  const file = path.join(root, '.gitignore');
  fs.writeFileSync(file, 'node_modules');
  assert.equal(init(root).code, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), `node_modules\n${IGNORE_LINE}\n`);
  assert.equal(init(root, '--force').code, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), `node_modules\n${IGNORE_LINE}\n`);
});

test('init keeps the line endings of an existing .gitignore', (t) => {
  const root = ignoreRepo(t);
  const file = path.join(root, '.gitignore');
  fs.writeFileSync(file, 'node_modules\r\ndist');
  assert.equal(init(root).code, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), `node_modules\r\ndist\r\n${IGNORE_LINE}\r\n`);
});

test('init leaves .gitignore alone when the files are already ignored', (t) => {
  const root = makeRepo();
  t.after(() => rm(root));
  const file = path.join(root, '.gitignore');
  fs.writeFileSync(file, '.obsidian/\n');
  assert.equal(init(root).code, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), '.obsidian/\n');
});

test('init carries on with a warning when .gitignore cannot be written', (t) => {
  const root = ignoreRepo(t);
  const file = path.join(root, '.gitignore');
  fs.writeFileSync(file, 'node_modules\n');
  fs.chmodSync(file, 0o444); // read-only, on Windows too
  t.after(() => { try { fs.chmodSync(file, 0o644); } catch { /* gone */ } });
  const r = init(root, '--json');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.result, 'done');
  assert.equal(r.out.trim().split('\n').length, 1, 'the --json stdout is still one line');
  const warnings = r.err.split('\n').filter((l) => l.startsWith('warning: could not add'));
  assert.equal(warnings.length, 1, r.err);
  assert.match(warnings[0], /^warning: could not add spec\/\.obsidian\/workspace\*\.json to \.gitignore: /);
  assert.match(r.err, /Done\./, 'init went on to the end');
  assert.equal(fs.readFileSync(file, 'utf8'), 'node_modules\n');
});

test('init writes no .gitignore outside a git repository', (t) => {
  const root = makeRepo({ git: false });
  t.after(() => rm(root));
  assert.equal(init(root).code, 0);
  assert.equal(fs.existsSync(path.join(root, '.gitignore')), false);
});

test('init writes the .gitignore in the folder it is run for, inside a larger repository', (t) => {
  const repo = ignoreRepo(t);
  const root = path.join(repo, 'product');
  fs.mkdirSync(root);
  assert.equal(init(root).code, 0);
  assert.equal(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), `${IGNORE_LINE}\n`);
  assert.equal(fs.existsSync(path.join(repo, '.gitignore')), false);
});

test('init writes no .gitignore when it stops early', (t) => {
  const { root, other } = shared(t);
  push(other, 'README.md', 'code\n');
  assert.equal(init(root).code, 4);
  assert.equal(fs.existsSync(path.join(root, '.gitignore')), false);
});

test('init refuses to put older tools over newer ones', (t) => {
  const root = makeRepo({ git: false });
  t.after(() => rm(root));
  fs.writeFileSync(stamp(root), '99.0.0\n');
  fs.rmSync(path.join(root, 'spec', 'records'), { recursive: true });
  const lib = path.join(root, 'spec', 'tools', 'lib.js');
  fs.writeFileSync(lib, '// newer\n');
  const r = init(root, '--json');
  assert.equal(r.code, 5, r.err);
  assert.deepEqual(r.json, { result: 'older-plugin', tools: '99.0.0', version: VERSION });
  assert.match(r.err, /newer/);
  assert.equal(fs.readFileSync(lib, 'utf8'), '// newer\n');
  assert.equal(fs.existsSync(path.join(root, 'CLAUDE.md')), false);
});

test('init --force puts older tools over newer ones', (t) => {
  const root = makeRepo({ git: false });
  t.after(() => rm(root));
  fs.writeFileSync(stamp(root), '99.0.0\n');
  assert.equal(init(root, '--force').code, 0);
  assert.equal(fs.readFileSync(stamp(root), 'utf8').trim(), VERSION);
});

test('init runs when VERSION is missing or not a version', (t) => {
  const root = makeRepo({ git: false });
  t.after(() => rm(root));
  assert.equal(init(root).code, 0);
  fs.writeFileSync(stamp(root), 'soon\n');
  assert.equal(init(root).code, 0);
});

const RULES = path.join(PLUGIN, 'scaffold', 'rules', 'spec.md');
const SHIPPED = path.join(PLUGIN, 'scaffold', 'rules', 'shipped.json');
const hashOf = (text) => require('crypto').createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');

test('shipped.json lists the rules as they are now', () => {
  const shipped = JSON.parse(fs.readFileSync(SHIPPED, 'utf8'));
  assert.ok(shipped.includes(hashOf(fs.readFileSync(RULES, 'utf8'))), 'rules/spec.md changed: add its hash to rules/shipped.json');
});

// A plugin copy whose rules changed since the version the project has: `old` was shipped, `new` is now.
function pluginWithNewRules(t) {
  const plugin = tmp(t, 'living-spec-plugin-');
  fs.cpSync(PLUGIN, plugin, { recursive: true, filter: (f) => !f.startsWith(path.join(PLUGIN, 'test')) });
  const old = fs.readFileSync(RULES, 'utf8');
  fs.writeFileSync(path.join(plugin, 'scaffold', 'rules', 'spec.md'), `${old}\nNew rule.\n`);
  return { script: path.join(plugin, 'scripts', 'init.js'), old, now: `${old}\nNew rule.\n` };
}

test('init replaces rules nobody edited, and tidies an old spec.md.new', (t) => {
  const { script, old, now } = pluginWithNewRules(t);
  for (const text of [old.replace(/\r\n/g, '\n'), old.replace(/\r?\n/g, '\r\n')]) {
    const root = makeRepo({ git: false });
    t.after(() => rm(root));
    const file = path.join(root, '.claude', 'rules', 'spec.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    fs.writeFileSync(`${file}.new`, 'left over');
    const r = spawnSync(process.execPath, [script, root], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(file, 'utf8'), now);
    assert.equal(fs.existsSync(`${file}.new`), false);
    assert.match(r.stdout, /spec\.md: updated/);
  }
});

test('init keeps rules somebody edited and writes spec.md.new', (t) => {
  const { script, old, now } = pluginWithNewRules(t);
  const root = makeRepo({ git: false });
  t.after(() => rm(root));
  const file = path.join(root, '.claude', 'rules', 'spec.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${old}\nOur own rule.\n`);
  const r = spawnSync(process.execPath, [script, root], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(file, 'utf8'), `${old}\nOur own rule.\n`);
  assert.equal(fs.readFileSync(`${file}.new`, 'utf8'), now);
});

test('init removes the summaries tool and names summaries left from earlier versions', (t) => {
  const root = makeRepo({ git: false });
  t.after(() => rm(root));
  assert.equal(init(root).code, 0);
  const spec = path.join(root, 'spec');
  assert.equal(fs.existsSync(path.join(spec, 'PRODUCT.md')), false, 'a new project gets none');
  assert.doesNotMatch(init(root).out, /no longer writes or checks/);
  fs.writeFileSync(path.join(spec, 'tools', 'views.js'), '// old');
  fs.writeFileSync(path.join(spec, 'PRODUCT.md'), '# What the product does');
  const r = init(root);
  assert.equal(r.code, 0);
  assert.equal(fs.existsSync(path.join(spec, 'tools', 'views.js')), false);
  assert.equal(fs.existsSync(path.join(spec, 'PRODUCT.md')), true, 'theirs to delete');
  assert.match(r.out + r.err, /spec\/PRODUCT\.md: living-spec no longer writes or checks these/);
});
