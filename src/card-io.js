// SPDX-License-Identifier: GPL-3.0-only
// Standalone card & module codecs: PNG (CCv2/CCv3 tEXt & bounded iTXt), JSON card, and standalone .risum.
// Zero new runtime deps: uses fflate streaming Inflate with strict output cap (never unbounded inflate).

import { Unzlib, strFromU8, strToU8 } from 'fflate';
import { assert, blankCharacter, clone } from './core.js';
import { assetBytes, cardToCharacter, characterToCard, characterToCardV2, decodeModuleWithAssets, encodeModule } from './charx.js';

export const MAX_CARD_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_CARD_JSON_BYTES = 16 * 1024 * 1024;

const PNG_SIG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
// Verified 67-byte 1x1 transparent RGBA PNG fallback when no PNG icon can be read/converted.
const FALLBACK_PNG = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1,
  8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84, 120, 156, 99, 0, 1, 0,
  0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function isPng(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIG[i]) return false;
  return true;
}

function makeChunk(type, data) {
  const typeBytes = strToU8(type);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return out;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(bin);
}

function base64ToUtf8(b64) {
  const clean = String(b64 ?? '').replace(/\s+/g, '');
  assert(clean.length > 0 && clean.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(clean), '카드 Base64 데이터가 손상되었습니다.');
  assert((clean.length / 4) * 3 <= MAX_CARD_JSON_BYTES, '카드 메타데이터가 16MiB 상한을 초과했습니다.');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return strFromU8(bytes);
}

