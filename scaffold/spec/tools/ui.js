#!/usr/bin/env node
'use strict';
// The product owner's web page: a local server and a small CLI. Plain Node, no dependencies.
//
//   node spec/tools/ui.js [open]                 open the page; starts a detached server when none is running
//   node spec/tools/ui.js help                   open the page on its guide for the product owner
//   node spec/tools/ui.js serve [--open] [--detach] [--port N]
//                                                serve the page. Prints {"type":"ready","url"} and then one
//                                                JSON line per send while Claude listens (a Monitor reads stdout)
//   node spec/tools/ui.js url [--wait S]         print the running server's URL (with its token); exit 1 if none,
//                                                after waiting up to S seconds (10 with a bare --wait) for one
//   node spec/tools/ui.js watch [--after N]      for a Monitor: one JSON line per event past seq N (default
//                                                agent.handled), with a heartbeat; exits 1 when the server stops
//   node spec/tools/ui.js wait --after N [--timeout S]
//                                                wait for the first send past seq N; exit 3 on timeout
//   node spec/tools/ui.js pending                print every send Claude has not handled yet
//   node spec/tools/ui.js resume                 set agent.status to "waiting", then print what pending prints and
//                                                the questions of the live round still open, as one "round" line,
//                                                and the proposed terms the glossary overtook ("outdated-terms")
//   node spec/tools/ui.js patch [--file P]       apply a state patch from stdin (or P); prints one short line
//   node spec/tools/ui.js stop                   stop the running server
//
// Every command takes --root <dir> (default: the repo this file lives in).
// Live state lives outside the repo, in the session folder (see ui-state.js).
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const tty = require('tty');
const { execFileSync, spawn } = require('child_process');
const { Worker } = require('worker_threads');
const lib = require('./lib');
const uiSpec = require('./ui-spec');
const { addComment, allThreads } = require('./comments');
const st = require('./ui-state');
const uiUpdates = require('./ui-updates');
const uiPull = require('./ui-pull');

const SELF = __filename;
const HEARTBEAT_MS = 2000;
const MAX_BODY = 1024 * 1024;
const TOO_LARGE = Symbol('too large');
const CHANGES_MS = 3000;
// How long Claude's "working" status counts as Claude being busy (ui-state uses the same limit).
const WORKING_MS = 10 * 60 * 1000;

// The steps of Get latest, in order, as the page shows them before each is reached.
const PULL_STEPS = [
  ['check', 'Checking the shared copy'],
  ['aside', 'Setting your unsaved changes aside'],
  ['bring', 'Bringing in the changes'],
  ['back', 'Putting your changes back'],
];
// `pull` in /model before any run.
const noPull = () => ({
  running: false, startedAt: null, finishedAt: null, branch: '', steps: [],
  result: null, kind: null, message: null, files: [], got: 0, gotSpec: 0,
});

function parseArgs(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { o._.push(a); continue; }
    const k = a.slice(2);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) o[k] = true; else { o[k] = v; i++; }
  }
  return o;
}

const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();
// stdout is Claude's channel. Once its reader is gone (EPIPE and the like), nothing more is written to it.
let stdoutGone = false;
const print = (obj) => { if (!stdoutGone) process.stdout.write(`${JSON.stringify(obj)}\n`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const die = (msg, code = 2) => { process.stderr.write(`living-spec: ${msg}\n`); process.exit(code); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const opt = (o, k) => (o[k] !== undefined && o[k] !== true ? String(o[k]) : undefined);

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function readServerFile(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'server.json'), 'utf8')); } catch { return null; }
}

function rememberedPort(dir) {
  const info = readServerFile(dir);
  const p = Number(info && info.port);
  return Number.isInteger(p) && p > 0 ? p : 0;
}

// The server in server.json, if its pid is alive and it answers GET /ping with its token within 2 s.
// The pid alone is not enough: it may have been reused by another process.
async function runningServer(dir) {
  const info = readServerFile(dir);
  if (!info || !info.url || !info.pid || !alive(info.pid)) return null;
  try {
    const probe = new URL(info.url);
    probe.pathname = '/ping'; // keeps ?t=; /ping reads and writes no files
    const r = await fetch(probe, { signal: AbortSignal.timeout(2000) });
    await r.arrayBuffer();
    return r.ok ? info : null;
  } catch { return null; }
}

// Does anything read what this process prints? Under a Monitor stdout is a pipe. Detached (stdout
// is serve.log), sent to NUL or /dev/null, or left on a terminal, nobody is. If stdout cannot be
// inspected, assume a pipe: a false "Claude isn't here" is the worse error.
function stdoutIsRead() {
  if (tty.isatty(1)) return false;
  try { const s = fs.fstatSync(1); return !(s.isFile() || s.isCharacterDevice()); } catch { return true; }
}

// ---- opening the browser (best effort, never fatal) ----

function defaultOpener(url) {
  if (process.platform === 'win32') {
    // cmd's own parser would split the URL at "&"; quoting it and passing the line verbatim keeps it whole.
    return { cmd: 'cmd', args: ['/c', `start "" "${url}"`], opts: { windowsVerbatimArguments: true } };
  }
  if (process.platform === 'darwin') return { cmd: 'open', args: [url], opts: {} };
  return { cmd: 'xdg-open', args: [url], opts: {} };
}

function openPage(url) {
  const { cmd, args, opts } = defaultOpener(url);
  let reported = false;
  const report = (ok) => {
    if (reported) return;
    reported = true;
    process.stderr.write(ok ? 'living-spec: opened the page in the browser\n' : `living-spec: could not open the browser; open ${url} by hand\n`);
  };
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true, ...opts });
    child.on('error', () => report(false));
    child.on('exit', (code) => report(code === 0));
    child.unref();
  } catch { report(false); }
}

