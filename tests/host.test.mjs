import test from 'node:test';
import assert from 'node:assert/strict';
import { detectHost, ensureDbWritePermission, saveNewCharacterToHost, previewHostCbs } from '../src/host.js';
import { blankCharacter } from '../src/core.js';

test('detectHost treats ambiguous metadata as unknown and detects confirmed forks behind proxies', async () => {
  const unknownProxy = new Proxy({ getRuntimeInfo: async () => ({ apiVersion: '3.0' }) }, { get: (t, k) => t[k] ?? (async () => {}) });
  const h1 = await detectHost(unknownProxy, { title: 'Custom Host' });
  assert.equal(h1.flavor, 'unknown');
  assert.equal(h1.supportsDbWritePreflight, false);

  const bardProxy = new Proxy({ getRuntimeInfo: async () => ({ app: { id: 'risubard' } }) }, { get: (t, k) => t[k] ?? (async () => false) });
  const h2 = await detectHost(bardProxy, { title: 'RisuBard' });
  assert.equal(h2.flavor, 'RisuBard');
  assert.equal(await ensureDbWritePermission(bardProxy, h2), true, 'RisuBard returning false must not block save');

  const pocketProxy = new Proxy({
    getRuntimeInfo: async () => ({ app: { id: 'risuai' } }),
    requestPluginPermission: async () => false,
  }, { get: (t, k) => t[k] ?? (async () => {}) });
  const h3 = await detectHost(pocketProxy, { title: 'PocketRisu' });
  assert.equal(h3.flavor, 'PocketRisu');
  await assert.rejects(ensureDbWritePermission(pocketProxy, h3), /dbWrite/);
});

test('saveNewCharacterToHost checks dbWrite before reading DB and uses setDatabase on RisuNest', async () => {
  const calls = [];
  const api = {
    requestPluginPermission: async (perm) => { calls.push('perm:' + perm); return true; },
    getDatabase: async () => { calls.push('getDB'); return { characters: [], characterOrder: [] }; },
    setDatabase: async () => { calls.push('setDatabase'); },
    setDatabaseLite: async () => { throw new Error('blocked on RisuNest'); },
  };
  await saveNewCharacterToHost(api, () => ({ ...blankCharacter(), name: '테스트' }), { flavor: 'RisuNest', isProxy: false, supportsDbWritePreflight: true });
  assert.deepEqual(calls, ['perm:dbWrite', 'getDB', 'setDatabase']);
});

test('previewHostCbs invokes parseRisuChat with runVar:false and fails safely when unsupported', async () => {
  let opts = null;
  const ok = await previewHostCbs({ parseRisuChat: async (text, o) => { opts = o; return '결과:' + text; } }, 'hi');
  assert.deepEqual(ok, { ok: true, output: '결과:hi' });
  assert.deepEqual(opts, { runVar: false, processRegex: false, messageIndex: -1 });
  const missing = await previewHostCbs({}, 'hi');
  assert.equal(missing.ok, false);
  assert.equal(missing.unsupported, true);
});
