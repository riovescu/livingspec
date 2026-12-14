'use strict';
// A proposal that is ratified becomes a record with another id, and the proposal's file goes. Links to the
// proposal would then lead nowhere, so ratify.js points them at the record. Every proposal a record came
// from is known (`from`, `origins`), so links left over from earlier ratifications are put right as well.
// Only links change: an id mentioned as plain text stays, as do sources and review comments.
const fs = require('fs');
const path = require('path');
const { LINK_KEYS, loadDir, originsOf, idOf } = require('./lib');
const { sidecarOf, readSidecar } = require('./comments');

// [[P-012]], [[proposals/P-012.md#Why|the idea]]: folder, id, extension, the rest
const LINK = /\[\[((?:[^[\]|#\n]*\/)?)(P-\d+)(\.md)?((?:#[^[\]|\n]*)?(?:\|[^[\]\n]*)?)\]\]/gi;
const PLAIN = /(?<![\w-])P-\d+(?![\w-])/g;

// Where links may be: the records, proposals and questions, the core and the glossary.
function linkFiles(root) {
  const spec = path.join(root, 'spec');
  return ['records', 'proposals', 'questions'].flatMap((d) => loadDir(path.join(spec, d)).map((f) => f.file))
    .concat(['CORE.md', 'GLOSSARY.md'].map((f) => path.join(spec, f)).filter((f) => fs.existsSync(f)));
}

const openProposals = (root) => new Set(loadDir(path.join(root, 'spec', 'proposals'))
  .flatMap((p) => [idOf(p.name), p.meta && p.meta.id ? idOf(p.meta.id) : '']).filter(Boolean));

// P-id -> record id, for every proposal that became a record. A proposal that still exists is not in it;
// one that two records claim is in `ambiguous` instead.
function originMap(root) {
  const open = openProposals(root);
  const map = new Map();
  const ambiguous = new Set();
  for (const r of loadDir(path.join(root, 'spec', 'records'))) {
    if (!r.meta || !r.meta.id) continue;
    for (const p of originsOf(r.meta)) {
      if (open.has(p)) continue;
      if (map.has(p) && map.get(p) !== r.meta.id) ambiguous.add(p);
      map.set(p, r.meta.id);
    }
  }
  for (const p of ambiguous) map.delete(p);
  return { map, ambiguous, open };
}

// Calls fn(id, whole, folder, ext, rest) for every link to a proposal; what it returns replaces the link.
function eachLink(text, fn) {
  return text.replace(LINK, (whole, folder, id, ext, rest) => {
    if (folder && !/(^|\/)proposals\/$/i.test(folder)) return whole;
    const out = fn(id.toUpperCase(), folder, ext, rest);
    return out === undefined ? whole : out;
  });
}

// The text with every link to a proposal in `map` pointing at its record.
function rewrite(text, map) {
  const link = (s) => eachLink(s, (id, folder, ext, rest) => {
    const to = map.get(id);
    if (!to) return undefined;
    const tail = rest.toUpperCase() === `|${id}` ? `|${to}` : rest;
    return `[[${folder.replace(/proposals\/$/i, 'records/')}${to}${ext || ''}${tail}]]`;
  });
  const m = /^(﻿?---\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))([\s\S]*)$/.exec(text);
  if (!m) return link(text);
  let key = '';
  const front = m[2].split('\n').map((line) => {
    const k = /^([\w-]+)\s*:/.exec(line);
    if (k) key = k[1];
    if (key === 'id' || key === 'from' || key === 'origins') return line;
    const linked = link(line);
    // The keys that point at records may hold a plain id.
    return LINK_KEYS.includes(key) ? linked.replace(PLAIN, (id) => map.get(id) || id) : linked;
  }).join('\n');
  return m[1] + front + m[3] + link(m[4]);
}

// Rewrites every file that links to a ratified proposal. `before(file, oldText, newText)` runs ahead of each
// write. Returns { files, warnings }.
function relink(root, { before } = {}) {
  const { map, ambiguous } = originMap(root);
  const files = [];
  const warnings = [];
  for (const file of linkFiles(root)) {
    const old = fs.readFileSync(file, 'utf8');
    const where = path.relative(root, file).replace(/\\/g, '/');
    const gone = new Set();
    eachLink(old, (id) => {
      if (ambiguous.has(id)) warnings.push(`${where}: links [[${id}]], which two records say they came from; point it at the right one`);
      else if (map.has(id)) gone.add(id);
    });
    const text = rewrite(old, map);
    if (text === old) continue;
    if (before) before(file, old, text);
    fs.writeFileSync(file, text);
    files.push(file);
    const sidecar = sidecarOf(file);
    const items = fs.existsSync(sidecar) ? readSidecar(fs.readFileSync(sidecar, 'utf8')) || [] : [];
    const quoting = items.filter((c) => !c.resolved && [...gone].some((id) => String(c.quote || '').toUpperCase().includes(id)));
    if (quoting.length) warnings.push(`${where}: ${quoting.length} open comment(s) quote a link that was rewritten; check where they are anchored`);
  }
  return { files, warnings: [...new Set(warnings)] };
}

// Links to proposals that are not there any more: [{ id, record }], `record` being what it became, if known.
function dangling(text, { map, open }) {
  const out = new Map();
  eachLink(text, (id) => { if (!open.has(id)) out.set(id, map.get(id) || ''); });
  return [...out].map(([id, record]) => ({ id, record }));
}

module.exports = { originMap, rewrite, relink, dangling };
