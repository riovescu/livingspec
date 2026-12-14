'use strict';
// The page's own script (spec/tools/ui.html), run against a stand-in browser with a clock the test moves.
// The model it polls is a real one, taken from the page server after a real send.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const { makeRepo, writeSpec, question, requirement, git } = require('./helpers');

const TOOLS = path.join(__dirname, '..', 'scaffold', 'spec', 'tools');
const UI = path.join(TOOLS, 'ui.js');
const SCRIPT = /<script>([\s\S]*?)<\/script>/.exec(fs.readFileSync(path.join(TOOLS, 'ui.html'), 'utf8'))[1];
const HOLD = 'nothing can be changed until Claude is done';
const MIN = 60 * 1000;
const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* best effort */ } };

// A page server on a small project; `url` carries the token, `headers` are what its API wants.
async function startServer(t) {
  const root = makeRepo();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'living-spec-home-'));
  for (const { dir, rec } of [
    { dir: 'questions', rec: question('Q-001', 'other') },
    { dir: 'proposals', rec: requirement('P-006', 'publish', { title: 'Publish a page' }) },
  ]) writeSpec(root, `spec/${dir}/${rec.meta.id}.md`, rec.meta, rec.body);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'fixtures');
  // stdout is a pipe the test reads: that is a listening Claude.
  const child = spawn(process.execPath, [UI, 'serve', '--root', root, '--port', '0'],
    { env: { ...process.env, LIVING_SPEC_HOME: home, CLAUDE_CONFIG_DIR: home }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { child.kill(); rm(root); rm(home); });
  const url = await new Promise((resolve, reject) => {
    let buf = '';
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('exit', (code) => reject(new Error(`serve exited ${code}: ${err}`)));
    child.stdout.on('data', (d) => {
      buf += d;
      for (const line of buf.split('\n')) {
        try { const ev = JSON.parse(line); if (ev.type === 'ready') resolve(new URL(ev.url)); } catch { /* not a whole line yet */ }
      }
    });
  });
  return { url, headers: { 'x-ls-token': url.searchParams.get('t'), 'content-type': 'application/json' } };
}

// The /model text of a project where a listening Claude has one send it has not handled yet.
async function modelWithUnhandledSend(t) {
  const { url, headers } = await startServer(t);
  const sent = await fetch(new URL('/send', url), { method: 'POST', headers, body: JSON.stringify({ actions: [{ type: 'discuss', item: 'P-006', text: 'Is this for staff only?' }] }) });
  assert.equal(sent.status, 200);
  const text = await (await fetch(new URL('/model', url), { headers })).text();
  const model = JSON.parse(text);
  assert.equal(model.listening, true);
  assert.equal(model.pending, 1);
  return text;
}

// The /model text of a quiet project (nothing sent) whose shared copy has 2 changes to get, with `pull` as the page server reports it.
async function modelWith(t, pull) {
  const { url, headers } = await startServer(t);
  const model = JSON.parse(await (await fetch(new URL('/model', url), { headers })).text());
  model.pull = pull;
  model.updates.spec.behindAll = 2;
  return JSON.stringify(model);
}

// A Get latest as /model.pull reports it while it runs; `steps` is [key, state, text] lines.
const running = (steps, over = {}) => ({
  running: true, startedAt: '2026-01-01T11:59:50Z', finishedAt: null, branch: 'main',
  steps: steps.map(([key, state, text]) => ({ key, state, text })),
  result: null, kind: null, message: null, files: [], got: 0, gotSpec: 0, ...over,
});
// ...and when it is over.
const finished = (result, over = {}) => running([['check', 'done', 'Checked the shared copy']], {
  running: false, finishedAt: '2026-01-01T11:59:55Z', result, ...over,
});

