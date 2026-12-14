'use strict';
// The page server and CLI (spec/tools/ui.js), run as a child process against a throwaway repo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');
const { makeRepo, writeSpec, question, requirement, git } = require('./helpers');
const { projectKey, appendEvent, readEvents } = require('../scaffold/spec/tools/ui-state');
const { addComment } = require('../scaffold/spec/tools/comments');

const UI = path.join(__dirname, '..', 'scaffold', 'spec', 'tools', 'ui.js');
const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* best effort */ } };
const put = (root, dir, { meta, body }) => writeSpec(root, `spec/${dir}/${meta.id}.md`, meta, body);

// Stops the server recorded in server.json: a detached one, or the one an update started in place of
// the test's own. It has to run before the folders go (after-hooks run in the order registered, so
// this one is first), since server.json is the only record of that server's pid.
const stopRecorded = (dir) => {
  let pid;
  try { pid = JSON.parse(fs.readFileSync(path.join(dir, 'server.json'), 'utf8')).pid; } catch { return; }
  if (Number.isInteger(pid) && pid !== process.pid) { try { process.kill(pid); } catch { /* gone */ } }
};

// A repo with one open question and two ready requirement proposals in "publish", committed.
function fixture(t) {
  const root = makeRepo();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'living-spec-home-'));
  t.after(() => { stopRecorded(path.join(home, projectKey(root))); rm(root); rm(home); });
  put(root, 'questions', question('Q-001', 'other'));
  put(root, 'proposals', requirement('P-006', 'publish', { title: 'Publish a page' }));
  put(root, 'proposals', requirement('P-007', 'publish', { title: 'Unpublish a page' }));
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'fixtures');
  return { root, home, dir: path.join(home, projectKey(root)) };
}

// CLAUDE_CONFIG_DIR: the update check never reads this computer's real plugin registry.
const envOf = (home) => ({ ...process.env, LIVING_SPEC_HOME: home, CLAUDE_CONFIG_DIR: home });

// Starts `ui.js serve` and resolves once it is listening.
// piped: stdout is a pipe the test reads (Claude listening). Otherwise stdout goes to a file (nobody listening).
function serve(t, { root, home, dir }, { piped = true } = {}) {
  return new Promise((resolve, reject) => {
    const args = [UI, 'serve', '--root', root, '--port', '0'];
    const lines = [];
    const waiters = [];
    let child;
    if (piped) {
      child = spawn(process.execPath, args, { env: envOf(home), stdio: ['ignore', 'pipe', 'pipe'] });
      let buf = '';
      child.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          let ev;
          try { ev = JSON.parse(line); } catch { continue; }
          lines.push(ev);
          for (const w of waiters.slice()) if (w.match(ev)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(ev); }
          if (ev.type === 'ready') done(ev.url);
        }
      });
    } else {
      const out = fs.openSync(path.join(home, 'stdout.txt'), 'w');
      child = spawn(process.execPath, args, { env: envOf(home), stdio: ['ignore', out, 'pipe'] });
      fs.closeSync(out);
      const started = Date.now();
      const poll = () => {
        try {
          const info = JSON.parse(fs.readFileSync(path.join(dir, 'server.json'), 'utf8'));
          if (info.pid === child.pid) return done(info.url);
        } catch { /* not yet */ }
        if (Date.now() - started > 10000) return reject(new Error('server.json never written'));
        setTimeout(poll, 25);
      };
      poll();
    }
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('exit', (code) => reject(new Error(`serve exited ${code}: ${stderr}`)));
    t.after(() => { child.kill(); });
    let resolved = false;
    function done(url) {
      if (resolved) return;
      resolved = true;
      const u = new URL(url);
      resolve({
        child, url, lines, port: Number(u.port), token: u.searchParams.get('t'),
        origin: `http://127.0.0.1:${u.port}`,
        nextLine: (match, ms = 5000) => new Promise((res, rej) => {
          const hit = lines.find(match);
          if (hit) return res(hit);
          const w = { match, resolve: res };
          waiters.push(w);
          setTimeout(() => rej(new Error('no matching stdout line')), ms).unref();
        }),
      });
    }
  });
}

// fetch against the server, with the token unless `token: false`.
async function call(s, route, { method = 'GET', body, headers = {}, token = true } = {}) {
  const u = new URL(route, `http://127.0.0.1:${s.port}`);
  if (token) u.searchParams.set('t', s.token);
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
    init.headers['content-type'] = 'application/json';
  }
  const r = await fetch(u, init);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, json, text };
}
const page = (s, route, body) => call(s, route, { method: 'POST', body, headers: { origin: s.origin } });

test('rejects requests without token or with foreign Host', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  assert.equal((await call(s, '/model', { token: false })).status, 403);
  assert.equal((await call(s, '/model', { token: false, headers: { 'x-ls-token': 'f'.repeat(32) } })).status, 403);
  assert.equal((await call(s, '/model', { token: false, headers: { 'x-ls-token': s.token } })).status, 200);
  assert.equal((await call(s, '/model')).status, 200);
  assert.equal((await call(s, '/ping', { token: false })).status, 403);
  const ping = await call(s, '/ping');
  assert.equal(ping.status, 200);
  assert.deepEqual(ping.json, { ok: true });
  // fetch always sends its own Host, so the foreign Host goes through http.request.
  const status = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: s.port, path: `/model?t=${s.token}`, headers: { host: `evil.test:${s.port}` } },
      (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 403);
});

test('model carries the spec tools version from spec/tools/VERSION', async (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.root, 'spec', 'tools'), { recursive: true });
  fs.writeFileSync(path.join(f.root, 'spec', 'tools', 'VERSION'), '0.8.1\n');
  const s = await serve(t, f);
  assert.equal((await call(s, '/model')).json.version, '0.8.1');
});

test('model returns questions and features', async (t) => {
  const f = fixture(t);
  addComment(path.join(f.root, 'spec', 'proposals', 'P-006.md'), { author: 'Ana', kind: 'change', text: '@claude say "page" not "post"' });
  const s = await serve(t, f);
  const { status, json } = await call(s, '/model');
  assert.equal(status, 200);
  assert.deepEqual(json.spec.questions.map((q) => q.id), ['Q-001']);
  const publish = json.spec.features.find((x) => x.area === 'publish');
  assert.deepEqual(publish.proposals.map((p) => p.id), ['P-006', 'P-007']);
  assert.equal(json.state.agent.status, 'waiting');
  assert.equal(json.listening, true);
  assert.equal(json.name, 'Test User'); // git user.name: no name in prefs yet
  assert.equal(json.nameSaved, false); // so the page asks once before approving
  assert.equal(json.busy, false);
  assert.equal(json.project, path.basename(f.root));
  assert.equal(json.version, null); // no spec/tools/VERSION in the fixture
  assert.equal(json.comments['P-006'].length, 1);
  assert.deepEqual(Object.keys(json.comments['P-006'][0]).sort(), ['at', 'author', 'kind', 'text']);
  assert.equal(json.comments['P-006'][0].author, 'Ana');
  assert.equal(json.comments['P-006'][0].kind, 'change');
});

test('markdown renderer is served as a script', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  const r = await call(s, '/markdown.js');
  assert.equal(r.status, 200);
  assert.match(r.text, /lsMarkdown/);
  assert.equal((await call(s, '/nope')).status, 404);
});

