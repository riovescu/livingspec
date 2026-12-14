#!/usr/bin/env node
'use strict';
// Review comments kept by Sidemark (or any MRSF tool) in sidecar files beside spec documents:
// spec/records/REQ-012.md has its comments in spec/records/REQ-012.md.review.yaml.
// Claude acts only on threads that tag @claude, through /living-spec:comments.
//
//   node spec/tools/comments.js          list the tagged threads still waiting for Claude
//   node spec/tools/comments.js --all    list every open thread
//
// The reader understands the shape Sidemark writes (a flat `comments:` list of maps). It is
// enough to find threads and their state; Claude reads and edits the YAML itself.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SUFFIX = '.review.yaml';
const TAG = /@claude\b/i;
const CLAUDE = /^claude\b/i;

const sidecarOf = (note) => note + SUFFIX;

function findSidecars(root) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.toLowerCase().endsWith('.md' + SUFFIX)) out.push(p);
    }
  };
  walk(path.join(root, 'spec'));
  return out.sort();
}

const unquote = (v) => {
  const s = String(v || '').trim();
  if (s.length >= 2 && s[0] === '"' && s.endsWith('"')) {
    try { return JSON.parse(s); } catch { /* not strict JSON: fall back to the two escapes Sidemark writes */ }
    return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  if (s.length >= 2 && s[0] === "'" && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
};
const lead = (l) => l.length - l.trimStart().length;
const blank = (l) => !l.trim() || /^\s*#/.test(l);

// The value of a field from its lines (the text after "key:" first, then the lines under it).
// A `|` block scalar reads back as its text; a single-line value is unquoted; anything else stays raw.
function valueOf(block) {
  if (!block || !block.length) return '';
  const lines = block.slice();
  while (lines.length > 1 && !lines[lines.length - 1].trim()) lines.pop();
  const head = /^\|([+-]?)\s*$/.exec(lines[0]);
  if (head) {
    const body = block.slice(1);
    let n = body.length;
    while (n && !body[n - 1].trim()) n--;
    const content = body.slice(0, n);
    const first = content.find((l) => l.trim());
    const indent = first ? lead(first) : 0;
    const text = content.map((l) => (l.trim() ? l.slice(indent) : '')).join('\n');
    if (head[1] === '-' || !content.length) return text;
    return text + '\n'.repeat(head[1] === '+' ? 1 + body.length - n : 1);
  }
  if (lines.length === 1) return unquote(lines[0]);
  return block.join('\n');
}

// Locate the `comments:` list. Returns null when the file is not shaped as expected.
function region(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const at = lines.findIndex((l) => /^comments:/.test(l));
  if (at < 0) return { lines, at: -1, start: lines.length, end: lines.length, indent: null };
  const rest = lines[at].slice('comments:'.length).trim();
  if (rest === '[]') return { lines, at, start: at + 1, end: at + 1, indent: null, empty: true };
  if (rest && !rest.startsWith('#')) return null;
  let indent = null;
  let end = at + 1;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) { continue; }
    // a comment-looking line deeper than the items belongs to one (e.g. a "# heading" inside a block scalar)
    if (indent !== null && /^\s*#/.test(l) && lead(l) > indent.length) { end = i + 1; continue; }
    if (blank(l)) { continue; }
    if (indent === null) {
      const m = /^(\s*)-(\s|$)/.exec(l);
      if (!m) return null;
      indent = m[1];
    }
    const n = lead(l);
    if (n < indent.length || (n === indent.length && !/^\s*-(\s|$)/.test(l))) break;
    end = i + 1;
  }
  return { lines, at, start: at + 1, end, indent: indent === null ? '' : indent };
}

// Split the list into items with their top-level fields. `raw` keeps the item's lines.
function readSidecar(text) {
  const r = region(text);
  if (!r) return null;
  const items = [];
  let cur = null;
  let fieldCol = null;
  let field = null;
  for (let i = r.start; i < r.end; i++) {
    const l = r.lines[i];
    const dash = new RegExp(`^${r.indent}-(\\s+|$)`).exec(l);
    if (dash) {
      cur = { index: items.length, raw: [l], fields: {}, blocks: {} };
      items.push(cur);
      const m = /^([\w-]+):\s*(.*)$/.exec(l.slice(dash[0].length));
      fieldCol = m ? dash[0].length : null; // a bare "-" puts the first field on the next line
      field = m ? m[1] : null;
      if (m) { cur.fields[m[1]] = m[2]; cur.blocks[m[1]] = [m[2]]; }
      continue;
    }
    if (!cur) continue;
    cur.raw.push(l);
    if (fieldCol === null && !blank(l)) fieldCol = lead(l);
    if (!blank(l) && lead(l) === fieldCol) {
      const m = /^([\w-]+):\s*(.*)$/.exec(l.trim());
      if (m) { field = m[1]; cur.fields[m[1]] = m[2]; cur.blocks[m[1]] = [m[2]]; continue; }
    }
    if (field) cur.blocks[field].push(l);
  }
  return items.map((it) => ({
    index: it.index,
    id: unquote(it.fields.id),
    author: unquote(it.fields.author),
    timestamp: unquote(it.fields.timestamp),
    replyTo: unquote(it.fields.reply_to),
    resolved: unquote(it.fields.resolved) === 'true',
    text: valueOf(it.blocks.text),
    quote: unquote(it.fields.selected_text),
    decided: /^\s+result:\s*["']?(accepted|declined)/m.test((it.blocks.x_suggestion || []).join('\n')),
    suggestion: 'x_suggestion' in it.fields,
    kind: unquote(it.fields.x_living_spec) || null,
  }));
}

function threads(items) {
  const byId = new Map(items.map((c) => [c.id, c]));
  const rootOf = (c) => {
    const seen = new Set();
    while (c.replyTo && byId.has(c.replyTo) && !seen.has(c.id)) { seen.add(c.id); c = byId.get(c.replyTo); }
    return c;
  };
  const map = new Map();
  for (const c of items) {
    const r = rootOf(c);
    if (!map.has(r.id)) map.set(r.id, { root: r, comments: [] });
    map.get(r.id).comments.push(c);
  }
  const t = (c) => { const n = Date.parse(c.timestamp); return Number.isNaN(n) ? null : n; };
  for (const th of map.values()) {
    th.comments.sort((a, b) => (t(a) !== null && t(b) !== null && t(a) !== t(b) ? t(a) - t(b) : a.index - b.index));
    th.open = !th.root.resolved && !th.root.decided;
    const tagged = th.comments.filter((c) => TAG.test(c.text) && !CLAUDE.test(c.author));
    const last = tagged[tagged.length - 1];
    th.taggedBy = last ? last.author : null;
    th.waiting = Boolean(last) && th.open &&
      !th.comments.slice(th.comments.indexOf(last) + 1).some((c) => CLAUDE.test(c.author));
  }
  return [...map.values()];
}

// Every thread across the spec, with the note it belongs to. Unreadable sidecars are reported.
function allThreads(root) {
  const out = [];
  const unreadable = [];
  for (const file of findSidecars(root)) {
    const items = readSidecar(fs.readFileSync(file, 'utf8'));
    if (!items) { unreadable.push(file); continue; }
    for (const th of threads(items)) out.push({ file, note: file.slice(0, -SUFFIX.length), ...th });
  }
  return { threads: out, unreadable };
}

// Point a sidecar's `document:` at a note's new path, keeping however the path was written.
function retarget(text, fromNote, toNote) {
  const tail = (p) => `${path.basename(path.dirname(p))}/${path.basename(p)}`;
  return text.replace(/^(document:[ \t]*)(["']?)(.*?)\2([ \t]*)$/m, (m, key, q, v, sp) => {
    let nv = v;
    if (v.endsWith(tail(fromNote))) nv = v.slice(0, -tail(fromNote).length) + tail(toNote);
    else if (v.endsWith(path.basename(fromNote))) nv = v.slice(0, -path.basename(fromNote).length) + path.basename(toNote);
    return `${key}${q}${nv}${q}${sp}`;
  });
}

// Append the comments of `src` to those of `target`. Returns null if either is not plain enough to merge safely.
function merge(target, src) {
  const t = region(target);
  const s = region(src);
  if (!t || !s || s.at < 0) return null;
  const items = s.lines.slice(s.start, s.end);
  while (items.length && !items[items.length - 1].trim()) items.pop();
  if (!items.length) return target;
  const to = t.indent !== null && !t.empty && t.at >= 0 ? t.indent : s.indent;
  const moved = [];
  for (const l of items) {
    if (!l.trim()) { moved.push(''); continue; }
    if (!l.startsWith(s.indent)) return null;
    moved.push(to + l.slice(s.indent.length));
  }
  const lines = t.lines.slice();
  if (t.at < 0) {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push('comments:', ...moved, '');
  } else {
    if (t.empty) lines[t.at] = 'comments:';
    lines.splice(t.end, 0, ...moved);
  }
  const out = lines.join('\n');
  return /\r\n/.test(target) ? out.replace(/\n/g, '\r\n') : out;
}

// Move a note's sidecar along with the note. Returns 'moved', 'merged', 'kept' (could not merge) or null.
function moveSidecar(fromNote, toNote) {
  const src = sidecarOf(fromNote);
  if (!fs.existsSync(src)) return null;
  const text = retarget(fs.readFileSync(src, 'utf8'), fromNote, toNote);
  const dest = sidecarOf(toNote);
  if (!fs.existsSync(dest)) {
    fs.writeFileSync(dest, text);
    fs.unlinkSync(src);
    return 'moved';
  }
  const merged = merge(fs.readFileSync(dest, 'utf8'), text);
  if (merged === null) return 'kept';
  fs.writeFileSync(dest, merged);
  fs.unlinkSync(src);
  return 'merged';
}

// --- Writing ---------------------------------------------------------------------------------

const KINDS = ['discuss', 'change'];
const INDICATOR = /^[@*&!|>'"%[{\]}`,?-]/;
const NUMBERISH = /^([+.]?\d[\d.:_eE+-]*|0[xXoO]\w+)$/; // numbers and dates, which YAML would not read as text
const RESERVED = /^(true|false|null|yes|no|on|off|y|n|~)$/i;
const UNSAFE = /[\x00-\x1f\x7f\u{2028}\u{2029}]/u; // control characters (tab included) and line separators

// A single-line YAML scalar: plain when that is safe, JSON-quoted (valid YAML) otherwise.
function scalar(s) {
  const risky = s === '' || /[:#]/.test(s) || /^\s|\s$/.test(s) || INDICATOR.test(s) ||
    RESERVED.test(s) || NUMBERISH.test(s) || UNSAFE.test(s);
  return risky ? JSON.stringify(s) : s;
}

// The `text:` field. Multi-line text becomes a `|-` block scalar; text a block scalar cannot hold
// faithfully (leading whitespace, trailing newline, whitespace-only lines, control characters) is quoted.
function textField(pad, text) {
  const t = text.replace(/\r\n?/g, '\n');
  if (!t.includes('\n')) return [`${pad}text: ${scalar(t)}`];
  const lines = t.split('\n');
  const first = lines.find((l) => l.trim());
  const safe = first !== undefined && !/^[ \t]/.test(first) && !t.endsWith('\n') &&
    !lines.some((l) => l && !l.trim()) && !/[\x00-\x08\x0b-\x1f\x7f\u{2028}\u{2029}]/u.test(t);
  if (!safe) return [`${pad}text: ${JSON.stringify(t)}`];
  return [`${pad}text: |-`, ...lines.map((l) => (l ? `${pad}  ${l}` : ''))];
}

// The note's path relative to the nearest ancestor folder called `spec`; the basename when there is none.
function documentOf(note) {
  const abs = path.resolve(note);
  for (let dir = path.dirname(abs); ; dir = path.dirname(dir)) {
    if (path.basename(dir) === 'spec') return path.relative(dir, abs).split(path.sep).join('/');
    if (path.dirname(dir) === dir) return path.basename(abs);
  }
}

// Add a comment to a note's sidecar, creating the sidecar when there is none. Existing bytes are left
// alone and the file's line ending is kept. A root carries x_living_spec (`kind`,
// default discuss; `kind: null` writes an ordinary thread without it); a reply carries reply_to.
function addComment(note, { author, text, kind, replyTo } = {}) {
  if (typeof author !== 'string' || !author.trim()) throw new Error('addComment needs an author');
  if (typeof text !== 'string') throw new Error('addComment needs text');
  if (!replyTo && kind !== undefined && kind !== null && !KINDS.includes(kind)) throw new Error(`kind must be one of ${KINDS.join(', ')}`);
  const file = sidecarOf(note);
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  let r = null;
  if (existing !== null) {
    const items = readSidecar(existing);
    r = items && region(existing);
    if (!r) throw new Error(`${file} is not shaped like a Sidemark sidecar; not writing to it`);
    if (replyTo && !items.some((c) => c.id === replyTo)) throw new Error(`reply target ${replyTo} is not in ${file}`);
  } else if (replyTo) {
    throw new Error(`reply target ${replyTo} is not in ${file}`);
  }

  const id = crypto.randomUUID();
  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const hasItems = r !== null && r.end > r.start;
  const indent = hasItems ? r.indent : '  ';
  const pad = `${indent}  `;
  const item = [
    `${indent}- id: ${id}`,
    `${pad}author: ${scalar(author)}`,
    `${pad}timestamp: ${timestamp}`,
    ...textField(pad, text),
    `${pad}resolved: false`,
    ...(replyTo ? [`${pad}reply_to: ${scalar(replyTo)}`] : kind === null ? [] : [`${pad}x_living_spec: ${kind || 'discuss'}`]),
  ];

  if (existing === null) {
    const created = ['mrsf_version: "1.0"', `document: ${scalar(documentOf(note))}`, 'comments:', ...item, ''];
    fs.writeFileSync(file, created.join('\n'));
  } else {
    const lines = r.lines.slice();
    if (r.at < 0) {
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      lines.push('comments:', ...item, '');
    } else {
      if (r.empty) lines[r.at] = 'comments:';
      lines.splice(r.end, 0, ...item);
    }
    const out = lines.join('\n');
    fs.writeFileSync(file, /\r\n/.test(existing) ? out.replace(/\n/g, '\r\n') : out);
  }
  return { id };
}

module.exports = { SUFFIX, sidecarOf, findSidecars, readSidecar, threads, allThreads, retarget, merge, moveSidecar, addComment };

if (require.main === module) {
  const root = require('./lib').DEFAULT_ROOT;
  const all = process.argv.includes('--all');
  const { threads: list, unreadable } = allThreads(root);
  const shown = list.filter((th) => (all ? th.open : th.waiting));
  const relp = (f) => path.relative(root, f).replace(/\\/g, '/');
  const clip = (s) => (s.length > 60 ? `${s.slice(0, 57)}...` : s);
  if (!shown.length) console.log(all ? 'No open review threads.' : 'No review threads are waiting for @claude.');
  for (const th of shown) {
    const what = th.root.suggestion ? 'suggestion' : 'comment';
    const who = th.waiting ? `, tagged by ${th.taggedBy}` : '';
    const kind = th.root.kind ? ` · ${th.root.kind}` : '';
    console.log(`${relp(th.note)} · ${what} ${th.root.id} on "${clip(th.root.quote || '(no passage)')}" · ${th.comments.length} comment(s)${who}${kind}`);
  }
  for (const f of unreadable) console.log(`warning: could not read ${relp(f)}; it is not shaped like a Sidemark sidecar`);
}
