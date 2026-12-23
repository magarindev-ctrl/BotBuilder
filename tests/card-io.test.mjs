import test from 'node:test';
import assert from 'node:assert/strict';
import { zlibSync, strToU8 } from 'fflate';
import {
  exportPngCard, importPngCard, decodePngCardChunks, stripPngCardChunks,
  exportJsonCard, importJsonCard,
  exportRisumModule, importRisumModule,
} from '../src/card-io.js';
import { encodeModule, decodeModuleWithAssets, exportCharx, importCharx, unpack, cardToCharacter, characterToCard } from '../src/charx.js';
import { blankCharacter } from '../src/core.js';

const tinyPng = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=', 'base64'));

function makeSample() {
  const c = blankCharacter();
  c.name = '카드테스트';
  c.desc = '설명';
  c.creator = '작성자';
  c.characterVersion = '2.1';
  c.tags = ['판타지', 'RPG'];
  c.replaceGlobalNote = '';
  c.postHistoryInstructions = '히스토리 이후 지시 유지';
  c.customModuleToggle = 'hud=상태창=switch';
  c.lowLevelAccess = true;
  c.globalLore = [{ comment: '로어', key: 'Key', content: '본문', mode: 'normal', insertorder: 100, extentions: { risu_case_sensitive: true } }];
  c.customscript = [{ comment: '규칙', in: 'foo', out: 'bar', type: 'editdisplay', flag: 'g', ableFlag: true }];
  c.triggerscript = [{ comment: '루아', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: '-- hi' }] }];
  c.additionalAssets = [['logo', 'local/logo.png', 'png']];
  c.image = 'local/icon.png';
  return c;
}

test('PNG CCv3/CCv2 round-trip preserves scripts, toggles, case_sensitive, postHistoryInstructions, and resets lowLevelAccess', async () => {
  const c = makeSample();
  const api = {
    readImage: async () => tinyPng,
    saveAsset: async () => 'saved/icon.png',
  };
  const { bytes, usedFallbackImage } = await exportPngCard(api, c);
  assert.equal(usedFallbackImage, false);
  const { card } = decodePngCardChunks(bytes);
  assert.equal(card.spec, 'chara_card_v3');
  assert.equal(card.data.extensions.risuai.toggles, 'hud=상태창=switch');
  assert.equal(card.data.extensions.risuai.customModuleToggle, undefined);
  assert.equal(card.data.extensions.risuai.customScripts.length, 1, 'standalone PNG must keep customScripts');
  assert.equal(card.data.extensions.risuai.triggerscript.length, 1, 'standalone PNG must keep triggerscript');
  assert.equal(card.data.post_history_instructions, '히스토리 이후 지시 유지', 'empty replaceGlobalNote must not swallow postHistoryInstructions');
  assert.equal(card.data.character_book.entries[0].case_sensitive, true);

  const imported = await importPngCard(api, bytes);
  assert.equal(imported.character.lowLevelAccess, false, 'import must reset lowLevelAccess');
  assert.equal(imported.character.globalLore[0].extentions.risu_case_sensitive, true);
  assert.equal(imported.character.customscript.length, 1);
  assert.equal(imported.character.triggerscript.length, 1);
  assert.equal(imported.character.image, 'saved/icon.png');
});

test('JSON card round-trip preserves scripts and strips untrusted imported local asset URIs (Astra B2 & B3)', () => {
  const c = makeSample();
  const jsonBytes = exportJsonCard(c);
  const imported = importJsonCard(jsonBytes);
  assert.equal(imported.character.customscript.length, 1);
  assert.equal(imported.character.triggerscript.length, 1);
  assert.equal(imported.character.lowLevelAccess, false);
  assert.equal(imported.character.additionalData.creator, '작성자');
  assert.equal(imported.character.additionalData.character_version, '2.1');
  assert.deepEqual(imported.character.additionalData.tag, ['판타지', 'RPG']);

  // Untrusted local URI inside an imported card must be stripped by cardToCharacter (Astra B3).
  const hostile = characterToCard(c, null, { standalone: true });
  hostile.data.assets = [
    { type: 'icon', name: 'evil', uri: '/etc/passwd' },
    { type: 'icon', name: 'safe', uri: 'https://example.com/icon.png' },
  ];
  const parsed = cardToCharacter(hostile);
  assert.deepEqual(parsed.ccAssets.map((a) => a.name), ['safe']);
});

