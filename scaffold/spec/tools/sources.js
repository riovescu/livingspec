#!/usr/bin/env node
'use strict';
// Raw material for the spec lives in spec/sources/: meeting transcripts, customer calls, tickets,
// old PRDs. A source is evidence that something was said, never agreement, and it is never edited
// after it is added. This tool says which sources still need ingesting and keeps the ingest log.
//
//   node spec/tools/sources.js                                         list every source and its state
//   node spec/tools/sources.js --done <path> [--produced P-012,Q-004]  record that a source was ingested
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DEFAULT_ROOT, sourceOf, today } = require('./lib');

const LOG = 'LOG.md';
const HEADER = [
  '# Ingest log',
  '',
  '<!-- Written by spec/tools/sources.js. One line per ingest, oldest first. Do not edit by hand. -->',
  '',
  '',
].join('\n');

const dirOf = (root) => path.join(root, 'spec', 'sources');

// Every source file, as a forward-slash path relative to spec/sources.
function files(root) {
  const out = [];
  (function walk(dir, base) {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const r = base ? `${base}/${e.name}` : e.name;
      if (e.isDirectory()) { walk(path.join(dir, e.name), r); continue; }
      if (r === LOG || /\.review\.ya?ml$/i.test(e.name)) continue;
      out.push(r);
    }
  })(dirOf(root), '');
  return out.sort();
}

// Line endings are ignored, so a checkout with a different autocrlf setting is not a change.
function hashOf(file) {
  const text = fs.readFileSync(file).toString('latin1').replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(text, 'latin1').digest('hex').slice(0, 16);
}

// path -> the latest log entry for it
function readLog(root) {
  const entries = new Map();
  const file = path.join(dirOf(root), LOG);
  if (!fs.existsSync(file)) return entries;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^- (\d{4}-\d\d-\d\d) · (.+?) · ([0-9a-f]{16}) · (.*)$/.exec(line);
    if (m) entries.set(sourceOf(m[2]), { date: m[1], hash: m[3], produced: m[4].trim() });
  }
  return entries;
}

// state: new (never ingested) | changed (edited since its ingest) | ingested | missing (ingested, then deleted)
function status(root) {
  const log = readLog(root);
  const present = files(root);
  const out = present.map((p) => {
    const e = log.get(p);
    if (!e) return { path: p, state: 'new' };
    const state = e.hash === hashOf(path.join(dirOf(root), p)) ? 'ingested' : 'changed';
    return { path: p, state, date: e.date, produced: e.produced };
  });
  for (const [p, e] of log) {
    if (!present.includes(p)) out.push({ path: p, state: 'missing', date: e.date, produced: e.produced });
  }
  return out;
}

// Resolve a `sources` value to a file in spec/sources. Obsidian may write a link by file name alone.
function resolve(root, value) {
  const want = sourceOf(value);
  const all = files(root);
  if (all.includes(want)) return want;
  const byName = all.filter((p) => p.split('/').pop() === want);
  return byName.length === 1 ? byName[0] : null;
}

function markDone(root, value, produced) {
  const p = resolve(root, value);
  if (!p) throw new Error(`no source "${sourceOf(value)}" in spec/sources`);
  const file = path.join(dirOf(root), LOG);
  if (!fs.existsSync(file)) fs.writeFileSync(file, HEADER);
  const what = produced.length ? produced.join(', ') : 'nothing new';
  fs.appendFileSync(file, `- ${today()} · [[sources/${p}]] · ${hashOf(path.join(dirOf(root), p))} · ${what}\n`);
  return p;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const root = DEFAULT_ROOT;
  const i = args.indexOf('--done');
  if (i >= 0) {
    const target = args[i + 1];
    const j = args.indexOf('--produced');
    const produced = j >= 0 ? String(args[j + 1] || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean) : [];
    const bad = produced.filter((id) => !/^(P|Q)-\d+$/.test(id));
    if (!target || target.startsWith('--') || bad.length) {
      console.error('usage: node spec/tools/sources.js --done <path under spec/sources> [--produced P-012,Q-004]');
      if (bad.length) console.error(`error: not a proposal or question id: ${bad.join(', ')}`);
      process.exit(1);
    }
    try {
      const p = markDone(root, target, produced);
      console.log(`logged spec/sources/${p}: ${produced.length ? produced.join(', ') : 'nothing new'}`);
    } catch (e) {
      console.error(`error: ${e.message}`);
      process.exit(1);
    }
    process.exit(0);
  }

  const all = status(root);
  if (!all.length) { console.log('No sources in spec/sources.'); process.exit(0); }
  const label = {
    new: 'new      ', changed: 'CHANGED  ', missing: 'MISSING  ', ingested: 'ingested ',
  };
  for (const state of ['new', 'changed', 'missing', 'ingested']) {
    for (const s of all.filter((x) => x.state === state)) {
      const tail = s.date ? ` · ${s.date} · ${s.produced}` : '';
      console.log(`${label[state]}spec/sources/${s.path}${tail}`);
    }
  }
  const count = (st) => all.filter((x) => x.state === st).length;
  if (count('changed')) console.log('\nCHANGED: edited after it was ingested. Sources are not edited; restore it, or add the correction as a new source.');
  if (count('missing')) console.log('\nMISSING: ingested, then deleted. Records may still cite it; restore it from git.');
  console.log(`\n${count('new')} waiting to be ingested, ${count('ingested')} ingested.`);
}

module.exports = { files, status, resolve, markDone, readLog, hashOf };
