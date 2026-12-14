'use strict';
// The page's update checks (spec/tools/ui-updates.js): is the spec behind its shared copy, and is
// there a newer living-spec plugin or newer spec tools.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeRepo, git, fakeRegistry, shared, pushTwo } = require('./helpers');
const { compareVersions, specStatus, pluginStatus, checker } = require('../scaffold/spec/tools/ui-updates');

const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* best effort */ } };
const tmp = (t, prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); t.after(() => rm(d)); return d; };
const branchOf = (root) => git(root, 'rev-parse', '--abbrev-ref', 'HEAD').trim();

test('compareVersions compares numerically', () => {
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(compareVersions('0.6.4', '0.6.5'), -1);
  assert.equal(compareVersions(' 0.7.0\n', '0.7.0'), 0);
  assert.equal(compareVersions('0.7', '0.7.0'), null);
  assert.equal(compareVersions('unknown', '0.7.0'), null);
  assert.equal(compareVersions(null, '0.7.0'), null);
});

test('specStatus counts spec commits on the upstream not here', async (t) => {
  const { root, other } = shared(t);
  pushTwo(other);
  assert.deepEqual(await specStatus(root), { behind: 1, behindAll: 2, branch: branchOf(root), error: null });
});

test('specStatus without fetch uses what is already fetched', async (t) => {
  const { root, other } = shared(t);
  pushTwo(other);
  assert.equal((await specStatus(root, { fetch: false })).behind, 0);
});

test('specStatus with no upstream is not behind and not an error', async (t) => {
  const root = makeRepo();
  t.after(() => rm(root));
  assert.deepEqual(await specStatus(root), { behind: 0, behindAll: 0, branch: branchOf(root), error: null });
});

test('specStatus with a detached HEAD is not behind and not an error', async (t) => {
  const { root } = shared(t);
  git(root, 'checkout', '-q', '--detach');
  const s = await specStatus(root);
  assert.equal(s.behind, 0);
  assert.equal(s.error, null);
});

test('specStatus outside git is not behind', async (t) => {
  const root = makeRepo({ git: false });
  t.after(() => rm(root));
  const s = await specStatus(root);
  assert.equal(s.behind, 0);
  assert.equal(s.error, null);
});