test('send while listening prints the event line', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  const r = await call(s, '/send', { method: 'POST', body: { actions: [{ type: 'discuss', item: 'P-006', text: 'Is this for staff only?' }] } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, seq: 1, offline: false });
  const line = await s.nextLine((ev) => ev.type === 'send');
  assert.equal(line.seq, 1);
  assert.deepEqual(line.actions, [{ type: 'discuss', item: 'P-006', text: 'Is this for staff only?' }]);
  assert.equal(line.offline, undefined);
  assert.deepEqual(readEvents(f.dir).map((e) => e.seq), [1]);
  assert.ok(!fs.existsSync(path.join(f.root, 'spec', 'proposals', 'P-006.md.review.yaml')));

  // The page shows Claude is on it until agent.handled reaches the send.
  assert.equal((await call(s, '/model')).json.pending, 1);
  const handled = spawnSync(process.execPath, [UI, 'patch', '--root', f.root], { env: envOf(f.home), input: '{"agent":{"status":"waiting","handled":1}}', encoding: 'utf8' });
  assert.equal(handled.status, 0, handled.stderr);
  assert.equal((await call(s, '/model')).json.pending, 0);
});

test('the guide is served for Help, with the token like everything else', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  assert.equal((await call(s, '/help', { token: false })).status, 403);
  const r = await call(s, '/help');
  assert.equal(r.status, 200);
  assert.match(r.json.markdown, /^## Answering a question$/m);
  assert.equal(r.json.markdown, fs.readFileSync(path.join(f.root, 'spec', 'tools', 'ui-help.md'), 'utf8'));
});

test('send while not listening writes a Sidemark thread', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f, { piped: false });
  const r = await call(s, '/send', { method: 'POST', body: { actions: [{ type: 'discuss', item: 'P-006', text: 'Is this for staff only?' }] } });
  assert.equal(r.status, 200);
  assert.equal(r.json.offline, true);
  const sidecar = fs.readFileSync(path.join(f.root, 'spec', 'proposals', 'P-006.md.review.yaml'), 'utf8');
  assert.match(sidecar, /mrsf_version: "1\.0"/);
  assert.match(sidecar, /@claude Is this for staff only\?/);
  assert.match(sidecar, /x_living_spec: discuss/);
  assert.match(sidecar, /author: Test User/);
  const events = readEvents(f.dir);
  assert.equal(events.length, 1);
  assert.equal(events[0].offline, true);
  assert.equal(fs.readFileSync(path.join(f.home, 'stdout.txt'), 'utf8').includes('"send"'), false);

  const area = await call(s, '/send', { method: 'POST', body: { actions: [{ type: 'change', item: 'area:publish', text: 'Rename it' }] } });
  assert.equal(area.status, 409);
  assert.equal(area.json.error, 'pick a requirement');
  assert.equal(readEvents(f.dir).length, 1);
});

test('round-answer while not listening is refused', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f, { piped: false });
  const r = await call(s, '/send', { method: 'POST', body: { actions: [{ type: 'round-answer', q: 'r1', option: 'A' }] } });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'Claude is not here');
  assert.deepEqual(readEvents(f.dir), []);
});

test('page-only routes need a matching Origin', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  assert.equal((await call(s, '/approve', { method: 'POST', body: { area: 'publish' } })).status, 403);
  assert.equal((await call(s, '/approve', { method: 'POST', body: { area: 'publish' }, headers: { origin: 'http://evil.test' } })).status, 403);
  assert.equal((await call(s, '/name', { method: 'POST', body: { name: 'Ana' } })).status, 403);

  const noName = await page(s, '/approve', { area: 'publish' });
  assert.equal(noName.status, 400);
  assert.equal((await call(s, '/model')).json.nameSaved, false);
  assert.equal((await page(s, '/name', { name: 'Ana' })).status, 200);
  const named = (await call(s, '/model')).json;
  assert.equal(named.name, 'Ana');
  assert.equal(named.nameSaved, true);

  const r = await page(s, '/approve', { area: 'publish' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.approved, ['P-006', 'P-007']);
  assert.match(fs.readFileSync(path.join(f.root, 'spec', 'proposals', 'P-006.md'), 'utf8'), /^approver: Ana$/m);
  const note = await s.nextLine((ev) => ev.type === 'approved');
  assert.equal(note.area, 'publish');

  const blocked = await page(s, '/approve', { area: 'other' });
  assert.equal(blocked.status, 400); // nothing to approve there, only a question

  const answer = await page(s, '/answer', { q: 'Q-001', option: 'B' });
  assert.equal(answer.status, 200);
  assert.match(fs.readFileSync(path.join(f.root, 'spec', 'questions', 'Q-001.md'), 'utf8'), /status: answered/);
  assert.equal((await s.nextLine((ev) => ev.type === 'answered')).q, 'Q-001');
});

test('term is taken from the state and written to the glossary', async (t) => {
  const f = fixture(t);
  fs.mkdirSync(f.dir, { recursive: true });
  fs.writeFileSync(path.join(f.dir, 'state.json'), JSON.stringify({ terms: [{ term: 'Page', def: 'What a visitor reads.', avoid: ['post'] }] }));
  const s = await serve(t, f);
  assert.equal((await page(s, '/term', { term: 'Nope' })).status, 400);
  const r = await page(s, '/term', { term: 'Page' });
  assert.equal(r.status, 200);
  assert.match(fs.readFileSync(path.join(f.root, 'spec', 'GLOSSARY.md'), 'utf8'), /\*\*Page\*\*: What a visitor reads\. _Not:_ post/);
  assert.equal((await s.nextLine((ev) => ev.type === 'term-agreed')).term, 'Page');
});

test('official twice at once', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  assert.equal((await page(s, '/name', { name: 'Ana' })).status, 200);
  const both = await Promise.all([page(s, '/official', { area: 'publish' }), page(s, '/official', { area: 'publish' })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const ok = both.find((r) => r.status === 200).json;
  assert.deepEqual(ok.made.map((m) => m.proposal), ['P-006', 'P-007']);
  assert.deepEqual(ok.failed, []);
  assert.equal(ok.commit, git(f.root, 'rev-parse', '--short', 'HEAD').trim());
  assert.ok(fs.existsSync(path.join(f.root, 'spec', 'records', 'REQ-001.md')));
  assert.equal((await s.nextLine((ev) => ev.type === 'official')).area, 'publish');

  // A feature with an open question is not made official.
  put(f.root, 'proposals', requirement('P-008', 'other'));
  const blocked = await page(s, '/official', { area: 'other' });
  assert.equal(blocked.status, 400);
  assert.match(blocked.json.error, /Answer "Question Q-001" first/);
});

test('nothing writes the spec while a feature is made official', async (t) => {
  const f = fixture(t);
  // Six approved proposals: six ratify runs keep the official window open for a while.
  for (const id of ['P-010', 'P-011', 'P-012', 'P-013']) put(f.root, 'proposals', requirement(id, 'publish'));
  git(f.root, 'add', '-A');
  git(f.root, 'commit', '-q', '-m', 'more');
  const s = await serve(t, f, { piped: false }); // offline: a send would write a sidecar
  assert.equal((await page(s, '/name', { name: 'Ana' })).status, 200);

  let finished = false;
  const official = page(s, '/official', { area: 'publish' }).finally(() => { finished = true; });
  let sawBusy = false;
  while (!finished && !sawBusy) sawBusy = (await call(s, '/model')).json.busy === true;
  assert.ok(sawBusy, 'the official window was never observed');

  const BUSY = 'A feature is being made official. Try again in a moment.';
  const sendDuring = await call(s, '/send', { method: 'POST', body: { actions: [{ type: 'discuss', item: 'Q-001', text: 'During' }] } });
  const answerDuring = await page(s, '/answer', { q: 'Q-001', option: 'A' });
  const approveDuring = await page(s, '/approve', { area: 'publish' });
  const officialDuring = await page(s, '/official', { area: 'publish' });
  const stillBusy = !finished;
  const done = await official;
  assert.ok(stillBusy, 'the official run ended before the checks finished; slow it down further');
  for (const r of [sendDuring, answerDuring, approveDuring, officialDuring]) {
    assert.equal(r.status, 409);
    assert.equal(r.json.error, BUSY);
  }
  assert.equal(done.status, 200);
  assert.equal(done.json.made.length, 6);

  const files = git(f.root, 'show', '--no-renames', '--name-only', '--pretty=format:', 'HEAD').split('\n').filter(Boolean);
  assert.ok(!files.some((x) => x.endsWith('.review.yaml')), files.join(', '));
  assert.ok(!files.includes('spec/questions/Q-001.md'));
  assert.ok(!fs.existsSync(path.join(f.root, 'spec', 'questions', 'Q-001.md.review.yaml')));
  assert.equal(readEvents(f.dir).filter((e) => e.type === 'send').length, 0);

  // After the run, the same send goes through.
  const after = await call(s, '/send', { method: 'POST', body: { actions: [{ type: 'discuss', item: 'Q-001', text: 'After' }] } });
  assert.equal(after.status, 200);
  assert.equal(after.json.offline, true);
});

test('a gone stdout reader turns sends offline and does not crash the server', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  s.child.stdout.destroy();
  const body = { actions: [{ type: 'discuss', item: 'Q-001', text: 'Anyone there?' }] };
  // The server learns the reader is gone on its next write to stdout, so a send may still go live first.
  let r;
  const deadline = Date.now() + 3000;
  do {
    r = await call(s, '/send', { method: 'POST', body });
    assert.equal(r.status, 200);
  } while (!r.json.offline && Date.now() < deadline && await new Promise((res) => setTimeout(res, 50, true)));
  assert.equal(r.json.offline, true);
  assert.equal((await call(s, '/model')).json.listening, false);
  assert.equal(s.child.exitCode, null);
  assert.match(fs.readFileSync(path.join(f.root, 'spec', 'questions', 'Q-001.md.review.yaml'), 'utf8'), /@claude Anyone there\?/);
});