// ---- making a feature official, off the main thread ----
// ratify and git take seconds; a worker keeps the server answering (and the lock observable) meanwhile.
// The worker's stdout is kept off ours: stdout is Claude's channel.
const WORKER = `
const { parentPort, workerData } = require('worker_threads');
const { makeOfficial } = require(workerData.mod);
parentPort.postMessage(makeOfficial(workerData.root, workerData.area, { terms: workerData.terms }));
`;
function runOfficial(root, area, terms) {
  return new Promise((resolve, reject) => {
    const w = new Worker(WORKER, { eval: true, stdout: true, stderr: true, workerData: { mod: path.join(__dirname, 'ui-official.js'), root, area, terms } });
    w.stdout.pipe(process.stderr);
    w.stderr.pipe(process.stderr);
    let result;
    w.once('message', (m) => { result = m; });
    w.once('error', reject);
    w.once('exit', (code) => (result ? resolve(result) : reject(new Error(`making it official stopped (exit ${code})`))));
  });
}

// ---- serve ----

const WORD_CHANGED = 'A word to agree has changed since it was shown. Look at it again.';
const ITEM = /^(P|Q|REQ)-\d+$/;
const ITEM_DIRS = { P: 'proposals', Q: 'questions', REQ: 'records' };

// A send's actions as Claude gets them: an answer carries the question and the words of the option chosen,
// so it means the same to a session that did not ask it. Null when an answer is not to a question of the
// live round as the page showed it (`seen` is the option's text there).
function withQuestions(actions, state) {
  const live = isObj(state.round) && Array.isArray(state.round.questions) ? state.round.questions : [];
  const out = [];
  for (const a of actions) {
    if (a.type !== 'round-answer') {
      const about = live.find((q) => q.id === a.item);
      out.push({ type: a.type, item: a.item, ...(about ? { question: about.title } : {}), text: a.text });
      continue;
    }
    const q = live.find((x) => x.id === a.q);
    if (!q) return null;
    let choice;
    if (isText(a.option)) {
      const o = (Array.isArray(q.options) ? q.options : []).find((x) => isObj(x) && String(x.k) === a.option);
      if (!o || (typeof a.seen === 'string' && a.seen !== String(o.text || ''))) return null;
      choice = String(o.text || '');
    }
    out.push({
      type: a.type, q: a.q, ...(state.round.n === undefined ? {} : { n: state.round.n }), question: q.title,
      ...(choice === undefined ? {} : { option: a.option, choice }), ...(isText(a.text) ? { text: a.text } : {}),
    });
  }
  return out;
}

// The open questions of the live round that concern what is being approved in an area: those that say so
// (`about`: proposals, the records they change, or area:<area>), and those that do not say what they are about.
function questionsAbout(root, dir, area, pick) {
  const key = area.trim();
  const items = lib.loadDir(path.join(root, 'spec', 'proposals'))
    .filter((p) => p.meta && p.meta.id && p.meta.type === 'requirement' && String(p.meta.area || '').trim() === key && pick(p.meta));
  if (!items.length) return [];
  const ids = new Set([`area:${key}`, ...items.flatMap((p) => [p.meta.id, ...['amends', 'supersedes'].flatMap((k) => lib.list(p.meta[k]))])]);
  return st.openQuestions(st.readState(dir), st.readEvents(dir))
    .filter((q) => !Array.isArray(q.about) || !q.about.length || q.about.some((a) => ids.has(a)))
    .map((q) => ({ id: q.id, title: q.title }));
}

// The spec file for a P-, Q- or REQ- id, or null.
function itemFile(root, id) {
  const dir = path.join(root, 'spec', ITEM_DIRS[id.split('-')[0]]);
  const direct = path.join(dir, `${id}.md`);
  if (fs.existsSync(direct)) return direct;
  const found = lib.loadDir(dir).find((f) => f.meta && f.meta.id === id);
  return found ? found.file : null;
}

// Checks a send's actions; returns an error message or null.
function badActions(actions) {
  if (!Array.isArray(actions) || !actions.length) return 'actions must be a non-empty list';
  for (const [i, a] of actions.entries()) {
    if (!isObj(a)) return `actions[${i}] must be an object`;
    if (a.type === 'discuss' || a.type === 'change') {
      if (!isText(a.item)) return `actions[${i}] needs an item`;
      if (!isText(a.text)) return `actions[${i}] needs a text`;
    } else if (a.type === 'round-answer') {
      if (!isText(a.q)) return `actions[${i}] needs a q`;
      if (!isText(a.option) && !isText(a.text)) return `actions[${i}] needs an option or a text`;
    } else {
      return `actions[${i}].type must be discuss, change or round-answer`;
    }
  }
  return null;
}

