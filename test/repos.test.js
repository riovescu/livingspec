'use strict';
// A spec can govern code in other repositories: CORE.md names them, `governs` carries the name.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeRepo, writeSpec, record, requirement, git, PLUGIN } = require('./helpers');
const lib = require('../scaffold/spec/tools/lib');
const repos = require('../scaffold/spec/tools/repos');
const { missingTests, testWarnings } = require('../scaffold/spec/tools/named-tests');
const { build } = require('../scaffold/spec/tools/build-index');

const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* best effort */ } };
const file = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
const put = (root, dir, { meta, body }) => writeSpec(root, `spec/${dir}/${meta.id}.md`, meta, body);
const run = (root, tool, ...args) => spawnSync(process.execPath, [path.join(root, 'spec', 'tools', tool), ...args], { encoding: 'utf8', windowsHide: true });
const CORE = '# Spec core\n\n## People\n\n- **Product owner**: Ana\n\n<!--\n## Repositories\n- **hidden**: in a comment\n-->\n\n## Repositories\n\n- **backend**: the PHP application.\n- **web-client**: the screens.\n\n## Goals\n\n- **not-a-repo**: a goal.\n';

function plainRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 'Test User');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  return dir;
}

// A folder holding the spec's repo ("home") and, beside it, "backend". web-client is not on this computer.
function pair(t, { core = CORE } = {}) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'living-spec-pair-'));
  t.after(() => rm(parent));
  const home = makeRepo({ dir: path.join(parent, 'home') });
  if (core) file(home, 'spec/CORE.md', core);
  const backend = plainRepo(path.join(parent, 'backend'));
  return { parent, home, backend };
}
const same = (a, b) => assert.equal(path.resolve(a).toLowerCase(), path.resolve(b).toLowerCase());

test('CORE.md names the other repositories', (t) => {
  const { home } = pair(t);
  assert.deepEqual(repos.named(home), [
    { name: 'backend', about: 'the PHP application.' },
    { name: 'web-client', about: 'the screens.' },
  ]);
  fs.unlinkSync(path.join(home, 'spec', 'CORE.md'));
  assert.deepEqual(repos.named(home), []);
});

test('a named repository is the folder of that name beside the spec\'s repo, unless another place is set', (t) => {
  const { parent, home, backend } = pair(t);
  let found = repos.locate(home);
  assert.deepEqual(found.map((r) => r.name), ['backend', 'web-client']);
  same(found[0].dir, backend);
  assert.equal(found[1].dir, null);
  const elsewhere = plainRepo(path.join(parent, 'checkouts', 'ng'));
  assert.deepEqual(repos.setPath(home, 'web-client', elsewhere).name, 'web-client');
  found = repos.locate(home);
  same(found[1].dir, elsewhere);
  assert.match(repos.setPath(home, 'nobody', elsewhere).error, /does not name/);
  assert.match(repos.setPath(home, 'backend', path.join(parent, 'no-such-folder')).error, /no such folder/);
  rm(elsewhere);
  assert.equal(repos.locate(home)[1].dir, null, 'a stored place that is gone counts as not here');
});

test('a spec in a subfolder looks beside the repository, not beside the subfolder', (t) => {
  const { home, backend } = pair(t, { core: '' });
  const root = path.join(home, 'product');
  file(root, 'spec/CORE.md', CORE);
  fs.mkdirSync(path.join(root, 'spec', 'records'), { recursive: true });
  same(repos.locate(root)[0].dir, backend);
});

test('a glob with a name matches only that repository', (t) => {
  const { home } = pair(t);
  put(home, 'records', record('DEC-001', 'decision', 'publish', { governs: ['backend:api/reports/**'] }));
  put(home, 'records', record('DEC-002', 'decision', 'publish', { governs: ['api/**', 'BACKEND:lib/x.php'] }));
  const ids = (...a) => lib.governing(home, ...a).map((r) => r.meta.id);
  assert.deepEqual(ids('api/reports/a.php'), ['DEC-002']);
  assert.deepEqual(ids('api/reports/a.php', 'backend'), ['DEC-001']);
  assert.deepEqual(ids('lib/x.php', 'Backend'), ['DEC-002']);
  assert.deepEqual(ids('api/reports/a.php', 'web-client'), []);
});