// Runs the page script. `page.model` is what the next poll gets; `page.advance(ms)` moves the clock, running what falls due.
async function openPage(modelText, hash = '') {
  let now = Date.parse('2026-01-01T12:00:00Z');
  let ids = 0;
  const timers = [];
  const flush = () => new Promise((r) => setImmediate(r));
  class Clock extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  const page = { model: modelText, respond: null, calls: [] };
  const handlers = {};
  const app = { innerHTML: '', addEventListener: (type, fn) => { handlers[type] = fn; }, querySelector: () => null, querySelectorAll: () => [] };
  const ctx = {
    Date: Clock,
    console,
    setTimeout: (fn, ms) => { timers.push({ id: ++ids, fn, at: now + (Number(ms) || 0) }); return ids; },
    clearTimeout: (id) => { const i = timers.findIndex((x) => x.id === id); if (i >= 0) timers.splice(i, 1); },
    fetch: async (url, opts = {}) => {
      if (opts.method && opts.method !== 'GET') {
        page.calls.push(opts.method + ' ' + url);
        if (page.respond) return page.respond(url, opts);
      }
      return { status: 200, ok: true, text: async () => page.model, json: async () => JSON.parse(page.model) };
    },
    document: {
      title: '', activeElement: null, head: { appendChild: (s) => { s.onload(); } },
      getElementById: (id) => (id === 'app' ? app : null),
      createElement: () => ({}),
    },
    location: { hash },
    history: { replaceState() {} },
    localStorage: { getItem: () => null, setItem() {} },
    addEventListener: (type, fn) => { handlers[type] = fn; },
  };
  ctx.window = ctx;
  vm.runInNewContext(SCRIPT, ctx);
  await flush();
  page.html = () => app.innerHTML;
  page.held = () => app.innerHTML.includes(HOLD);
  page.advance = async (ms) => {
    const end = now + ms;
    for (;;) {
      const next = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers.splice(timers.indexOf(next), 1);
      now = Math.max(now, next.at);
      next.fn();
      await flush();
    }
    now = end;
  };
  // Presses the button with this data-act, as the page's click handler sees it.
  page.click = async (act, data = {}) => {
    const el = { dataset: { act, ...data }, disabled: false, getAttribute: () => null };
    handlers.click({ target: { closest: (sel) => (sel === '[data-act]' ? el : null) }, preventDefault() {} });
    await flush();
  };
  // Types in the box with this data-act, or presses a key in it.
  page.type = async (act, value, e = {}) => {
    handlers.input({ target: { dataset: { act }, value }, ...e });
    await flush();
  };
  page.key = async (act, key) => {
    handlers.keydown({ target: { dataset: { act }, getAttribute: () => null }, key, preventDefault() {} });
    await flush();
  };
  page.goTo = async (hash) => { ctx.location.hash = hash; handlers.hashchange(); await flush(); };
  page.hash = () => ctx.location.hash;
  return page;
}

test('the read-only hold lets go after 10 minutes with no sign from Claude', async (t) => {
  const page = await openPage(await modelWithUnhandledSend(t));
  assert.ok(page.held(), 'the page is read-only while Claude has the send');
  await page.advance(9 * MIN);
  assert.ok(page.held(), 'still read-only after 9 minutes');
  await page.advance(MIN + 1000);
  assert.ok(!page.held(), 'let go after 10 minutes');
  // Claude still has the message: only the hold is over.
  assert.match(page.html(), /Claude has your message…/);
  await page.advance(5 * MIN);
  assert.ok(!page.held(), 'and it stays let go');
});

test('news from Claude starts the 10 minutes again', async (t) => {
  const text = await modelWithUnhandledSend(t);
  const page = await openPage(text);
  await page.advance(9 * MIN);
  const model = JSON.parse(text);
  model.state.note = 'Looking at your message.';
  page.model = JSON.stringify(model);
  await page.advance(2 * MIN);
  assert.ok(page.held(), 'still read-only 11 minutes in: the model changed at 9');
  await page.advance(7 * MIN);
  assert.ok(page.held(), 'still read-only 9 minutes after the news');
  await page.advance(MIN + 2000);
  assert.ok(!page.held(), 'let go 10 minutes after the news');
});

