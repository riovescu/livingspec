#!/usr/bin/env node
'use strict';
// Sets up, or updates, the living spec in a repo. Run through /living-spec:init. Safe to run again.
//
//   Always replaced (they belong to the plugin):  spec/tools/, spec/templates/, spec/README.md
//   Created only if missing (they are yours):     CORE.md, GLOSSARY.md,
//                                                 the .base views, records/, proposals/, questions/, features/
//   Protocol (.claude/rules/spec.md):             created if missing, updated if you never edited it; if you have, it is kept
//                                                 and the new version is written beside it as spec.md.new
//   CLAUDE.md:                                    the import block is added or refreshed
//   .gitignore:                                   gets spec/.obsidian/workspace*.json (Obsidian rewrites it on
//                                                 every click) unless git already ignores it; none outside git
//
// Before it writes anything in a repo that already has a living spec, it looks at the shared copy
// (the branch's upstream, after a fetch) and stops when this copy is behind it:
//   exit 3   the shared copy already has these tools (someone ran init there): get the latest instead
//   exit 4   the shared copy has other changes this copy lacks: get the latest first, then run init again
//   exit 5   this copy's spec/tools are newer than this plugin (checked first, git or not): update the plugin
// --force skips all of that. --json prints one result line on stdout (the page server reads it) and the
// rest on stderr.
//
// --link <path to the repo that holds the spec> is for another repository that spec governs code in
// (its CORE.md names it under "## Repositories"). It writes .claude/rules/spec-link.md here and nothing
// else: no spec folder, no CLAUDE.md block.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const pluginRoot = path.resolve(__dirname, '..');
const scaffold = path.join(pluginRoot, 'scaffold');
const version = JSON.parse(fs.readFileSync(path.join(pluginRoot, '.claude-plugin', 'plugin.json'), 'utf8')).version;
const argv = process.argv.slice(2);
const linkAt = argv.indexOf('--link');
const linkTo = linkAt >= 0 ? argv.splice(linkAt, 2)[1] : null;
const flags = argv.filter((a) => a.startsWith('--'));
const positional = argv.filter((a) => !a.startsWith('--'));
const root = path.resolve(positional[0] || process.env.CLAUDE_PROJECT_DIR || process.cwd());
const takeRules = flags.includes('--rules');
const force = flags.includes('--force');
const asJson = flags.includes('--json');

if (!fs.existsSync(root)) { console.error(`error: ${root} does not exist`); process.exit(1); }
const log = (s) => (asJson ? console.error(s) : console.log(s));
const finish = (code, result) => { if (asJson) console.log(JSON.stringify({ ...result, version })); process.exit(code); };
const rel = (f) => path.relative(root, f).replace(/\\/g, '/');

