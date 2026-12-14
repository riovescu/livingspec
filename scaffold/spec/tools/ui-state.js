'use strict';
// Live session state for the web page: what lives outside the repo, under
// $LIVING_SPEC_HOME (default ~/.living-spec)/<project-key>/.
//   state.json      Claude's side (threads, the live round, proposed terms, agent status),
//                   changed only through patches; roundN, the last round number, is the tool's own
//   events.jsonl    what the page sent, one JSON line each, numbered by seq
//   listener.json   the heartbeat of whoever is waiting for events
//   approvals.json  the wording hash each approval was given against (a list when several wordings count)
// plus ui.json in the home itself (the user's prefs).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const LISTENER_FRESH_MS = 30 * 1000;
// How long a "working" status keeps Claude present without a heartbeat; the page uses the same limit.
const WORKING_FRESH_MS = 10 * 60 * 1000;

class PatchError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PatchError';
  }
}
const bad = (msg) => { throw new PatchError(msg); };

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const isText = (v) => isStr(v) && v !== '';
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();
const clone = (v) => structuredClone(v);

// ---- where things live ----

function home() {
  return process.env.LIVING_SPEC_HOME || path.join(os.homedir(), '.living-spec');
}

// "C:/work/x" -> "C-work-x": each run of slashes, backslashes and colons becomes one "-"; leading ones are dropped.
function keyOf(p) {
  return String(p).replace(/[/\\:]+/g, '-').replace(/^-+/, '');
}

// One key per repository, shared by its worktrees and subfolders: the parent of the git common dir.
// Outside git (or when git fails) it is the repo root itself.
function projectKey(root) {
  let base = path.resolve(root);
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      .toString().trim();
    if (common) base = path.dirname(common);
  } catch { /* not a git repo, or no git: use the root */ }
  return keyOf(base) || 'root';
}

function sessionDir(root) {
  const dir = path.join(home(), projectKey(root));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// ---- files ----

function writeJson(file, value) {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
  return Buffer.byteLength(text);
}

// The parsed file, or undefined when it is missing or not valid JSON.
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; }
}

// ---- state ----

const defaultState = () => ({ agent: { status: 'waiting', handled: 0 }, threads: {}, round: null, terms: [], note: null });

function readState(dir) {
  const file = path.join(dir, 'state.json');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return defaultState();
    throw e;
  }
  let state;
  try { state = JSON.parse(text); } catch (e) { bad(`state.json is not valid JSON: ${e.message.split('\n')[0]}`); }
  if (!isObj(state)) bad('state.json is not a JSON object');
  // A patch can delete a key (null); readers always get the full shape back, so fill the defaults in here.
  const d = defaultState();
  return { ...d, ...state, agent: { ...d.agent, ...(isObj(state.agent) ? state.agent : {}) } };
}

const TOP_KEYS = ['agent', 'threads', 'round', 'terms', 'note'];
const noProto = (k, where) => { if (k === '__proto__') bad(`${where} cannot have a key named __proto__`); };

// The state with the patch applied; the arguments are not changed. `null` deletes a key at any level.
function applyPatch(state, patch, now = new Date()) {
  if (!isObj(patch)) bad('the patch must be a JSON object');
  if (!isObj(state)) bad('the state is not an object');
  const stamp = now.toISOString();
  const out = clone(state);
  const p = clone(patch);
  for (const [k, v] of Object.entries(p)) {
    if (!TOP_KEYS.includes(k)) bad(`unknown key "${k}" in the patch (allowed: ${TOP_KEYS.join(', ')})`);
    if (v === null) { delete out[k]; continue; }
    if (k === 'agent') {
      if (!isObj(v)) bad('agent in a patch must be an object');
      const agent = isObj(out.agent) ? out.agent : {};
      for (const [ak, av] of Object.entries(v)) {
        noProto(ak, 'agent');
        if (av === null) delete agent[ak];
        else agent[ak] = av;
      }
      if (v.status != null && v.since == null) agent.since = stamp;
      out.agent = agent;
    } else if (k === 'threads') {
      if (!isObj(v)) bad('threads in a patch must be an object keyed by item id');
      const threads = isObj(out.threads) ? out.threads : {};
      for (const [id, messages] of Object.entries(v)) {
        noProto(id, 'threads');
        if (messages === null) { delete threads[id]; continue; }
        if (!Array.isArray(messages)) bad(`threads.${id} in a patch must be a list of messages to append`);
        if (threads[id] !== undefined && !Array.isArray(threads[id])) bad(`threads.${id} in state.json is not a list`);
        const stamped = messages.map((m) => (isObj(m) && m.at == null ? { ...m, at: stamp } : m));
        threads[id] = [...(threads[id] || []), ...stamped];
      }
      out.threads = threads;
    } else if (k === 'terms') {
      if (!Array.isArray(v)) bad('terms in a patch must be a list of { term, def, avoid }');
      const terms = Array.isArray(out.terms) ? out.terms : [];
      for (const t of v) {
        if (!isObj(t) || !isText(t.term)) bad('every term in a patch needs a text "term"');
        const i = terms.findIndex((x) => isObj(x) && x.term === t.term);
        if (t.drop === true) { if (i >= 0) terms.splice(i, 1); continue; }
        if (i >= 0) terms[i] = t; else terms.push(t);
      }
      out.terms = terms;
    } else if (k === 'round') {
      if (!isObj(v)) bad('round in a patch must be an object { n, questions }');
      out.round = v;
    } else {
      out[k] = v; // note
    }
  }
  return out;
}