test('send fails cleanly when body is not JSON', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  const r = await call(s, '/send', { method: 'POST', body: '{not json' });
  assert.equal(r.status, 400);
  assert.equal((await call(s, '/send', { method: 'POST', body: { actions: [] } })).status, 400);
  assert.equal((await call(s, '/send', { method: 'POST', body: { actions: [{ type: 'shout', text: 'x' }] } })).status, 400);
  assert.equal((await call(s, '/send', { method: 'POST', body: 'x'.repeat(1024 * 1024 + 10) })).status, 413);
  assert.deepEqual(readEvents(f.dir), []);
  assert.equal((await call(s, '/model')).status, 200); // still alive
});

test('patch command prints one line and never the state', (t) => {
  const f = fixture(t);
  const run = (input) => spawnSync(process.execPath, [UI, 'patch', '--root', f.root], { env: envOf(f.home), input, encoding: 'utf8' });
  const ok = run('{"note":"x"}');
  assert.equal(ok.status, 0, ok.stderr);
  const lines = ok.stdout.trim().split('\n');
  assert.equal(lines.length, 1);
  const out = JSON.parse(lines[0]);
  assert.equal(out.ok, true);
  assert.ok(out.bytes > 0);
  assert.ok(!ok.stdout.includes('note'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.dir, 'state.json'), 'utf8')).note, 'x');

  const badPatch = run('{"foo":1}');
  assert.equal(badPatch.status, 2);
  assert.match(badPatch.stderr, /^living-spec: /);
  assert.equal(badPatch.stdout, '');
});

test('wait returns the next send and exits 3 on timeout', (t) => {
  const f = fixture(t);
  fs.mkdirSync(f.dir, { recursive: true });
  appendEvent(f.dir, { actions: [{ type: 'discuss', item: 'P-006', text: 'one' }] });
  appendEvent(f.dir, { actions: [{ type: 'discuss', item: 'P-006', text: 'two' }], offline: true });
  const wait = (after) => spawnSync(process.execPath, [UI, 'wait', '--root', f.root, '--after', String(after), '--timeout', '1'], { env: envOf(f.home), encoding: 'utf8' });

  const got = wait(0);
  assert.equal(got.status, 0, got.stderr);
  const ev = JSON.parse(got.stdout.trim());
  assert.equal(ev.seq, 1);
  assert.equal(ev.actions[0].text, 'one');
  assert.ok(fs.existsSync(path.join(f.dir, 'listener.json')));

  const none = wait(1); // seq 2 was written offline: it is not waited for
  assert.equal(none.status, 3);
  assert.equal(none.stdout, '');
});

test('serve --detach starts one server and reuses it', (t) => {
  const f = fixture(t);
  const cli = (...args) => spawnSync(process.execPath, [UI, ...args, '--root', f.root], { env: envOf(f.home), encoding: 'utf8', timeout: 15000 });
  const first = cli('serve', '--detach', '--port', '0');
  assert.equal(first.status, 0, first.stderr);
  const ready = JSON.parse(first.stdout.trim());
  assert.equal(ready.type, 'ready');
  assert.match(ready.url, /^http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]{32}$/);
  const info = JSON.parse(fs.readFileSync(path.join(f.dir, 'server.json'), 'utf8'));
  assert.deepEqual(Object.keys(info).sort(), ['pid', 'port', 'started', 'url']);
  assert.equal(info.url, ready.url);

  const again = cli('serve', '--detach');
  assert.equal(again.status, 0, again.stderr);
  const reused = JSON.parse(again.stdout.trim());
  assert.equal(reused.already, true);
  assert.equal(reused.url, ready.url);
  assert.equal(cli('stop').status, 0);
});

test('pending, url and stop', async (t) => {
  const f = fixture(t);
  const cli = (...args) => spawnSync(process.execPath, [UI, ...args, '--root', f.root], { env: envOf(f.home), encoding: 'utf8' });
  assert.equal(cli('url').status, 1);

  fs.mkdirSync(f.dir, { recursive: true });
  appendEvent(f.dir, { actions: [{ type: 'change', item: 'P-006', text: 'a' }] });
  appendEvent(f.dir, { actions: [{ type: 'change', item: 'P-006', text: 'b' }], offline: true });
  const pending = cli('pending');
  assert.equal(pending.status, 0);
  assert.deepEqual(pending.stdout.trim().split('\n').map((l) => JSON.parse(l).seq), [1]);

  // A stale approval: GET /model would clear it, but liveness checks (url, stop) probe /ping and write nothing.
  const p6 = path.join(f.root, 'spec', 'proposals', 'P-006.md');
  put(f.root, 'proposals', requirement('P-006', 'publish', { title: 'Publish a page', approver: 'Ana' }));
  fs.writeFileSync(path.join(f.dir, 'approvals.json'), JSON.stringify({ 'P-006': 'stale-hash' }));
  const s = await serve(t, f);
  const url = await new Promise((resolve) => {
    const c = spawn(process.execPath, [UI, 'url', '--root', f.root], { env: envOf(f.home) });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.on('exit', (code) => resolve({ code, out }));
  });
  assert.equal(url.code, 0);
  assert.equal(url.out.trim(), s.url);
  assert.match(fs.readFileSync(p6, 'utf8'), /^approver: Ana$/m);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.dir, 'approvals.json'), 'utf8'))['P-006'], 'stale-hash');

  const gone = new Promise((resolve) => s.child.on('exit', resolve));
  const stop = await new Promise((resolve) => {
    const c = spawn(process.execPath, [UI, 'stop', '--root', f.root], { env: envOf(f.home) });
    c.on('exit', resolve);
  });
  assert.equal(stop, 0);
  await gone;
});