// How this copy stands against the shared one: null when there is nothing to compare with (no git,
// no upstream, a detached HEAD), else { behind, upstreamTools, fetched }.
function sharedCopy() {
  const { gitEnv, GIT_TIMEOUT_MS } = require(path.join(scaffold, 'spec', 'tools', 'ui-updates.js'));
  const git = (...args) => execFileSync('git', args,
    { cwd: root, env: gitEnv(), timeout: GIT_TIMEOUT_MS, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let upstream;
  try { upstream = git('rev-parse', '--abbrev-ref', '@{u}'); } catch { return null; }
  let fetched = true;
  try { git('fetch', '--quiet', upstream.split('/')[0]); } catch { fetched = false; }
  let behind = 0;
  try { behind = Number(git('rev-list', '--count', 'HEAD..@{u}')) || 0; } catch { return null; }
  let upstreamTools = null;
  try { upstreamTools = git('show', '@{u}:./spec/tools/VERSION') || null; } catch { /* no tools there */ }
  return { behind, upstreamTools, fetched };
}

// The rules a session in a linked repository works by. The path is relative, so the file reads the
// same on every computer that keeps the two repositories the same way.
function linkRules(home, name) {
  const tool = `node ${/\s/.test(home) ? `"${home}/spec/tools/governing.js"` : `${home}/spec/tools/governing.js`}`;
  return [
    `<!-- spec-link home="${home}" name="${name}" -->`,
    '# Product spec, kept in another repository',
    '',
    `Some of the code here is governed by the product spec in \`${home}/spec\`, which calls this repository \`${name}\`. The spec is the set of agreed records there; it is not loaded into this session, so fetch what applies.`,
    '',
    '## Before changing code',
    '',
    '1. Find the records that govern the files you expect to touch:',
    '',
    '   ```',
    `   ${tool} --repo ${name} <file> [<file> ...]`,
    '   ```',
    '',
    '   Paths are from the root of this repository. Most work here is governed by no record, and then there is nothing more to do.',
    `2. Read each record it lists in full (their paths are from \`${home}\`), and the records they \`implements\` and \`depends-on\`. Follow them: agreed records are binding, and \`${home}/spec/GLOSSARY.md\` holds the words to use for what they describe.`,
    '3. Tell the user in one line which records govern the task.',
    '4. When you write or change a test that proves one of those records, say so in a comment above it, in the language\'s comment form: `// covers REQ-012, DEC-031`. The spec\'s tools find a record\'s tests by that line.',
    '',
    '## The spec is changed from its own repository',
    '',
    `Never edit anything under \`${home}/spec\` from here, and do not run its other tools. When the work contradicts a record, cannot satisfy one, or decides something no record covers, stop and tell the user: which record, what the code needs instead, and why, in words they can hand to a session in the spec's repository. Proposals and questions for the product owner are written there.`,
    '',
    `If \`${home}/spec\` is not on this computer, say so once and carry on.`,
    '',
  ].join('\n');
}

function link() {
  if (!linkTo || linkTo.startsWith('--')) {
    log('error: --link needs the path to the repository that holds the spec');
    finish(1, { result: 'no-path' });
  }
  const home = path.resolve(linkTo);
  if (fs.existsSync(path.join(root, 'spec', 'records'))) {
    log(`error: ${root} has a living spec of its own, so it cannot also be linked to another one.`);
    finish(1, { result: 'has-spec' });
  }
  if (!fs.existsSync(path.join(home, 'spec', 'records'))) {
    log(`error: ${home} has no living spec (no spec/records). Give the root of the repository that holds it.`);
    finish(1, { result: 'no-spec' });
  }
  if (!fs.existsSync(path.join(home, 'spec', 'tools', 'repos.js'))) {
    log(`error: the spec tools in ${home} are older than living-spec 0.13.0. Run /living-spec:init there first.`);
    finish(1, { result: 'old-tools' });
  }
  const repos = require(path.join(scaffold, 'spec', 'tools', 'repos.js'));
  const same = (a, b) => path.relative(fs.realpathSync(a), fs.realpathSync(b)) === '';
  const here = repos.locate(home).find((r) => r.dir && same(r.dir, root));
  if (!here) {
    const base = path.basename(root);
    const known = repos.find(home, base);
    log(`error: the spec in ${home} does not know this repository.`);
    if (known) log(`It names "${known.name}" but looks for it somewhere else. In ${home}, run: node spec/tools/repos.js set ${known.name} "${root}"`);
    else log(`Add a line "- **${base}**: what it is" under "## Repositories" in ${path.join(home, 'spec', 'CORE.md')}, then run this again.`);
    finish(1, { result: 'not-named' });
  }
  const back = path.relative(root, home);
  const shown = (path.isAbsolute(back) ? home : back).replace(/\\/g, '/');
  const dest = path.join(root, '.claude', 'rules', 'spec-link.md');
  const text = linkRules(shown, here.name);
  const had = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8').replace(/\r\n/g, '\n') : null;
  if (had !== text) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, text); }
  log(`living-spec ${version}: ${root} is linked to the spec in ${shown} as "${here.name}".`);
  log(`.claude/rules/spec-link.md: ${had === null ? 'created' : had === text ? 'up to date' : 'updated'}`);
  log('Commit it, and start a new session here so the rules load.');
  finish(0, { result: 'linked', name: here.name, home: shown });
}
if (linkAt >= 0) link();

// An older plugin (a session started before the update, another computer) must not roll the tools back.
if (!force) {
  const { compareVersions } = require(path.join(scaffold, 'spec', 'tools', 'ui-updates.js'));
  let tools = '';
  try { tools = fs.readFileSync(path.join(root, 'spec', 'tools', 'VERSION'), 'utf8').trim(); } catch { /* none yet */ }
  if (compareVersions(tools, version) === 1) {
    log(`This project's spec tools are living-spec ${tools}, newer than this plugin (${version}).`);
    log('Nothing was changed. Update the plugin and start Claude Code again. --force puts the older tools in anyway.');
    finish(5, { result: 'older-plugin', tools });
  }
}