// ---- rounds ----
// Every question Claude ever asked on the page keeps an id of its own, so an answer, a thread or a draft can
// never end up on another question: the tool gives the ids (R<round>-<question>), from a counter (`roundN`)
// that only grows. An open question of the product owner (Q-…) keeps its own id.

const Q_ID = /^Q-\d+$/;
const liveQuestions = (state) => (isObj(state.round) && Array.isArray(state.round.questions) ? state.round.questions.filter(isObj) : []);
const maxSeq = (events) => events.reduce((m, e) => Math.max(m, Number(e.seq) || 0), 0);
const actionsOf = (e) => (Array.isArray(e.actions) ? e.actions.filter(isObj) : []);

// The seq of the last answer to a question given after it was asked; 0 when there is none.
function answerSeq(q, events) {
  const after = Number(q.askedSeq) || 0;
  return events.reduce((m, e) => {
    const seq = Number(e.seq) || 0;
    const hit = seq > after && ((e.type === 'answered' && e.q === q.id) || actionsOf(e).some((a) => a.type === 'round-answer' && a.q === q.id));
    return hit ? Math.max(m, seq) : m;
  }, 0);
}

// The questions of the live round nobody has answered yet.
function openQuestions(state, events) {
  return liveQuestions(state).filter((q) => q.status !== 'answered' && !answerSeq(q, events));
}

// The highest round number used so far.
const lastRound = (state) => (Number.isInteger(state.roundN) ? state.roundN : 0);

// The round a patch asks for, with the ids given and the questions it keeps recognised: { round, roundN, ids }.
// Throws when the patch would lose a question nobody answered, or gives a question another one's id.
function settleRound(state, patch, events) {
  const wanted = patch.round === null ? { questions: [] } : patch.round;
  if (!isObj(wanted)) bad('round in a patch must be an object { questions, drop? }');
  const { drop = [], ...rest } = wanted;
  if (!Array.isArray(drop) || !drop.every(isStr)) bad('round.drop must be a list of question ids');
  const live = liveQuestions(state);
  const questions = rest.questions === undefined ? live.filter((q) => !drop.includes(q.id)) : rest.questions;
  if (!Array.isArray(questions)) bad('round.questions must be a list');
  const handled = Math.max(...[state, patch].map((s) => Number(isObj(s.agent) && s.agent.handled) || 0));
  const title = (q) => String(q.title === undefined ? '' : q.title).trim();
  const used = new Set();
  const fresh = [];
  const out = questions.map((given, i) => {
    if (!isObj(given)) bad(`round.questions[${i}] must be an object`);
    const { askedSeq, ...q } = given; // ours to stamp
    let was;
    if (q.id === undefined || q.id === null) {
      was = live.find((l) => !used.has(l.id) && title(l) === title(q) && !questions.some((o) => isObj(o) && o.id === l.id));
      q.id = was ? was.id : undefined;
    } else {
      was = live.find((l) => l.id === q.id);
      if (!Q_ID.test(q.id)) {
        if (!was) bad(`round.questions[${i}]: ${oneLine(q.id)} is not in the live round; leave "id" out of a new question and it gets one`);
        if (title(was) !== title(q)) bad(`round.questions[${i}]: ${q.id} is already the question "${oneLine(title(was))}"; leave "id" out of a new question and it gets one`);
      }
      if (used.has(q.id)) bad(`round.questions[${i}]: ${oneLine(q.id)} is in the round twice`);
    }
    if (q.id !== undefined) used.add(q.id);
    if (!was) { fresh.push(q); q.askedSeq = maxSeq(events); return q; }
    if (was.askedSeq !== undefined) q.askedSeq = was.askedSeq;
    // Kept open after an answer Claude has dealt with: it is being asked again.
    const answered = answerSeq(was, events);
    if (q.status !== 'answered' && answered && answered <= handled) q.askedSeq = answered;
    return q;
  });

  const lost = live.filter((l) => !used.has(l.id) && !drop.includes(l.id) && !Q_ID.test(l.id) && l.status !== 'answered' && !answerSeq(l, events));
  if (lost.length) {
    bad(`${lost.map((l) => `${l.id} ("${oneLine(title(l))}")`).join(', ')} ${lost.length === 1 ? 'is' : 'are'} still unanswered: keep ${lost.length === 1 ? 'it' : 'them'} in round.questions, `
      + `or let go of ${lost.length === 1 ? 'it' : 'them'} with "round":{"drop":${JSON.stringify(lost.map((l) => l.id))},"questions":[…]}`);
  }

  const last = lastRound(state);
  if (!out.length) return { round: null, roundN: last, ids: [] };
  const n = fresh.length ? last + 1 : state.round.n;
  fresh.filter((q) => q.id === undefined).forEach((q, i) => { q.id = `R${n}-${i + 1}`; });
  return { round: { ...rest, n, questions: out }, roundN: Math.max(last, fresh.length ? n : 0), ids: out.map((q) => q.id) };
}

