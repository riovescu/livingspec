'use strict';
// Shared helpers for the spec tooling. No dependencies: plain Node.
const fs = require('fs');
const path = require('path');

const TYPES = { requirement: 'REQ', decision: 'DEC', constraint: 'CON' };
const KEY_ORDER = [
  'id', 'type', 'status', 'title', 'area', 'governs', 'tests',
  'implements', 'depends-on', 'supersedes', 'superseded-by', 'amends', 'conflicts-with',
  'approver', 'ratified', 'revised', 'built', 'from', 'origins', 'answers', 'sources', 'asked',
];

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

// Walk up from a path until a directory containing spec/records is found.
function findRoot(start) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, 'spec', 'records'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

// Properties that point at other records. They are stored as Obsidian wikilinks
// ("[[DEC-019]]") and read back as plain ids, so plain ids are accepted too.
const LINK_KEYS = ['implements', 'depends-on', 'supersedes', 'superseded-by', 'amends', 'conflicts-with'];

function unquote(s) {
  s = String(s).trim();
  if (/^".*"$/.test(s)) {
    try { return JSON.parse(s); } catch { return s.slice(1, -1); }
  }
  if (/^'.*'$/.test(s)) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

// "[[records/DEC-019|the old one]]" -> "DEC-019"
function idOf(v) {
  let s = String(v).trim().replace(/^\[+|\]+$/g, '');
  s = s.split('|')[0].split('#')[0].trim();
  s = s.split('/').pop().replace(/\.md$/i, '');
  const m = /^((?:REQ|DEC|CON|P|Q)-\d+)/i.exec(s);
  return m ? m[1].toUpperCase() : s;
}

// A `sources` value, as a path relative to spec/sources:
// "[[sources/calls/acme.md|the Acme call]]" or "spec/sources/calls/acme.md" -> "calls/acme.md"
function sourceOf(v) {
  const s = String(v).trim().replace(/^\[\[|\]\]$/g, '').split('|')[0].trim().replace(/\\/g, '/');
  return s.replace(/^\.\//, '').replace(/^spec\//i, '').replace(/^sources\//i, '');
}

function stripComment(line) {
  // A "#" starts a comment at line start or after whitespace, unless it is inside quotes.
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

// Split the inside of an inline list on commas that are outside quotes.
function splitInline(s) {
  const out = [];
  let cur = '';
  let quote = null;
  for (const c of s) {
    if (quote) { cur += c; if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === ',') { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out.map((x) => unquote(x)).filter(Boolean);
}

// Frontmatter is a small subset of YAML, covering what the tools and Obsidian write:
//   key: scalar
//   key: [a, b, c]
//   key:
//     - a
//     - b
function parse(text) {
  text = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---[ \t]*\n?([\s\S]*)$/.exec(text);
  if (!m) return null;
  const meta = {};
  let open = null; // key whose value may continue as a block list
  for (const raw of m[1].split('\n')) {
    const line = stripComment(raw);
    if (!line.trim()) continue;
    const item = /^\s*-\s+(.*)$/.exec(line) || /^\s*-\s*$/.exec(line);
    if (item && open) {
      if (!Array.isArray(meta[open])) meta[open] = [];
      const v = unquote(item[1] || '');
      if (v) meta[open].push(v);
      continue;
    }
    const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    const val = line.slice(i + 1).trim();
    open = null;
    if (val === '' || val === 'null' || val === '~') {
      meta[key] = '';
      open = key;
    } else if (val.startsWith('[') && val.endsWith(']') && !/^\[\[[^\]]*\]\]$/.test(val)) {
      meta[key] = splitInline(val.slice(1, -1));
    } else {
      meta[key] = unquote(val);
    }
  }
  for (const k of LINK_KEYS) {
    if (Array.isArray(meta[k])) meta[k] = meta[k].map(idOf).filter(Boolean);
    else if (meta[k]) meta[k] = idOf(meta[k]);
  }
  return { meta, body: m[2] };
}

// Quote a scalar only when plain YAML would misread it.
function scalar(v) {
  const s = String(v);
  if (/^[A-Za-z0-9_.\/-][A-Za-z0-9 _.\/()+-]*$/.test(s) && !/\s$/.test(s) && !/^(true|false|null|yes|no|~)$/i.test(s)) return s;
  return JSON.stringify(s);
}

function stringify(meta, body) {
  const keys = KEY_ORDER.filter((k) => k in meta)
    .concat(Object.keys(meta).filter((k) => !KEY_ORDER.includes(k)));
  const lines = [];
  for (const k of keys) {
    const v = meta[k];
    if (v === undefined || v === null || v === '') continue;
    const fmt = LINK_KEYS.includes(k) ? (x) => `"[[${x}]]"` : scalar;
    if (Array.isArray(v)) {
      if (v.length) lines.push(`${k}: [${v.map(fmt).join(', ')}]`);
    } else {
      lines.push(`${k}: ${fmt(v)}`);
    }
  }
  return `---\n${lines.join('\n')}\n---\n${body.replace(/^\n+/, '')}`;
}

// Normalise a frontmatter value to an array.
function list(v) {
  if (Array.isArray(v)) return v;
  if (v === undefined || v === null || v === '') return [];
  return [v];
}

function loadDir(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.md'))
    .sort()
    .map((f) => {
      const file = path.join(dir, f);
      const parsed = parse(fs.readFileSync(file, 'utf8'));
      return { file, name: f, meta: parsed ? parsed.meta : null, body: parsed ? parsed.body : '' };
    });
}

// The command line of a small tool: { values, words, help } from argv, or { error }. `flags` are the
// names that take a value; anything else starting with "-" is refused, so a mistyped flag never ends
// up in a title.
function parseFlags(argv, flags) {
  const values = {};
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') return { help: true, values, words };
    if (!a.startsWith('--')) { words.push(a); continue; }
    const name = a.slice(2);
    if (!flags.includes(name)) return { error: `unknown option ${a}` };
    const v = argv[++i];
    if (v === undefined || v.startsWith('--')) return { error: `${a} needs a value` };
    values[name] = v;
  }
  return { values, words };
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'untitled';
}

// Glob to RegExp. Supports **, *, ? against forward-slash paths relative to the repo root.
function globToRegex(glob) {
  const g = String(glob).replace(/\\/g, '/').replace(/^\.\//, '');
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        if (g[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`, 'i');
}

// A `governs` entry may name another repository: "backend:api/reports/**" -> { repo: 'backend', glob }.
// Without a name it is about the spec's own repository (repo ''). CORE.md lists the names (repos.js).
function repoOf(entry) {
  const s = String(entry).trim();
  const m = /^([A-Za-z0-9][\w.-]+):(.+)$/.exec(s);
  return m ? { repo: m[1], glob: m[2] } : { repo: '', glob: s };
}

function rel(root, file) {
  return path.relative(root, file).replace(/\\/g, '/');
}

// Agreed records whose `governs` globs match the given repo-relative path.
// `repo` names the repository the path is in ('' is the spec's own); a glob only matches paths of its own.
function governing(root, relPath, repo = '') {
  const p = String(relPath).replace(/\\/g, '/').replace(/^\.\//, '');
  const here = String(repo).toLowerCase();
  const hit = (entry) => {
    const g = repoOf(entry);
    return g.repo.toLowerCase() === here && globToRegex(g.glob).test(p);
  };
  return loadDir(path.join(root, 'spec', 'records'))
    .filter((r) => r.meta && r.meta.status === 'agreed')
    .filter((r) => list(r.meta.governs).some(hit));
}

// The record graph. Edges out of a record: implements, depends-on.
// `dependants(id)` walks them backwards: everything that would be affected if `id` changed.
function graph(root) {
  const records = loadDir(path.join(root, 'spec', 'records')).filter((r) => r.meta && r.meta.id);
  const byId = new Map(records.map((r) => [r.meta.id, r]));
  const incoming = (id, key) => records.filter((r) => list(r.meta[key]).includes(id));
  function dependants(id, onlyAgreed = true) {
    const seen = new Map(); // id -> { record, depth, via }
    const queue = [[id, 0]];
    while (queue.length) {
      const [cur, depth] = queue.shift();
      for (const key of ['depends-on', 'implements']) {
        for (const r of incoming(cur, key)) {
          if (onlyAgreed && r.meta.status !== 'agreed') continue;
          if (r.meta.id === id || seen.has(r.meta.id)) continue;
          seen.set(r.meta.id, { record: r, depth: depth + 1, via: `${key} ${cur}` });
          queue.push([r.meta.id, depth + 1]);
        }
      }
    }
    return [...seen.values()];
  }
  return { records, byId, incoming, dependants };
}

// What follows "- **<label>**:" on the first such line of CORE.md, or null when there is none.
function coreLine(root, label) {
  let text;
  try { text = fs.readFileSync(path.join(root, 'spec', 'CORE.md'), 'utf8'); } catch { return null; }
  const re = new RegExp(`^\\s*(?:[-*+]\\s*)?\\*\\*${label}:?\\*\\*\\s*:?`, 'i');
  for (const line of text.split(/\r?\n/)) {
    const head = re.exec(line);
    if (head) return line.slice(head[0].length).trim();
  }
  return null;
}

// Who the requirements are written for, when that is not a product owner who is no developer: the
// "Requirements are read by" line of CORE.md. '' when there is none, or it is still the placeholder (in
// italics). With readers named, a requirement may use the names they use: an endpoint, a command, a setting.
function readers(root) {
  const text = coreLine(root, 'Requirements are read by') || '';
  if (/^_.*_$/.test(text)) return '';
  return text.replace(/^[`*]+|[`*]+$/g, '').replace(/\.$/, '').trim();
}

// The proposals a record came from: `from`, the last one, and `origins`, those it was amended from before.
function originsOf(meta) {
  return [...new Set([...list(meta && meta.origins), ...list(meta && meta.from)].map(idOf).filter((id) => /^P-\d+$/.test(id)))];
}

function today() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// A requirement counts as built when `built` is set and is not older than `revised`: the work was
// finished after the wording last changed. No `revised` means the wording never changed. YYYY-MM-DD
// strings compare as dates.
function isBuilt(meta) {
  const built = meta && meta.built ? String(meta.built) : '';
  if (!built) return false;
  const revised = meta.revised ? String(meta.revised) : '';
  return !revised || built >= revised;
}

module.exports = {
  TYPES, LINK_KEYS, DEFAULT_ROOT, findRoot, parse, stringify, scalar, stripComment, idOf, sourceOf, list, loadDir, slug, parseFlags,
  globToRegex, repoOf, rel, governing, coreLine, readers, graph, originsOf, today, isBuilt,
};
