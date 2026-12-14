#!/usr/bin/env node
'use strict';
// Turns a proposal into an agreed record. This is the only supported way a record changes.
// It is meant to be run by a person (through /living-spec:ratify), never by the agent on its own.
//
//   node spec/tools/ratify.js P-007
//   node spec/tools/ratify.js P-007 --allow-conflict
const fs = require('fs');
const path = require('path');
const { TYPES, DEFAULT_ROOT, parse, stringify, list, loadDir, rel, graph, idOf, originsOf, today } = require('./lib');
const { write } = require('./build-index');
const { sidecarOf, moveSidecar } = require('./comments');
const { relink } = require('./links');
const { toProposal, wordingHash, glossaryTerms, proposedTerms } = require('./ui-spec');
const { testWarnings } = require('./named-tests');
const st = require('./ui-state');

function fail(msg) { console.error(`error: ${msg}`); process.exit(1); }

const args = process.argv.slice(2);
const allowConflict = args.includes('--allow-conflict');
const id = args.find((a) => /^P-\d+$/i.test(a));
if (!id) fail('usage: node spec/tools/ratify.js P-<number> [--allow-conflict]');

const root = DEFAULT_ROOT;
const recordsDir = path.join(root, 'spec', 'records');
const proposalsDir = path.join(root, 'spec', 'proposals');

const proposal = loadDir(proposalsDir).find((p) => p.meta && String(p.meta.id).toUpperCase() === id.toUpperCase());
if (!proposal) fail(`no proposal ${id} in spec/proposals`);