test('the hold ends as soon as Claude has handled the send', async (t) => {
  const text = await modelWithUnhandledSend(t);
  const page = await openPage(text);
  assert.ok(page.held());
  const model = JSON.parse(text);
  model.pending = 0;
  model.state.agent = { ...model.state.agent, handled: 1 };
  page.model = JSON.stringify(model);
  await page.advance(2000);
  assert.ok(!page.held());
  assert.match(page.html(), /Claude is listening/);
});

test('a newer living-spec is offered with an Update now button, not a message for the developer', async (t) => {
  const model = JSON.parse(await modelWithUnhandledSend(t));
  model.pending = 0;
  model.state.agent = { ...model.state.agent, handled: 1 };
  model.updates.plugin = { installed: '0.8.1', latest: '0.8.2', tooling: '0.8.1', error: null, checkedAt: '2026-01-01T12:00:00Z' };
  const page = await openPage(JSON.stringify(model));
  assert.match(page.html(), /A newer living-spec is out \(0\.8\.2; this computer has 0\.8\.1\)\./);
  assert.match(page.html(), /data-act="update-now"[^>]*>Update now</);
  assert.doesNotMatch(page.html(), /Ask your developer to update/);
});

// What the page prints for 2026-11-10 (ui.html fmtDate), in whatever locale this machine has: "Nov 10, 2026" in en-US.
const BUILT_TEXT = new Date(2026, 10, 10).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

async function readyToTryModel(t, preview) {
  const model = JSON.parse(await modelWithUnhandledSend(t));
  model.pending = 0;
  model.state.agent = { ...model.state.agent, handled: 1 };
  model.spec.preview = preview;
  const f = model.spec.features.find((x) => x.area === 'publish');
  const req = { title: 'Publish a page', statement: 'Staff can publish.', body: '## Statement\n\nStaff can publish.\n', ratified: '2026-11-01' };
  f.agreed.push({ ...req, id: 'REQ-001', built: '2026-11-10' }, { ...req, id: 'REQ-002', built: '' });
  return JSON.stringify(model);
}

test('an agreed requirement that is built shows Ready to try with the preview link', async (t) => {
  const page = await openPage(await readyToTryModel(t, 'https://preview.example.com'), '#f=publish');
  const html = page.html();
  assert.match(html, /Publish a page<span class="tag ok">ready to try<\/span><span class="id">REQ-001/);
  assert.match(html, /On preview since/);
  assert.match(html, /<a [^>]*href="https:\/\/preview\.example\.com"[^>]*target="_blank"[^>]*>Try it on preview<\/a>/);
  const cards = html.split('<article');
  const c1 = cards.find((c) => c.includes('REQ-001'));
  const c2 = cards.find((c) => c.includes('REQ-002'));
  assert.match(c1, /Try it on preview/);
  assert.match(c2, /<span class="tag ok">agreed<\/span>/);
  assert.doesNotMatch(c2, /Try it on preview/);
  assert.match(html, /· 1 ready to try/);
});

test('without a preview address a built requirement is built, not ready to try', async (t) => {
  const page = await openPage(await readyToTryModel(t, ''), '#f=publish');
  const html = page.html();
  assert.match(html, /Publish a page<span class="tag ok">built<\/span>/);
  assert.ok(html.includes('Built ' + BUILT_TEXT + '<'), 'Built ' + BUILT_TEXT);
  assert.doesNotMatch(html, /Try it on preview|ready to try|On preview since/);
  assert.match(html, /· 1 built/);
});

test('what built means here is shown beside the date', async (t) => {
  const model = JSON.parse(await readyToTryModel(t, ''));
  model.spec.builtMeans = 'released in a <tagged> version';
  const html = (await openPage(JSON.stringify(model), '#f=publish')).html();
  assert.ok(html.includes('Built ' + BUILT_TEXT + ' · released in a &lt;tagged&gt; version<'), html.match(/Built [^<]*/));
  model.spec.preview = 'https://preview.example.com';
  const withSite = (await openPage(JSON.stringify(model), '#f=publish')).html();
  assert.match(withSite, /ready to try/);
  assert.doesNotMatch(withSite, /released in a/);
});