function gitUserName(root) {
  try {
    return execFileSync('git', ['config', 'user.name'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', windowsHide: true }).trim();
  } catch { return ''; }
}

// What "Commit and push" on the page would hand Claude: spec files changed and not committed, and
// commits not on the upstream yet (null when the branch has none). Null when git cannot tell.
function gitChanges(root) {
  const run = (args) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', windowsHide: true });
  let files;
  try { files = run(['status', '--porcelain', '-uall', '--', 'spec']).split('\n').filter((l) => l.trim()).length; } catch { return null; }
  let branch = '';
  try { branch = run(['rev-parse', '--abbrev-ref', 'HEAD']).trim(); } catch { /* no commit yet */ }
  let ahead = null;
  try { ahead = Number(run(['rev-list', '--count', '@{u}..HEAD']).trim()) || 0; } catch { /* no upstream */ }
  return { files, ahead, branch };
}

// Where this branch and its upstream point, as one string ("" outside git). When it changes, someone
// committed, pulled or fetched, and what the shared copy has that this one lacks is counted again.
function gitHeads(root) {
  const run = (args) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', windowsHide: true }).trim();
  let head = '';
  try { head = run(['rev-parse', 'HEAD']); } catch { return ''; }
  let upstream = '';
  try { upstream = run(['rev-parse', '@{u}']); } catch { /* no upstream */ }
  return `${head} ${upstream}`;
}

// { [itemId]: [{ author, text, at, kind }] } from every Sidemark thread in the spec.
function commentsByItem(root) {
  const out = {};
  for (const th of allThreads(root).threads) {
    const id = path.basename(th.note).replace(/\.md$/i, '');
    const list = out[id] || (out[id] = []);
    for (const c of th.comments) {
      list.push({ author: c.author || '', text: c.text || '', at: c.timestamp || '', kind: c.kind || th.root.kind || null });
    }
  }
  return out;
}

async function cmdServe(o, root, dir) {
  if (o.detach) return serveDetached(o, root, dir);

  // A server that restarts itself after an update hands its token on, so the open page keeps working.
  const handed = process.env.LIVING_SPEC_TOKEN;
  delete process.env.LIVING_SPEC_TOKEN;
  const token = /^[0-9a-f]{32}$/.test(handed || '') ? handed : crypto.randomBytes(16).toString('hex');
  const tokenBuf = Buffer.from(token);
  const tokenOk = (got) => {
    if (typeof got !== 'string' || !got) return false;
    const a = Buffer.from(got);
    return a.length === tokenBuf.length && crypto.timingSafeEqual(a, tokenBuf);
  };
  let selfListening = stdoutIsRead();
  // A Monitor that stops reading must not crash the server: from then on nobody listens on stdout,
  // so sends take the offline path (unless a `wait` heartbeat says Claude is there).
  process.stdout.on('error', (e) => {
    stdoutGone = true;
    if (selfListening) process.stderr.write(`living-spec: stdout closed (${e.code || oneLine(e.message)}); Claude is no longer listening here\n`);
    selfListening = false;
  });
  const store = st.approvalStore(dir);
  const project = path.basename(path.resolve(root));
  // The living-spec version of these tools (written by init), shown in the page header.
  let version = null;
  try { version = fs.readFileSync(path.join(root, 'spec', 'tools', 'VERSION'), 'utf8').trim() || null; } catch { /* not vendored */ }
  let gitName = null; // looked up once, on first need: git is a process spawn
  const userName = () => {
    const p = st.readPrefs().name.trim();
    if (p) return p;
    if (gitName === null) gitName = gitUserName(root);
    return gitName;
  };
  // /model is polled every second and git is a process spawn: the answer is kept for a few seconds.
  let changesCache = null;
  const changes = (fresh = false) => {
    if (fresh || !changesCache || Date.now() - changesCache.at > CHANGES_MS) changesCache = { at: Date.now(), value: gitChanges(root) };
    return changesCache.value;
  };
  let selfHosts = [];
  let selfOrigins = [];
  // Set while a feature is made official. makeOfficial commits what its git status snapshots say ratify
  // changed, so nothing else may write spec/ files meanwhile: every spec-writing route checks this
  // right before its (synchronous) write, after its body is read.
  let specBusy = false;
  const BUSY = 'A feature is being made official. Try again in a moment.';
  // Is the shared copy of the spec ahead of this one, and is there a newer plugin: checked when the
  // server starts listening, every CHECK_MS, and when the page asks (Check now).
  const updates = uiUpdates.checker(root);  // A pull, commit or fetch (by Claude or anyone) changes the heads: count again from what is already
  // fetched, so "Get latest" and the lock on "Commit and push" do not wait for the next check.
  let headsCache = { at: Date.now(), value: gitHeads(root) };
  let seenHeads = headsCache.value;
  const recountIfMoved = () => {
    if (Date.now() - headsCache.at > CHANGES_MS) headsCache = { at: Date.now(), value: gitHeads(root) };
    if (headsCache.value !== seenHeads) { seenHeads = headsCache.value; updates.run({ fetch: false }); }
  };

  // "Update now" is running: one at a time.
  let updating = false;
  // This server is making way for the updated one: from the answer until it exits, nothing new starts.
  let restarting = false;
  const UPDATE_RUNNING = 'An update is running. Get the latest when it is done.';
  // After an update replaced these tools: once the answer is out, make way for a server running the
  // new ones. Under a Monitor (stdout is Claude's channel) Claude starts it, as for any stopped
  // server; otherwise this starts it itself, on the same port and with the same token.
  const restartAfter = (res, toVersion) => {
    restarting = true;
    res.once('finish', () => setTimeout(() => {
      if (selfListening) {
        print({ type: 'server-stopped', reason: 'updated', version: toVersion });
        return setTimeout(() => process.exit(0), 200);
      }
      const { port } = srv.address();
      srv.close(() => {
        try {
          const out = fs.openSync(path.join(dir, 'serve.log'), 'a');
          spawn(process.execPath, [SELF, 'serve', '--root', root, '--port', String(port)],
            { detached: true, stdio: ['ignore', out, out], windowsHide: true, env: { ...process.env, LIVING_SPEC_TOKEN: token } }).unref();
        } catch (e) {
          process.stderr.write(`living-spec: could not start the updated page server: ${oneLine(e.message)}\n`);
        }
        process.exit(0);
      });
      srv.closeAllConnections();
      return undefined;
    }, 100));
  };

  const send = (res, code, body, type, extra = {}) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...extra }); res.end(body); };
  const json = (res, code, obj) => send(res, code, JSON.stringify(obj), 'application/json');

  // Get latest, run by this server (ui-pull.js) and followed by the page as `pull` in /model. While
  // it runs, every route that writes answers 409 (pullBusy) and /model serves what it built before,
  // so the page never shows files halfway through.
  let pull = noPull();
  // Moves when a run starts and when it ends: a POST /pull that waited on git meanwhile can tell.
  let pullTurn = 0;
  // { spec, comments } as /model last built them.
  let shown = null;
  const PULLING = 'Getting the latest. Try again in a moment.';
  const pullBusy = (res) => {
    if (!pull.running) return false;
    json(res, 409, { error: PULLING });
    return true;
  };
  // `left` is what leftover() found, `half` what halfDone() found: a stash a run left behind, or a git
  // operation left unfinished, shows as `stuck` until it is gone.
  const showLeftover = (left, half) => {
    if (pull.running) return;
    if (left !== null) pull = { ...noPull(), result: 'stuck', message: uiPull.stuckMessage(left) };
    else if (half) pull = { ...noPull(), result: 'stuck', message: uiPull.HALF_DONE };
    else if (pull.result === 'stuck') pull = noPull();
  };
  // Claude has something it was given and has not handled, or is working on something right now.
  const claudeBusy = () => {
    if (st.pendingEvents(dir).length) return true;
    const { agent } = st.readState(dir);
    return agent.status === 'working' && Date.now() - Date.parse(agent.since) < WORKING_MS && st.isListening(dir, selfListening);
  };
  // Ends the run with these result fields (those left out keep their value). What is new is counted
  // again first, so the page gets the outcome and the new counts together.
  const finishPull = async (r) => {
    await updates.run({ fetch: false });
    const merged = {};
    for (const k of ['result', 'kind', 'message', 'files', 'got', 'gotSpec']) if (r[k] !== undefined) merged[k] = r[k];
    if (r.branch) merged.branch = r.branch;
    pull = { ...pull, ...merged, running: false, finishedAt: new Date().toISOString() };
    pullTurn++;
    changesCache = null;
  };
  const startPull = (by) => {
    if (!shown) shown = { spec: uiSpec.readModel(root), comments: commentsByItem(root) };
    if (!changesCache) changes();
    const run = {
      ...noPull(), running: true, startedAt: new Date().toISOString(), branch: updates.value().spec.branch,
      steps: PULL_STEPS.map(([key, text]) => ({ key, text, state: 'todo' })),
    };
    pull = run;
    pullTurn++;
    uiPull.getLatest(root, ({ key, state, text }) => {
      const step = run.steps.find((x) => x.key === key);
      if (step) Object.assign(step, { state, text });
    }).then(async (r) => {
      // Nothing new after all, or a copy that cannot be updated: the click did not do what it was for.
      const outcome = r.result === 'nothing' || r.result === 'refused' ? { ...r, result: 'failed' } : r;
      await finishPull(outcome);
      const listening = st.isListening(dir, selfListening);
      if (outcome.result === 'done' && listening) {
        notify({ type: 'pulled', got: pull.got, gotSpec: pull.gotSpec, branch: pull.branch, ...(by ? { by } : {}) }, listening);
      }
    }).catch(pullCrashed);
  };
  const pullCrashed = (e) => process.stderr.write(`living-spec: get latest failed: ${oneLine(e && e.stack ? e.stack : e)}\n`);
  const readBody = (req) => new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > MAX_BODY) return reject(TOO_LARGE);
    const chunks = [];
    let n = 0;
    req.on('data', (c) => {
      n += c.length;
      if (n > MAX_BODY) { req.removeAllListeners('data'); reject(TOO_LARGE); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
  // Closing the socket while the client still writes would reset it before it sees the 413, so the
  // rest is read and dropped, and a client still sending 2 s later is cut off.
  const tooLarge = (req, res) => {
    req.resume();
    setTimeout(() => { if (!req.complete) req.socket.destroy(); }, 2000).unref();
    json(res, 413, { error: 'request body too large (limit 1 MB)' });
  };
  // The parsed JSON object body, or undefined after answering 400/413 itself.
  const bodyOf = async (req, res) => {
    let text;
    try { text = await readBody(req); } catch (e) {
      if (e === TOO_LARGE) { tooLarge(req, res); return undefined; }
      throw e;
    }
    let v;
    try { v = JSON.parse(text); } catch { json(res, 400, { error: 'the body must be JSON' }); return undefined; }
    if (!isObj(v)) { json(res, 400, { error: 'the body must be a JSON object' }); return undefined; }
    return v;
  };

  // DNS rebinding: a page whose hostname re-points at 127.0.0.1 still sends its own name in Host.
  const hostAllowed = (req) => selfHosts.includes(String(req.headers.host || '').toLowerCase());
  // Browsers send Origin on every POST. /send also takes requests without one (Claude, curl);
  // the page-only routes need it present and ours.
  const originOk = (req) => req.headers.origin === undefined || selfOrigins.includes(req.headers.origin);
  const fromPage = (req) => selfOrigins.includes(req.headers.origin);

  // Appends an event; prints it when Claude listens, marks it offline otherwise.
  const notify = (ev, listening = st.isListening(dir, selfListening)) => {
    const at = new Date().toISOString();
    const full = { ...ev, at, ...(listening ? {} : { offline: true }) };
    const seq = st.appendEvent(dir, full);
    if (listening) print({ type: full.type || 'send', seq, ...full });
    return { seq, offline: !listening };
  };

  // The page and everything it loads come from this server; nothing reaches another origin.
  const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:";

  // Approving over an open question is allowed, knowingly: answers 409 until the page has shown every one of
  // them (`anyway` lists their ids).
  const warned = (res, open, anyway) => {
    const seen = Array.isArray(anyway) ? anyway : [];
    if (open.every((q) => seen.includes(q.id))) return false;
    json(res, 409, {
      needsConfirm: true, questions: open,
      error: `Claude has ${open.length === 1 ? 'a question' : `${open.length} questions`} open about this. The answer may change what you are approving.`,
    });
    return true;
  };

  const routes = {
    'GET /': (req, res) => {
      const file = path.join(__dirname, 'ui.html');
      if (!fs.existsSync(file)) return json(res, 404, { error: 'the page (spec/tools/ui.html) is missing' });
      return send(res, 200, fs.readFileSync(file, 'utf8').split('__LS_TOKEN__').join(token), 'text/html; charset=utf-8', { 'content-security-policy': CSP });
    },
    'GET /ping': (req, res) => json(res, 200, { ok: true }),
    'GET /markdown.js': (req, res) => send(res, 200, fs.readFileSync(path.join(__dirname, 'ui-markdown.js'), 'utf8'), 'application/javascript; charset=utf-8'),
    // The product owner's guide, shown on the page under Help.
    'GET /help': (req, res) => {
      const file = path.join(__dirname, 'ui-help.md');
      if (!fs.existsSync(file)) return json(res, 404, { error: 'the guide (spec/tools/ui-help.md) is missing' });
      return json(res, 200, { markdown: fs.readFileSync(file, 'utf8') });
    },
    'GET /model': (req, res) => {
      // While Get latest runs the files are halfway: the spec, comments and changes from before.
      const frozen = pull.running;
      if (!frozen) {
        if (!specBusy) uiSpec.clearStaleApprovals(root, store);
        recountIfMoved();
        const spec = uiSpec.readModel(root);
        shown = { spec, comments: commentsByItem(root), terms: uiSpec.waitingTerms(spec.glossary, st.readState(dir).terms) };
      }
      return json(res, 200, {
        spec: shown.spec,
        state: st.readState(dir),
        comments: shown.comments,
        // Claude's proposed words the glossary does not have, or has with another meaning.
        terms: shown.terms,
        listening: st.isListening(dir, selfListening),
        // Sends and actions Claude has been given and not yet handled: the page shows Claude is on them.
        pending: st.pendingEvents(dir).length,
        name: userName(),
        // Approving needs a saved name; a name from git only prefills the page's question.
        nameSaved: st.readPrefs().name.trim() !== '',
        busy: specBusy,
        changes: (specBusy || frozen) && changesCache ? changesCache.value : changes(),
        updates: updates.value(),
        pull,
        project,
        version,
      });
    },
    'POST /send': async (req, res) => {
      if (!originOk(req)) return json(res, 403, { error: 'cross-origin request rejected' });
      if (pullBusy(res)) return undefined;
      const body = await bodyOf(req, res);
      if (!body) return undefined;
      const problem = badActions(body.actions);
      if (problem) return json(res, 400, { error: problem });
      let actions = body.actions;
      const listening = st.isListening(dir, selfListening);
      if (!listening) {
        // Nobody reads stdout: notes become Sidemark threads tagged @claude, which the next session picks up.
        if (actions.some((a) => a.type === 'round-answer')) return json(res, 409, { error: 'Claude is not here' });
        if (actions.some((a) => a.item.startsWith('area:'))) return json(res, 409, { error: 'pick a requirement' });
        const files = [];
        for (const a of actions) {
          const file = ITEM.test(a.item) ? itemFile(root, a.item) : null;
          if (!file) return json(res, 400, { error: `there is no ${a.item} to attach the note to` });
          files.push(file);
        }
        if (pullBusy(res)) return undefined;
        if (specBusy) return json(res, 409, { error: BUSY });
        const author = userName() || 'Product owner';
        actions.forEach((a, i) => addComment(files[i], { author, kind: a.type, text: `@claude ${a.text.trim()}` }));
      } else {
        // A run may have started while the body arrived: Claude is not handed work mid-run.
        if (pullBusy(res)) return undefined;
        actions = withQuestions(actions, st.readState(dir));
        if (!actions) return json(res, 409, { error: 'These questions have changed since they were shown. Your answers are kept: look at them again and send.' });
      }
      const { seq, offline } = notify({ type: 'send', actions }, listening);
      return json(res, 200, { ok: true, seq, offline });
    },
    'POST /answer': async (req, res) => {
      const body = await bodyOf(req, res);
      if (!body) return undefined;
      if (!isText(body.q)) return json(res, 400, { error: 'Say which question.' });
      if (pullBusy(res)) return undefined;
      if (specBusy) return json(res, 409, { error: BUSY });
      const asked = uiSpec.readModel(root).questions.find((q) => q.id === body.q);
      const r = uiSpec.answerQuestion(root, body.q, { option: body.option, text: body.text });
      if (r.error) return json(res, 400, { error: r.error });
      const chosen = body.option && asked && asked.options.find((o) => o.k === String(body.option).toUpperCase());
      notify({
        type: 'answered', q: body.q, ...(asked ? { question: asked.title } : {}),
        ...(body.option ? { option: body.option } : {}), ...(chosen ? { choice: chosen.name } : {}), ...(body.text ? { text: body.text } : {}),
      });
      return json(res, 200, { ok: true });
    },
    'POST /approve': async (req, res) => {
      const body = await bodyOf(req, res);
      if (!body) return undefined;
      if (typeof body.area !== 'string') return json(res, 400, { error: 'Say which feature.' });
      // `ids` approves only those requirements of the feature; without it, all of its new ones.
      if (body.ids !== undefined && !(Array.isArray(body.ids) && body.ids.length && body.ids.every(isText))) {
        return json(res, 400, { error: 'Say which requirement.' });
      }
      const name = st.readPrefs().name.trim();
      if (!name) return json(res, 400, { error: 'Say who is approving.' });
      if (pullBusy(res)) return undefined;
      if (specBusy) return json(res, 409, { error: BUSY });
      uiSpec.clearStaleApprovals(root, store);
      const open = questionsAbout(root, dir, body.area, (m) => !m.approver && (!body.ids || body.ids.includes(m.id)));
      if (warned(res, open, body.anyway)) return undefined;
      const r = uiSpec.approveArea(root, body.area, name, store, body.ids);
      if (r.error) return json(res, 400, { error: r.error });
      notify({ type: 'approved', area: body.area, approved: r.approved, by: name, ...(open.length ? { overOpen: open.map((q) => q.id) } : {}) });
      return json(res, 200, { ok: true, approved: r.approved });
    },
    'POST /official': async (req, res) => {
      if (pullBusy(res)) return undefined;
      if (specBusy) return json(res, 409, { error: BUSY });
      specBusy = true;
      try {
        const body = await bodyOf(req, res);
        if (!body) return undefined;
        if (typeof body.area !== 'string') return json(res, 400, { error: 'Say which feature.' });
        const name = st.readPrefs().name.trim();
        if (!name) return json(res, 400, { error: 'Say who is approving.' });
        uiSpec.clearStaleApprovals(root, store);
        const open = questionsAbout(root, dir, body.area, (m) => body.approvedOnly !== true || !!m.approver);
        if (warned(res, open, body.anyway)) return undefined;
        if (body.approvedOnly === true) {
          // Only what is approved already; the rest of the feature stays as it is.
          const held = uiSpec.openQuestionProblems(root, body.area);
          if (held.length) return json(res, 400, { error: held.join(' ') });
        } else {
          const approval = uiSpec.approveArea(root, body.area, name, store);
          // Nothing (left) to approve is fine: what is approved already can still be made official.
          if (approval.error && !/^There is nothing to approve/.test(approval.error)) return json(res, 400, { error: approval.error });
        }
        // The waiting words ticked in the confirmation, as they were shown there.
        const ticked = Array.isArray(body.terms) ? body.terms.filter(isObj) : [];
        const waiting = uiSpec.waitingTerms(uiSpec.glossaryTerms(root), st.readState(dir).terms);
        const terms = ticked.map((x) => waiting.find((w) => w.term === x.term && w.def === x.def));
        if (terms.some((x) => !x)) return json(res, 409, { error: WORD_CHANGED });
        const result = await runOfficial(root, body.area, terms);
        for (const term of result.terms) notify({ type: 'term-agreed', term });
        notify({
          type: 'official', area: body.area,
          made: result.made.map((m) => m.record), failed: result.failed.map((f) => f.proposal), commit: result.commit,
          ...(open.length ? { overOpen: open.map((q) => q.id) } : {}),
        });
        return json(res, 200, result);
      } finally {
        specBusy = false;
      }
    },
    'POST /term': async (req, res) => {
      const body = await bodyOf(req, res);
      if (!body) return undefined;
      const t = st.readState(dir).terms.find((x) => isObj(x) && x.term === body.term);
      if (!t) return json(res, 400, { error: 'There is no such term to agree.' });
      const shownNow = uiSpec.proposedTerms(uiSpec.glossaryTerms(root), [t])[0];
      if ((shownNow && shownNow.state === 'outdated') || (body.def !== undefined && body.def !== t.def)) return json(res, 409, { error: WORD_CHANGED });
      if (pullBusy(res)) return undefined;
      if (specBusy) return json(res, 409, { error: BUSY });
      const r = uiSpec.addTerm(root, { term: t.term, def: t.def, avoid: t.avoid });
      if (r.error) return json(res, 400, { error: r.error });
      notify({ type: 'term-agreed', term: t.term });
      return json(res, 200, { ok: true });
    },
    // The product owner asks Claude to commit the spec changes and push them. Claude does the git work.
    'POST /publish': async (req, res) => {
      const body = await bodyOf(req, res);
      if (!body) return undefined;
      if (!st.isListening(dir, selfListening)) return json(res, 409, { error: 'Claude is not here' });
      if (pullBusy(res)) return undefined;
      if (specBusy) return json(res, 409, { error: BUSY });
      const ch = changes(true);
      if (!ch) return json(res, 400, { error: 'This project is not in git, so there is nothing to commit.' });
      if (!ch.files && !ch.ahead) return json(res, 400, { error: 'There is nothing to commit or push.' });
      const by = userName();
      const { seq } = notify({ type: 'publish', files: ch.files, ahead: ch.ahead, branch: ch.branch, ...(by ? { by } : {}) });
      return json(res, 200, { ok: true, seq });
    },
    // Get latest: this server brings in what the shared copy has and answers at once; the page follows
    // the run in /model. Claude need not be here; when it is, it is told afterwards.
    'POST /pull': async (req, res) => {
      if (restarting) return json(res, 409, { error: UPDATE_RUNNING });
      const body = await bodyOf(req, res);
      if (!body) return undefined;
      const turn = pullTurn;
      const left = await uiPull.leftover(root);
      const half = await uiPull.halfDone(root);
      // A run that started or ended while git answered makes `left` and `half` stale. From here to
      // startPull nothing waits, so two clicks at once cannot both start a run.
      const moved = pull.running || pullTurn !== turn;
      if (!moved) showLeftover(left, half);
      if (specBusy) return json(res, 409, { error: BUSY });
      if (updating || restarting) return json(res, 409, { error: UPDATE_RUNNING });
      if (moved) return json(res, 409, { error: PULLING });
      if (claudeBusy()) return json(res, 409, { error: 'Claude is working on something. Get the latest when it is done.' });
      if (left !== null) return json(res, 409, { error: uiPull.stuckMessage(left) });
      if (half) return json(res, 409, { error: uiPull.HALF_DONE });
      // Anything new blocks a push, not only spec changes, so any of it is worth getting.
      if (!updates.value().spec.behindAll) return json(res, 400, { error: 'There is nothing new to get.' });
      startPull(userName());
      return json(res, 202, { ok: true });
    },
    // Check now: runs the update checks (or joins the one running) and answers with the result.
    'POST /check': async (req, res) => {
      const body = await bodyOf(req, res);
      if (!body) return undefined;
      return json(res, 200, { ok: true, updates: await updates.run() });
    },
    // Update now: the plugin on this computer, then this project's spec tools. The server does it
    // itself (Claude need not be here) and never commits: the new tools show as changes to commit.
    'POST /update': async (req, res) => {
      if (restarting) return json(res, 409, { error: 'An update is already running.' });
      const body = await bodyOf(req, res);
      if (!body) return undefined;
      if (pullBusy(res)) return undefined;
      if (specBusy) return json(res, 409, { error: BUSY });
      if (updating || restarting) return json(res, 409, { error: 'An update is already running.' });
      if (st.pendingEvents(dir).length) return json(res, 409, { error: 'Claude is working on something you sent. Update when it is done.' });
      updating = true;
      try {
        const r = await uiUpdates.selfUpdate(root);
        if (r.result === 'failed') {
          updates.run({ fetch: false });
          return json(res, 409, { error: r.error });
        }
        const restart = r.result === 'done' && r.toolsUpdated;
        changesCache = null;
        const checked = await updates.run({ fetch: false });
        if (restart) restartAfter(res, r.installed);
        return json(res, 200, { ok: true, ...r, restart, claudeHere: st.isListening(dir, selfListening), updates: checked });
      } finally {
        updating = false;
      }
    },
    'POST /name': async (req, res) => {
      const body = await bodyOf(req, res);
      if (!body) return undefined;
      if (!isText(body.name)) return json(res, 400, { error: 'Give your name.' });
      if (pullBusy(res)) return undefined;
      st.writePrefs({ name: body.name.trim() });
      return json(res, 200, { ok: true });
    },
  };
  const PAGE_ONLY = new Set(['POST /answer', 'POST /approve', 'POST /official', 'POST /term', 'POST /name', 'POST /publish', 'POST /pull', 'POST /check', 'POST /update']);

  const handle = async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (!hostAllowed(req)) return json(res, 403, { error: 'unrecognized Host header' });
    if (!tokenOk(u.searchParams.get('t') || req.headers['x-ls-token'])) return json(res, 403, { error: 'missing or invalid token' });
    const key = `${req.method} ${u.pathname}`;
    const route = Object.hasOwn(routes, key) ? routes[key] : null;
    if (!route) return json(res, 404, { error: 'not found' });
    if (PAGE_ONLY.has(key) && !fromPage(req)) return json(res, 403, { error: 'this is accepted only from the page' });
    return route(req, res);
  };

  const srv = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      process.stderr.write(`living-spec: ${req.method} ${req.url.split('?')[0]} failed: ${oneLine(e && e.stack ? e.stack : e)}\n`);
      if (!res.headersSent) json(res, 500, { error: oneLine(e && e.message ? e.message : e) });
      else res.end();
    });
  });

  // An explicit --port wins (0 for ephemeral); otherwise last time's port, so an open tab survives a restart.
  const explicit = opt(o, 'port') !== undefined;
  let attempt = explicit ? Number(o.port) : rememberedPort(dir);
  if (!Number.isInteger(attempt) || attempt < 0 || attempt > 65535) die('--port must be a port number');
  srv.on('error', (e) => {
    if (!srv.listening && !explicit && attempt !== 0 && e.code === 'EADDRINUSE') { attempt = 0; srv.listen(0, '127.0.0.1'); return; }
    die(`server error: ${e.message}`, 1);
  });
  srv.on('listening', () => {
    const { port } = srv.address();
    const url = `http://127.0.0.1:${port}/?t=${token}`;
    selfHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    selfOrigins = selfHosts.map((h) => `http://${h}`);
    fs.writeFileSync(path.join(dir, 'server.json.tmp'), `${JSON.stringify({ url, port, pid: process.pid, started: new Date().toISOString() }, null, 2)}\n`);
    fs.renameSync(path.join(dir, 'server.json.tmp'), path.join(dir, 'server.json'));
    print({ type: 'ready', url });
    if (o.open) openPage(url);
    updates.start();
  });
  // A run of Get latest that died (with the server) leaves its stash, and a git operation may have
  // been left unfinished: the page shows either from the start.
  showLeftover(await uiPull.leftover(root), await uiPull.halfDone(root));
  srv.listen(attempt, '127.0.0.1');
  // server.json stays on exit: it remembers the port, and readers check the pid and probe the server.
  const bye = () => process.exit(0);
  process.on('SIGINT', bye);
  process.on('SIGTERM', bye);
  if (process.platform !== 'win32') process.on('SIGHUP', bye);
  return undefined;
}

