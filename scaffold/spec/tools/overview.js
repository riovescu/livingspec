#!/usr/bin/env node
'use strict';
// One readable HTML page of the requirements with their use cases: spec/overview.html.
// A view, built from the files on every run and never edited: the text comes from spec/records,
// spec/proposals and spec/questions. The optional spec/overview.json holds what those files do not
// say: { title, lead, steps: [{ title, text }], groups: [{ title, ids }], roles: [{ label, match }] }.
// Usage: node spec/tools/overview.js
const fs = require('fs');
const path = require('path');
const lib = require('./lib');

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// "## Name" sections of a body, each as its lines.
function sections(body) {
  const out = {};
  let name = '';
  for (const line of body.split(/\r?\n/)) {
    const m = /^## (.+)$/.exec(line);
    if (m) { name = m[1].trim(); out[name] = []; } else if (name) out[name].push(line);
  }
  return out;
}

const paragraphs = (lines) => (lines || []).join('\n').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

// Acceptance: text before the first "###" is the setup; each "###" is a use case with its
// "- Label: text" lines; other text inside a use case is a note.
function acceptance(lines) {
  const setup = [];
  const cases = [];
  let cur = null;
  for (const line of lines || []) {
    const h = /^### (.+)$/.exec(line);
    if (h) { cur = { title: h[1].trim(), fields: [], notes: [] }; cases.push(cur); continue; }
    if (!line.trim()) continue;
    const f = /^[-*]\s+(\w[\w ]*?):\s*(.+)$/.exec(line);
    if (cur && f) cur.fields.push([f[1], f[2]]);
    else (cur ? cur.notes : setup).push(line.trim());
  }
  return { setup, cases };
}

function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  try { return JSON.parse(text); } catch (e) { throw new Error(`${path.basename(file)} is not valid JSON: ${e.message}`); }
}

// The groups of spec/overview.json, or one group for each named feature; what is left goes last.
function groupsOf(root, config, reqs) {
  let named = config.groups;
  if (!Array.isArray(named)) {
    const dir = path.join(root, 'spec', 'features');
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];
    named = files.map((f) => readJson(path.join(dir, f)) || {})
      .map((f) => ({ title: f.title || f.id, ids: [...lib.list(f.requirements), ...lib.list(f.proposals)] }));
  }
  const byId = new Map(reqs.map((f) => [f.meta.id, f]));
  const taken = new Set();
  const groups = named.map((g) => [String(g.title || ''), lib.list(g.ids).filter((id) => byId.has(id) && !taken.has(id) && taken.add(id)).map((id) => byId.get(id))]);
  groups.push([groups.length ? 'Other' : 'Requirements', reqs.filter((f) => !taken.has(f.meta.id))]);
  return groups.filter(([, list]) => list.length);
}