test('the page is served with a same-origin Content-Security-Policy', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  const u = new URL('/', `http://127.0.0.1:${s.port}`);
  u.searchParams.set('t', s.token);
  const r = await fetch(u);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-security-policy'),
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:");
  const html = await r.text();
  // Nothing the page loads comes from another origin.
  assert.doesNotMatch(html, /\b(?:src|href)=["']?(?:https?:)?\/\//i);
  assert.match(html, /'\/markdown\.js\?t='/);
});

test('resume sets the status back to waiting and prints what is pending', (t) => {
  const f = fixture(t);
  const cli = (...args) => spawnSync(process.execPath, [UI, ...args, '--root', f.root], { env: envOf(f.home), encoding: 'utf8', input: '' });
  fs.mkdirSync(f.dir, { recursive: true });
  const patched = spawnSync(process.execPath, [UI, 'patch', '--root', f.root], { env: envOf(f.home), input: '{"agent":{"status":"working","handled":1}}', encoding: 'utf8' });
  assert.equal(patched.status, 0, patched.stderr);
  appendEvent(f.dir, { actions: [{ type: 'discuss', item: 'P-006', text: 'one' }] });
  appendEvent(f.dir, { actions: [{ type: 'discuss', item: 'P-006', text: 'two' }] });
  appendEvent(f.dir, { actions: [{ type: 'discuss', item: 'P-006', text: 'three' }], offline: true });

  const r = cli('resume');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n').map((l) => JSON.parse(l).seq), [2]);
  const agent = JSON.parse(fs.readFileSync(path.join(f.dir, 'state.json'), 'utf8')).agent;
  assert.equal(agent.status, 'waiting');
  assert.equal(agent.handled, 1);
});

test('url --wait waits for a server that is starting, and gives up when none starts', async (t) => {
  const f = fixture(t);
  const none = spawnSync(process.execPath, [UI, 'url', '--wait', '1', '--root', f.root], { env: envOf(f.home), encoding: 'utf8' });
  assert.equal(none.status, 1);
  assert.match(none.stderr, /within 1 s/);

  const waiting = new Promise((resolve) => {
    const c = spawn(process.execPath, [UI, 'url', '--wait', '10', '--root', f.root], { env: envOf(f.home) });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.on('exit', (code) => resolve({ code, out }));
  });
  await new Promise((r) => setTimeout(r, 500));
  const s = await serve(t, f, { piped: false });
  const got = await waiting;
  assert.equal(got.code, 0);
  assert.equal(got.out.trim(), s.url);
});

test('watch streams every event past the seq, beats, and exits when the server stops', async (t) => {
  const f = fixture(t);
  const refused = spawnSync(process.execPath, [UI, 'watch', '--root', f.root], { env: envOf(f.home), encoding: 'utf8' });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /no page server is running/);

  const s = await serve(t, f, { piped: false });
  appendEvent(f.dir, { actions: [{ type: 'discuss', item: 'P-006', text: 'old' }] });
  const c = spawn(process.execPath, [UI, 'watch', '--after', '1', '--root', f.root], { env: envOf(f.home), stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { try { c.kill(); } catch { /* gone */ } });
  const lines = [];
  let buf = '';
  const waiters = [];
  c.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      lines.push(JSON.parse(buf.slice(0, i)));
      buf = buf.slice(i + 1);
      for (const w of waiters.splice(0)) w();
    }
  });
  const until = async (pred) => {
    const deadline = Date.now() + 8000;
    while (!pred()) {
      if (Date.now() > deadline) throw new Error(`timed out; got ${JSON.stringify(lines)}`);
      await new Promise((r) => { waiters.push(r); setTimeout(r, 200); });
    }
  };
  await until(() => lines.length >= 1);
  assert.equal(lines[0].type, 'watching');
  assert.equal(lines[0].after, 1);
  assert.equal(lines[0].url, s.url);

  // A send while only the watch listens is live (its heartbeat), so it reaches the watch.
  await until(() => fs.existsSync(path.join(f.dir, 'listener.json')));
  const r = await call(s, '/send', { method: 'POST', body: { actions: [{ type: 'discuss', item: 'P-006', text: 'new' }] } });
  assert.equal(r.status, 200);
  appendEvent(f.dir, { actions: [{ type: 'discuss', item: 'P-006', text: 'nobody' }], offline: true });
  appendEvent(f.dir, { type: 'term-agreed', term: 'Draft' });
  await until(() => lines.length >= 3);
  assert.deepEqual(lines.slice(1).map((l) => [l.seq, l.type]), [[2, 'send'], [4, 'term-agreed']]);
  assert.equal(lines[1].actions[0].text, 'new');

  const exited = new Promise((resolve) => c.on('exit', resolve));
  s.child.kill();
  assert.equal(await exited, 1);
  assert.equal(lines.at(-1).type, 'server-stopped');
});

test('one requirement can be approved, and the approved ones made official alone', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  assert.equal((await page(s, '/name', { name: 'Ana' })).status, 200);
  assert.equal((await page(s, '/approve', { area: 'publish', ids: [] })).status, 400);
  assert.equal((await page(s, '/approve', { area: 'publish', ids: 'P-006' })).status, 400);

  const one = await page(s, '/approve', { area: 'publish', ids: ['P-006'] });
  assert.equal(one.status, 200, one.text);
  assert.deepEqual(one.json.approved, ['P-006']);
  assert.deepEqual((await s.nextLine((ev) => ev.type === 'approved')).approved, ['P-006']);
  assert.doesNotMatch(fs.readFileSync(path.join(f.root, 'spec', 'proposals', 'P-007.md'), 'utf8'), /^approver: \S/m);

  const r = await page(s, '/official', { area: 'publish', approvedOnly: true });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.made.map((m) => m.proposal), ['P-006']);
  // P-007 stays a proposal, still not approved.
  const p7 = fs.readFileSync(path.join(f.root, 'spec', 'proposals', 'P-007.md'), 'utf8');
  assert.doesNotMatch(p7, /^approver: \S/m);

  // An open question holds the approved ones up too.
  put(f.root, 'proposals', requirement('P-008', 'other', { approver: 'Ana' }));
  const held = await page(s, '/official', { area: 'other', approvedOnly: true });
  assert.equal(held.status, 400);
  assert.match(held.json.error, /Answer "Question Q-001" first/);
});

test('commit and push: the page counts the spec changes and hands the request to Claude', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  const branch = git(f.root, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  assert.deepEqual((await call(s, '/model')).json.changes, { files: 0, ahead: null, branch });
  assert.equal((await call(s, '/publish', { method: 'POST', body: {} })).status, 403); // the page's own
  const none = await page(s, '/publish', {});
  assert.equal(none.status, 400);
  assert.equal(none.json.error, 'There is nothing to commit or push.');

  fs.writeFileSync(path.join(f.root, 'README.md'), 'not the spec\n'); // outside spec/: not counted
  put(f.root, 'proposals', requirement('P-008', 'publish', { title: 'Schedule a page' }));
  put(f.root, 'proposals', requirement('P-006', 'publish', { title: 'Publish a page now' }));
  const r = await page(s, '/publish', {});
  assert.equal(r.status, 200);
  const line = await s.nextLine((ev) => ev.type === 'publish');
  assert.equal(line.seq, r.json.seq);
  assert.equal(line.files, 2);
  assert.equal(line.ahead, null);
  assert.equal(line.branch, branch);
  assert.equal(line.by, 'Test User');
  const m = (await call(s, '/model')).json;
  assert.equal(m.changes.files, 2);
  assert.equal(m.pending, 1); // the page shows Claude is on it
});

test('commit and push counts commits not pushed yet, and needs Claude', async (t) => {
  const f = fixture(t);
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'living-spec-remote-'));
  t.after(() => rm(remote));
  git(remote, 'init', '-q', '--bare');
  git(f.root, 'remote', 'add', 'origin', remote);
  git(f.root, 'push', '-q', '-u', 'origin', 'HEAD');
  put(f.root, 'proposals', requirement('P-008', 'publish', { title: 'Schedule a page' }));
  git(f.root, 'add', '-A');
  git(f.root, 'commit', '-q', '-m', 'more');

  const s = await serve(t, f, { piped: false });
  const ch = (await call(s, '/model')).json.changes;
  assert.equal(ch.files, 0);
  assert.equal(ch.ahead, 1);
  const r = await page(s, '/publish', {});
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'Claude is not here');
  assert.deepEqual(readEvents(f.dir), []);
});