// Starts the server as a detached child (output in serve.log), waits until it listens, prints its
// ready line and exits. A server already running is reused.
async function serveDetached(o, root, dir) {
  const running = await runningServer(dir);
  if (running) {
    if (o.open) openPage(running.url);
    return print({ type: 'ready', already: true, url: running.url });
  }
  const log = path.join(dir, 'serve.log');
  const out = fs.openSync(log, 'w');
  const args = [SELF, 'serve', '--root', root];
  if (o.open) args.push('--open');
  if (opt(o, 'port') !== undefined) args.push('--port', opt(o, 'port'));
  const child = spawn(process.execPath, args, { detached: true, stdio: ['ignore', out, out], windowsHide: true });
  fs.closeSync(out);
  let exited = null;
  child.on('exit', (code, signal) => { exited = signal || `exit ${code}`; });
  child.on('error', (e) => { exited = e.message; });
  const deadline = Date.now() + 10000;
  for (;;) {
    const info = readServerFile(dir);
    if (info && info.pid === child.pid && info.url) {
      child.unref();
      return print({ type: 'ready', url: info.url });
    }
    if (exited) die(`the server stopped before it was ready (${exited}); see ${log}`, 1);
    if (Date.now() > deadline) {
      try { process.kill(child.pid); } catch { /* already gone */ }
      die(`the server did not start within 10 s; see ${log}`, 1);
    }
    await sleep(50);
  }
}