// Throws a PatchError when the state is not the shape the page reads.
function validateState(state) {
  if (!isObj(state)) bad('the state must be an object');
  if ('agent' in state) {
    const a = state.agent;
    if (!isObj(a)) bad('agent must be an object');
    if ('status' in a && a.status !== 'waiting' && a.status !== 'working') bad('agent.status must be "waiting" or "working"');
    if ('handled' in a && !(Number.isInteger(a.handled) && a.handled >= 0)) bad('agent.handled must be a whole number');
    if ('since' in a && !isStr(a.since)) bad('agent.since must be a time string');
  }
  if ('threads' in state) {
    if (!isObj(state.threads)) bad('threads must be an object keyed by item id');
    for (const [id, list] of Object.entries(state.threads)) {
      if (!Array.isArray(list)) bad(`threads.${id} must be a list of messages`);
      list.forEach((m, i) => {
        const at = `threads.${id}[${i}]`;
        if (!isObj(m)) bad(`${at} must be an object`);
        if (m.who !== 'user' && m.who !== 'agent') bad(`${at}.who must be "user" or "agent"`);
        if (!isStr(m.text)) bad(`${at}.text must be a string`);
        if (m.at !== undefined && !isStr(m.at)) bad(`${at}.at must be a time string`);
      });
    }
  }
  if ('round' in state && state.round !== null) {
    const r = state.round;
    if (!isObj(r)) bad('round must be an object or null');
    if (!Array.isArray(r.questions)) bad('round.questions must be a list');
    r.questions.forEach((q, i) => {
      const at = `round.questions[${i}]`;
      if (!isObj(q)) bad(`${at} must be an object`);
      if (!isText(q.id)) bad(`${at} needs an id`);
      if (!isText(q.title)) bad(`${at} needs a title`);
      if (!isObj(q.rec)) bad(`${at} needs a rec`);
      if ('options' in q && !Array.isArray(q.options)) bad(`${at}.options must be a list`);
      if ('status' in q && q.status !== 'open' && q.status !== 'answered') bad(`${at}.status must be "open" or "answered"`);
      if ('about' in q && !(Array.isArray(q.about) && q.about.every(isText))) bad(`${at}.about must be a list of ids, such as "P-012" or "area:publish"`);
    });
  }
  if ('terms' in state) {
    if (!Array.isArray(state.terms)) bad('terms must be a list');
    state.terms.forEach((t, i) => {
      const at = `terms[${i}]`;
      if (!isObj(t)) bad(`${at} must be an object`);
      if (!isText(t.term)) bad(`${at} needs a term`);
      if (!isText(t.def)) bad(`${at} needs a def`);
      if ('avoid' in t && !(Array.isArray(t.avoid) && t.avoid.every(isStr))) bad(`${at}.avoid must be a list of words`);
    });
  }
  if ('note' in state && state.note !== null && !isStr(state.note)) bad('note must be a string');
}

// Parse, apply, validate, then write state.json.tmp and rename it over state.json.
// Any failure throws a PatchError and leaves state.json untouched.
// `meaningNow(term)`, when given, is what the glossary says about a term: kept as `was` on each term the patch
// proposes, so a later change of the glossary shows.
function patchFile(dir, patchText, { meaningNow } = {}) {
  let patch;
  try { patch = JSON.parse(patchText); } catch (e) { bad(`the patch is not valid JSON: ${e.message.split('\n')[0]}`); }
  const state = readState(dir);
  let settled = null;
  if (isObj(patch) && patch.round !== undefined) {
    settled = settleRound(state, patch, readEvents(dir));
    patch = { ...patch, round: settled.round };
  }
  const next = applyPatch(state, patch, new Date());
  if (settled) next.roundN = settled.roundN;
  const proposed = isObj(patch) && Array.isArray(patch.terms) ? patch.terms.filter(isObj).map((x) => x.term) : [];
  for (const term of (Array.isArray(next.terms) ? next.terms : []).filter((x) => isObj(x) && proposed.includes(x.term))) {
    delete term.was; // ours to stamp
    if (meaningNow) term.was = meaningNow(term.term);
  }
  validateState(next);
  const bytes = writeJson(path.join(dir, 'state.json'), next);
  return { ok: true, bytes, ...(settled && settled.round ? { round: { n: settled.round.n, ids: settled.ids } } : {}) };
}