test('specStatus with an unreachable remote reports an error quickly', async (t) => {
  const { root } = shared(t);
  git(root, 'remote', 'set-url', 'origin', 'http://127.0.0.1:1/none.git');
  const started = Date.now();
  const s = await specStatus(root);
  assert.equal(s.behind, 0);
  assert.match(s.error, /couldn't check/i);
  assert.ok(Date.now() - started < 20000);
});

test('pluginStatus reads installed, latest after fetch, and tooling', async (t) => {
  const root = makeRepo();
  t.after(() => rm(root));
  const configDir = fakeRegistry(t, root, [{ scope: 'user', version: '0.7.0' }]);
  assert.deepEqual(await pluginStatus(root, { configDir }), { installed: '0.7.0', latest: '0.7.1', tooling: '0.6.3', error: null });
});

test('pluginStatus without fetch reads the clone as it is', async (t) => {
  const root = makeRepo();
  t.after(() => rm(root));
  const configDir = fakeRegistry(t, root, [{ scope: 'user', version: '0.7.0' }]);
  assert.equal((await pluginStatus(root, { configDir, fetch: false })).latest, '0.7.0');
});

test("pluginStatus prefers this repo's project entry, then the user entry", async (t) => {
  const root = makeRepo();
  t.after(() => rm(root));
  const elsewhere = tmp(t, 'living-spec-elsewhere-');
  const configDir = fakeRegistry(t, root, [
    { scope: 'project', projectPath: elsewhere, version: '0.1.0' },
    { scope: 'user', version: '0.6.4' },
    { scope: 'project', projectPath: root, version: '0.6.9' },
  ]);
  assert.equal((await pluginStatus(root, { configDir, fetch: false })).installed, '0.6.9');
  const other = makeRepo();
  t.after(() => rm(other));
  assert.equal((await pluginStatus(other, { configDir, fetch: false })).installed, '0.6.4');
});

test('pluginStatus with no registry reports it could not check', async (t) => {
  const root = makeRepo();
  t.after(() => rm(root));
  fs.writeFileSync(path.join(root, 'spec', 'tools', 'VERSION'), '0.6.3\n');
  const s = await pluginStatus(root, { configDir: tmp(t, 'living-spec-empty-') });
  assert.equal(s.installed, null);
  assert.equal(s.latest, null);
  assert.match(s.error, /couldn't check/i);
  assert.equal(s.tooling, '0.6.3');
});

test('checker before any run reports nothing behind and not checking', () => {
  const c = checker('.', { spec: async () => ({ behind: 5 }), plugin: async () => ({}) });
  const v = c.value();
  assert.equal(v.checking, false);
  assert.equal(v.spec.behind, 0);
  assert.equal(v.spec.checkedAt, null);
  assert.equal(v.plugin.checkedAt, null);
});

test('checker runs one check at a time; callers meanwhile share it', async () => {
  let specRuns = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const c = checker('.', {
    spec: async () => { specRuns++; await gate; return { behind: 2, behindAll: 3, branch: 'main', error: null }; },
    plugin: async () => ({ installed: '0.7.0', latest: '0.7.0', tooling: '0.7.0', error: null }),
    now: () => new Date('2026-11-13T12:00:00Z'),
  });
  const a = c.run();
  const b = c.run();
  assert.equal(c.value().checking, true);
  release();
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(specRuns, 1);
  assert.equal(ra, rb);
  assert.equal(ra.spec.behind, 2);
  assert.equal(ra.spec.checkedAt, '2026-11-13T12:00:00.000Z');
  assert.equal(ra.plugin.latest, '0.7.0');
  assert.equal(c.value().checking, false);
  await c.run();
  assert.equal(specRuns, 2); // a later call checks again
});

test('specStatus never runs an inherited askpass program for a remote that wants a login', async (t) => {
  const http = require('http');
  const srv = http.createServer((req, res) => { res.writeHead(401, { 'www-authenticate': 'Basic realm="x"' }); res.end(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => srv.close());
  const { root } = shared(t);
  git(root, 'remote', 'set-url', 'origin', `http://127.0.0.1:${srv.address().port}/x.git`);
  git(root, 'config', 'credential.helper', ''); // no stored logins: git would have to ask
  const dir = tmp(t, 'living-spec-askpass-');
  const marker = path.join(dir, 'called.txt');
  const askpass = path.join(dir, 'askpass.sh');
  fs.writeFileSync(askpass, `#!/bin/sh\necho called >> "${marker.split(path.sep).join('/')}"\necho x\n`, { mode: 0o755 });
  const saved = process.env.GIT_ASKPASS;
  process.env.GIT_ASKPASS = askpass;
  t.after(() => { if (saved === undefined) delete process.env.GIT_ASKPASS; else process.env.GIT_ASKPASS = saved; });
  const s = await specStatus(root);
  assert.match(s.error, /couldn't check/i);
  assert.equal(fs.existsSync(marker), false);
});

// ---- Update now ----

const { selfUpdate, findClaude, runTool } = require('../scaffold/spec/tools/ui-updates');
const { PLUGIN } = require('./helpers');
const PLUGIN_VERSION = JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).version;
const toolsOf = (root) => fs.readFileSync(path.join(root, 'spec', 'tools', 'VERSION'), 'utf8').trim();

// A stand-in for `claude plugin update`: records its calls and writes the registry entry Claude Code
// would, pointing at this plugin's own folder.
function fakeClaude(configDir, { fail = false } = {}) {
  const calls = [];
  const claude = async (args) => {
    calls.push(args.join(' '));
    if (fail) return { code: 1, stdout: '', stderr: 'Failed to update: no network\n' };
    if (args[1] === 'update') {
      const file = path.join(configDir, 'plugins', 'installed_plugins.json');
      const reg = JSON.parse(fs.readFileSync(file, 'utf8'));
      reg.plugins['living-spec@mk'] = [{ scope: 'user', version: PLUGIN_VERSION, installPath: PLUGIN }];
      fs.writeFileSync(file, JSON.stringify(reg));
    }
    return { code: 0, stdout: 'ok\n', stderr: '' };
  };
  return { claude, calls };
}

test('selfUpdate updates the plugin through Claude Code, then the project tools through init', async (t) => {
  const root = makeRepo();
  t.after(() => rm(root));
  const configDir = fakeRegistry(t, root, [{ scope: 'user', version: '0.7.0' }]);
  const { claude, calls } = fakeClaude(configDir);
  const r = await selfUpdate(root, { configDir, claude });
  assert.deepEqual(r, { result: 'done', from: '0.7.0', installed: PLUGIN_VERSION, pluginUpdated: true, toolsUpdated: true });
  assert.deepEqual(calls, ['plugin marketplace update mk', 'plugin update living-spec@mk --scope user']);
  assert.equal(toolsOf(root), PLUGIN_VERSION);
});

test('selfUpdate only runs init when the plugin is the latest and the tools are older', async (t) => {
  const root = makeRepo();
  t.after(() => rm(root));
  const configDir = fakeRegistry(t, root, [{ scope: 'user', version: '0.7.1', installPath: PLUGIN }]);
  const { claude, calls } = fakeClaude(configDir);
  // The stand-in plugin folder is this plugin, so init writes this plugin's version.
  const r = await selfUpdate(root, { configDir, claude });
  assert.equal(r.result, 'done');
  assert.equal(r.pluginUpdated, false);
  assert.equal(r.toolsUpdated, true);
  assert.deepEqual(calls, []);
  assert.equal(toolsOf(root), PLUGIN_VERSION);
});

test('selfUpdate with nothing to update says so', async (t) => {
  const root = makeRepo();
  t.after(() => rm(root));
  const configDir = fakeRegistry(t, root, [{ scope: 'user', version: '0.7.1' }]);
  fs.writeFileSync(path.join(root, 'spec', 'tools', 'VERSION'), '0.7.1\n');
  assert.deepEqual(await selfUpdate(root, { configDir, claude: async () => ({ code: 1 }) }), { result: 'current', installed: '0.7.1' });
});

test('selfUpdate reports why Claude Code could not update, and leaves the tools alone', async (t) => {
  const root = makeRepo();
  t.after(() => rm(root));
  const configDir = fakeRegistry(t, root, [{ scope: 'user', version: '0.7.0' }]);
  const r = await selfUpdate(root, { configDir, claude: fakeClaude(configDir, { fail: true }).claude });
  assert.equal(r.result, 'failed');
  assert.match(r.error, /could not update living-spec \(Failed to update: no network\)/);
  assert.equal(toolsOf(root), '0.6.3');
});

test('selfUpdate without a plugin registry fails in plain words', async (t) => {
  const root = makeRepo();
  t.after(() => rm(root));
  const r = await selfUpdate(root, { configDir: tmp(t, 'living-spec-empty-') });
  assert.equal(r.result, 'failed');
  assert.match(r.error, /not installed/);
});

test('selfUpdate stops when the shared copy is ahead: get the latest first', async (t) => {
  const { root, other } = shared(t);
  pushTwo(other);
  const configDir = fakeRegistry(t, root, [{ scope: 'user', version: '0.7.1', installPath: PLUGIN }]);
  const r = await selfUpdate(root, { configDir });
  assert.deepEqual(r, { result: 'behind', installed: '0.7.1', pluginUpdated: false });
  assert.equal(toolsOf(root), '0.6.3');
});

test('findClaude and runTool start the claude on the PATH with its arguments, hidden', async (t) => {
  const dir = tmp(t, 'living spec bin-'); // a space in the path, as under "Program Files"
  const script = path.join(dir, 'fake.js');
  fs.writeFileSync(script, 'console.log(JSON.stringify(process.argv.slice(2)));\n');
  if (process.platform === 'win32') fs.writeFileSync(path.join(dir, 'claude.cmd'), `@"${process.execPath}" "%~dp0fake.js" %*\r\n`);
  else fs.writeFileSync(path.join(dir, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  const file = findClaude({ PATH: dir });
  assert.ok(file && file.startsWith(dir));
  assert.equal(findClaude({ PATH: tmp(t, 'living-spec-nobin-') }), null);
  const r = await runTool(file, ['plugin', 'update', 'living-spec@mk', '--scope', 'user']);
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.stdout), ['plugin', 'update', 'living-spec@mk', '--scope', 'user']);
  const missing = await runTool(path.join(dir, 'nothing-here'), []);
  assert.notEqual(missing.code, 0);
});