async function cmdOpen(o, root, dir) {
  const running = await runningServer(dir);
  if (running) {
    openPage(running.url);
    return print({ type: 'ready', already: true, url: running.url });
  }
  return serveDetached({ ...o, open: true }, root, dir);
}

// Opens the page on its guide for the product owner (Help), starting a server first when none runs.
async function cmdHelp(o, root, dir) {
  let running = await runningServer(dir);
  if (!running) {
    await serveDetached({ ...o, open: false }, root, dir);
    running = readServerFile(dir);
  } else {
    print({ type: 'ready', already: true, url: running.url });
  }
  openPage(`${running.url}#help`);
}

async function cmdUrl(o, root, dir) {
  const secs = o.wait === undefined ? 0 : o.wait === true ? 10 : Number(o.wait);
  if (!Number.isFinite(secs) || secs < 0) die('--wait must be a number of seconds');
  const deadline = Date.now() + secs * 1000;
  let running = await runningServer(dir);
  while (!running && Date.now() < deadline) {
    await sleep(250);
    running = await runningServer(dir);
  }
  if (!running) die(secs ? `no page server started within ${secs} s` : 'no page server is running for this project', 1);
  process.stdout.write(`${running.url}\n`);
}

async function cmdStop(o, root, dir) {
  const running = await runningServer(dir);
  if (!running) die('no page server is running for this project', 1);
  try { process.kill(running.pid); } catch (e) { die(`could not stop the server (pid ${running.pid}): ${e.code || oneLine(e.message)}`, 1); }
  print({ ok: true, stopped: running.pid });
}