test('the Made official view shows a built requirement as ready to try with its date', async (t) => {
  const model = JSON.parse(await readyToTryModel(t, 'https://preview.example.com'));
  const req = { title: 'Publish a page', statement: 'Staff can publish.', body: '## Statement\n\nStaff can publish.\n', ratified: '2026-11-01' };
  model.spec.done = [{ ...req, id: 'REQ-001', built: '2026-11-10' }, { ...req, id: 'REQ-002', built: '' }];
  const page = await openPage(JSON.stringify(model), '#done');
  const cards = page.html().split('<article');
  const c1 = cards.find((c) => c.includes('REQ-001'));
  const c2 = cards.find((c) => c.includes('REQ-002'));
  assert.match(c1, /<span class="tag ok">ready to try<\/span>/);
  assert.ok(c1.includes('On preview since ' + BUILT_TEXT), 'On preview since ' + BUILT_TEXT);
  assert.match(c1, /Try it on preview/);
  assert.match(c2, /<span class="tag ok">agreed<\/span>/);
  assert.doesNotMatch(c2, /On preview since/);
});

// ---- finding and browsing ----

const rec = (id, type, over = {}) => ({
  id, type, kind: 'record', title: 'Title of ' + id, area: 'publish', status: 'agreed', body: '## Statement\n\nText of ' + id + '.\n\n## Why\n\nReason of ' + id + '.\n',
  statement: 'Text of ' + id + '.', ratified: '2026-11-01', built: '', implements: [], dependsOn: [], supersededBy: [], ...over,
});
async function browseModel(t, over = {}) {
  const model = JSON.parse(await readyToTryModel(t, ''));
  const f = model.spec.features.find((x) => x.area === 'publish');
  const linked = '## Statement\n\nSee [[DEC-009]].\n';
  f.agreed = [rec('REQ-009', 'requirement', { built: '2026-11-10' }), rec('REQ-010', 'requirement', { body: linked })];
  model.spec.records = [...f.agreed, rec('REQ-001', 'requirement', { status: 'superseded', supersededBy: ['REQ-009'] }),
    rec('DEC-009', 'decision', { title: 'Render <worker>', implements: ['REQ-009'], dependsOn: ['DEC-001'], body: '## Statement\n\nFollows [[REQ-009]].\n' })];
  model.spec.glossary = [{ term: 'Zebra', def: 'A <striped> animal.', avoid: ['horse'] }, { term: 'apple', def: 'A fruit.', avoid: [] }];
  return Object.assign(model, over);
}
const main = (html) => /<main[\s\S]*<\/main>/.exec(html)[0];
const nav = (html) => /<nav class="nav"[\s\S]*?<\/nav>/.exec(html)[0];
const chat = (html) => /<aside class="chat"[\s\S]*<\/aside>/.exec(html)[0];
const ids = (html) => [...html.matchAll(/<span class="id">([^<]+)/g)].map((m) => m[1]);
const open = async (t, hash) => openPage(JSON.stringify(await browseModel(t)), hash);

test('requirements can be filtered by built', async (t) => {
  const page = await open(t, '#reqs');
  assert.deepEqual(ids(main(page.html())), ['REQ-009', 'REQ-010']);
  assert.match(main(page.html()), /All \(2\)[\s\S]*Built \(1\)[\s\S]*Not built \(1\)/);
  assert.match(nav(page.html()), /1 of 2 built/);
  await page.goTo('#reqs=built');
  assert.deepEqual(ids(main(page.html())), ['REQ-009']);
  await page.goTo('#reqs=notbuilt');
  assert.deepEqual(ids(main(page.html())), ['REQ-010']);
  assert.match(main(page.html()), /a technical decision/);
  assert.doesNotMatch(main(page.html()), /DEC-009/);
});

