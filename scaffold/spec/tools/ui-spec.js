'use strict';
// Read model for the product owner's web page: open questions, area groups (the legacy `features`
// field), named feature workspaces, recently agreed requirements, glossary terms, and record lookup.
// Workspaces are read-only coordination metadata; they never grant an approval or redefine a record.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DEFAULT_ROOT, loadDir, scalar, stripComment, isBuilt, list, coreLine } = require('./lib');
const { readFeatures } = require('./features');

const RECENT_DAYS = 14;

// "work-order" -> "Work order", "" -> "Other"
function areaName(area) {
  const s = String(area || '').trim().replace(/-/g, ' ');
  return s ? s[0].toUpperCase() + s.slice(1) : 'Other';
}

// Split a body into its "## " sections: [{ name, text, start, end }], where start..end are line indexes.
function sections(body) {
  const lines = String(body).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let cur = null;
  lines.forEach((line, i) => {
    const m = /^## (.*)$/.exec(line);
    if (m) {
      if (cur) cur.end = i;
      cur = { name: m[1].trim(), start: i, end: lines.length };
      out.push(cur);
    }
  });
  for (const s of out) s.text = lines.slice(s.start + 1, s.end).join('\n').trim();
  return { lines, list: out };
}

function sectionText(parsed, name) {
  const s = parsed.list.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return s ? s.text : '';
}

// The body without the "## Proposal notes" section, which is dropped on ratification.
function bodyWithoutNotes(parsed) {
  const notes = parsed.list.find((x) => /^proposal notes$/i.test(x.name));
  const lines = notes ? parsed.lines.slice(0, notes.start).concat(parsed.lines.slice(notes.end)) : parsed.lines;
  return lines.join('\n').trim();
}

// "### A. Keep all" blocks inside "## Options".
function parseOptions(text) {
  const options = [];
  let cur = null;
  for (const line of text.split('\n')) {
    const m = /^### ([A-Z])\.\s+(.*)$/.exec(line);
    if (m) {
      cur = { k: m[1], name: m[2].trim(), lines: [] };
      options.push(cur);
    } else if (cur) {
      cur.lines.push(line);
    }
  }
  return options.map((o) => ({ k: o.k, name: o.name, text: o.lines.join('\n').trim() }));
}

function toQuestion(q) {
  const parsed = sections(q.body);
  const answer = sectionText(parsed, 'Answer');
  return {
    id: q.meta.id,
    title: q.meta.title || '',
    area: q.meta.area || '',
    blocking: q.meta.blocking || '',
    asked: q.meta.asked || '',
    status: q.meta.status || 'open',
    why: sectionText(parsed, 'Why we are asking'),
    situation: sectionText(parsed, 'Situation'),
    options: parseOptions(sectionText(parsed, 'Options')),
    recommendation: sectionText(parsed, 'Recommendation'),
    answer: /^_Write here/.test(answer) ? '' : answer,
  };
}

function toProposal(p) {
  const parsed = sections(p.body);
  const body = bodyWithoutNotes(parsed);
  return {
    id: p.meta.id,
    title: p.meta.title || '',
    statement: sectionText(parsed, 'Statement'),
    body,
    approver: p.meta.approver || '',
    // Same test as ratify.js, on the whole body: a TODO left in Proposal notes also blocks ratifying.
    ready: !/\bTODO\b/.test(p.body),
  };
}

function toRequirement(r) {
  const parsed = sections(r.body);
  return {
    id: r.meta.id,
    title: r.meta.title || '',
    statement: sectionText(parsed, 'Statement'),
    body: bodyWithoutNotes(parsed),
    ratified: r.meta.ratified || '',
    // Empty when the wording changed after it was built: that wording has not been built yet.
    built: isBuilt(r.meta) ? String(r.meta.built) : '',
  };
}

// A record or proposal of any type, for looking it up.
function toLookup(r, kind) {
  return {
    kind,
    type: r.meta.type || '',
    area: String(r.meta.area || '').trim(),
    status: kind === 'proposal' ? 'proposed' : r.meta.status || '',
    ...toRequirement(r),
    implements: list(r.meta.implements),
    dependsOn: list(r.meta['depends-on']),
    supersededBy: list(r.meta['superseded-by']),
  };
}