test('governing.js takes a name with the path, --repo, or a path inside a named repository', (t) => {
  const { home, backend } = pair(t);
  put(home, 'records', record('DEC-001', 'decision', 'publish', { governs: ['backend:api/reports/**'] }));
  put(home, 'records', record('DEC-002', 'decision', 'publish', { governs: ['api/**'] }));
  let r = run(home, 'governing.js', 'backend:api/reports/a.php', 'api/reports/a.php');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^backend:api\/reports\/a\.php:\r?\n {2}DEC-001 · [^\n]*\n^api\/reports\/a\.php:\r?\n {2}DEC-002 /m);
  r = run(home, 'governing.js', '--repo', 'Backend', 'api\\reports\\a.php');
  assert.match(r.stdout, /^backend:api\/reports\/a\.php:\r?\n {2}DEC-001 /m);
  assert.doesNotMatch(r.stdout, /DEC-002/);
  r = run(home, 'governing.js', path.join(backend, 'api', 'reports', 'a.php'), path.join(home, 'api', 'b.php'));
  assert.match(r.stdout, /^backend:api\/reports\/a\.php:\r?\n {2}DEC-001 [^\n]*\n^api\/b\.php:\r?\n {2}DEC-002 /m);
  r = run(home, 'governing.js', '--repo', 'backend', path.join(backend, 'api', 'reports', 'a.php'));
  assert.match(r.stdout, /^backend:api\/reports\/a\.php:\r?\n {2}DEC-001 /m);
  r = run(home, 'governing.js', '--repo', 'nobody', 'a.php');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /does not name "nobody".*backend, web-client/s);
});

test('a test name is looked for in the named repositories too', (t) => {
  const { home, backend } = pair(t, { core: CORE.replace(/- \*\*web-client.*\n/, '') });
  file(backend, 'tests/PublishTest.php', 'function test_queue_message_is_sent() {}');
  file(backend, 'spec/notes.php', 'a_spec_folder_there_counts');
  assert.deepEqual(missingTests(home, ['test_queue_message_is_sent', 'a_spec_folder_there_counts', 'nowhere']), { missing: ['nowhere'], also: ['backend'] });
  const recs = [record('DEC-001', 'decision', 'publish', { tests: ['nowhere'] }), record('DEC-002', 'decision', 'publish', { tests: ['test_queue_message_is_sent'] })];
  assert.deepEqual(testWarnings(home, recs), ['DEC-001 names a test not found in this repository or backend: nowhere']);
});

test('a repository that is not on this computer is "could not check", never "not found"', (t) => {
  const { home, backend } = pair(t);
  file(backend, 'tests/a.php', 'found_in_backend');
  assert.deepEqual(missingTests(home, ['found_in_backend', 'maybe_in_angular']), { missing: ['maybe_in_angular'], also: ['backend'], unchecked: ['web-client'] });
  assert.deepEqual(testWarnings(home, [record('DEC-001', 'decision', 'publish', { tests: ['maybe_in_angular'] })]),
    ['DEC-001 names a test not in this repository or backend; could not check web-client: maybe_in_angular']);
  file(home, 'test/a.js', 'maybe_in_angular');
  assert.deepEqual(missingTests(home, ['maybe_in_angular']), { missing: [] }, 'found at home: nothing else is looked at');
  put(home, 'records', record('DEC-001', 'decision', 'publish', { tests: ['gone'] }));
  const r = run(home, 'impact.js', '--gaps');
  assert.match(r.stdout, /Agreed records naming tests that are not in this repository or backend \(could not check web-client\):\r?\n {2}DEC-001 · Title of DEC-001: gone\r?\n/);
});

test('a project that names no repositories gets the words it always got', (t) => {
  const { home } = pair(t, { core: '# Spec core\n' });
  assert.deepEqual(missingTests(home, ['nowhere']), { missing: ['nowhere'] });
  put(home, 'records', record('DEC-001', 'decision', 'publish', { tests: ['gone'], governs: ['src/**'] }));
  assert.match(run(home, 'impact.js', '--gaps').stdout, /Agreed records naming tests that are not in this repository:\r?\n {2}DEC-001 /);
  assert.deepEqual(build(home).warnings, []);
});

test('the index warns about a name CORE.md does not list', (t) => {
  const { home } = pair(t);
  put(home, 'records', record('DEC-001', 'decision', 'publish', { governs: ['backend:api/**', 'gitops:stacks/**'] }));
  put(home, 'proposals', requirement('P-006', 'publish', { type: 'decision', governs: ['Web-client:src/**', 'other:x'] }));
  const w = build(home).warnings;
  assert.deepEqual(w.filter((x) => /Repositories/.test(x)), [
    'spec/records/DEC-001.md: governs "gitops:stacks/**", but CORE.md names no repository "gitops" under "## Repositories"',
    'spec/proposals/P-006.md: governs "other:x", but CORE.md names no repository "other" under "## Repositories"',
  ]);
  assert.match(build(home).text, /governs: backend:api\/\*\*, gitops:stacks\/\*\*/);
});