test('model carries the update checks', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  const u = (await page(s, '/check', {})).json.updates;
  assert.equal(u.spec.behind, 0);
  assert.equal(u.spec.error, null); // no upstream: nothing to report
  assert.match(u.plugin.error, /couldn't check/i); // no registry in the temp home
  assert.ok(u.spec.checkedAt);
  const m = (await call(s, '/model')).json;
  assert.deepEqual(Object.keys(m.updates).sort(), ['checking', 'plugin', 'spec']);
});

// The fixture pushed to a bare remote, and a second clone that pushes a spec proposal to it.
function behindByOne(t, f) {
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'living-spec-remote-'));
  const otherParent = fs.mkdtempSync(path.join(os.tmpdir(), 'living-spec-other-'));
  t.after(() => { rm(remote); rm(otherParent); });
  git(remote, 'init', '-q', '--bare');
  git(f.root, 'remote', 'add', 'origin', remote);
  git(f.root, 'push', '-q', '-u', 'origin', 'HEAD');
  const other = path.join(otherParent, 'clone');
  git(otherParent, 'clone', '-q', remote, other);
  git(other, 'config', 'user.name', 'Other');
  git(other, 'config', 'user.email', 'other@example.com');
  git(other, 'config', 'commit.gpgsign', 'false');
  put(other, 'proposals', requirement('P-009', 'publish', { title: 'Archive a page' }));
  git(other, 'add', '-A');
  git(other, 'commit', '-q', '-m', 'spec: archive');
  git(other, 'push', '-q');
}