// YYYY-MM-DD for `n` days before today, in local time.
function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const pad = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// The glossary's entries, { term, def, avoid, start, end }: start..end are its lines in the file. An entry
// runs from its "**Term**:" line to a blank line, a heading or the next entry.
function glossaryEntries(text) {
  const out = [];
  let cur = null;
  text.split(/\r?\n/).forEach((line, i) => {
    const m = /^\*\*(.+?)\*\*:(.*)$/.exec(line);
    if (m) {
      cur = { term: m[1].trim(), text: m[2].trim(), start: i, end: i + 1 };
      out.push(cur);
    } else if (!line.trim() || /^(#|<!--)/.test(line)) {
      cur = null;
    } else if (cur) {
      cur.text += ` ${line.trim()}`;
      cur.end = i + 1;
    }
  });
  return out.map(({ text: t, ...e }) => {
    const [def, not = ''] = t.split(/\s*_Not:_\s*/);
    return { term: e.term, def: def.trim(), avoid: not.replace(/\.\s*$/, '').split(',').map((s) => s.trim()).filter(Boolean), start: e.start, end: e.end };
  });
}

function glossaryTerms(root) {
  const file = path.join(root, 'spec', 'GLOSSARY.md');
  return fs.existsSync(file) ? glossaryEntries(fs.readFileSync(file, 'utf8')) : [];
}

const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// What a term means, for comparing: case, spacing, a final period and where a link leads do not count.
function meaningOf(t) {
  const plain = (s) => String(s || '').replace(/\[\[[^\]|]*(?:\|([^\]]*))?\]\]/g, (m, alias) => `[[${alias || ''}]]`)
    .replace(/\s+/g, ' ').trim().replace(/\.$/, '').toLowerCase();
  return [plain(t.def), ...(Array.isArray(t.avoid) ? t.avoid : []).map(plain).filter(Boolean).sort()].join(' | ');
}

// What the glossary says about a term now, as `was` on a proposed term; '' when it is not there.
function meaningNow(glossary, term) {
  const e = glossary.find((g) => sameName(g.term, term));
  return e ? meaningOf(e) : '';
}

// The proposed terms with what they are to the glossary as it is now:
//   new       not in it
//   changed   in it with another meaning (`current`), the one there was when the term was proposed
//   outdated  the glossary was changed since: Claude has to look at it again
// A term that is in it as proposed is settled, and left out.
function proposedTerms(glossary, terms) {
  const out = [];
  for (const t of Array.isArray(terms) ? terms : []) {
    if (!t || !t.term) continue;
    const e = glossary.find((g) => sameName(g.term, t.term));
    const now = e ? meaningOf(e) : '';
    if (now === meaningOf(t)) continue;
    const { was, ...term } = t;
    const current = e ? { current: { def: e.def, avoid: e.avoid } } : {};
    if (e && was !== undefined && was !== now) out.push({ ...term, state: 'outdated', ...current });
    else out.push({ ...term, state: e ? 'changed' : 'new', ...current });
  }
  return out;
}
const waitingTerms = (glossary, terms) => proposedTerms(glossary, terms).filter((t) => t.state !== 'outdated');