test('requirements may name what their readers use once CORE.md says who reads them', (t) => {
  const { home } = pair(t, { core: '# Spec core\n\n- **Requirements are read by**: _who reads them._\n' });
  const body = '## Statement\n\nCallers get `429` from `/v1/export` after ten calls a minute.\n\n## Why\n\nFair use.\n';
  put(home, 'records', record('REQ-001', 'requirement', 'api', { approver: 'Ana', body, governs: ['src/**'] }));
  put(home, 'proposals', requirement('P-006', 'api', { body }));
  const code = (w) => w.filter((x) => /mentions code/.test(x)).length;
  assert.equal(lib.readers(home), '');
  assert.equal(code(build(home).warnings), 2, 'the placeholder changes nothing');
  file(home, 'spec/CORE.md', '# Spec core\r\n\r\n* **Requirements are read by:** developers who call the API.\r\n');
  assert.equal(lib.readers(home), 'developers who call the API');
  const w = build(home).warnings;
  assert.equal(code(w), 0);
  assert.equal(w.filter((x) => /should not have "governs"/.test(x)).length, 1, 'how it is built still stays out');
});

test('repos.js lists where each one is, and stores another place', (t) => {
  const { parent, home, backend } = pair(t);
  let r = run(home, 'repos.js');
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split(/\r?\n/).filter(Boolean);
  assert.match(lines[0], /^backend: /);
  same(lines[0].slice('backend: '.length), backend);
  assert.equal(lines[1], 'web-client: not on this computer');
  const ng = plainRepo(path.join(parent, 'ng'));
  r = run(home, 'repos.js', 'set', 'web-client', ng);
  assert.equal(r.status, 0, r.stderr);
  assert.match(run(home, 'repos.js').stdout, /^web-client: .*ng\r?$/m);
  assert.equal(run(home, 'repos.js', 'set', 'nobody', ng).status, 1);
  assert.equal(git(home, 'status', '--porcelain', '--', 'spec/tools').trim(), '', 'the place is kept outside the repo');
  const none = pair(t, { core: '# Spec core\n' });
  assert.match(run(none.home, 'repos.js').stdout, /names no other repositories/);
});

const INIT = path.join(PLUGIN, 'scripts', 'init.js');
const init = (root, ...args) => spawnSync(process.execPath, [INIT, root, ...args, '--json'], { encoding: 'utf8', windowsHide: true });
const tree = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => String(f).replace(/\\/g, '/')).filter((f) => !f.startsWith('.git/') && f !== '.git').sort();

test('init --link writes one rules file in the other repository', (t) => {
  const { home, backend } = pair(t);
  fs.writeFileSync(path.join(home, 'spec', 'tools', 'VERSION'), `${JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).version}\n`);
  const r = init(backend, '--link', home);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual({ ...JSON.parse(r.stdout), version: undefined }, { result: 'linked', name: 'backend', home: '../home', version: undefined });
  assert.deepEqual(tree(backend), ['.claude', '.claude/rules', '.claude/rules/spec-link.md']);
  const text = fs.readFileSync(path.join(backend, '.claude', 'rules', 'spec-link.md'), 'utf8');
  assert.match(text, /^<!-- spec-link home="\.\.\/home" name="backend" -->$/m);
  assert.match(text, /node \.\.\/home\/spec\/tools\/governing\.js --repo backend <file>/);
  assert.equal(git(home, 'status', '--porcelain').trim().split('\n').filter((l) => !/CORE\.md|VERSION/.test(l)).join(''), '', 'nothing changes in the home repo');
});

test('init --link refuses a repository the spec does not name, a folder with no spec, and a repo with its own spec', (t) => {
  const { parent, home, backend } = pair(t);
  const stranger = plainRepo(path.join(parent, 'stranger'));
  let r = init(stranger, '--link', home);
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(r.stdout).result, 'not-named');
  assert.match(r.stderr, /\*\*stranger\*\*/);
  assert.deepEqual(tree(stranger), []);
  r = init(backend, '--link', stranger);
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(r.stdout).result, 'no-spec');
  r = init(home, '--link', home);
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(r.stdout).result, 'has-spec');
  r = init(backend, '--link');
  assert.equal(r.status, 1);
});

test('init --link finds a repository kept somewhere else by the place that was set', (t) => {
  const { parent, home } = pair(t);
  const ng = plainRepo(path.join(parent, 'checkouts', 'ng'));
  assert.equal(init(ng, '--link', home).status, 1);
  repos.setPath(home, 'web-client', ng);
  const r = init(ng, '--link', home);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual([JSON.parse(r.stdout).name, JSON.parse(r.stdout).home], ['web-client', '../../home']);
});

test('a session in a linked repository hears about it only when the spec is not on this computer', (t) => {
  const { home, backend } = pair(t);
  assert.equal(init(backend, '--link', home).status, 0);
  const start = () => spawnSync(process.execPath, [path.join(PLUGIN, 'scripts', 'session-start.js')],
    { encoding: 'utf8', windowsHide: true, input: '{}', env: { ...process.env, CLAUDE_PROJECT_DIR: backend } });
  assert.equal(start().stdout, '');
  fs.renameSync(home, `${home}-moved`);
  assert.match(start().stdout, /spec-link\.md.*\.\.\/home.*not on this computer/s);
});