// For a Claude without a Monitor: blocks until a send past seq N lands, writing a heartbeat so the page shows Claude is here.
function cmdWait(o, root, dir) {
  const after = opt(o, 'after') !== undefined ? Number(o.after) : st.readState(dir).agent.handled;
  if (!Number.isFinite(after)) die('--after must be a number');
  const timeout = opt(o, 'timeout') !== undefined ? Number(o.timeout) : 480;
  if (!Number.isFinite(timeout)) die('--timeout must be a number of seconds');
  const deadline = Date.now() + timeout * 1000;
  let last = 0;
  return new Promise(() => {
    const tick = () => {
      if (Date.now() - last >= HEARTBEAT_MS) {
        last = Date.now();
        try { st.beat(dir); } catch { /* the next beat */ }
      }
      const ev = st.readEvents(dir).find((e) => Number(e.seq) > after && e.offline !== true);
      if (ev) { print(ev); process.exit(0); }
      if (Date.now() >= deadline) process.exit(3);
      setTimeout(tick, 250);
    };
    tick();
  });
}

// For a Monitor beside a detached server: prints every event past seq N as it lands and writes a heartbeat,
// so the page shows Claude is here. The server does not depend on it: when the Monitor expires and kills
// this, the page stays up and a new watch picks up from agent.handled. It exits 1 when the server stops.
async function cmdWatch(o, root, dir) {
  let after = opt(o, 'after') !== undefined ? Number(o.after) : Number(st.readState(dir).agent.handled) || 0;
  if (!Number.isFinite(after)) die('--after must be a number');
  const running = await runningServer(dir);
  if (!running) die('no page server is running for this project; start one with: node spec/tools/ui.js serve --detach', 1);
  process.stdout.on('error', () => process.exit(0)); // the Monitor is gone
  print({ type: 'watching', after, url: running.url });
  let last = 0;
  let probed = Date.now();
  const tick = async () => {
    if (Date.now() - last >= HEARTBEAT_MS) {
      last = Date.now();
      try { st.beat(dir); } catch { /* the next beat */ }
    }
    let events = [];
    try { events = st.readEvents(dir); } catch { /* the next tick */ }
    for (const ev of events.filter((e) => Number(e.seq) > after && e.offline !== true).sort((a, b) => a.seq - b.seq)) {
      print(ev);
      after = Number(ev.seq);
    }
    if (Date.now() - probed >= 5000) {
      const up = await runningServer(dir);
      probed = Date.now();
      if (!up) {
        print({ type: 'server-stopped', after });
        process.exit(1);
      }
    }
    setTimeout(tick, 250);
  };
  tick();
  return new Promise(() => {});
}