test('standalone .risum and CHARX embed and decode RPack asset chunks with pre-save validation (Astra B3)', async () => {
  const c = makeSample();
  const saved = [];
  const api = {
    readImage: async () => Uint8Array.from([1, 2, 3, 4]),
    saveAsset: async (bytes) => { saved.push(bytes); return 'saved/' + saved.length; },
  };
  const risum = await exportRisumModule(api, c);
  const decoded = decodeModuleWithAssets(risum);
  assert.equal(decoded.assetBytes.length, 1);
  assert.deepEqual([...decoded.assetBytes[0]], [1, 2, 3, 4]);

  const imported = await importRisumModule(api, risum);
  assert.equal(imported.savedAssetsCount, 1);
  assert.equal(imported.asCharacter.lowLevelAccess, false);
  assert.equal(imported.asCharacter.additionalAssets[0][0], 'logo');

  // Truncated .risum missing trailing terminator must throw BEFORE calling api.saveAsset.
  let called = 0;
  const truncated = risum.slice(0, risum.length - 1);
  await assert.rejects(
    () => importRisumModule({ saveAsset: async () => { called++; return 'x'; } }, truncated),
    /종료 마커/,
  );
  assert.equal(called, 0);

  // CHARX containing a module.risum with embedded assets now imports cleanly instead of rejecting.
  const { zipSync } = await import('fflate');
  const charxCard = characterToCard(c);
  const archive = zipSync({
    'card.json': strToU8(JSON.stringify(charxCard)),
    'module.risum': risum,
  });
  const charxImported = await importCharx(api, archive);
  assert.ok(charxImported.character.additionalAssets.some((a) => a[0] === 'logo'));
  assert.equal(charxImported.character.lowLevelAccess, false);
});

test('bounded PNG iTXt inflation rejects oversized compressed payloads', () => {
  // Build minimal PNG containing a compressed iTXt chunk whose inflated size exceeds 16 MiB (23 MiB).
  const huge = new Uint8Array(23 * 1024 * 1024);
  huge.fill(65); // 'A'
  const compressed = zlibSync(huge, { level: 9 });
  const keyAndHeader = strToU8('ccv3\0\x01\x00\0\0');
  const data = new Uint8Array(keyAndHeader.length + compressed.length);
  data.set(keyAndHeader, 0);
  data.set(compressed, keyAndHeader.length);
  const lenBytes = new Uint8Array(4);
  new DataView(lenBytes.buffer).setUint32(0, data.length, false);
  const typeBytes = strToU8('iTXt');
  const crc = new Uint8Array(4);
  const iend = Uint8Array.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
  const png = new Uint8Array(8 + 4 + 4 + data.length + 4 + iend.length);
  let p = 0;
  png.set(tinyPng.subarray(0, 8), p); p += 8;
  png.set(lenBytes, p); p += 4;
  png.set(typeBytes, p); p += 4;
  png.set(data, p); p += data.length;
  png.set(crc, p); p += 4;
  png.set(iend, p);
  assert.throws(() => decodePngCardChunks(png), /16MiB/);
});

test('encodeModule still works cleanly without assets', () => {
  const mod = encodeModule(blankCharacter());
  assert.equal(decodeModuleWithAssets(mod).assetBytes.length, 0);
});