// Polls /model every 25 ms until fn(model) is truthy; resolves with that model.
async function until(s, fn, ms = 5000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const m = (await call(s, '/model')).json;
    if (fn(m)) return m;
    if (Date.now() > deadline) throw new Error(`/model never matched; pull is ${JSON.stringify(m.pull)}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
const PULLING = 'Getting the latest. Try again in a moment.';
const porcelain = (root) => git(root, 'status', '--porcelain', '-uall');
// Temp repos check out with CRLF on Windows.
const readText = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

test('get latest runs without Claude and reports its steps', async (t) => {
  const f = fixture(t); behindByOne(t, f);
  const s = await serve(t, f, { piped: false });
  const idle = (await call(s, '/model')).json.pull;
  assert.equal(idle.running, false);
  assert.deepEqual(idle.steps, []);
  assert.equal(idle.result, null);
  await page(s, '/check', {});
  const r = await page(s, '/pull', {});
  assert.equal(r.status, 202);
  assert.deepEqual(r.json, { ok: true });
  const m = await until(s, (x) => x.pull.result);
  assert.equal(m.pull.result, 'done'); assert.equal(m.pull.running, false); assert.equal(m.pull.got, 1);
  assert.deepEqual(m.pull.steps.map((x) => [x.key, x.state]),
    [['check', 'done'], ['aside', 'skipped'], ['bring', 'done'], ['back', 'skipped']]);
  assert.equal(m.pull.gotSpec, 1);
  assert.equal(m.pull.branch, git(f.root, 'rev-parse', '--abbrev-ref', 'HEAD').trim());
  assert.ok(m.pull.startedAt && m.pull.finishedAt);
  assert.equal(m.updates.spec.behindAll, 0);
  assert.ok(fs.existsSync(path.join(f.root, 'spec', 'proposals', 'P-009.md')));
  assert.deepEqual(readEvents(f.dir), []);
});

test('a listening Claude is told afterwards', async (t) => {
  const f = fixture(t); behindByOne(t, f);
  const branch = git(f.root, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  const s = await serve(t, f);
  await page(s, '/check', {});
  assert.equal((await page(s, '/pull', {})).status, 202);
  const line = await s.nextLine((ev) => ev.type === 'pulled');
  assert.equal(line.got, 1);
  assert.equal(line.gotSpec, 1);
  assert.equal(line.branch, branch);
  assert.equal(line.by, 'Test User');
  assert.equal((await until(s, (x) => x.pull.result)).pull.result, 'done');
  assert.ok(!s.lines.some((ev) => ev.type === 'pull'));
});

test('get latest needs something new to get', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  const nothing = await page(s, '/pull', {});
  assert.equal(nothing.status, 400);
  assert.equal(nothing.json.error, 'There is nothing new to get.');
  assert.equal((await call(s, '/model')).json.pull.result, null);
});

test('get latest waits for Claude to finish what it has', async (t) => {
  const f = fixture(t); behindByOne(t, f);
  const s = await serve(t, f);
  await page(s, '/check', {});
  appendEvent(f.dir, { type: 'send', actions: [{ type: 'discuss', item: 'P-006', text: 'Why?' }] });
  const r = await page(s, '/pull', {});
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'Claude is working on something. Get the latest when it is done.');
  assert.equal((await call(s, '/model')).json.pull.running, false);
  assert.equal(git(f.root, 'rev-list', '--count', 'HEAD..@{u}').trim(), '1');
});

test('a clash without Claude ends as a failure and changes nothing', async (t) => {
  const f = fixture(t); behindByOne(t, f);
  // the shared copy adds P-009; here an unsaved P-009 of its own is in the way
  fs.writeFileSync(path.join(f.root, 'spec', 'proposals', 'P-009.md'), 'mine\n');
  const before = porcelain(f.root);
  const head = git(f.root, 'rev-parse', 'HEAD').trim();
  const s = await serve(t, f, { piped: false });
  await page(s, '/check', {});
  assert.equal((await page(s, '/pull', {})).status, 202);
  const m = await until(s, (x) => x.pull.result);
  assert.equal(m.pull.result, 'conflict');
  assert.equal(m.pull.kind, 'unsaved');
  assert.deepEqual(m.pull.files, ['spec/proposals/P-009.md']);
  assert.equal(m.pull.running, false);
  assert.equal(porcelain(f.root), before);
  assert.equal(git(f.root, 'rev-parse', 'HEAD').trim(), head);
  assert.equal(readText(path.join(f.root, 'spec', 'proposals', 'P-009.md')), 'mine\n');
  assert.deepEqual(readEvents(f.dir), []);
});

// What Claude runs to report: `ui.js patch` with the patch on stdin.
function patchState(f, obj) {
  const r = spawnSync(process.execPath, [UI, 'patch', '--root', f.root], { env: envOf(f.home), input: JSON.stringify(obj), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}

test('a clash with Claude listening ends as a clash too, and is not sent to Claude', async (t) => {
  const f = fixture(t); behindByOne(t, f);
  fs.writeFileSync(path.join(f.root, 'spec', 'proposals', 'P-009.md'), 'mine\n');
  const s = await serve(t, f);
  await page(s, '/check', {});
  assert.equal((await page(s, '/pull', {})).status, 202);
  const m = (await until(s, (x) => x.pull.result, 30000)).pull;
  assert.equal(m.result, 'conflict');
  assert.equal(m.running, false);
  assert.equal(m.kind, 'unsaved');
  assert.deepEqual(m.files, ['spec/proposals/P-009.md']);
  assert.deepEqual(m.steps.map((x) => x.key), ['check', 'aside', 'bring', 'back']);
  assert.ok(!s.lines.some((x) => x.type === 'pull-conflict' || x.type === 'pulled'));
  assert.deepEqual(readEvents(f.dir), []);
  assert.equal(readText(path.join(f.root, 'spec', 'proposals', 'P-009.md')), 'mine\n');
  assert.equal((await page(s, '/answer', { q: 'Q-001', option: 'A' })).status, 200);
});

test('two clicks at once start one run', async (t) => {
  const f = fixture(t); behindByOne(t, f);
  const s = await serve(t, f, { piped: false });
  await page(s, '/check', {});
  const both = await Promise.all([page(s, '/pull', {}), page(s, '/pull', {})]);
  assert.deepEqual(both.map((r) => r.status).sort(), [202, 409]);
  assert.equal(both.find((r) => r.status === 409).json.error, PULLING);
  const m = await until(s, (x) => x.pull.result);
  assert.equal(m.pull.result, 'done');
  assert.equal(m.pull.got, 1);
  assert.equal(git(f.root, 'rev-list', '--count', '@{u}..HEAD').trim(), '0');
});

test('a leftover from a run that died is shown and blocks', async (t) => {
  const f = fixture(t); behindByOne(t, f);
  const name = 'living-spec: get latest 2026-01-01T00:00:00.000Z';
  fs.writeFileSync(path.join(f.root, 'notes.txt'), 'mine\n');
  git(f.root, 'stash', 'push', '-u', '-m', name);
  const stuck = `Your changes are saved in git under '${name}'. The developer needs to look at it.`;
  const s = await serve(t, f, { piped: false });
  const first = (await call(s, '/model')).json.pull;
  assert.equal(first.result, 'stuck');
  assert.equal(first.running, false);
  assert.equal(first.message, stuck);
  assert.equal(first.startedAt, null);
  await page(s, '/check', {});
  const r = await page(s, '/pull', {});
  assert.equal(r.status, 409);
  assert.equal(r.json.error, stuck);

  git(f.root, 'stash', 'pop');
  assert.equal((await page(s, '/pull', {})).status, 202);
  const m = await until(s, (x) => x.pull.result && x.pull.result !== 'stuck');
  assert.equal(m.pull.result, 'done');
  assert.equal(readText(path.join(f.root, 'notes.txt')), 'mine\n');
});

test('something left half-done is shown from the start and blocks, until it is gone', async (t) => {
  const f = fixture(t); behindByOne(t, f);
  const marker = path.join(f.root, '.git', 'MERGE_HEAD');
  fs.writeFileSync(marker, `${git(f.root, 'rev-parse', 'HEAD').trim()}\n`);
  const half = 'Something is already half-done in this project. The developer needs to look at it.';
  const s = await serve(t, f, { piped: false });
  const first = (await call(s, '/model')).json.pull;
  assert.equal(first.result, 'stuck');
  assert.equal(first.running, false);
  assert.equal(first.message, half);
  assert.equal(first.startedAt, null);
  await page(s, '/check', {});
  const r = await page(s, '/pull', {});
  assert.deepEqual([r.status, r.json.error], [409, half]);
  assert.equal((await call(s, '/model')).json.pull.result, 'stuck');

  fs.unlinkSync(marker);
  assert.equal((await page(s, '/pull', {})).status, 202);
  const m = await until(s, (x) => x.pull.result && x.pull.result !== 'stuck', 30000);
  assert.equal(m.pull.result, 'done');
});

test('nothing can be changed while getting the latest', async (t) => {
  const f = fixture(t); behindByOne(t, f);
  fs.mkdirSync(f.dir, { recursive: true });
  fs.writeFileSync(path.join(f.dir, 'state.json'), JSON.stringify({ terms: [{ term: 'Page', def: 'What a visitor reads.' }] }));
  const s = await serve(t, f);
  assert.equal((await page(s, '/name', { name: 'Ana' })).status, 200);
  await page(s, '/check', {});
  // Every ref git moves from here on takes a second, so the run stays open while the routes are tried.
  const hook = path.join(f.root, '.git', 'hooks', 'reference-transaction');
  fs.writeFileSync(hook, '#!/bin/sh\n[ "$1" = committed ] && sleep 1\nexit 0\n', { mode: 0o755 });
  assert.equal((await page(s, '/pull', {})).status, 202);
  const during = (await call(s, '/model')).json;
  assert.equal(during.pull.running, true);
  assert.deepEqual(during.pull.steps.map((x) => x.key), ['check', 'aside', 'bring', 'back']);
  assert.ok(during.spec);

  const tries = [
    await call(s, '/send', { method: 'POST', body: { actions: [{ type: 'discuss', item: 'Q-001', text: 'During' }] } }),
    await page(s, '/answer', { q: 'Q-001', option: 'A' }),
    await page(s, '/approve', { area: 'publish' }),
    await page(s, '/official', { area: 'publish' }),
    await page(s, '/term', { term: 'Page' }),
    await page(s, '/name', { name: 'Bo' }),
    await page(s, '/publish', {}),
    await page(s, '/update', {}),
  ];
  const stillRunning = (await call(s, '/model')).json.pull.running;
  assert.ok(stillRunning, 'the run ended before the routes were tried; slow it down further');
  for (const r of tries) assert.deepEqual([r.status, r.json.error], [409, PULLING]);

  const m = await until(s, (x) => x.pull.result, 30000);
  assert.equal(m.pull.result, 'done');
  assert.equal(m.name, 'Ana');
  assert.equal(readEvents(f.dir).filter((e) => e.type !== 'pulled').length, 0);
  assert.equal((await page(s, '/answer', { q: 'Q-001', option: 'A' })).status, 200);
});

test('a send whose body is still arriving when the run starts is not handed to Claude', async (t) => {
  const f = fixture(t); behindByOne(t, f);
  const s = await serve(t, f);
  await page(s, '/check', {});
  const hook = path.join(f.root, '.git', 'hooks', 'reference-transaction');
  fs.writeFileSync(hook, '#!/bin/sh\n[ "$1" = committed ] && sleep 1\nexit 0\n', { mode: 0o755 });
  // The send gets past the start of its route, then waits for the rest of its body.
  const body = JSON.stringify({ actions: [{ type: 'discuss', item: 'Q-001', text: 'Meanwhile' }] });
  let finish;
  const answered = new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: s.port, method: 'POST', path: `/send?t=${s.token}`,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text) }));
    });
    req.on('error', reject);
    req.write(body.slice(0, 10));
    finish = () => req.end(body.slice(10));
  });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await page(s, '/pull', {})).status, 202);
  finish();
  const r = await answered;
  assert.deepEqual([r.status, r.json.error], [409, PULLING]);
  assert.equal((await call(s, '/model')).json.pull.running, true);
  assert.equal((await until(s, (x) => x.pull.result, 30000)).pull.result, 'done');
  assert.deepEqual(readEvents(f.dir).map((e) => e.type), ['pulled']);
});

test("get latest and check now are the page's own", async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  assert.equal((await call(s, '/pull', { method: 'POST', body: {} })).status, 403);
  assert.equal((await call(s, '/check', { method: 'POST', body: {} })).status, 403);
});

test('get latest is offered when only work outside the spec is new', async (t) => {
  const f = fixture(t);
  behindByOne(t, f);
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'living-spec-other2-'));
  t.after(() => rm(other));
  // a developer's code commit on top of the spec one, so a push from here would be refused either way
  const remote = git(f.root, 'remote', 'get-url', 'origin').trim();
  git(other, 'clone', '-q', remote, 'c');
  const c = path.join(other, 'c');
  fs.writeFileSync(path.join(c, 'app.js'), 'code\n');
  git(c, 'add', '-A');
  git(c, '-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', 'commit', '-q', '-m', 'code');
  git(c, 'push', '-q');
  git(f.root, 'pull', '-q', '--ff-only');
  git(f.root, 'reset', '-q', '--hard', 'HEAD~1'); // the spec change is here, the code commit is not
  const s = await serve(t, f);
  const u = (await page(s, '/check', {})).json.updates;
  assert.equal(u.spec.behind, 0);
  assert.equal(u.spec.behindAll, 1);
  const r = await page(s, '/pull', {});
  assert.equal(r.status, 202);
  const m = await until(s, (x) => x.pull.result);
  assert.equal(m.pull.result, 'done');
  assert.equal(m.pull.got, 1);
  assert.equal(m.pull.gotSpec, 0);
  assert.ok(fs.existsSync(path.join(f.root, 'app.js')));
});

test('what is new is counted again after a pull, without waiting for the next check', async (t) => {
  const f = fixture(t);
  behindByOne(t, f);
  const s = await serve(t, f);
  assert.equal((await page(s, '/check', {})).json.updates.spec.behind, 1);
  git(f.root, 'pull', '-q', '--ff-only'); // what Claude does on "Get latest"
  const deadline = Date.now() + 8000;
  let u;
  for (;;) {
    u = (await call(s, '/model')).json.updates.spec;
    if (u.behindAll === 0 || Date.now() > deadline) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.equal(u.behind, 0);
  assert.equal(u.behindAll, 0);
});

// ---- Update now ----

const { fakeRegistry, PLUGIN } = require('./helpers');
const PLUGIN_VERSION = JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).version;

// The registry says this computer has the latest living-spec (this plugin's own folder) and the
// project's tools are older: "Update now" has only init to run, so no Claude Code is needed.
function toolsBehind(t, f) {
  fakeRegistry(t, f.root, [{ scope: 'user', version: '0.7.1', installPath: PLUGIN }], { configDir: f.home });
}

test("update now is the page's own", async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  assert.equal((await call(s, '/update', { method: 'POST', body: {} })).status, 403);
});

test('update now waits until Claude has handled what was sent', async (t) => {
  const f = fixture(t);
  toolsBehind(t, f);
  const s = await serve(t, f);
  await call(s, '/send', { method: 'POST', body: { actions: [{ type: 'discuss', item: 'P-006', text: 'Why?' }] } });
  const r = await page(s, '/update', {});
  assert.equal(r.status, 409);
  assert.match(r.json.error, /Claude is working/);
});

test('update now with nothing to find fails in plain words', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  const r = await page(s, '/update', {});
  assert.equal(r.status, 409);
  assert.match(r.json.error, /not installed/);
});

test('update now under a Monitor updates the tools and tells Claude the server stopped', async (t) => {
  const f = fixture(t);
  toolsBehind(t, f);
  const s = await serve(t, f);
  s.child.removeAllListeners('exit');
  const r = await page(s, '/update', {});
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.result, 'done');
  assert.equal(r.json.restart, true);
  assert.equal(r.json.updates.plugin.tooling, PLUGIN_VERSION);
  // Between the answer and the server going away, nothing new can be started.
  const pull = await page(s, '/pull', {});
  assert.deepEqual([pull.status, pull.json.error], [409, 'An update is running. Get the latest when it is done.']);
  const again = await page(s, '/update', {});
  assert.deepEqual([again.status, again.json.error], [409, 'An update is already running.']);
  const line = await s.nextLine((ev) => ev.type === 'server-stopped');
  assert.equal(line.reason, 'updated');
  assert.equal(fs.readFileSync(path.join(f.root, 'spec', 'tools', 'VERSION'), 'utf8').trim(), PLUGIN_VERSION);
});

test('update now on a server of its own starts the new one on the same port, with the same token', async (t) => {
  const f = fixture(t);
  toolsBehind(t, f);
  const s = await serve(t, f, { piped: false });
  s.child.removeAllListeners('exit');
  const info = () => { try { return JSON.parse(fs.readFileSync(path.join(f.dir, 'server.json'), 'utf8')); } catch { return {}; } };
  assert.equal((await call(s, '/model')).json.version, '0.6.3');
  const r = await page(s, '/update', {});
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.restart, true);
  const started = Date.now();
  let model = null;
  while (Date.now() - started < 15000) {
    if (info().pid && info().pid !== s.child.pid) {
      try { model = (await call(s, '/model')).json; if (model && model.version) break; } catch { /* not up yet */ }
    }
    await new Promise((res) => setTimeout(res, 100));
  }
  assert.equal(model && model.version, PLUGIN_VERSION);
  assert.equal(info().port, s.port);
});

test('patch reads what PowerShell writes: a byte-order mark, UTF-16', (t) => {
  const f = fixture(t);
  const patch = (args, input) => spawnSync(process.execPath, [UI, 'patch', '--root', f.root, ...args], { env: envOf(f.home), input, encoding: 'utf8', windowsHide: true });
  const note = () => JSON.parse(fs.readFileSync(path.join(f.dir, 'state.json'), 'utf8')).note;
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  const body = (text) => Buffer.from(JSON.stringify({ note: text }), 'utf8');
  let r = patch([], Buffer.concat([bom, body('piped é')]));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(note(), 'piped é');
  const file = path.join(f.home, 'patch.json');
  fs.writeFileSync(file, Buffer.concat([bom, body('file ș')]));
  r = patch(['--file', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(note(), 'file ș');
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{"note":"wide ț"}', 'utf16le')]));
  r = patch(['--file', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(note(), 'wide ț');
  r = patch([], bom);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /empty patch/);
});

const ROUND = { round: { questions: [{ title: 'Keep the old page?', rec: { option: 'A' }, options: [{ k: 'A', text: 'Yes, as it is' }, { k: 'B', text: 'No' }] }] } };

test('resume prints the questions an earlier session left open', async (t) => {
  const f = fixture(t);
  fs.mkdirSync(f.dir, { recursive: true });
  const resume = () => spawnSync(process.execPath, [UI, 'resume', '--root', f.root], { env: envOf(f.home), encoding: 'utf8', windowsHide: true })
    .stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(resume(), []);
  patchState(f, ROUND);
  // The server is started and stopped in between: the round lives in the session folder.
  const s = await serve(t, f);
  assert.equal((await call(s, '/model')).json.state.round.questions[0].id, 'R1-1');
  s.child.removeAllListeners('exit');
  s.child.kill();
  const [line] = resume();
  assert.equal(line.type, 'round');
  assert.equal(line.n, 1);
  assert.deepEqual(line.questions.map((x) => [x.id, x.title]), [['R1-1', 'Keep the old page?']]);
  assert.equal('askedSeq' in line.questions[0], false);
  appendEvent(f.dir, { type: 'send', actions: [{ type: 'round-answer', q: 'R1-1', option: 'A' }] });
  assert.deepEqual(resume().map((l) => l.type), ['send']);
});

test('an answer to the live round reaches Claude with its question; an outdated one is refused', async (t) => {
  const f = fixture(t);
  fs.mkdirSync(f.dir, { recursive: true });
  const r = spawnSync(process.execPath, [UI, 'patch', '--root', f.root], { env: envOf(f.home), input: JSON.stringify(ROUND), encoding: 'utf8', windowsHide: true });
  assert.deepEqual(JSON.parse(r.stdout).round, { n: 1, ids: ['R1-1'] });
  const s = await serve(t, f);
  const answer = (a) => call(s, '/send', { method: 'POST', body: { actions: [{ type: 'round-answer', ...a }] } });
  const old = await answer({ q: 'R0-1', option: 'A' });
  assert.equal(old.status, 409);
  assert.match(old.json.error, /have changed/);
  assert.equal((await answer({ q: 'R1-1', option: 'A', seen: 'Something else' })).status, 409);
  assert.deepEqual(readEvents(f.dir), []);
  assert.equal((await answer({ q: 'R1-1', option: 'A', seen: 'Yes, as it is' })).status, 200);
  const ev = await s.nextLine((e) => e.type === 'send');
  assert.deepEqual(ev.actions, [{ type: 'round-answer', q: 'R1-1', n: 1, question: 'Keep the old page?', option: 'A', choice: 'Yes, as it is' }]);
});

test('an answered question reaches Claude with its title and option', async (t) => {
  const f = fixture(t);
  const s = await serve(t, f);
  assert.equal((await page(s, '/answer', { q: 'Q-001', option: 'B' })).status, 200);
  const ev = await s.nextLine((e) => e.type === 'answered');
  assert.equal(ev.question, 'Question Q-001');
  assert.equal(ev.choice, 'Keep newest');
});

// A page server with a saved name and these questions in Claude's live round.
async function withRound(t, ...questions) {
  const f = fixture(t);
  fs.mkdirSync(f.dir, { recursive: true });
  patchState(f, { round: { questions: questions.map((q) => ({ rec: {}, ...q })) } });
  const s = await serve(t, f);
  assert.equal((await page(s, '/name', { name: 'Ana' })).status, 200);
  const approver = (id) => (/^approver: *(.*)$/m.exec(fs.readFileSync(path.join(f.root, 'spec', 'proposals', `${id}.md`), 'utf8')) || [])[1] || '';
  return { f, s, approver };
}

test('approving over an open question needs a yes that names it', async (t) => {
  const { f, s, approver } = await withRound(t, { title: 'Who may unpublish?', about: ['P-007'] });
  const held = await page(s, '/approve', { area: 'publish' });
  assert.equal(held.status, 409);
  assert.equal(held.json.needsConfirm, true);
  assert.deepEqual(held.json.questions, [{ id: 'R1-1', title: 'Who may unpublish?' }]);
  assert.equal(approver('P-006'), '', 'nothing was written');
  assert.equal((await page(s, '/approve', { area: 'publish', ids: ['P-006'] })).status, 200, 'the question is not about this one');
  assert.equal((await page(s, '/approve', { area: 'publish', ids: ['P-007'], anyway: [] })).status, 409);
  patchState(f, { round: { questions: [{ id: 'R1-1', title: 'Who may unpublish?', about: ['P-007'], rec: {} }, { title: 'And when?', rec: {} }] } });
  assert.equal((await page(s, '/approve', { area: 'publish', ids: ['P-007'], anyway: ['R1-1'] })).status, 409, 'a question that came since');
  assert.equal((await page(s, '/approve', { area: 'publish', ids: ['P-007'], anyway: ['R1-1', 'R2-1'] })).status, 200);
  assert.equal(approver('P-007'), 'Ana');
  const ev = await s.nextLine((e) => e.type === 'approved' && e.approved[0] === 'P-007');
  assert.deepEqual(ev.overOpen, ['R1-1', 'R2-1']);
  assert.equal('overOpen' in await s.nextLine((e) => e.type === 'approved' && e.approved[0] === 'P-006'), false);
});

test('a question without "about" holds everything; an answered one, and one about another area, nothing', async (t) => {
  const { f, s } = await withRound(t, { title: 'General?' }, { title: 'Elsewhere?', about: ['area:other'] });
  assert.deepEqual((await page(s, '/approve', { area: 'publish' })).json.questions.map((q) => q.id), ['R1-1']);
  appendEvent(f.dir, { type: 'send', actions: [{ type: 'round-answer', q: 'R1-1', option: 'A' }] });
  assert.equal((await page(s, '/approve', { area: 'publish' })).status, 200);
});

test('making official over an open question needs a yes, and changes nothing before it', async (t) => {
  const { f, s, approver } = await withRound(t, { title: 'Sure?', about: ['area:publish'] });
  const held = await page(s, '/official', { area: 'publish' });
  assert.equal(held.status, 409);
  assert.equal(held.json.needsConfirm, true);
  assert.equal(approver('P-006'), '');
  assert.equal((await call(s, '/model')).json.busy, false);
  const r = await page(s, '/official', { area: 'publish', anyway: ['R1-1'] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.made.length, 2);
  assert.deepEqual((await s.nextLine((e) => e.type === 'official')).overOpen, ['R1-1']);
  assert.ok(fs.existsSync(path.join(f.root, 'spec', 'records', 'REQ-002.md')));
});

test('a question about the record a proposal amends holds that proposal', async (t) => {
  const { f, s } = await withRound(t, { title: 'Still so?', about: ['REQ-009'] });
  put(f.root, 'proposals', requirement('P-008', 'publish', { amends: 'REQ-009' }));
  assert.equal((await page(s, '/approve', { area: 'publish', ids: ['P-006'] })).status, 200);
  assert.equal((await page(s, '/approve', { area: 'publish', ids: ['P-008'] })).status, 409);
});

test('a new meaning of a known word is offered, and agreed as shown', async (t) => {
  const f = fixture(t);
  fs.mkdirSync(f.dir, { recursive: true });
  const glossary = path.join(f.root, 'spec', 'GLOSSARY.md');
  fs.writeFileSync(glossary, '# Glossary\n\n**Page**: what people read.\n');
  patchState(f, { terms: [{ term: 'Page', def: 'What a visitor reads.', avoid: ['post'] }] });
  const s = await serve(t, f);
  assert.deepEqual((await call(s, '/model')).json.terms, [{ term: 'Page', def: 'What a visitor reads.', avoid: ['post'], state: 'changed', current: { def: 'what people read.', avoid: [] } }]);
  assert.equal((await page(s, '/term', { term: 'Page', def: 'Something else.' })).status, 409);
  assert.equal((await page(s, '/term', { term: 'Page', def: 'What a visitor reads.' })).status, 200);
  assert.equal(fs.readFileSync(glossary, 'utf8'), '# Glossary\n\n**Page**: What a visitor reads. _Not:_ post.\n');
  assert.deepEqual((await call(s, '/model')).json.terms, []);
});

test('a word the glossary overtook is not offered, and resume tells Claude', async (t) => {
  const f = fixture(t);
  fs.mkdirSync(f.dir, { recursive: true });
  const glossary = path.join(f.root, 'spec', 'GLOSSARY.md');
  fs.writeFileSync(glossary, '**Page**: what people read.\n');
  patchState(f, { terms: [{ term: 'Page', def: 'What a visitor reads.' }] });
  fs.writeFileSync(glossary, '**Page**: what staff read.\n');
  const s = await serve(t, f);
  assert.deepEqual((await call(s, '/model')).json.terms, []);
  assert.equal((await page(s, '/term', { term: 'Page' })).status, 409);
  const r = spawnSync(process.execPath, [UI, 'resume', '--root', f.root], { env: envOf(f.home), encoding: 'utf8', windowsHide: true });
  assert.deepEqual(JSON.parse(r.stdout), { type: 'outdated-terms', terms: [{ term: 'Page', def: 'What a visitor reads.', current: { def: 'what staff read.', avoid: [] } }] });
});

test('make official takes the ticked words along, as they were shown', async (t) => {
  const f = fixture(t);
  fs.mkdirSync(f.dir, { recursive: true });
  patchState(f, { terms: [{ term: 'Page', def: 'What a visitor reads.' }, { term: 'Post', def: 'A letter.' }] });
  const s = await serve(t, f);
  assert.equal((await page(s, '/name', { name: 'Ana' })).status, 200);
  const stale = await page(s, '/official', { area: 'publish', terms: [{ term: 'Page', def: 'Old words.' }] });
  assert.equal(stale.status, 409);
  assert.match(stale.json.error, /has changed/);
  const r = await page(s, '/official', { area: 'publish', terms: [{ term: 'Page', def: 'What a visitor reads.' }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.terms, ['Page']);
  assert.equal((await s.nextLine((e) => e.type === 'term-agreed')).term, 'Page');
  assert.match(git(f.root, 'show', 'HEAD', '--', 'spec/GLOSSARY.md'), /\+\*\*Page\*\*: What a visitor reads\./);
  assert.deepEqual((await call(s, '/model')).json.terms.map((x) => x.term), ['Post']);
});