function cmdPending(o, root, dir) {
  for (const ev of st.pendingEvents(dir)) print(ev);
}

// The start of a session in one call: a turn an earlier session left "working" keeps the page's Send
// buttons off, so the status goes back to "waiting" first; then everything not yet handled is printed.
function cmdResume(o, root, dir) {
  try { st.patchFile(dir, '{"agent":{"status":"waiting"}}'); } catch (e) { die(`could not reset the status: ${oneLine(e.message)}`); }
  cmdPending(o, root, dir);
  // An earlier session's questions may still be on the page: a session that does not know them loses them.
  const state = st.readState(dir);
  const open = st.openQuestions(state, st.readEvents(dir)).map(({ askedSeq, ...q }) => q);
  if (open.length) print({ type: 'round', n: state.round.n, questions: open });
  const outdated = uiSpec.proposedTerms(uiSpec.glossaryTerms(root), state.terms).filter((x) => x.state === 'outdated');
  if (outdated.length) print({ type: 'outdated-terms', terms: outdated.map(({ state: s, ...x }) => x) });
}

// PowerShell 5.1 starts what it pipes or writes with a byte-order mark, and writes UTF-16 with `>`.
function decode(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.toString('utf16le', 2);
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.toString('utf8', 3);
  return buf.toString('utf8');
}

