#!/usr/bin/env node
'use strict';
// Validates spec/records and spec/proposals and regenerates spec/INDEX.md.
//
//   node spec/tools/build-index.js           rewrite INDEX.md, exit 1 on validation errors
//   node spec/tools/build-index.js --check   change nothing, exit 1 if INDEX.md is stale or records are invalid
const fs = require('fs');
const path = require('path');
const { TYPES, DEFAULT_ROOT, list, loadDir, rel, sourceOf, isBuilt, repoOf, readers } = require('./lib');
const { resolve } = require('./sources');
const { originMap, dangling } = require('./links');
const repos = require('./repos');
const { readFeatures } = require('./features');

function build(root) {
  const errors = [];
  const warnings = [];
  const records = loadDir(path.join(root, 'spec', 'records'));
  const proposals = loadDir(path.join(root, 'spec', 'proposals'));
  const questions = loadDir(path.join(root, 'spec', 'questions'));
  const workspaces = readFeatures(root);
  errors.push(...workspaces.errors);
  warnings.push(...workspaces.warnings);
  // Requirements are read by the product owner, so they stay free of code. A project whose requirements
  // are read by people who use such names (CORE.md, "Requirements are read by") may write them.
  const plain = !readers(root);
  const lintRequirement = (where, m, body) => {
    if (m.type !== 'requirement') return;
    if (list(m.governs).length) warnings.push(`${where}: a requirement should not have "governs"; the decisions that implement it carry the code paths`);
    if (plain && /`[^`\n]+`|\b[\w-]+\.(cs|ts|tsx|js|py|sql|json|ya?ml)\b/.test(body)) warnings.push(`${where}: a requirement should be in product language, but this one mentions code or file names`);
  };
  // A cited source that is not in spec/sources cannot be checked by the next reader.
  const lintSources = (where, m) => {
    for (const s of list(m.sources)) {
      if (!resolve(root, s)) warnings.push(`${where}: cites source "${sourceOf(s)}", which is not in spec/sources`);
    }
  };
  // A glob that names a repository CORE.md does not list matches nothing, so say so.
  const known = new Set(repos.named(root).map((r) => r.name.toLowerCase()));
  const lintGoverns = (where, m) => {
    for (const g of list(m.governs)) {
      const { repo } = repoOf(g);
      if (repo && !known.has(repo.toLowerCase())) warnings.push(`${where}: governs "${g}", but CORE.md names no repository "${repo}" under "## Repositories"`);
    }
  };
  const byId = new Map();
  // A link to a proposal that became a record, or was discarded, leads nowhere.
  const origins = originMap(root);
  const lintLinks = (where, text) => {
    for (const { id, record } of dangling(text, origins)) {
      warnings.push(`${where}: links [[${id}]], which is not an open proposal${record ? ` (it became ${record}; the next ratification rewrites the link)` : ''}`);
    }
  };
  for (const f of ['CORE.md', 'GLOSSARY.md']) {
    const file = path.join(root, 'spec', f);
    if (fs.existsSync(file)) lintLinks(`spec/${f}`, fs.readFileSync(file, 'utf8'));
  }

  for (const r of records) {
    const where = rel(root, r.file);
    if (!r.meta) { errors.push(`${where}: missing or malformed frontmatter`); continue; }
    const m = r.meta;
    for (const k of ['id', 'type', 'status', 'title', 'area']) {
      if (!m[k]) errors.push(`${where}: missing "${k}"`);
    }
    if (m.type && !TYPES[m.type]) errors.push(`${where}: type must be one of ${Object.keys(TYPES).join(', ')}`);
    if (m.type && TYPES[m.type] && m.id && !m.id.startsWith(`${TYPES[m.type]}-`)) {
      errors.push(`${where}: id "${m.id}" should start with ${TYPES[m.type]}- for type ${m.type}`);
    }
    if (m.id && r.name !== `${m.id}.md`) errors.push(`${where}: file should be named ${m.id}.md so that [[${m.id}]] links resolve`);
    if (m.status && !['agreed', 'superseded'].includes(m.status)) errors.push(`${where}: status must be agreed or superseded`);
    if (m.id) {
      if (byId.has(m.id)) errors.push(`${where}: duplicate id ${m.id}`);
      byId.set(m.id, r);
    }
    if (!/^## Statement\b/m.test(r.body)) errors.push(`${where}: missing "## Statement" section`);
    if (!/^## Why\b/m.test(r.body)) errors.push(`${where}: missing "## Why" section`);
    if (m.type === 'requirement' && m.status === 'agreed' && !m.approver) errors.push(`${where}: requirement has no "approver"`);
    if (m.built) {
      const built = String(m.built);
      if (m.type !== 'requirement') warnings.push(`${m.id || where}: built only applies to requirements`);
      else if (!/^\d{4}-\d{2}-\d{2}$/.test(built)) warnings.push(`${m.id || where}: built "${built}" is not a date (YYYY-MM-DD)`);
      else if (!isBuilt(m)) warnings.push(`${m.id || where}: built ${built} is older than revised ${m.revised}; the new wording has not been marked built`);
    }
    if (m.status === 'agreed') { lintRequirement(where, m, r.body); lintSources(where, m); lintLinks(where, r.body); lintGoverns(where, m); }
    if (m.status === 'agreed' && m.type === 'decision' && !list(m.governs).length) {
      warnings.push(`${where}: no "governs" globs, so it cannot be matched to code automatically`);
    }
  }

  for (const r of records) {
    if (!r.meta) continue;
    const where = rel(root, r.file);
    for (const t of list(r.meta.supersedes)) {
      if (!byId.has(t)) errors.push(`${where}: supersedes unknown record ${t}`);
      else if (byId.get(t).meta.status !== 'superseded') errors.push(`${where}: supersedes ${t}, but ${t} is still marked agreed`);
    }
    for (const key of ['implements', 'depends-on']) {
      for (const t of list(r.meta[key])) {
        if (t === r.meta.id) errors.push(`${where}: ${key} itself`);
        else if (!byId.has(t)) errors.push(`${where}: ${key} unknown record ${t}`);
        else if (r.meta.status === 'agreed' && byId.get(t).meta.status === 'superseded') {
          const by = byId.get(t).meta['superseded-by'] || '?';
          warnings.push(`${where}: ${key} ${t}, which was superseded by ${by}. Review ${r.meta.id} and propose an update.`);
        }
      }
    }
    if (r.meta.status === 'superseded') {
      const by = r.meta['superseded-by'];
      if (!by) errors.push(`${where}: superseded but has no "superseded-by"`);
      else if (!byId.has(by)) errors.push(`${where}: superseded-by unknown record ${by}`);
    }
  }

  for (const p of proposals) {
    const where = rel(root, p.file);
    if (!p.meta) { errors.push(`${where}: missing or malformed frontmatter`); continue; }
    for (const k of ['id', 'type', 'title']) if (!p.meta[k]) errors.push(`${where}: missing "${k}"`);
    if (p.meta.id && p.name !== `${p.meta.id}.md`) errors.push(`${where}: file should be named ${p.meta.id}.md`);
    lintRequirement(where, p.meta, p.body);
    lintSources(where, p.meta);
    lintGoverns(where, p.meta);
  }

  for (const q of questions) {
    const where = rel(root, q.file);
    if (!q.meta) { errors.push(`${where}: missing or malformed frontmatter`); continue; }
    for (const k of ['id', 'title', 'status']) if (!q.meta[k]) errors.push(`${where}: missing "${k}"`);
    if (q.meta.id && q.name !== `${q.meta.id}.md`) errors.push(`${where}: file should be named ${q.meta.id}.md`);
    if (q.meta.status && !['open', 'answered'].includes(q.meta.status)) errors.push(`${where}: status must be open or answered`);
    lintSources(where, q.meta);
  }

  const good = records.filter((r) => r.meta && r.meta.id);
  const agreed = good.filter((r) => r.meta.status === 'agreed');
  const superseded = good.filter((r) => r.meta.status === 'superseded');

  const out = [];
  out.push('# Spec index');
  out.push('');
  out.push('<!-- GENERATED by spec/tools/build-index.js. Do not edit by hand. -->');
  out.push('');
  out.push('One line per record. A line here is a pointer, not the record: open the file before relying on it.');
  out.push('');
  out.push('## Agreed');
  out.push('');
  if (!agreed.length) out.push('_No agreed records yet._');
  const areas = [...new Set(agreed.map((r) => r.meta.area || 'unsorted'))].sort();
  for (const area of areas) {
    out.push(`### ${area}`);
    out.push('');
    for (const r of agreed.filter((x) => (x.meta.area || 'unsorted') === area)) {
      const governs = list(r.meta.governs);
      const g = governs.length ? ` · governs: ${governs.join(', ')}` : '';
      const impl = list(r.meta.implements);
      const deps = list(r.meta['depends-on']);
      const e = (impl.length ? ` · implements ${impl.join(', ')}` : '') + (deps.length ? ` · depends on ${deps.join(', ')}` : '');
      const b = r.meta.type === 'requirement' && isBuilt(r.meta) ? ' · built' : '';
      out.push(`- ${r.meta.id} · ${r.meta.type} · ${r.meta.title}${e}${g}${b} · ${rel(root, r.file)}`);
    }
    out.push('');
  }
  if (!agreed.length) out.push('');
  out.push('## Superseded (history only, do not follow)');
  out.push('');
  if (!superseded.length) out.push('_None._');
  for (const r of superseded) out.push(`- ${r.meta.id} → ${r.meta['superseded-by'] || '?'} · ${r.meta.title}`);
  out.push('');
  out.push('## Open proposals (not agreed, do not implement against)');
  out.push('');
  const open = proposals.filter((p) => p.meta && p.meta.id);
  if (!open.length) out.push('_None._');
  for (const p of open) {
    const wait = p.meta.type === 'requirement' && !p.meta.approver ? ' · waiting for the product owner' : '';
    out.push(`- ${p.meta.id} · ${p.meta.type} · ${p.meta.title}${wait} · ${rel(root, p.file)}`);
  }
  out.push('');
  out.push('## Questions for the product owner');
  out.push('');
  const qs = questions.filter((q) => q.meta && q.meta.id);
  if (!qs.length) out.push('_None._');
  for (const q of qs) out.push(`- ${q.meta.id} · ${q.meta.status} · ${q.meta.title} · ${rel(root, q.file)}`);
  out.push('');

  // Keep the old index byte-for-byte when the project has no named features.
  if (workspaces.features.length) {
    const plain = (s) => String(s).replace(/[\r\n]+/g, ' ').replace(/[\\`*_[\]<>|]/g, '\\$&');
    out.push('## Features (coordination only, not agreed records)');
    out.push('');
    for (const f of workspaces.features) out.push(`- ${f.id} · ${plain(f.title)} · owner: ${plain(f.owner)} · product owner: ${plain(f.product_owner)} · open questions: ${f.blockers.length} · ${f.file}`);
    out.push('');
  }

  return { text: out.join('\n'), errors, warnings };
}

function write(root) {
  const result = build(root);
  fs.writeFileSync(path.join(root, 'spec', 'INDEX.md'), result.text);
  return result;
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  const root = DEFAULT_ROOT;
  const indexFile = path.join(root, 'spec', 'INDEX.md');
  const result = build(root);
  for (const w of result.warnings) console.log(`warning: ${w}`);
  for (const e of result.errors) console.error(`error: ${e}`);
  if (check) {
    const current = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, 'utf8').replace(/\r\n/g, '\n') : '';
    if (current !== result.text) {
      console.error('error: spec/INDEX.md is out of date. Run: node spec/tools/build-index.js');
      process.exit(1);
    }
  } else {
    fs.writeFileSync(indexFile, result.text);
    console.log('spec/INDEX.md written');
  }
  process.exit(result.errors.length ? 1 : 0);
}

module.exports = { build, write };