test('with a preview site the filter says ready to try', async (t) => {
  const model = await browseModel(t);
  model.spec.preview = 'https://preview.example.com';
  const html = main((await openPage(JSON.stringify(model), '#reqs')).html());
  assert.match(html, /Ready to try \(1\)[\s\S]*Not ready yet \(1\)/);
});

test('a filter with nothing in it says so', async (t) => {
  const model = await browseModel(t);
  for (const f of model.spec.features) for (const r of f.agreed) r.built = '';
  assert.match(main((await openPage(JSON.stringify(model), '#reqs=built')).html()), /No requirement/);
});

test('find matches ids first, then titles', async (t) => {
  const page = await open(t, '#reqs');
  const found = async (q) => { await page.type('find', q); return ids(nav(page.html())); };
  assert.deepEqual(await found('9'), ['DEC-009', 'REQ-009']);
  assert.deepEqual(await found('dec 9'), ['DEC-009']);
  assert.deepEqual(await found('dec9'), ['DEC-009']);
  assert.deepEqual(await found('REQ-009'), ['REQ-009']);
  assert.deepEqual(await found('<WORKER'), ['DEC-009']);
  assert.ok(!nav(page.html()).includes('<worker>'), 'titles are escaped');
  assert.deepEqual(await found('nothing like it'), []);
  assert.match(nav(page.html()), /Nothing found/);
  assert.deepEqual(await found(''), []);
  assert.match(nav(page.html()), /Features/);
});

test('a question is found by id and opens in its own view', async (t) => {
  const page = await open(t, '#reqs');
  await page.type('find', 'q-1');
  assert.ok(nav(page.html()).includes('#q=Q-001'));
});

test('Enter opens the first result and Escape clears the box', async (t) => {
  const page = await open(t, '#reqs');
  await page.type('find', 'dec-9');
  await page.key('find', 'Enter');
  assert.equal(page.hash(), '#r=DEC-009');
  await page.key('find', 'Escape');
  assert.match(nav(page.html()), /Features/);
});

test('letters still being composed do not redraw the page', async (t) => {
  const page = await open(t, '#reqs');
  await page.type('find', 'dec-9', { isComposing: true });
  assert.match(nav(page.html()), /Features/);
});

test('a decision opens read-only, with its links', async (t) => {
  const html = (await open(t, '#r=DEC-009')).html();
  assert.match(main(html), /Render &lt;worker&gt;/);
  assert.match(main(html), /Follows \S*REQ-009/);
  assert.ok(main(html).includes('#r=REQ-009') && main(html).includes('#r=DEC-001'));
  assert.doesNotMatch(main(html), /data-act="(discuss|approve-one|change-open)"/);
  assert.doesNotMatch(chat(html), /chat-input/);
});

test('a requirement opens in full, with its feature and the chat', async (t) => {
  const html = (await open(t, '#r=REQ-009')).html();
  assert.match(main(html), /Reason of REQ-009/);
  assert.ok(main(html).includes('#f=publish'));
  assert.match(chat(html), /chat-input/);
});

test('a superseded requirement is read-only and says what replaced it', async (t) => {
  const html = (await open(t, '#r=REQ-001')).html();
  assert.match(main(html), /superseded/);
  assert.ok(main(html).includes('#r=REQ-009'));
  assert.doesNotMatch(chat(html), /chat-input/);
});

test('a waiting requirement opens with its own approve button and the footer it needs', async (t) => {
  const model = await browseModel(t);
  model.spec.records.push(rec('P-006', 'requirement', { kind: 'proposal', status: 'proposed' }));
  const html = (await openPage(JSON.stringify(model), '#r=P-006')).html();
  assert.match(main(html), /data-act="approve-one"/);
  assert.match(html, /<footer|class="foot"/, 'the footer asks for the name');
});

test('an id that does not exist says so', async (t) => {
  assert.match(main((await open(t, '#r=REQ-099')).html()), /There is no REQ-099/);
});