// The first http(s) address on the "Preview site" line of CORE.md; '' for the placeholder or anything else.
function previewUrl(root) {
  const m = /https?:\/\/[^\s)>\]]+/.exec(coreLine(root, 'Preview site') || '');
  // People wrap an address in backticks, bold or italics, or end the sentence with it.
  return m ? m[0].replace(/[.,;:!?'"`*_)\]]+$/, '') : '';
}

// What "built" means in a project with no preview site: the "Built means" line of CORE.md, as plain
// words. '' when there is none, or when it is still the placeholder (all in italics).
const BUILT_MEANS_MAX = 200;
function builtMeans(root) {
  const text = coreLine(root, 'Built means') || '';
  if (/^_.*_$/.test(text)) return '';
  return text.replace(/^[`*]+|[`*]+$/g, '').replace(/\.$/, '').trim().slice(0, BUILT_MEANS_MAX);
}

function readModel(root = DEFAULT_ROOT) {
  const load = (dir) => loadDir(path.join(root, 'spec', dir)).filter((f) => f.meta && f.meta.id);

  const questions = load('questions').filter((q) => (q.meta.status || 'open') === 'open').map(toQuestion);
  const allProposals = load('proposals');
  const allRecords = load('records');
  const proposals = allProposals.filter((p) => p.meta.type === 'requirement');
  const agreed = allRecords.filter((r) => r.meta.type === 'requirement' && r.meta.status === 'agreed');

  const areas = new Map();
  const featureFor = (area) => {
    const key = String(area || '').trim();
    if (!areas.has(key)) {
      areas.set(key, { area: key, name: areaName(key), proposals: [], agreed: [], blockers: [], drafts: [], approvedCount: 0, state: 'waiting' });
    }
    return areas.get(key);
  };

  for (const p of proposals) featureFor(p.meta.area).proposals.push(toProposal(p));
  for (const r of agreed) featureFor(r.meta.area).agreed.push(toRequirement(r));
  for (const q of questions) featureFor(q.area).blockers.push({ id: q.id, title: q.title });

  for (const f of areas.values()) {
    const ready = f.proposals.filter((p) => p.ready);
    f.drafts = f.proposals.filter((p) => !p.ready).map((p) => ({ id: p.id, title: p.title }));
    f.approvedCount = ready.filter((p) => p.approver).length;
    if (ready.length && f.approvedCount === ready.length) f.state = 'approved';
    else if (!f.proposals.length && f.agreed.length) f.state = 'agreed';
    else f.state = 'waiting';
  }

  // Named areas alphabetically, "Other" last.
  const features = [...areas.values()].sort((a, b) => (a.area === '') - (b.area === '') || a.area.localeCompare(b.area));

  const cutoff = daysAgo(RECENT_DAYS);
  const done = agreed.map(toRequirement)
    .filter((r) => r.ratified >= cutoff)
    .sort((a, b) => b.ratified.localeCompare(a.ratified) || b.id.localeCompare(a.id));

  const records = allRecords.map((r) => toLookup(r, 'record')).concat(allProposals.map((p) => toLookup(p, 'proposal')));
  const workspaces = readFeatures(root);

  return { questions, features, done, records, glossary: glossaryTerms(root).map(({ term, def, avoid }) => ({ term, def, avoid })), preview: previewUrl(root), builtMeans: builtMeans(root),
    featureWorkspaces: workspaces.features, featureErrors: workspaces.errors, featureWarnings: workspaces.warnings };
}

// ---- The product owner's direct writes ----------------------------------------------------------

// Edits a spec file in place, line by line: only the lines a change names are touched, so frontmatter
// comments, empty keys, key order, a BOM and CRLF line endings all survive.
// `change({ set, body })` calls `set(key, value)` for each frontmatter key to write and may return a
// new body (LF line endings), or undefined to keep it.
function editFile(file, change) {
  const raw = fs.readFileSync(file, 'utf8');
  const bom = raw.startsWith('﻿') ? '﻿' : '';
  const crlf = raw.includes('\r\n');
  const text = raw.slice(bom.length).replace(/\r\n/g, '\n');
  const m = /^(---\n)([\s\S]*?)(\n---[ \t]*(?:\n|$))([\s\S]*)$/.exec(text);
  if (!m) throw new Error(`${file} has no frontmatter`);
  const lines = m[2].split('\n');
  const body = change({ set: (key, value) => setKey(lines, key, value), body: m[4] });
  let out = m[1] + lines.join('\n') + m[3] + (body === undefined ? m[4] : body);
  if (crlf) out = out.replace(/\n/g, '\r\n');
  fs.writeFileSync(file, bom + out);
}

// Sets one top-level key in a list of frontmatter lines; '' leaves the key empty. A trailing
// "# comment" on the key's line stays, at its column when there is room. A missing key is added last.
function setKey(lines, key, value) {
  const v = value === '' ? '' : ` ${scalar(value)}`;
  const at = lines.findIndex((l) => l.startsWith(`${key}:`) || l.startsWith(`${key} :`));
  if (at < 0) {
    if (value !== '') lines.push(`${key}:${v}`);
    return;
  }
  const line = lines[at];
  const code = stripComment(line);
  const comment = line.slice(code.length);
  const head = `${key}:${v}`;
  lines[at] = comment ? head + ' '.repeat(Math.max(code.length - head.length, 2)) + comment : head;
  // An empty key may hold a block list on the lines below it: that is part of the old value.
  if (!code.slice(code.indexOf(':') + 1).trim()) {
    while (at + 1 < lines.length && /^\s*-(\s|$)|^\s+\S/.test(lines[at + 1])) lines.splice(at + 1, 1);
  }
}

function answerQuestion(root, id, { option, text } = {}) {
  const found = loadDir(path.join(root, 'spec', 'questions')).find((q) => q.meta && q.meta.id === id);
  if (!found) return { error: `There is no question ${id}.` };
  if ((found.meta.status || 'open') !== 'open') return { error: 'This question has already been answered.' };

  const parsed = sections(found.body);
  const lines = [];
  if (option) {
    const opt = parseOptions(sectionText(parsed, 'Options')).find((o) => o.k === String(option).toUpperCase());
    if (!opt) return { error: `This question has no option ${option}.` };
    lines.push(`**${opt.k}. ${opt.name}**`);
  }
  const extra = String(text || '').replace(/\r\n/g, '\n').trim();
  if (extra) lines.push(...(lines.length ? [''] : []), extra);
  if (!lines.length) return { error: 'Write an answer or pick an option.' };

  editFile(found.file, ({ set, body }) => {
    set('status', 'answered');
    const p = sections(body);
    const s = p.list.find((x) => x.name.toLowerCase() === 'answer');
    if (!s) return `${body.replace(/\s+$/, '')}\n\n## Answer\n\n${lines.join('\n')}\n`;
    const out = p.lines.slice(0, s.start + 1).concat('', lines);
    const tail = p.lines.slice(s.end);
    return out.concat(tail.length ? ['', ...tail] : ['']).join('\n');
  });
  return { ok: true };
}

// Hash of the wording the product owner approved: title and body, without the proposal notes.
function wordingHash(proposal) {
  const body = String(proposal.body).replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(`${proposal.title}\n${body}`).digest('hex');
}

const sameArea = (a, b) => String(a || '').trim() === String(b || '').trim();

// The open questions of a feature, as the sentences that say what holds it up.
function openQuestionProblems(root, area) {
  return loadDir(path.join(root, 'spec', 'questions'))
    .filter((q) => q.meta && q.meta.id && (q.meta.status || 'open') === 'open' && sameArea(q.meta.area, area))
    .map((q) => `Answer "${q.meta.title || 'an open question'}" first.`);
}

// Approves the feature's requirement proposals, or only those in `ids`. An open question in the feature
// holds up every one of them; a draft holds up only itself (and so the whole feature).
function approveArea(root, area, name, store, ids) {
  const who = String(name || '').trim();
  if (!who) return { error: 'Say who is approving.' };

  let files = loadDir(path.join(root, 'spec', 'proposals'))
    .filter((p) => p.meta && p.meta.id && p.meta.type === 'requirement' && sameArea(p.meta.area, area));
  if (ids) {
    const want = new Set(ids);
    files = files.filter((p) => want.has(p.meta.id));
    if (files.length !== want.size) return { error: `That requirement is not one of the new ones in ${areaName(area)}.` };
  }
  if (!files.length) return { error: `There is nothing to approve in ${areaName(area)}.` };

  const items = files.map((f) => ({ file: f.file, p: toProposal(f) }));
  const drafts = items.filter((i) => !i.p.ready);

  const problems = openQuestionProblems(root, area)
    .concat(drafts.map((d) => `"${d.p.title || 'A requirement'}" is still a draft.`));
  if (problems.length) return { error: problems.join(' ') };

  const approved = [];
  for (const { file, p } of items) {
    if (p.approver) continue;
    editFile(file, ({ set }) => { set('approver', who); });
    store.set(p.id, wordingHash(p));
    approved.push(p.id);
  }
  return { approved };
}

// Removes the approver from every proposal whose wording changed since it was approved.
function clearStaleApprovals(root, store) {
  const cleared = [];
  for (const f of loadDir(path.join(root, 'spec', 'proposals'))) {
    if (!f.meta || !f.meta.id || !f.meta.approver) continue;
    const stored = store.get(f.meta.id);
    // Several wordings may be approved: ratifying another proposal rewrites the links to it.
    if (stored === undefined || [].concat(stored).includes(wordingHash(toProposal(f)))) continue;
    // Emptied, not deleted: the line and its comment stay, so the file changes by one line.
    editFile(f.file, ({ set }) => { set('approver', ''); });
    store.delete(f.meta.id);
    cleared.push(f.meta.id);
  }
  return cleared;
}

// Agrees a term: adds it to the glossary, or gives the one that is there its new meaning.
function addTerm(root, { term, def, avoid } = {}) {
  const name = String(term || '').trim();
  const meaning = String(def || '').trim();
  if (!name) return { error: 'Give the term.' };
  if (!meaning) return { error: 'Say what the term means.' };
  const existing = glossaryTerms(root).find((t) => sameName(t.term, name));
  if (existing && meaningOf(existing) === meaningOf({ def: meaning, avoid })) {
    return { error: `"${name}" is already in the glossary.` };
  }

  const not = (avoid || []).map((a) => String(a).trim()).filter(Boolean);
  let line = `**${name}**: ${meaning}${not.length ? ` _Not:_ ${not.join(', ')}` : ''}`;
  if (!line.endsWith('.')) line += '.';

  const file = path.join(root, 'spec', 'GLOSSARY.md');
  const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '# Glossary\n';
  const crlf = raw.includes('\r\n');
  const eol = (s) => (crlf ? s.replace(/\n/g, '\r\n') : s);
  if (existing) {
    // A new meaning takes the place of the old one, under the name the glossary already has.
    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    lines.splice(existing.start, existing.end - existing.start, line.replace(`**${name}**`, () => `**${existing.term}**`));
    fs.writeFileSync(file, eol(lines.join('\n')));
    return { ok: true };
  }
  const kept = raw.replace(/\r\n/g, '\n').split('\n').filter((l) => !/^_No terms yet.*_\s*$/.test(l)).join('\n').trimEnd();
  const out = `${kept}\n\n${line}\n`;
  fs.writeFileSync(file, eol(out));
  return { ok: true };
}

module.exports = { editFile, readModel, areaName, answerQuestion, approveArea, openQuestionProblems, toProposal, wordingHash, clearStaleApprovals, addTerm, glossaryTerms, meaningNow, proposedTerms, waitingTerms, previewUrl, builtMeans };