const pm = proposal.meta;
if (!TYPES[pm.type]) fail(`${id}: type must be one of ${Object.keys(TYPES).join(', ')}`);
for (const k of ['title', 'area']) if (!pm[k]) fail(`${id}: missing "${k}"`);
if (!/^## Statement\b/m.test(proposal.body)) fail(`${id}: missing "## Statement" section`);
if (!/^## Why\b/m.test(proposal.body)) fail(`${id}: missing "## Why" section`);
if (/\bTODO\b/.test(proposal.body)) fail(`${id}: still contains TODO placeholders`);

// Requirements are the product owner's. They cannot be agreed without their name on them.
const approver = pm.approver || '';
if (pm.type === 'requirement' && !approver) {
  fail(`${id} is a requirement and has no "approver".\n` +
    'Requirements are agreed by the product owner. They set the approver property to their name,\n' +
    'in Obsidian or through /living-spec:interview, and then it can be ratified.');
}
const answers = list(pm.answers).map(idOf);

const records = loadDir(recordsDir);
const byId = new Map(records.filter((r) => r.meta && r.meta.id).map((r) => [r.meta.id, r]));
const supersedes = list(pm.supersedes);
const amends = pm.amends || '';
const conflicts = list(pm['conflicts-with']);

for (const t of supersedes) {
  if (!byId.has(t)) fail(`${id}: supersedes unknown record ${t}`);
  if (byId.get(t).meta.status !== 'agreed') fail(`${id}: ${t} is already superseded`);
}
if (amends) {
  if (!byId.has(amends)) fail(`${id}: amends unknown record ${amends}`);
  if (byId.get(amends).meta.status !== 'agreed') fail(`${id}: cannot amend ${amends}, it is superseded`);
  if (byId.get(amends).meta.type !== pm.type) fail(`${id}: amends ${amends}, which is a ${byId.get(amends).meta.type}, not a ${pm.type}`);
}
// A link to another proposal that amended the same record now names that record: not a link to itself.
const others = (ids) => [...new Set(ids)].filter((t) => t !== amends);
const implementsIds = others(list(pm.implements));
const dependsOn = others(list(pm['depends-on']));
for (const [key, ids] of [['implements', implementsIds], ['depends-on', dependsOn]]) {
  for (const t of ids) {
    if (!byId.has(t)) fail(`${id}: ${key} unknown record ${t}`);
    if (byId.get(t).meta.status !== 'agreed') fail(`${id}: ${key} ${t}, which is superseded. Point it at the record that replaced it.`);
    if (supersedes.includes(t)) fail(`${id}: cannot both supersede and ${key === 'implements' ? 'implement' : 'depend on'} ${t}`);
  }
}

// Records that rest on something this proposal supersedes. They are not changed here:
// each needs a person to decide whether it still holds.
const g = graph(root);
const affected = [];
for (const t of supersedes) {
  for (const d of g.dependants(t)) {
    if (!supersedes.includes(d.record.meta.id) && d.record.meta.id !== amends) affected.push({ target: t, ...d });
  }
}

const unresolved = conflicts.filter((c) => !supersedes.includes(c) && c !== amends);
if (unresolved.length && !allowConflict) {
  fail(`${id} conflicts with ${unresolved.join(', ')} but neither supersedes nor amends them.\n` +
    'Ratifying would leave two agreed records that contradict each other.\n' +
    'Fix the proposal (add them to "supersedes", or use "amends"), or pass --allow-conflict if they can truly coexist.');
}

// Drop the proposal-only notes section from the body.
const body = proposal.body.replace(/^## Proposal notes[\s\S]*?(?=^## |\s*$(?![\s\S]))/m, '').replace(/\s+$/, '') + '\n';

let recordId;
let recordFile;
const meta = {
  type: pm.type,
  status: 'agreed',
  title: pm.title,
  area: pm.area,
  governs: list(pm.governs),
  tests: list(pm.tests),
  implements: implementsIds,
  'depends-on': dependsOn,
  supersedes,
  approver,
  from: pm.id,
  answers,
  sources: list(pm.sources),
};

if (amends) {
  // The record's frontmatter is rebuilt from the proposal, so `built` is dropped on amend on purpose: the new wording has not been built.
  const target = byId.get(amends);
  recordId = amends;
  recordFile = target.file;
  meta.supersedes = [...new Set([...list(target.meta.supersedes), ...supersedes])];
  meta.sources = [...new Set([...list(target.meta.sources), ...meta.sources])];
  // `from` becomes this proposal; the earlier ones stay known, so a link to one of them still leads here.
  meta.origins = originsOf(target.meta).filter((p) => p !== pm.id);
  meta.ratified = target.meta.ratified || today();
  meta.revised = today();
} else {
  const prefix = TYPES[pm.type];
  let max = 0;
  for (const key of byId.keys()) {
    const m = new RegExp(`^${prefix}-(\\d+)$`).exec(key);
    if (m) max = Math.max(max, Number(m[1]));
  }
  recordId = `${prefix}-${String(max + 1).padStart(3, '0')}`;
  recordFile = path.join(recordsDir, `${recordId}.md`);
  meta.ratified = today();
}
meta.id = recordId;

fs.mkdirSync(recordsDir, { recursive: true });
fs.writeFileSync(recordFile, stringify(meta, body));

for (const t of supersedes) {
  const old = byId.get(t);
  const parsed = parse(fs.readFileSync(old.file, 'utf8'));
  parsed.meta.status = 'superseded';
  parsed.meta['superseded-by'] = recordId;
  fs.writeFileSync(old.file, stringify(parsed.meta, parsed.body));
}

// Review comments on the proposal follow it into the record.
const comments = moveSidecar(proposal.file, recordFile);
fs.unlinkSync(proposal.file);
// The questions this proposal answers are settled now, with their comments; git keeps their history.
const closed = [];
for (const q of loadDir(path.join(root, 'spec', 'questions'))) {
  if (q.meta && answers.includes(q.meta.id)) {
    fs.unlinkSync(q.file);
    if (fs.existsSync(sidecarOf(q.file))) fs.unlinkSync(sidecarOf(q.file));
    closed.push(q.meta.id);
  }
}

// Links to this proposal, and to any ratified before it, now lead to the record. A problem here must not
// look like a failed ratification: the record is written.
const relinked = { files: [], warnings: [] };
try { Object.assign(relinked, relink(root, { before: keepApproval })); } catch (e) {
  relinked.warnings.push(`could not rewrite the links to ${pm.id}: ${e.message}`);
}
// A proposal that was approved as it read before is still approved as it reads now: both wordings are
// accepted from before the file changes, so the page never sees one it does not know.
function keepApproval(file, oldText, newText) {
  const was = parse(oldText);
  const now = parse(newText);
  if (path.dirname(file) !== proposalsDir || !was || !was.meta.approver) return;
  const dir = path.join(st.home(), st.projectKey(root));
  if (!fs.existsSync(path.join(dir, 'approvals.json'))) return;
  const store = st.approvalStore(dir);
  const stored = store.get(was.meta.id);
  const hashes = [].concat(stored === undefined ? [] : stored);
  if (hashes.includes(wordingHash(toProposal(was)))) store.set(was.meta.id, [...hashes, wordingHash(toProposal(now))]);
}

const result = write(root);

console.log(`${amends ? 'amended' : 'created'} ${recordId}: ${rel(root, recordFile)}`);
for (const t of supersedes) console.log(`superseded ${t}`);
console.log(`removed ${rel(root, proposal.file)}`);
if (comments === 'moved') console.log(`moved its review comments to ${rel(root, sidecarOf(recordFile))}`);
if (comments === 'merged') console.log(`added its review comments to ${rel(root, sidecarOf(recordFile))}`);
if (comments === 'kept') console.log(`warning: could not merge ${rel(root, sidecarOf(proposal.file))} into ${rel(root, sidecarOf(recordFile))}; move its comments by hand`);
for (const q of closed) console.log(`closed question ${q}`);
console.log('rebuilt spec/INDEX.md');
if (affected.length) {
  console.log('\nREVIEW NEEDED: these agreed records rest on a record that is now superseded:');
  for (const a of affected) console.log(`  ${a.record.meta.id} · ${a.record.meta.title} (${a.via}${a.depth > 1 ? ', indirectly' : ''})`);
  console.log(`Each one either still holds (propose an amendment pointing it at ${recordId}) or needs superseding too.`);
}
for (const f of relinked.files) console.log(`relinked ${rel(root, f)}`);
for (const w of relinked.warnings) console.log(`warning: ${w}`);
// Words Claude proposed on the page and nobody agreed yet: ratifying is when they get settled.
try {
  const proposed = proposedTerms(glossaryTerms(root), st.readState(path.join(st.home(), st.projectKey(root))).terms);
  const not = (x) => ((x.avoid || []).length ? ` _Not:_ ${x.avoid.join(', ')}` : '');
  for (const x of proposed) {
    console.log(`${x.state === 'outdated' ? 'outdated' : 'pending'} term: ${x.term}: ${x.def}${not(x)}${x.current ? ` (the glossary says: ${x.current.def}${not(x.current)})` : ''}`);
  }
} catch { /* no session for this project, or one that cannot be read */ }
for (const w of testWarnings(root, [{ meta }])) console.log(`warning: ${w}`);
for (const w of result.warnings) console.log(`warning: ${w}`);
for (const e of result.errors) console.error(`error: ${e}`);
process.exit(result.errors.length ? 1 : 0);