test('Astra Phase 2 audit codec fixes: fallback PNG + CCv2/CCv3 chunks (B2), chunk stripping & standalone JSON sanitization (M5), case-insensitive URIs (N6), data URL risum export (M4), module asset mismatch (M3), CHARX lowLevelAccess override (M6), cross-type same-name assets (M8)', async () => {
  // B2: no-icon fallback PNG exports cleanly, has valid chunk boundaries, and embeds valid chara (CCv2) + ccv3 (CCv3) chunks.
  const bare = blankCharacter();
  bare.name = '노아이콘';
  bare.triggerscript = [{ comment: 'lua', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: '-- keep' }] }];
  const fb = await exportPngCard({}, bare);
  assert.equal(fb.usedFallbackImage, true);
  const view = new DataView(fb.bytes.buffer, fb.bytes.byteOffset, fb.bytes.byteLength);
  let pos = 8;
  const textKeys = new Map();
  while (pos + 12 <= fb.bytes.length) {
    const len = view.getUint32(pos, false);
    const type = new TextDecoder().decode(fb.bytes.subarray(pos + 4, pos + 8));
    assert.ok(pos + 12 + len <= fb.bytes.length, 'chunk boundary valid');
    if (type === 'tEXt') {
      const data = fb.bytes.subarray(pos + 8, pos + 8 + len);
      const nul = data.indexOf(0);
      textKeys.set(new TextDecoder().decode(data.subarray(0, nul)), new TextDecoder().decode(data.subarray(nul + 1)));
    }
    pos += 12 + len;
    if (type === 'IEND') break;
  }
  assert.equal(pos, fb.bytes.length);
  const v2 = JSON.parse(Buffer.from(textKeys.get('chara'), 'base64').toString('utf8'));
  const v3 = JSON.parse(Buffer.from(textKeys.get('ccv3'), 'base64').toString('utf8'));
  assert.equal(v2.spec, 'chara_card_v2');
  assert.equal(v2.data.extensions.risuai.triggerscript.length, 1);
  assert.equal(v3.spec, 'chara_card_v3');
  assert.equal(v3.data.name, '노아이콘');

  // M5: importPngCard strips card chunks from saved icon bytes so CHARX re-export omits deleted notes/scripts.
  const secret = makeSample();
  secret.translatorNote = 'SECRET_NOTE';
  const withSecret = await exportPngCard({}, secret);
  let storedIcon = null;
  const impPng = await importPngCard({ saveAsset: async (b) => { storedIcon = b; return 'saved-icon'; } }, withSecret.bytes);
  assert.throws(() => decodePngCardChunks(storedIcon), /ccv3\/chara/);
  assert.throws(() => decodePngCardChunks(stripPngCardChunks(withSecret.bytes)), /ccv3\/chara/);
  impPng.character.translatorNote = '';
  impPng.character.creatorNotes = '';
  impPng.character.triggerscript = [];
  const charxAfter = unpack(await exportCharx({ readImage: async () => storedIcon }, impPng.character, impPng.cardMeta));
  assert.throws(() => decodePngCardChunks(charxAfter.files['assets/icon/image/main.png']), /ccv3\/chara/);

  // M5 + N6: standalone JSON re-export drops rejected local URIs; uppercase HTTPS:// is NOT read via api.readImage on CHARX export.
  const rawObj = JSON.parse(new TextDecoder().decode(exportJsonCard(bare)));
  rawObj.data.assets = [
    { type: 'x-risu-asset', name: 'localBad', uri: 'local/secret.png', ext: 'png' },
    { type: 'x-risu-asset', name: 'remoteOk', uri: 'HTTPS://example.org/a.png', ext: 'png' },
  ];
  const impJson = importJsonCard(strToU8(JSON.stringify(rawObj)));
  const reJson = JSON.parse(new TextDecoder().decode(exportJsonCard(impJson.character, impJson.cardMeta)));
  assert.deepEqual(reJson.data.assets.map((a) => a.name), ['remoteOk']);
  const reads = [];
  await exportCharx({ readImage: async (p) => { reads.push(p); return Uint8Array.of(1); } }, impJson.character, impJson.cardMeta);
  assert.deepEqual(reads, []);

  // M4: exportRisumModule encodes data URLs and throws when an asset is unreadable.
  const withAsset = blankCharacter();
  withAsset.additionalAssets = [['logo', 'p1', 'png']];
  const dataUrlMod = await exportRisumModule({ readImage: async () => 'data:image/png;base64,AQID' }, withAsset);
  assert.deepEqual([...decodeModuleWithAssets(dataUrlMod).assetBytes[0]], [1, 2, 3]);
  await assert.rejects(() => exportRisumModule({ readImage: async () => null }, withAsset), /읽을 수 없습니다/);

  // M3: decodeModuleWithAssets rejects both 1-binary/0-meta and 0-binary/1-meta mismatches.
  const noMeta = encodeModule(bare, { assets: [] }, [Uint8Array.of(1, 2)]);
  assert.throws(() => decodeModuleWithAssets(noMeta), /일치하지 않습니다/);
  const fullWithAsset = encodeModule(bare, { assets: [['logo', '', 'png']] }, [Uint8Array.of(1, 2)]);
  const jsonLen = new DataView(fullWithAsset.buffer).getUint32(2, true);
  const missingBinary = fullWithAsset.slice(0, 6 + jsonLen + 1);
  missingBinary[missingBinary.length - 1] = 0;
  assert.throws(() => decodeModuleWithAssets(missingBinary), /일치하지 않습니다/);

  // M6: CHARX re-export overrides imported module.risum lowLevelAccess: true to false.
  const { zipSync } = await import('fflate');
  const privArchive = zipSync({
    'card.json': exportJsonCard(bare),
    'module.risum': encodeModule({ ...bare, lowLevelAccess: true }, { lowLevelAccess: true }),
  });
  const privImp = await importCharx({}, privArchive);
  assert.equal(privImp.character.lowLevelAccess, false);
  const privRe = unpack(await exportCharx({}, privImp.character, privImp.cardMeta));
  assert.equal(privRe.card.data.extensions.risuai.lowLevelAccess, false);
  assert.equal(privRe.module.lowLevelAccess, false);

  // M8: same-named emotion and additional asset stay distinct across CHARX round-trips.
  const same = blankCharacter();
  same.additionalAssets = [['smile', 'p1', 'png']];
  same.emotionImages = [['smile', 'p2']];
  const sameApi = { readImage: async (p) => Uint8Array.of(p === 'p1' ? 1 : 2), saveAsset: async (b) => 'p' + b[0] };
  const sameImp = await importCharx(sameApi, await exportCharx(sameApi, same));
  const sameRe = unpack(await exportCharx(sameApi, sameImp.character, sameImp.cardMeta));
  assert.equal(sameRe.card.data.assets.filter((a) => a.type === 'emotion').length, 1);
  assert.equal(sameRe.card.data.assets.filter((a) => a.type === 'x-risu-asset').length, 1);
});