if (!force && fs.existsSync(path.join(root, 'spec', 'records'))) {
  const { compareVersions } = require(path.join(scaffold, 'spec', 'tools', 'ui-updates.js'));
  const shared = sharedCopy();
  if (shared && !shared.fetched) {
    log('warning: could not reach the shared copy, so init could not check whether this copy is up to date with it.\n');
  }
  if (shared && shared.behind > 0) {
    const n = `${shared.behind} change${shared.behind === 1 ? '' : 's'}`;
    const cmp = compareVersions(shared.upstreamTools, version);
    if (cmp === 0 || cmp === 1) {
      log(`This project was already updated to living-spec ${shared.upstreamTools} in the shared copy, and this copy is ${n} behind it.`);
      log('Nothing was changed. Get the latest instead (git pull); there is no need to run init again.');
      finish(3, { result: 'already-upstream', behind: shared.behind, upstream: shared.upstreamTools });
    }
    log(`This copy is ${n} behind the shared copy.`);
    log('Nothing was changed. Get the latest first (git pull), then run init again. --force runs it anyway.');
    finish(4, { result: 'behind', behind: shared.behind });
  }
}
const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
function write(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}

log(`living-spec ${version} -> ${root}\n`);

// 1. spec/
const owned = /^(tools|templates)\/|^README\.md$/;
const specSrc = path.join(scaffold, 'spec');
let created = 0, replaced = 0, kept = 0;
for (const src of walk(specSrc)) {
  const r = path.relative(specSrc, src).replace(/\\/g, '/');
  if (r === 'INDEX.md') continue; // generated below
  const dest = path.join(root, 'spec', r);
  const exists = fs.existsSync(dest);
  if (!exists) { write(dest, fs.readFileSync(src)); created++; }
  else if (owned.test(r)) { if (read(dest) !== read(src)) { write(dest, fs.readFileSync(src)); replaced++; } }
  else kept++;
}
write(path.join(root, 'spec', 'tools', 'VERSION'), `${version}\n`);
// living-spec no longer writes summaries (OVERVIEW.md, PRODUCT.md): the tool that marked them out of date goes.
try { fs.unlinkSync(path.join(root, 'spec', 'tools', 'views.js')); } catch { /* not there */ }
const summaries = ['OVERVIEW.md', 'PRODUCT.md'].filter((f) => fs.existsSync(path.join(root, 'spec', f)));
log(`spec/: ${created} created, ${replaced} tooling files updated, ${kept} of your files left as they are`);

// 2. Protocol
const rulesSrc = path.join(scaffold, 'rules', 'spec.md');
const rulesDest = path.join(root, '.claude', 'rules', 'spec.md');
const rulesNew = `${rulesDest}.new`;
// rules/shipped.json holds the hash of every rules/spec.md a version of this plugin has installed.
function shippedRules(file) {
  const hash = crypto.createHash('sha256').update(read(file)).digest('hex');
  return JSON.parse(fs.readFileSync(path.join(scaffold, 'rules', 'shipped.json'), 'utf8')).includes(hash);
}
if (!fs.existsSync(rulesDest)) {
  write(rulesDest, fs.readFileSync(rulesSrc));
  log('.claude/rules/spec.md: created');
} else if (read(rulesDest) === read(rulesSrc)) {
  if (fs.existsSync(rulesNew)) fs.unlinkSync(rulesNew);
  log('.claude/rules/spec.md: up to date');
} else if (shippedRules(rulesDest)) {
  // Word for word what an earlier version installed: nobody's edits to keep.
  write(rulesDest, fs.readFileSync(rulesSrc));
  if (fs.existsSync(rulesNew)) fs.unlinkSync(rulesNew);
  log('.claude/rules/spec.md: updated');
} else if (takeRules) {
  write(rulesDest, fs.readFileSync(rulesSrc));
  if (fs.existsSync(rulesNew)) fs.unlinkSync(rulesNew);
  log('.claude/rules/spec.md: replaced with the plugin version (--rules)');
} else {
  write(rulesNew, fs.readFileSync(rulesSrc));
  log('.claude/rules/spec.md: differs from the plugin version, so yours was kept.');
  log('  The plugin version is beside it as spec.md.new. Compare them and merge what you want, then delete spec.md.new,');
  log('  or run init again with --rules to take the plugin version as it is.');
}