test('the glossary is listed by name and can be filtered', async (t) => {
  const page = await open(t, '#glossary');
  const html = () => main(page.html());
  assert.ok(html().indexOf('apple') < html().indexOf('Zebra'));
  assert.match(html(), /A &lt;striped&gt; animal\./);
  for (const [q, yes, no] of [['ZEB', 'Zebra', 'apple'], ['fruit', 'apple', 'Zebra'], ['horse', 'Zebra', 'apple']]) {
    await page.type('glossary-filter', q);
    assert.ok(html().includes('<dt>' + yes) && !html().includes('<dt>' + no), q);
  }
  await page.type('glossary-filter', 'nope');
  assert.match(html(), /No word/);
});

test('finding works while Claude holds the page', async (t) => {
  const model = await browseModel(t, { listening: true, pending: 1 });
  const page = await openPage(JSON.stringify(model), '#reqs');
  assert.ok(page.held());
  await page.type('find', 'dec-9');
  assert.deepEqual(ids(nav(page.html())), ['DEC-009']);
  // freeze() leaves alone what is in READ_ACTS.
  assert.match(/READ_ACTS = new Set\(([^)]*)\)/.exec(SCRIPT)[1], /'find'.*'glossary-filter'/);
});

// ---- Get latest: the page server does it, the page shows it ----
const bannersOf = (html) => html.split('<div class="cols">')[0];
const GIT_WORDS = /stash|rebase|fetch|merge/i;
const MODELS = {
  running: () => running([['check', 'done', 'Checked the shared copy'], ['bring', 'doing', 'Bringing in 5 changes…']]),
  conflict: () => finished('conflict', { kind: 'unsaved', files: ['spec/records/REQ-012.md'] }),
  failed: () => finished('failed', { message: 'The shared copy could not be reached.' }),
  done: () => finished('done', { message: 'You have the latest: 5 changes came in.' }),
  stuck: () => finished('stuck', { message: 'The last run stopped half-way.', startedAt: null }),
};

test('a running Get latest shows its steps and holds the page', async (t) => {
  const page = await openPage(await modelWith(t, MODELS.running()));
  assert.match(page.html(), /class="banner busy"/);
  assert.match(page.html(), /Getting the latest from main/);
  assert.match(page.html(), /✓ Checked the shared copy/);
  assert.match(page.html(), /◌ Bringing in 5 changes…/);
  assert.match(page.html(), /nothing can be changed until this is done/);
  assert.match(page.html(), /data-act="pull"[^>]*disabled/, 'no second run can be started');
  await page.advance(11 * MIN);
  assert.match(page.html(), /nothing can be changed until this is done/, 'no 10-minute release');
});

test('every step state has its mark', async (t) => {
  const page = await openPage(await modelWith(t, running([
    ['check', 'done', 'A'], ['aside', 'doing', 'B'], ['bring', 'todo', 'C'], ['back', 'skipped', 'D'], ['x', 'failed', 'E'],
  ])));
  for (const line of ['✓ A', '◌ B', '· C', '– D', '! E']) assert.ok(page.html().includes(line), line);
});

test('a clash is a red failure that says nothing was changed', async (t) => {
  const page = await openPage(await modelWith(t, MODELS.conflict()));
  const html = page.html();
  assert.match(html, /class="banner err"/);
  assert.match(html, /✕ Getting the latest failed\. Nothing was changed\./);
  assert.match(html, /Changes you have not saved clash with the shared copy in:/);
  assert.match(html, /spec\/records\/REQ-012\.md/);
  assert.match(html, /Your changes are safe\. The developer needs to look at it\./);
  assert.doesNotMatch(html, /until this is done/, 'the page is not held');
  await page.advance(1 * MIN);
  assert.match(page.html(), /Changes you have not saved clash/);
  // Saved changes are named as such.
  const saved = await openPage(await modelWith(t, finished('conflict', { kind: 'saved', files: ['a.md', 'b.md'] })));
  assert.match(saved.html(), /Changes you have saved but not shared clash with the shared copy in:/);
  assert.match(saved.html(), /a\.md<[^]*b\.md/);
});

