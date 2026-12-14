'use strict';
// The page's update checks: does the shared copy of the spec have changes this copy lacks, and is
// there a newer living-spec plugin (or newer than this repo's spec tools). Plain Node, no dependencies.
// Git runs as an async child process with no prompts and a timeout, so the page server keeps
// answering and a remote that wants a login just gives "couldn't check".
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const GIT_TIMEOUT_MS = 30000;
const SPEC_ERROR = "Couldn't check the shared copy.";
const PLUGIN_ERROR = "Couldn't check for a newer living-spec.";

// -1, 0 or 1 for two x.y.z versions; null when either is not x.y.z.
function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v == null ? '' : v).trim());
    return m ? m.slice(1).map(Number) : null;
  };
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

// The environment for git: never ask for a login, in the terminal or in a window. git runs an
// askpass program (GIT_ASKPASS, core.askPass, SSH_ASKPASS; VS Code sets one) before it looks at
// GIT_TERMINAL_PROMPT, so an empty GIT_ASKPASS turns all of them off; ssh gets BatchMode.
function gitEnv() {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never' };
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
  return env;
}

// git's stdout. Rejects on a non-zero exit or after the timeout.
function runGit(cwd, args, { timeoutMs = GIT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, env: gitEnv(), timeout: timeoutMs, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

// How far this copy is behind its upstream: `behind` counts commits that touch spec/, `behindAll`
// every commit. No upstream, a detached HEAD or no git: not behind, and not an error.
async function specStatus(root, { fetch = true } = {}) {
  const none = (branch = '', error = null) => ({ behind: 0, behindAll: 0, branch, error });
  let branch;
  try { branch = (await runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim(); } catch { return none(); }
  if (!branch || branch === 'HEAD') return none(branch === 'HEAD' ? '' : branch);
  let upstream;
  try { upstream = (await runGit(root, ['rev-parse', '--abbrev-ref', '@{u}'])).trim(); } catch { return none(branch); }
  if (fetch) {
    const remote = upstream.split('/')[0];
    try { await runGit(root, ['fetch', '--quiet', remote]); } catch { return none(branch, SPEC_ERROR); }
  }
  try {
    const behind = Number((await runGit(root, ['rev-list', '--count', 'HEAD..@{u}', '--', 'spec'])).trim()) || 0;
    const behindAll = Number((await runGit(root, ['rev-list', '--count', 'HEAD..@{u}'])).trim()) || 0;
    return { behind, behindAll, branch, error: null };
  } catch { return none(branch, SPEC_ERROR); }
}

// Where Claude Code keeps its settings and plugin registry.
function configDirDefault() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const samePath = (a, b) => {
  const n = (p) => path.resolve(String(p)).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
};

// The living-spec entry of Claude Code's plugin registry that applies to this repo: its own
// project entry, else the user's. { key: "living-spec@<marketplace>", marketplace, entry }. Throws
// when there is none.
function installedEntry(root, configDir = configDirDefault()) {
  const installed = readJson(path.join(configDir, 'plugins', 'installed_plugins.json'));
  const key = Object.keys((installed && installed.plugins) || {}).find((k) => /^living-spec@/.test(k));
  const entries = key ? installed.plugins[key] : null;
  if (!Array.isArray(entries) || !entries.length) throw new Error('not installed');
  const entry = entries.find((e) => e && e.scope !== 'user' && e.projectPath && samePath(e.projectPath, root))
    || entries.find((e) => e && e.scope === 'user');
  if (!entry || typeof entry.version !== 'string') throw new Error('no entry for this repo');
  return { key, marketplace: key.slice(key.indexOf('@') + 1), entry };
}

const toolingVersion = (root) => {
  try { return fs.readFileSync(path.join(root, 'spec', 'tools', 'VERSION'), 'utf8').trim() || null; } catch { return null; }
};

// The installed living-spec (from Claude Code's plugin registry), the latest one its marketplace
// publishes (after fetching the marketplace's clone), and this repo's spec tools (spec/tools/VERSION).
// Anything it cannot read leaves that field null and sets `error`; it never throws.
async function pluginStatus(root, { configDir = configDirDefault(), fetch = true } = {}) {
  const out = { installed: null, latest: null, tooling: toolingVersion(root), error: null };
  try {
    const { marketplace, entry } = installedEntry(root, configDir);
    out.installed = entry.version;

    const known = readJson(path.join(configDir, 'plugins', 'known_marketplaces.json'));
    const clone = known && known[marketplace] && known[marketplace].installLocation;
    if (typeof clone !== 'string' || !clone) throw new Error('no marketplace clone');
    if (fetch) await runGit(clone, ['fetch', '--quiet']);
    let ref;
    try { ref = (await runGit(clone, ['rev-parse', '--abbrev-ref', '@{u}'])).trim(); } catch { ref = 'origin/HEAD'; }
    const show = async (file) => JSON.parse(await runGit(clone, ['show', `${ref}:${file}`]));
    const market = await show('.claude-plugin/marketplace.json');
    const listed = ((market && market.plugins) || []).find((p) => p && p.name === 'living-spec');
    const source = listed && listed.source;
    if (typeof source !== 'string' || !source.startsWith('./')) throw new Error('source is not in the marketplace repo');
    const dir = source.slice(2).replace(/\/+$/, '');
    const plugin = await show(`${dir ? `${dir}/` : ''}.claude-plugin/plugin.json`);
    if (typeof (plugin && plugin.version) !== 'string') throw new Error('no version');
    out.latest = plugin.version;
  } catch {
    out.error = PLUGIN_ERROR;
  }
  return out;
}

// ---- updating from the page ----

const TOOL_TIMEOUT_MS = 3 * 60 * 1000;

// The Claude Code program on the PATH, or null. On Windows it is claude.exe or an npm claude.cmd.
function findClaude(env = process.env) {
  const names = process.platform === 'win32' ? ['claude.exe', 'claude.cmd', 'claude.bat'] : ['claude'];
  for (const d of String(env.PATH || env.Path || '').split(path.delimiter)) {
    if (!d) continue;
    for (const n of names) {
      const f = path.join(d, n);
      try { if (fs.statSync(f).isFile()) return f; } catch { /* not here */ }
    }
  }
  return null;
}

// Runs a program hidden, with no prompts and a timeout. Never rejects: { code, stdout, stderr }.
// A .cmd cannot be started directly on Windows, so it goes through the shell; the arguments are
// checked words (see WORD), never free text.
function runTool(file, args, { cwd, timeoutMs = TOOL_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(file);
    execFile(shell ? `"${file}"` : file, args,
      { cwd, env: gitEnv(), timeout: timeoutMs, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, shell },
      (err, stdout, stderr) => resolve({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: stdout || '',
        stderr: `${stderr || ''}${err && typeof err.code !== 'number' ? err.message : ''}`,
      }));
  });
}

const WORD = /^[\w.@-]+$/;
const lastLine = (s) => String(s || '').split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
const ASK = 'Ask your developer to look at it.';

// "Update now" on the page: brings the plugin on this computer to the latest version (through
// Claude Code's own `claude plugin update`), then this repo's spec tools to the plugin's version
// (through the plugin's init.js, which refuses when the shared copy is ahead). Never throws.
//   { result: 'done', from, installed, pluginUpdated, toolsUpdated }
//   { result: 'current', installed }                     nothing to update
//   { result: 'behind', installed, pluginUpdated }       get the latest first, then update again
//   { result: 'failed', error, installed?, pluginUpdated? }
// `claude(args, { cwd })` and `node(args, { cwd })` replace the real programs in tests.
async function selfUpdate(root, { configDir = configDirDefault(), claude, node } = {}) {
  const runNode = node || ((args, o) => runTool(process.execPath, args, o));
  let found;
  try { found = installedEntry(root, configDir); } catch {
    return { result: 'failed', error: `living-spec is not installed as a Claude Code plugin on this computer. ${ASK}` };
  }
  const from = found.entry.version;
  let pluginUpdated = false;
  const status = await pluginStatus(root, { configDir });
  if (compareVersions(from, status.latest) === -1) {
    const scope = found.entry.scope || 'user';
    if (!WORD.test(found.key) || !WORD.test(scope)) return { result: 'failed', error: `The plugin registry on this computer could not be read. ${ASK}` };
    let runClaude = claude;
    if (!runClaude) {
      const file = findClaude();
      if (!file) return { result: 'failed', error: `Claude Code was not found on this computer, so living-spec could not be updated. ${ASK}` };
      runClaude = (args, o) => runTool(file, args, o);
    }
    for (const args of [['plugin', 'marketplace', 'update', found.marketplace], ['plugin', 'update', found.key, '--scope', scope]]) {
      const r = await runClaude(args, { cwd: root });
      if (r.code !== 0) {
        const why = lastLine(r.stderr) || lastLine(r.stdout);
        return { result: 'failed', error: `Claude Code could not update living-spec${why ? ` (${why})` : ''}. ${ASK}` };
      }
    }
    try { found = installedEntry(root, configDir); } catch { /* checked below */ }
    if (compareVersions(found.entry.version, from) !== 1) {
      return { result: 'failed', error: `The update ran, but living-spec is still ${from}. ${ASK}` };
    }
    pluginUpdated = true;
  }
  const installed = found.entry.version;
  const tooling = toolingVersion(root);
  const cmp = compareVersions(tooling, installed);
  if (cmp === 1) {
    return { result: 'failed', installed, pluginUpdated, error: `This project's spec tools (${tooling}) are newer than any living-spec this computer can get (${installed}). ${ASK}` };
  }
  if (cmp === 0) return pluginUpdated ? { result: 'done', from, installed, pluginUpdated, toolsUpdated: false } : { result: 'current', installed };

  const script = typeof found.entry.installPath === 'string' ? path.join(found.entry.installPath, 'scripts', 'init.js') : '';
  if (!script || !fs.existsSync(script)) {
    return { result: 'failed', installed, pluginUpdated, error: `living-spec ${installed} was not found where Claude Code keeps it. ${ASK}` };
  }
  const r = await runNode([script, root, '--json'], { cwd: root });
  let info = null;
  try { info = JSON.parse(lastLine(r.stdout)); } catch { /* an init.js without --json */ }
  const result = info && info.result;
  if (result === 'behind' || result === 'already-upstream' || r.code === 3 || r.code === 4) return { result: 'behind', installed, pluginUpdated };
  if (r.code !== 0) {
    const why = lastLine(r.stderr);
    return { result: 'failed', installed, pluginUpdated, error: `The project's spec tools could not be updated${why ? ` (${why})` : ''}. ${ASK}` };
  }
  return { result: 'done', from, installed, pluginUpdated, toolsUpdated: true };
}

const CHECK_MS = 10 * 60 * 1000;

// Runs both checks now and then (start) or on demand (run), one at a time: a run asked for while one
// is going gets that one. value() is the last result, with when each part was checked.
// `spec` and `plugin` replace the real checks in tests.
function checker(root, { configDir, intervalMs = CHECK_MS, now = () => new Date(), spec = specStatus, plugin = pluginStatus } = {}) {
  let current = {
    spec: { behind: 0, behindAll: 0, branch: '', error: null, checkedAt: null },
    plugin: { installed: null, latest: null, tooling: null, error: null, checkedAt: null },
    checking: false,
  };
  let inFlight = null;
  let timer = null;
  // { fetch: false } counts from what is already fetched (no network), e.g. right after a pull.
  const run = ({ fetch = true } = {}) => {
    if (inFlight) return inFlight;
    current = { ...current, checking: true };
    inFlight = (async () => {
      const [s, p] = await Promise.all([
        spec(root, { fetch }).catch(() => ({ behind: 0, behindAll: 0, branch: '', error: SPEC_ERROR })),
        plugin(root, { ...(configDir ? { configDir } : {}), fetch }).catch(() => ({ installed: null, latest: null, tooling: null, error: PLUGIN_ERROR })),
      ]);
      const at = now().toISOString();
      current = { spec: { ...s, checkedAt: at }, plugin: { ...p, checkedAt: at }, checking: false };
      inFlight = null;
      return current;
    })();
    return inFlight;
  };
  return {
    run,
    value: () => current,
    start() {
      run();
      if (!timer) { timer = setInterval(() => run(), intervalMs); timer.unref(); }
    },
    stop() { if (timer) clearInterval(timer); timer = null; },
  };
}

module.exports = {
  compareVersions, gitEnv, runGit, specStatus, pluginStatus, configDirDefault, checker, CHECK_MS, GIT_TIMEOUT_MS,
  installedEntry, findClaude, runTool, selfUpdate,
};