function build(root = lib.DEFAULT_ROOT) {
  const config = readJson(path.join(root, 'spec', 'overview.json')) || {};
  const load = (dir) => lib.loadDir(path.join(root, 'spec', dir)).filter((f) => f.meta && f.meta.id);
  const questions = new Map(load('questions').map((q) => [q.meta.id, q.meta]));
  const isOpen = (q) => (q.status || 'open') === 'open';
  const reqs = [...load('records').filter((r) => r.meta.status === 'agreed'), ...load('proposals')]
    .filter((f) => f.meta.type === 'requirement');
  const roles = lib.list(config.roles).map((r) => ({ label: String(r.label || ''), match: lib.list(r.match).map((m) => String(m).toLowerCase()) }));
  // The first role with a matching word in "Who" wins; a role with no words takes what is left.
  const roleOf = (who) => {
    const w = who.toLowerCase();
    const i = roles.findIndex((r) => r.match.some((m) => w.includes(m)));
    return i >= 0 ? i : roles.findIndex((r) => !r.match.length);
  };

  // Inline text: escape, then turn [[Q-001]] into a chip that says whether the question is open.
  const inline = (s) => esc(s).replace(/\[\[([^\]]+)\]\]/g, (_, id) => {
    const q = questions.get(id);
    return q ? `<a class="chip${isOpen(q) ? ' q' : ''}" href="#${id}" title="${esc(q.title)}">${id} ${isOpen(q) ? 'open' : esc(q.status)}</a>` : `<span class="chip">${id}</span>`;
  });

  let caseCount = 0;
  function card(f) {
    const s = sections(f.body);
    const acc = acceptance(s.Acceptance);
    const agreed = f.meta.status === 'agreed';
    caseCount += acc.cases.length;
    const cases = acc.cases.map((c) => {
      const who = (c.fields.find(([k]) => k.toLowerCase() === 'who') || [, ''])[1];
      const r = roleOf(who);
      const rows = c.fields.filter(([k]) => k.toLowerCase() !== 'who')
        .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${inline(v)}</dd>`).join('');
      const notes = c.notes.map((n) => `<p class="note">${inline(n)}</p>`).join('');
      return `<article class="case" data-role="r${r}">
${who ? `<div class="who r${r}">${esc(who.replace(/^An? /, ''))}</div>` : ''}
<h4>${esc(c.title)}</h4><dl>${rows}</dl>${notes}</article>`;
    }).join('\n');
    const versions = lib.list(f.meta.versions).join(', ');
    return `<section class="req" id="${esc(f.meta.id)}">
<header><span class="id">${esc(f.meta.id)}</span><span class="chip ${agreed ? 'ok' : 'prop'}">${agreed ? 'agreed' : 'proposal'}</span>
${versions ? `<span class="chip">${esc(versions)}</span>` : ''}</header>
<h3>${esc(f.meta.title)}</h3>
${paragraphs(s.Statement).map((p) => `<p class="statement">${inline(p)}</p>`).join('')}
${paragraphs(s.Why).map((p) => `<p class="why"><b>Why.</b> ${inline(p)}</p>`).join('')}
${paragraphs(s['Out of scope']).map((p) => `<p class="why"><b>Out of scope.</b> ${inline(p)}</p>`).join('')}
${acc.setup.length ? `<p class="setup"><b>Setup.</b> ${inline(acc.setup.join(' '))}</p>` : ''}
<div class="cases">${cases || '<p class="note">No use cases.</p>'}</div>
</section>`;
  }

  const groups = groupsOf(root, config, reqs);
  const body = groups.map(([name, list], i) => `<h2 id="g${i}">${esc(name)}</h2>\n${list.map(card).join('\n')}`).join('\n');
  const agreedCount = reqs.filter((f) => f.meta.status === 'agreed').length;
  const open = [...questions.values()].filter(isOpen);
  const title = config.title || 'What the product does';
  const steps = lib.list(config.steps);
  const counts = `${reqs.length} requirements, ${caseCount} use cases, ${open.length} open questions.`;

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root { --bg:#f6f7f9; --card:#fff; --text:#1c2430; --muted:#5d6b7c; --line:#dde2e8; --r0:#8a4b00; --r0bg:#fdefd9; --r1:#0b5a8a; --r1bg:#e0f0fa; --warn:#8a5a00; --warnbg:#fff4cf; --ok:#1d6b3a; --okbg:#dff3e5; }
@media (prefers-color-scheme: dark) { :root { --bg:#14181d; --card:#1d232b; --text:#e6eaef; --muted:#9aa7b5; --line:#313a45; --r0:#f3c07a; --r0bg:#4a3414; --r1:#8fd0f5; --r1bg:#123a52; --warn:#f0d37a; --warnbg:#463a12; --ok:#8fdba9; --okbg:#173d25; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:15px/1.5 system-ui, "Segoe UI", sans-serif; }
main { max-width:1180px; margin:0 auto; padding:24px 20px 60px; }
h1 { font-size:28px; margin:0 0 4px; } h2 { font-size:20px; margin:36px 0 12px; padding-bottom:6px; border-bottom:2px solid var(--line); }
h3 { font-size:17px; margin:6px 0 8px; } h4 { font-size:14.5px; margin:6px 0 8px; }
.lead { color:var(--muted); margin:0 0 14px; }
.banner { background:var(--warnbg); color:var(--warn); border-radius:8px; padding:10px 14px; margin:14px 0; }
.flow { display:flex; flex-wrap:wrap; gap:8px; align-items:stretch; margin:14px 0; }
.flow div { flex:1 1 180px; background:var(--card); border:1px solid var(--line); border-radius:8px; padding:10px 12px; }
.flow b { display:block; } .flow span { color:var(--muted); font-size:13.5px; }
.bar { position:sticky; top:0; background:var(--bg); padding:10px 0; display:flex; gap:8px; flex-wrap:wrap; align-items:center; z-index:1; border-bottom:1px solid var(--line); }
.bar button { font:inherit; padding:5px 12px; border-radius:16px; border:1px solid var(--line); background:var(--card); color:var(--text); cursor:pointer; }
.bar button[aria-pressed="true"] { background:var(--text); color:var(--bg); }
.bar a { color:var(--muted); font-size:13.5px; margin-left:6px; }
.req { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:16px 18px; margin:0 0 16px; }
.req header { display:flex; gap:8px; align-items:center; }
.id { font-weight:700; color:var(--muted); }
.chip { display:inline-block; font-size:12px; padding:1px 8px; border-radius:10px; border:1px solid var(--line); color:var(--muted); text-decoration:none; white-space:nowrap; }
.chip.prop, .chip.q { background:var(--warnbg); color:var(--warn); border-color:transparent; } .chip.ok { background:var(--okbg); color:var(--ok); border-color:transparent; }
.statement { margin:0 0 8px; } .why, .setup { margin:0 0 8px; color:var(--muted); font-size:14px; }
.setup { color:var(--text); border-left:3px solid var(--line); padding-left:10px; margin-top:12px; }
.cases { display:grid; grid-template-columns:repeat(auto-fit, minmax(290px, 1fr)); gap:12px; margin-top:12px; }
.case { border:1px solid var(--line); border-radius:8px; padding:10px 12px; background:var(--bg); }
.who { display:inline-block; font-size:12px; font-weight:600; padding:1px 8px; border-radius:10px; border:1px solid var(--line); color:var(--muted); }
.who.r0 { background:var(--r0bg); color:var(--r0); border-color:transparent; } .who.r1 { background:var(--r1bg); color:var(--r1); border-color:transparent; }
dl { margin:0; display:grid; grid-template-columns:auto 1fr; gap:4px 10px; font-size:14px; }
dt { color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.04em; padding-top:2px; } dd { margin:0; }
.note { color:var(--muted); font-size:13.5px; margin:8px 0 0; }
.qs { list-style:none; padding:0; } .qs li { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:8px 12px; margin:0 0 8px; }
.qs small { color:var(--muted); display:block; }
${roles.map((_, i) => `body.only-r${i} .case:not([data-role="r${i}"]) { display:none; }`).join('\n')}
@media print { .bar { display:none; } .req { break-inside:avoid; } }
</style></head><body><main>
<h1>${esc(title)}</h1>
<p class="lead">${config.lead ? `${esc(config.lead)} ` : ''}${counts}</p>
<div class="banner"><b>${agreedCount} of ${reqs.length} requirements are agreed.</b> A proposal is not agreed: do not build or test against it. This page is generated from <code>spec/</code>; change the files there, not this page.</div>
${steps.length ? `<div class="flow">\n${steps.map((s, i) => `<div><b>${i + 1}. ${esc(s.title || '')}</b><span>${esc(s.text || '')}</span></div>`).join('\n')}\n</div>` : ''}
<div class="bar">${roles.length ? `<span>Show use cases of:</span>
<button data-f="" aria-pressed="true">Everyone</button>${roles.map((r, i) => `<button data-f="only-r${i}" aria-pressed="false">${esc(r.label)}</button>`).join('')}` : ''}
${groups.map(([name], i) => `<a href="#g${i}">${esc(name)}</a>`).join('')}<a href="#questions">Open questions</a></div>
${body}
<h2 id="questions">Open questions for the product owner</h2>
<ul class="qs">${open.map((q) => `<li id="${esc(q.id)}"><b>${esc(q.id)}</b> ${esc(q.title)}${q.blocking ? `<small>Blocks: ${esc(q.blocking)}</small>` : ''}</li>`).join('') || '<li>None.</li>'}</ul>
</main><script>
document.querySelectorAll('.bar button').forEach(function (b) { b.onclick = function () {
  document.body.className = b.dataset.f;
  document.querySelectorAll('.bar button').forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
}; });
</script></body></html>
`;
  return { html, requirements: reqs.length, useCases: caseCount, openQuestions: open.length };
}

function main(argv) {
  if (argv.length) {
    const help = argv.includes('--help') || argv.includes('-h');
    (help ? process.stdout : process.stderr).write('usage: node spec/tools/overview.js\nWrites spec/overview.html from the requirements, their use cases and the open questions.\n');
    return help ? 0 : 1;
  }
  let out;
  try { out = build(); } catch (e) { process.stderr.write(`overview: ${e.message}\n`); return 1; }
  // Self-check: every use case of every requirement is on the page.
  const onPage = (out.html.match(/<article class="case"/g) || []).length;
  if (onPage !== out.useCases) { process.stderr.write(`overview: ${onPage} cards for ${out.useCases} use cases\n`); return 1; }
  fs.writeFileSync(path.join(lib.DEFAULT_ROOT, 'spec', 'overview.html'), out.html);
  process.stdout.write(`Wrote spec/overview.html: ${out.requirements} requirements, ${out.useCases} use cases, ${out.openQuestions} open questions.\n`);
  return 0;
}

module.exports = { build };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