test('a failed run says why', async (t) => {
  const plain = await openPage(await modelWith(t, MODELS.failed()));
  assert.match(plain.html(), /✕ Getting the latest failed\./);
  assert.match(plain.html(), /The shared copy could not be reached\./);
  assert.doesNotMatch(plain.html(), /Your changes are safe/);
});

test('a run that stopped half-way says so, and Close hides it', async (t) => {
  const page = await openPage(await modelWith(t, MODELS.stuck()));
  assert.match(page.html(), /class="banner err"/);
  assert.match(page.html(), /✕ Getting the latest stopped half-way\./);
  assert.match(page.html(), /The last run stopped half-way\./);
  await page.click('pull-close');
  assert.doesNotMatch(page.html(), /stopped half-way/);
  await page.advance(30 * 1000);
  assert.doesNotMatch(page.html(), /stopped half-way/, 'it stays closed while the model is the same');
});

test('a finished run fades', async (t) => {
  const page = await openPage(await modelWith(t, MODELS.done()));
  assert.match(page.html(), /class="banner ok"/);
  assert.match(page.html(), /You have the latest: 5 changes came in\./);
  await page.advance(11000);
  assert.match(page.html(), /You have the latest/);
  await page.advance(2000);
  assert.doesNotMatch(page.html(), /You have the latest/);
});

test('names and messages reach the page escaped', async (t) => {
  const page = await openPage(await modelWith(t, finished('conflict', { kind: 'saved', files: ['<b>x</b>.md'], message: '<i>m</i>' })));
  assert.match(page.html(), /&lt;b&gt;x&lt;\/b&gt;\.md/);
  assert.doesNotMatch(page.html(), /<b>x<\/b>/);
  const failed = await openPage(await modelWith(t, finished('failed', { message: '<i>m</i>' })));
  assert.match(failed.html(), /&lt;i&gt;m&lt;\/i&gt;/);
});

test('Get latest is offered when Claude is not here', async (t) => {
  const model = JSON.parse(await modelWith(t, null));
  model.listening = false;
  model.pull = { ...finished('done'), result: null, steps: [], finishedAt: null, startedAt: null };
  const page = await openPage(JSON.stringify(model));
  assert.match(page.html(), /data-act="pull"/);
  assert.doesNotMatch(page.html(), /data-act="pull"[^>]*disabled/);
  assert.match(page.html(), /title="Bring in the changes others have shared"/);
  await page.click('pull');
  assert.match(page.html(), /data-act="pull-go"/);
  assert.doesNotMatch(page.html(), /data-act="pull-go"[^>]*disabled/);
});

test('starting a run shows nothing of its own, and a refusal shows the server’s sentence', async (t) => {
  const page = await openPage(await modelWith(t, finished('done')));
  await page.advance(13000);
  page.respond = async () => ({ status: 202, ok: true, json: async () => ({ ok: true }) });
  await page.click('pull');
  await page.click('pull-go');
  assert.deepEqual(page.calls, ['POST /pull']);
  assert.doesNotMatch(bannersOf(page.html()), /Sent to Claude/);
  assert.doesNotMatch(page.html(), /data-act="pull-go"/, 'the question is gone');
  page.respond = async () => ({ status: 409, ok: false, json: async () => ({ error: 'Another Get latest is already running.' }) });
  await page.click('pull');
  await page.click('pull-go');
  assert.match(page.html(), /class="msg err"[^>]*>Another Get latest is already running\./);
});

test('an older page server that sends no pull does not trouble the page', async (t) => {
  const model = JSON.parse(await modelWith(t, null));
  delete model.pull;
  const page = await openPage(JSON.stringify(model));
  assert.doesNotMatch(page.html(), /Lost the connection/);
  assert.match(page.html(), /data-act="pull"/);
  assert.doesNotMatch(page.html(), /until this is done/);
});