// ---- events ----

const eventsFile = (dir) => path.join(dir, 'events.jsonl');

function readEvents(dir) {
  let text;
  try { text = fs.readFileSync(eventsFile(dir), 'utf8'); } catch (e) {
    // Only "no file yet" is an empty log: any other error must not make appendEvent restart seq at 1.
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const ev = JSON.parse(line);
      if (isObj(ev)) out.push(ev);
    } catch { /* a torn or corrupt line: skip */ }
  }
  return out;
}

// Appends one line numbered after the highest seq on file; returns that seq.
function appendEvent(dir, ev) {
  const seq = readEvents(dir).reduce((m, e) => Math.max(m, Number(e.seq) || 0), 0) + 1;
  const line = JSON.stringify({ ...ev, at: ev.at == null ? new Date().toISOString() : ev.at, type: ev.type == null ? 'send' : ev.type, seq });
  const file = eventsFile(dir);
  fs.mkdirSync(dir, { recursive: true });
  let lead = '';
  try {
    const { size } = fs.statSync(file);
    if (size > 0) {
      const fd = fs.openSync(file, 'r');
      try {
        const last = Buffer.alloc(1);
        fs.readSync(fd, last, 0, 1, size - 1);
        if (last[0] !== 0x0a) lead = '\n'; // a torn last line: keep the new event on its own line
      } finally { fs.closeSync(fd); }
    }
  } catch { /* no file yet */ }
  fs.appendFileSync(file, `${lead}${line}\n`);
  return seq;
}

// What the agent has not handled yet: after agent.handled, and not written while nobody listened.
function pendingEvents(dir) {
  const state = readState(dir);
  const handled = Number(state.agent && state.agent.handled) || 0;
  return readEvents(dir).filter((e) => Number(e.seq) > handled && e.offline !== true);
}

// ---- listener ----

function beat(dir) {
  writeJson(path.join(dir, 'listener.json'), { at: new Date().toISOString(), pid: process.pid });
}

// Claude is here when it waits for events (a fresh heartbeat), or when it patched "working" in the
// last WORKING_FRESH_MS: in wait mode the heartbeat stops while Claude handles a long turn.
function isListening(dir, selfListening) {
  if (selfListening) return true;
  const l = readJson(path.join(dir, 'listener.json'));
  const at = isObj(l) ? Date.parse(l.at) : NaN;
  if (Number.isFinite(at) && Date.now() - at <= LISTENER_FRESH_MS) return true;
  const s = readJson(path.join(dir, 'state.json'));
  const agent = isObj(s) && isObj(s.agent) ? s.agent : {};
  const since = isStr(agent.since) ? Date.parse(agent.since) : NaN;
  return agent.status === 'working' && Number.isFinite(since) && Date.now() - since <= WORKING_FRESH_MS;
}

// ---- approvals ----

// { get, set, delete } over approvals.json. get returns undefined (never null) for an unknown id:
// ui-spec's clearStaleApprovals leaves an approval alone when no hash is stored.
function approvalStore(dir) {
  const file = path.join(dir, 'approvals.json');
  const load = () => {
    const a = readJson(file);
    return isObj(a) ? a : {};
  };
  return {
    get(id) {
      const a = load();
      const v = Object.hasOwn(a, id) ? a[id] : undefined;
      return isStr(v) || (Array.isArray(v) && v.length && v.every(isStr)) ? v : undefined;
    },
    set(id, hash) {
      const a = load();
      a[id] = hash;
      writeJson(file, a);
    },
    delete(id) {
      const a = load();
      if (!Object.hasOwn(a, id)) return;
      delete a[id];
      writeJson(file, a);
    },
  };
}

// ---- prefs ----

const prefsFile = () => path.join(home(), 'ui.json');

function readPrefs() {
  const p = readJson(prefsFile());
  return { name: isObj(p) && isStr(p.name) ? p.name : '' };
}

function writePrefs(prefs) {
  writeJson(prefsFile(), { name: isStr(prefs && prefs.name) ? prefs.name : '' });
}

module.exports = {
  PatchError, home, projectKey, sessionDir, readState, applyPatch, validateState, patchFile,
  openQuestions, appendEvent, readEvents, pendingEvents, beat, isListening, approvalStore, readPrefs, writePrefs,
};
