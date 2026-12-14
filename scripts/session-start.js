#!/usr/bin/env node
'use strict';
// SessionStart hook of the living-spec plugin.
// In a repository linked to a spec kept elsewhere (.claude/rules/spec-link.md), it speaks only when
// that spec is not on this computer.
// Stays silent unless this repo has a living spec whose vendored tooling is older or newer
// than the installed plugin, review threads waiting for Claude, or sources not yet ingested. Plain stdout from a SessionStart hook is added to Claude's context.
const fs = require('fs');
const path = require('path');

try {
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { /* no input */ }
  const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  try {
    const m = /<!-- spec-link home="([^"]+)" name="([^"]+)" -->/.exec(fs.readFileSync(path.join(root, '.claude', 'rules', 'spec-link.md'), 'utf8'));
    if (m && !fs.existsSync(path.join(path.resolve(root, m[1]), 'spec', 'tools', 'governing.js'))) {
      process.stdout.write(
        `.claude/rules/spec-link.md says the product spec that governs some of this repository is in ${m[1]}, but it is not on this computer, ` +
        'so the governing records cannot be looked up. Mention this to the user once, and that /living-spec:init --link <path> points it at the right place.\n');
    }
  } catch { /* not a linked repository */ }
  const stamp = path.join(root, 'spec', 'tools', 'VERSION');
  if (!fs.existsSync(path.join(root, 'spec', 'records'))) process.exit(0);
  const plugin = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.claude-plugin', 'plugin.json'), 'utf8')).version;
  const repo = fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8').trim() : 'unknown';
  const notes = [];
  if (repo !== plugin) {
    notes.push(
      `This repo's living-spec tooling (spec/tools) is version ${repo}; the installed living-spec plugin is version ${plugin}. ` +
      'Mention this to the user once, and that running /living-spec:init brings the repo up to date.');
  }
  try {
    const { allThreads } = require(path.join(__dirname, '..', 'scaffold', 'spec', 'tools', 'comments.js'));
    const waiting = allThreads(root).threads.filter((t) => t.waiting);
    if (waiting.length) {
      const docs = [...new Set(waiting.map((t) => path.basename(t.note, '.md')))];
      notes.push(
        `${waiting.length} review thread(s) in ${docs.join(', ')} tag @claude and are waiting. ` +
        'Mention this to the user once, and that /living-spec:comments applies them.');
    }
  } catch { /* comments are optional */ }
  try {
    const { status } = require(path.join(__dirname, '..', 'scaffold', 'spec', 'tools', 'sources.js'));
    const all = status(root);
    const fresh = all.filter((s) => s.state === 'new');
    const broken = all.filter((s) => s.state === 'changed' || s.state === 'missing');
    if (fresh.length) {
      notes.push(
        `${fresh.length} source(s) in spec/sources have not been ingested: ${fresh.slice(0, 5).map((s) => s.path).join(', ')}${fresh.length > 5 ? ', …' : ''}. ` +
        'Mention this to the user once, and that /living-spec:ingest turns them into proposals and questions.');
    }
    if (broken.length) {
      notes.push(
        `${broken.length} ingested source(s) were edited or deleted afterwards: ${broken.map((s) => s.path).join(', ')}. ` +
        'Mention this to the user once; sources are meant to stay as received.');
    }
  } catch { /* sources are optional */ }
  if (notes.length) process.stdout.write(notes.join('\n'));
} catch { /* never block a session over this */ }
process.exit(0);
