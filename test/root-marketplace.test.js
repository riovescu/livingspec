'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeRepo, git, fakeRegistry } = require('./helpers');
const { pluginStatus } = require('../scaffold/spec/tools/ui-updates');

function rootRegistry(t) {
  const root = makeRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const configDir = fakeRegistry(t, root, [{ scope: 'user', version: '0.7.0' }]);
  const clone = path.join(configDir, 'plugins', 'marketplaces', 'mk');
  const source = git(clone, 'remote', 'get-url', 'origin').trim();
  fs.writeFileSync(path.join(source, '.claude-plugin', 'marketplace.json'),
    JSON.stringify({ name: 'mk', owner: { name: 'Example' }, plugins: [{ name: 'living-spec', source: './' }] }));
  fs.writeFileSync(path.join(source, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'living-spec', version: '0.21.0' }));
  git(source, 'add', '-A');
  git(source, 'commit', '-q', '-m', 'move plugin to marketplace root');
  return { root, configDir };
}

test('plugin updater resolves source ./ to root plugin.json after a local fetch', async (t) => {
  const { root, configDir } = rootRegistry(t);
  const status = await pluginStatus(root, { configDir });
  assert.deepEqual(status, { installed: '0.7.0', latest: '0.21.0', tooling: '0.6.3', error: null });
});

test('root plugin discovery remains readable with network fetching disabled', async (t) => {
  const { root, configDir } = rootRegistry(t);
  await pluginStatus(root, { configDir });
  const status = await pluginStatus(root, { configDir, fetch: false });
  assert.equal(status.latest, '0.21.0');
  assert.equal(status.error, null);
});
