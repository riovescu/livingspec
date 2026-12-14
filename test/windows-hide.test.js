'use strict';
// The page server runs detached, with no console. On Windows every console program it starts
// (git, node) without windowsHide opens a visible terminal window, and /model polls git every
// few seconds: windows would keep popping up. Every child-process call must pass windowsHide.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const PLUGIN = path.join(__dirname, '..');
const DIRS = [path.join(PLUGIN, 'scaffold', 'spec', 'tools'), path.join(PLUGIN, 'scripts')];
const CALL = /\b(execFileSync|execFile|execSync|exec|spawnSync|spawn|fork)\(/g;

// The text of the call starting at `from`, up to its matching closing parenthesis.
function callText(src, from) {
  let depth = 0;
  for (let i = src.indexOf('(', from); i < src.length; i++) {
    if (src[i] === '(') depth++;
    else if (src[i] === ')' && --depth === 0) return src.slice(from, i + 1);
  }
  return src.slice(from);
}

test('every child process the tools start is started with windowsHide', () => {
  const missing = [];
  for (const dir of DIRS) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.js'))) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      if (!/require\(['"]child_process['"]\)/.test(src)) continue;
      for (const m of src.matchAll(CALL)) {
        if (src[m.index - 1] === '.' && !/child_process\.$/.test(src.slice(0, m.index))) continue; // regex.exec(...)
        const call = callText(src, m.index);
        if (!/windowsHide:\s*true/.test(call)) missing.push(`${f}:${src.slice(0, m.index).split('\n').length} ${call.split('\n')[0]}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});