// Streaming zlib inflate with a strict hard cap so crafted compressed iTXt chunks cannot exhaust memory.
function inflateBounded(compressed, maxBytes = MAX_CARD_JSON_BYTES) {
  const chunks = [];
  let total = 0;
  let failure = null;
  const inflator = new Unzlib((chunk) => {
    total += chunk.length;
    if (total > maxBytes) {
      failure = new Error('압축 해제된 PNG 메타데이터가 16MiB 상한을 초과했습니다.');
      return;
    }
    chunks.push(chunk);
  });
  for (let pos = 0; pos < compressed.length; pos += 16384) {
    inflator.push(compressed.subarray(pos, pos + 16384), pos + 16384 >= compressed.length);
    if (failure) throw failure;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

function readPngTextChunks(bytes) {
  assert(isPng(bytes), '유효한 PNG 파일이 아닙니다.');
  const found = {};
  let pos = 8;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (pos + 12 <= bytes.length) {
    const len = view.getUint32(pos, false);
    const type = strFromU8(bytes.subarray(pos + 4, pos + 8));
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    assert(dataEnd + 4 <= bytes.length, 'PNG 청크 길이가 손상되었습니다.');
    const data = bytes.subarray(dataStart, dataEnd);
    if (type === 'tEXt') {
      const nul = data.indexOf(0);
      if (nul > 0) {
        const key = strFromU8(data.subarray(0, nul)).toLowerCase();
        if (key === 'ccv3' || key === 'chara') {
          assert(data.length - nul - 1 <= Math.ceil(MAX_CARD_JSON_BYTES * 4 / 3) + 64, 'PNG 카드 텍스트가 상한을 초과했습니다.');
          found[key] = strFromU8(data.subarray(nul + 1));
        }
      }
    } else if (type === 'iTXt') {
      const nul1 = data.indexOf(0);
      if (nul1 > 0 && nul1 + 3 <= data.length) {
        const key = strFromU8(data.subarray(0, nul1)).toLowerCase();
        if (key === 'ccv3' || key === 'chara') {
          const compressionFlag = data[nul1 + 1];
          const compressionMethod = data[nul1 + 2];
          let idx = nul1 + 3;
          const nulLang = data.indexOf(0, idx);
          if (nulLang >= 0) {
            idx = nulLang + 1;
            const nulTrans = data.indexOf(0, idx);
            if (nulTrans >= 0) {
              const payload = data.subarray(nulTrans + 1);
              if (compressionFlag === 1) {
                assert(compressionMethod === 0, '지원하지 않는 PNG iTXt 압축 방식입니다.');
                found[key] = strFromU8(inflateBounded(payload, Math.ceil(MAX_CARD_JSON_BYTES * 4 / 3) + 64));
              } else {
                assert(payload.length <= Math.ceil(MAX_CARD_JSON_BYTES * 4 / 3) + 64, 'PNG 카드 텍스트가 상한을 초과했습니다.');
                found[key] = strFromU8(payload);
              }
            }
          }
        }
      }
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }
  return found;
}

export function decodePngCardChunks(bytes) {
  const texts = readPngTextChunks(bytes);
  const rawB64 = texts.ccv3 ?? texts.chara;
  assert(rawB64, 'PNG 안에 캐릭터 카드 데이터(ccv3/chara)가 없습니다.');
  const jsonText = base64ToUtf8(rawB64);
  const card = JSON.parse(jsonText);
  assert(['chara_card_v3', 'chara_card_v2'].includes(card?.spec) && card?.data, '지원하지 않는 캐릭터 카드 형식입니다.');
  return { card, spec: texts.ccv3 ? 'ccv3' : 'chara' };
}

export function stripPngCardChunks(rawBytes) {
  const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
  assert(isPng(bytes), '유효한 PNG 파일이 아닙니다.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pieces = [PNG_SIG];
  let pos = 8;
  let sawEnd = false;
  while (pos + 12 <= bytes.length) {
    const len = view.getUint32(pos, false);
    const type = strFromU8(bytes.subarray(pos + 4, pos + 8));
    const end = pos + 12 + len;
    assert(end <= bytes.length, 'PNG 청크 길이가 손상되었습니다.');
    if (type === 'tEXt' || type === 'iTXt') {
      const data = bytes.subarray(pos + 8, pos + 8 + len);
      const nul = data.indexOf(0);
      const key = nul > 0 ? strFromU8(data.subarray(0, nul)).toLowerCase() : '';
      if (key === 'ccv3' || key === 'chara') { pos = end; continue; }
    }
    pieces.push(bytes.subarray(pos, end));
    pos = end;
    if (type === 'IEND') { sawEnd = true; break; }
  }
  assert(sawEnd, 'PNG IEND 청크를 찾지 못했습니다.');
  const out = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of pieces) { out.set(p, off); off += p.length; }
  return out;
}

export async function importPngCard(api, rawBytes) {
  const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
  assert(bytes.length <= MAX_CARD_FILE_BYTES, 'PNG 카드는 20MiB 이하만 지원합니다.');
  const { card } = decodePngCardChunks(bytes);
  const character = cardToCharacter(card);
  character.lowLevelAccess = false;
  if (typeof api?.saveAsset === 'function') {
    const savedPath = await api.saveAsset(stripPngCardChunks(bytes));
    if (typeof savedPath === 'string' && savedPath) character.image = savedPath;
  }
  return { character, cardMeta: { card, module: null } };
}

async function resolveIconPng(api, character, doc = null) {
  if (!character?.image || typeof api?.readImage !== 'function') return { bytes: FALLBACK_PNG, usedFallbackImage: true };
  let raw = null;
  try { raw = await api.readImage(character.image); } catch { raw = null; }
  let bytes = null;
  if (raw instanceof Uint8Array) bytes = raw;
  else if (raw instanceof ArrayBuffer) bytes = new Uint8Array(raw);
  else if (Array.isArray(raw)) bytes = Uint8Array.from(raw);
  else if (typeof raw === 'string' && raw.startsWith('data:') && raw.includes(';base64,')) {
    const bin = atob(raw.split(',')[1]);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  }
  if (!bytes || !bytes.length) return { bytes: FALLBACK_PNG, usedFallbackImage: true };
  if (isPng(bytes)) return { bytes, usedFallbackImage: false };

  // Convert non-PNG icon via browser canvas when available.
  const win = doc?.defaultView;
  if (doc && win && typeof doc.createElement === 'function') {
    try {
      const mime = bytes[0] === 255 && bytes[1] === 216 ? 'image/jpeg' : 'image/webp';
      const url = `data:${mime};base64,${bytesToBase64(bytes)}`;
      const img = await new Promise((resolve, reject) => {
        const el = doc.createElement('img');
        const timer = setTimeout(() => reject(new Error('timeout')), 10000);
        el.onload = () => { clearTimeout(timer); resolve(el); };
        el.onerror = () => { clearTimeout(timer); reject(new Error('img')); };
        el.src = url;
      });
      const canvas = doc.createElement('canvas');
      canvas.width = img.naturalWidth || 1;
      canvas.height = img.naturalHeight || 1;
      const ctx = canvas.getContext?.('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        if (dataUrl.startsWith('data:image/png;base64,')) {
          const bin = atob(dataUrl.slice('data:image/png;base64,'.length));
          const converted = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) converted[i] = bin.charCodeAt(i);
          if (isPng(converted)) return { bytes: converted, usedFallbackImage: false };
        }
      }
    } catch {}
  }
  return { bytes: FALLBACK_PNG, usedFallbackImage: true };
}

export async function exportPngCard(api, character, cardMeta = null, doc = null) {
  const { bytes: basePng, usedFallbackImage } = await resolveIconPng(api, character, doc);
  const cardV3 = characterToCard(character, cardMeta?.card, { standalone: true });
  const cardV2 = characterToCardV2(character, cardMeta?.card);
  const b64V3 = bytesToBase64(strToU8(JSON.stringify(cardV3)));
  const b64V2 = bytesToBase64(strToU8(JSON.stringify(cardV2)));
  const ccv3Chunk = makeChunk('tEXt', strToU8('ccv3\0' + b64V3));
  const charaChunk = makeChunk('tEXt', strToU8('chara\0' + b64V2));

  const pieces = [PNG_SIG];
  const view = new DataView(basePng.buffer, basePng.byteOffset, basePng.byteLength);
  let pos = 8;
  let wroteMeta = false;
  while (pos + 12 <= basePng.length) {
    const len = view.getUint32(pos, false);
    const type = strFromU8(basePng.subarray(pos + 4, pos + 8));
    const end = pos + 12 + len;
    assert(end <= basePng.length, '원본 PNG 청크 길이가 올바르지 않습니다.');
    if (type === 'tEXt' || type === 'iTXt') {
      const data = basePng.subarray(pos + 8, pos + 8 + len);
      const nul = data.indexOf(0);
      const key = nul > 0 ? strFromU8(data.subarray(0, nul)).toLowerCase() : '';
      if (key === 'ccv3' || key === 'chara') { pos = end; continue; }
    }
    if (type === 'IEND' && !wroteMeta) {
      pieces.push(charaChunk, ccv3Chunk);
      wroteMeta = true;
    }
    pieces.push(basePng.subarray(pos, end));
    pos = end;
    if (type === 'IEND') break;
  }
  assert(wroteMeta, 'PNG IEND 청크를 찾지 못했습니다.');
  const totalLen = pieces.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(totalLen);
  let off = 0;
  for (const p of pieces) { out.set(p, off); off += p.length; }
  return { bytes: out, usedFallbackImage };
}

export function importJsonCard(rawBytes) {
  const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
  assert(bytes.length <= MAX_CARD_JSON_BYTES, 'JSON 카드는 16MiB 이하만 지원합니다.');
  const text = strFromU8(bytes);
  const card = JSON.parse(text);
  assert(['chara_card_v3', 'chara_card_v2'].includes(card?.spec) && card?.data, '지원하지 않는 캐릭터 카드 JSON 형식입니다.');
  const character = cardToCharacter(card);
  character.lowLevelAccess = false;
  return { character, cardMeta: { card, module: null } };
}

export function exportJsonCard(character, cardMeta = null) {
  const card = characterToCard(character, cardMeta?.card, { standalone: true });
  return strToU8(JSON.stringify(card, null, 2));
}

export async function exportRisumModule(api, character, cardMeta = null) {
  const assetBlobs = [];
  const assetMeta = [];
  const list = Array.isArray(character?.additionalAssets) ? character.additionalAssets : [];
  if (list.length) {
    assert(typeof api?.readImage === 'function', '에셋을 읽을 수 있는 API(readImage)가 없습니다.');
    for (const tuple of list) {
      const [name, path, ext] = tuple ?? [];
      assert(typeof name === 'string' && name.trim() && typeof path === 'string' && path, '모듈 에셋 이름 또는 참조 경로가 비어 있습니다.');
      const blob = await assetBytes(api, path);
      assetMeta.push([name, '', ext || 'png']);
      assetBlobs.push(blob);
    }
  }
  const modOriginal = {
    ...(cardMeta?.module ?? {}),
    name: cardMeta?.module?.name || `${character?.name || 'bot'} Module`,
    backgroundHTML: character?.backgroundHTML ?? '',
    customModuleToggle: character?.customModuleToggle ?? '',
    lowLevelAccess: false,
    assets: assetMeta,
  };
  return encodeModule(character, modOriginal, assetBlobs, { forceLowLevelFalse: true });
}

export function parseRisumModule(rawBytes) {
  const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
  // Decode and validate EVERY chunk length/count/terminator with zero host writes.
  const { module, assetBytes: decodedAssets } = decodeModuleWithAssets(bytes);
  const cleanModule = { ...clone(module), lowLevelAccess: false };
  const asCharacter = blankCharacter();
  asCharacter.name = String(cleanModule.name || '가져온 모듈');
  asCharacter.globalLore = clone(Array.isArray(cleanModule.lorebook) ? cleanModule.lorebook : []);
  asCharacter.customscript = clone(Array.isArray(cleanModule.regex) ? cleanModule.regex : []);
  asCharacter.triggerscript = clone(Array.isArray(cleanModule.trigger) ? cleanModule.trigger : []);
  if (typeof cleanModule.backgroundHTML === 'string') asCharacter.backgroundHTML = cleanModule.backgroundHTML;
  if (typeof cleanModule.customModuleToggle === 'string') asCharacter.customModuleToggle = cleanModule.customModuleToggle;
  asCharacter.lowLevelAccess = false; // Never grant low-level permissions from an imported module.
  return { module: cleanModule, asCharacter, assetBytes: decodedAssets };
}

export async function persistRisumAssets(api, parsed, options = {}) {
  const asCharacter = clone(parsed.asCharacter);
  const assets = Array.isArray(parsed.assetBytes) ? parsed.assetBytes : [];
  const skipNames = options.skipNames instanceof Set ? options.skipNames : null;
  let savedAssetsCount = 0;
  if (assets.length && typeof api?.saveAsset === 'function') {
    for (let i = 0; i < assets.length; i++) {
      const meta = parsed.module?.assets?.[i];
      const name = String(meta?.[0] || `asset_${i}`);
      if (skipNames?.has(name)) continue;
      const ext = String(meta?.[2] || 'png');
      const path = await api.saveAsset(assets[i]);
      if (typeof path === 'string' && path) {
        asCharacter.additionalAssets.push([name, path, ext]);
        savedAssetsCount++;
      }
    }
  }
  return { module: parsed.module, asCharacter, savedAssetsCount };
}

export async function importRisumModule(api, rawBytes) {
  return persistRisumAssets(api, parseRisumModule(rawBytes));
}