function cmdPatch(o, root, dir) {
  let text;
  if (o.file !== undefined) {
    if (o.file === true) die('--file needs a path');
    try { text = decode(fs.readFileSync(path.resolve(o.file))); } catch (e) { die(`cannot read the patch file ${o.file}: ${e.code || oneLine(e.message)}`); }
  } else {
    // tty.isatty, not process.stdin.isTTY: touching process.stdin makes fd 0 non-blocking (EAGAIN below).
    if (tty.isatty(0)) die('no patch: pipe a JSON patch on stdin or pass --file <path>');
    try { text = decode(fs.readFileSync(0)); } catch (e) { die(`cannot read the patch from stdin: ${e.code || oneLine(e.message)}`); }
  }
  if (!text.trim()) die('empty patch');
  let r;
  let glossary = null;
  const meaningNow = (term) => uiSpec.meaningNow(glossary || (glossary = uiSpec.glossaryTerms(root)), term);
  try { r = st.patchFile(dir, text, { meaningNow }); } catch (e) {
    die(e instanceof st.PatchError ? `patch rejected (state unchanged): ${oneLine(e.message)}` : `could not apply the patch: ${oneLine(e.message)}`);
  }
  // One short line, never the state itself: keeping the state out of Claude's context is the point.
  // The ids given to the questions of a round are the exception: Claude needs them.
  print(r);
}

const COMMANDS = { open: cmdOpen, help: cmdHelp, serve: cmdServe, url: cmdUrl, watch: cmdWatch, wait: cmdWait, pending: cmdPending, resume: cmdResume, patch: cmdPatch, stop: cmdStop };

function main() {
  const o = parseArgs(process.argv.slice(2));
  const name = o._[0] || 'open';
  if (!Object.hasOwn(COMMANDS, name)) die('usage: node spec/tools/ui.js [open|help|serve|url|watch|wait|pending|resume|patch|stop] [--root DIR] ...');
  const root = path.resolve(opt(o, 'root') || lib.DEFAULT_ROOT);
  const dir = st.sessionDir(root); // projectKey spawns git: once, here
  Promise.resolve()
    .then(() => COMMANDS[name](o, root, dir))
    .catch((e) => die(oneLine(e && e.message ? e.message : e), 1));
}

if (require.main === module) main();

module.exports = { stdoutIsRead, badActions, withQuestions, commentsByItem };