test('no git words reach the page', async (t) => {
  for (const [name, make] of Object.entries(MODELS)) {
    const page = await openPage(await modelWith(t, make()));
    assert.match(bannersOf(page.html()), /Getting the latest|You have the latest/, name + ' shows the run');
    assert.doesNotMatch(bannersOf(page.html()), GIT_WORDS, name);
  }
});

// A page whose server holds back approvals over an open question, unless `anyway` names it.
async function heldPage(t) {
  const model = JSON.parse(await modelWith(t, finished('nothing')));
  model.name = 'Ana';
  model.nameSaved = true;
  const page = await openPage(JSON.stringify(model), '#f/publish');
  page.bodies = [];
  page.respond = (url, opts) => {
    const body = JSON.parse(opts.body);
    page.bodies.push([url, body]);
    const ok = Array.isArray(body.anyway);
    const data = ok ? { ok: true, approved: ['P-006'], made: [], failed: [] } : { needsConfirm: true, error: 'x', questions: [{ id: 'R1-1', title: 'Who <may> unpublish?' }] };
    return { status: ok ? 200 : 409, ok, json: async () => data, text: async () => '' };
  };
  return page;
}

test('approving over an open question shows it, and asks', async (t) => {
  const page = await heldPage(t);
  await page.click('approve', { area: 'publish' });
  assert.match(page.html(), /Claude has a question open about this/);
  assert.match(page.html(), /Who &lt;may&gt; unpublish\?/);
  assert.match(page.html(), /Go to Claude’s questions/);
  await page.click('pending-cancel');
  assert.doesNotMatch(page.html(), /question open about this/);
  await page.click('approve', { area: 'publish' });
  await page.click('open-anyway');
  assert.deepEqual(page.bodies.pop(), ['/approve', { area: 'publish', anyway: ['R1-1'] }]);
  assert.doesNotMatch(page.html(), /question open about this/);
});

test('approve anyway repeats what was asked: one requirement, or only the approved ones', async (t) => {
  const page = await heldPage(t);
  await page.click('approve-one', { area: 'publish', id: 'P-006' });
  await page.click('open-anyway');
  assert.deepEqual(page.bodies.pop(), ['/approve', { area: 'publish', ids: ['P-006'], anyway: ['R1-1'] }]);
  await page.click('official-approved', { area: 'publish' });
  await page.click('official-go', { area: 'publish' });
  await page.click('open-anyway');
  assert.deepEqual(page.bodies.pop(), ['/official', { area: 'publish', approvedOnly: true, anyway: ['R1-1'] }]);
});

test('the make official confirmation lists the waiting words, ticked', async (t) => {
  const model = JSON.parse(await modelWith(t, finished('nothing')));
  model.name = 'Ana';
  model.nameSaved = true;
  model.terms = [
    { term: 'Tab', def: 'another place', state: 'changed', current: { def: 'a place', avoid: [] } },
    { term: 'Page', def: 'what people read', state: 'new' },
  ];
  const page = await openPage(JSON.stringify(model), '#f=publish');
  assert.match(page.html(), /new meaning/);
  assert.match(page.html(), /Today:<\/em> a place/);
  const bodies = [];
  page.respond = (url, opts) => {
    bodies.push(JSON.parse(opts.body));
    return { status: 200, ok: true, json: async () => ({ made: [{ title: 'Publish a page' }], failed: [], terms: ['Page'] }), text: async () => '' };
  };
  await page.click('official', { area: 'publish' });
  assert.equal((page.html().match(/data-act="tick-term"[^>]* checked/g) || []).length, 2);
  await page.click('tick-term', { term: 'Tab' });
  assert.equal((page.html().match(/data-act="tick-term"[^>]* checked/g) || []).length, 1);
  await page.click('official-go', { area: 'publish' });
  assert.deepEqual(bodies, [{ area: 'publish', terms: [{ term: 'Page', def: 'what people read' }] }]);
  assert.match(page.html(), /Agreed along with it: <b>Page<\/b>/);
});