// 3. CLAUDE.md
const claudeFile = path.join(root, 'CLAUDE.md');
const block = [
  '<!-- spec:begin -->',
  '## Product spec',
  '',
  'The product spec is the set of agreed records in `spec/`. The rules for working with it are in `.claude/rules/spec.md`.',
  '',
  '@spec/CORE.md',
  '@spec/GLOSSARY.md',
  '@spec/INDEX.md',
  '<!-- spec:end -->',
  '',
].join('\n');
const existing = fs.existsSync(claudeFile) ? fs.readFileSync(claudeFile, 'utf8') : '';
if (existing.includes('<!-- spec:begin -->')) {
  const updated = existing.replace(/<!-- spec:begin -->[\s\S]*?<!-- spec:end -->\r?\n?/, block);
  if (updated !== existing) fs.writeFileSync(claudeFile, updated);
  log(`CLAUDE.md: spec block ${updated !== existing ? 'updated' : 'up to date'}`);
} else {
  const sep = existing && !existing.endsWith('\n') ? '\n\n' : existing ? '\n' : '';
  fs.writeFileSync(claudeFile, existing + sep + block);
  log(`CLAUDE.md: ${existing ? 'spec block appended' : 'created'}`);
}

// 4. Index
const { write: writeIndex } = require(path.join(root, 'spec', 'tools', 'build-index.js'));
const result = writeIndex(root);
log('spec/INDEX.md: built');
for (const w of result.warnings) log(`warning: ${w}`);
for (const e of result.errors) log(`error: ${e}`);

// Named feature metadata is the project's own. Only its marked generated views belong to tooling.
for (const dir of ['features', 'feature-views']) fs.mkdirSync(path.join(root, 'spec', dir), { recursive: true });
const featureTools = require(path.join(root, 'spec', 'tools', 'features.js'));
const namedFeatures = featureTools.readFeatures(root);
if (namedFeatures.features.length || fs.existsSync(path.join(root, 'spec', 'FEATURES.md'))) {
  const views = featureTools.buildViews(root);
  for (const e of views.errors) log(`warning: feature views were not rebuilt: ${e}`);
  if (!views.errors.length) log('spec/FEATURES.md and spec/feature-views/: built');
}

// 5. .gitignore: Obsidian rewrites spec/.obsidian/workspace*.json on every click, and those changes would
//    get in the way of getting the latest. Written only in a git repository, and only when git does not
//    already ignore the file (exit 1 = not ignored; 0, 128 or a missing git: leave the file alone).
function ignoreObsidianWorkspace() {
  const { gitEnv, GIT_TIMEOUT_MS } = require(path.join(scaffold, 'spec', 'tools', 'ui-updates.js'));
  const line = 'spec/.obsidian/workspace*.json';
  try {
    execFileSync('git', ['check-ignore', '-q', 'spec/.obsidian/workspace.json'],
      { cwd: root, env: gitEnv(), timeout: GIT_TIMEOUT_MS, windowsHide: true, stdio: 'ignore' });
    return; // already ignored
  } catch (e) {
    if (e.status !== 1) return;
  }
  // A .gitignore that cannot be read or written (read-only, locked) is not worth stopping init for.
  const file = path.join(root, '.gitignore');
  try {
    const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const eol = existing.includes('\r\n') ? '\r\n' : '\n';
    fs.writeFileSync(file, existing + (existing && !existing.endsWith('\n') ? eol : '') + line + eol);
  } catch (e) {
    log(`warning: could not add ${line} to .gitignore: ${String(e && e.message ? e.message : e).replace(/\s+/g, ' ').trim()}`);
    return;
  }
  log(`.gitignore: added ${line}`);
}
ignoreObsidianWorkspace();

if (summaries.length) {
  log(`\n${summaries.map((f) => `spec/${f}`).join(' and ')}: living-spec no longer writes or checks these, so nothing says when they fall behind the records. Delete them, or keep them as your own notes.`);
}

log('\nDone. Start a new session so the protocol and imports load.');
finish(0, { result: 'done', created, replaced });
