import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { rpackMap } from './rpack-map.js';
import { assert, blankCharacter, clone, editable, uid, tick, luaFirstTriggers } from './core.js';

const MAX_ARCHIVE = 100 * 1024 * 1024, MAX_EXPANDED = 200 * 1024 * 1024, MAX_MODULE_ASSETS = 1000;
function json(data) { assert(data && data.length <= 8 * 1024 * 1024, '메타데이터가 없거나 8MiB 상한을 초과했습니다.'); return JSON.parse(strFromU8(data)); }
// Parses .risum module JSON and any RPack-encoded embedded asset chunks ([1, u32le(len), ...bytes] ... [0]).
// Validates every chunk length, total expanded bytes, and trailing terminator before returning.
export function decodeModuleWithAssets(data) {
  assert(data && data.length >= 7 && data[0] === 111 && data[1] === 0, '지원하지 않는 module.risum 형식입니다.');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const size = view.getUint32(2, true);
  assert(size <= 8 * 1024 * 1024 && 6 + size < data.length, 'module.risum 길이가 올바르지 않습니다.');
  const decoded = data.slice(6, 6 + size).map((x) => rpackMap[x + 256]);
  const payload = json(decoded);
  assert(payload.type === 'risuModule' && payload.module && typeof payload.module === 'object', '모듈 메타데이터가 올바르지 않습니다.');
  let pos = 6 + size;
  let totalExpanded = size;
  let sawTerminator = false;
  const assetBytes = [];
  while (pos < data.length) {
    const mark = data[pos++];
    if (mark === 0) { sawTerminator = true; break; }
    assert(mark === 1, 'module.risum 청크 마커가 올바르지 않습니다.');
    assert(assetBytes.length < MAX_MODULE_ASSETS, '모듈 내장 에셋 개수 상한을 초과했습니다.');
    assert(pos + 4 <= data.length, 'module.risum 에셋 길이 헤더가 손상되었습니다.');
    const chunkLen = view.getUint32(pos, true);
    pos += 4;
    assert(pos + chunkLen <= data.length, 'module.risum 에셋 청크가 손상되었습니다.');
    totalExpanded += chunkLen;
    assert(totalExpanded <= MAX_EXPANDED, '모듈 내장 에셋 총 크기가 200MiB 상한을 초과했습니다.');
    const rawChunk = data.slice(pos, pos + chunkLen).map((x) => rpackMap[x + 256]);
    pos += chunkLen;
    assetBytes.push(rawChunk);
  }
  assert(sawTerminator, 'module.risum 종료 마커(0)가 누락되었습니다.');
  const declaredAssets = Array.isArray(payload.module.assets) ? payload.module.assets : [];
  assert(assetBytes.length === declaredAssets.length, '모듈 에셋 메타데이터와 바이너리 청크 개수가 일치하지 않습니다.');
  return { module: payload.module, assetBytes };
}
export function decodeModule(data) {
  return decodeModuleWithAssets(data).module;
}
export function encodeModule(character, original = null, assetBlobs = [], options = {}) {
  const blobs = Array.isArray(assetBlobs) ? assetBlobs : [];
  const metaAssets = blobs.length && Array.isArray(original?.assets) && original.assets.length === blobs.length
    ? clone(original.assets)
    : [];
  const mainBytes = strToU8(JSON.stringify({
    type: 'risuModule',
    module: {
      id: uid(),
      name: (character.name || 'bot') + ' Module',
      description: '',
      ...(original ?? {}),
      lowLevelAccess: options.forceLowLevelFalse ? false : Boolean(character.lowLevelAccess),
      lorebook: character.globalLore ?? [],
      regex: character.customscript ?? [],
      trigger: luaFirstTriggers(character.triggerscript ?? []),
      assets: metaAssets,
    },
  }));
  const encodedMain = mainBytes.map((x) => rpackMap[x]);
  const encodedAssets = blobs.map((blob) => {
    const raw = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
    return raw.map((x) => rpackMap[x]);
  });
  let total = 6 + encodedMain.length + 1;
  for (const chunk of encodedAssets) total += 5 + chunk.length;
  const result = new Uint8Array(total);
  const view = new DataView(result.buffer);
  let pos = 0;
  result[pos++] = 111;
  result[pos++] = 0;
  view.setUint32(pos, encodedMain.length, true);
  pos += 4;
  result.set(encodedMain, pos);
  pos += encodedMain.length;
  for (const chunk of encodedAssets) {
    result[pos++] = 1;
    view.setUint32(pos, chunk.length, true);
    pos += 4;
    result.set(chunk, pos);
    pos += chunk.length;
  }
  result[pos] = 0;
  return result;
}
export function unpack(bytes) {
  assert(bytes.length <= MAX_ARCHIVE, 'charx 입력은 100MiB 이하만 지원합니다.');
  let total = 0, count = 0;
  const files = unzipSync(bytes, { filter: entry => { total += entry.originalSize; count++; assert(total <= MAX_EXPANDED && count <= 5000, '압축 해제 크기·파일 수 한도를 초과했습니다.'); assert(!entry.name.split('/').includes('..') && !entry.name.startsWith('/'), '파일 경로가 올바르지 않습니다.'); return true; } });
  const card = json(files['card.json']);
  assert(['chara_card_v3', 'chara_card_v2'].includes(card.spec) && card.data, '지원하지 않는 캐릭터 카드 형식입니다.');
  const module = files['module.risum'] ? decodeModuleWithAssets(files['module.risum']) : null;
  return { card, module: module?.module ?? null, moduleAssets: module?.assetBytes ?? [], files };
}
const REMOTE_OR_DEFAULT_URI_RE = /^(?:https?:\/\/|ccdefault:)/i;
const EMBEDED_URI_RE = /^embeded:\/\//i;
const SAFE_IMPORT_URI_RE = /^(?:https?:\/\/|ccdefault:|embeded:\/\/)/i;
const isAdditionalMeta = (asset) => asset && asset.type !== 'emotion' && !(asset.type === 'icon' && asset.name === 'main');
export function cardToCharacter(card, module = null) {
  const d = card.data, r = d.extensions?.risuai ?? {}, c = blankCharacter();
  const map = { name: 'name', description: 'desc', personality: 'personality', scenario: 'scenario', first_mes: 'firstMessage', mes_example: 'exampleMessage', creator_notes: 'creatorNotes', system_prompt: 'systemPrompt', post_history_instructions: 'replaceGlobalNote', alternate_greetings: 'alternateGreetings', tags: 'tags', creator: 'creator', character_version: 'characterVersion', group_only_greetings: 'group_only_greetings', nickname: 'nickname', source: 'source', creation_date: 'creation_date', modification_date: 'modification_date' };
  for (const [key, field] of Object.entries(map)) if (key in d) c[field] = clone(d[key]);
  for (const field of ['bias', 'viewScreen', 'utilityBot', 'sdData', 'backgroundHTML', 'license', 'additionalText', 'largePortrait', 'lorePlus', 'inlayViewScreen', 'newGenData', 'defaultVariables', 'prebuiltAssetCommand', 'prebuiltAssetExclude', 'prebuiltAssetStyle', 'moduleNamespace', 'hideChatIcon', 'onboarding', 'translatorNote']) if (field in r) c[field] = clone(r[field]);
  if (typeof r.toggles === 'string') c.customModuleToggle = r.toggles;
  else if (typeof r.customModuleToggle === 'string') c.customModuleToggle = r.customModuleToggle;
  if (d.extensions?.depth_prompt && typeof d.extensions.depth_prompt === 'object') c.depth_prompt = clone(d.extensions.depth_prompt);
  // Keep additionalData synchronized for upstream RisuAI/PocketRisu native exporters.
  c.additionalData = {
    ...(c.additionalData && typeof c.additionalData === 'object' ? c.additionalData : {}),
    creator: c.creator ?? '',
    character_version: c.characterVersion ?? '',
    tag: Array.isArray(c.tags) ? clone(c.tags) : [],
  };
  c.lowLevelAccess = false; // File import must not grant executable low-level permissions.
  c.customscript = clone(module?.regex ?? r.customScripts ?? []);
  c.triggerscript = clone(module?.trigger ?? r.triggerscript ?? []);
  c.globalLore = clone(module?.lorebook ?? (d.character_book?.entries ?? []).map(e => ({
    key: (e.keys ?? []).join(','),
    secondkey: (e.secondary_keys ?? []).join(','),
    content: e.content ?? '',
    comment: e.name ?? e.comment ?? '',
    insertorder: e.insertion_order ?? 100,
    mode: e.mode ?? 'normal',
    alwaysActive: !!e.constant,
    selective: !!e.selective,
    useRegex: !!e.use_regex,
    extentions: {
      ...clone(e.extensions ?? {}),
      ...(e.case_sensitive !== undefined ? { risu_case_sensitive: !!e.case_sensitive } : {}),
    },
    activationPercent: e.extensions?.risu_activationPercent,
    folder: e.folder,
    id: e.id,
    ...e.enabled === false ? { enabled: false } : {},
  })));
  c.loreExt = clone(d.character_book?.extensions ?? {});
  c.loreSettings = { scanDepth: d.character_book?.scan_depth ?? 2, tokenBudget: d.character_book?.token_budget ?? 512, recursiveScanning: d.character_book?.recursive_scanning ?? false, fullWordMatching: d.character_book?.extensions?.risu_fullWordMatching ?? false };
  c.extentions = clone(d.extensions ?? {}); delete c.extentions.risuai;
  // Never trust arbitrary non-scheme local file paths from imported cards (Astra B3).
  c.ccAssets = clone((d.assets ?? []).filter((a) => a && typeof a.uri === 'string' && SAFE_IMPORT_URI_RE.test(a.uri)));
  assert(typeof c.name === 'string' && typeof c.desc === 'string' && typeof c.firstMessage === 'string', '카드 본문 형식이 올바르지 않습니다.');
  for (const field of ['customscript', 'triggerscript', 'globalLore']) assert(Array.isArray(c[field]), '카드 배열 형식 오류: ' + field);
  c.triggerscript = luaFirstTriggers(c.triggerscript);
  return c;
}
export function characterToCard(c, original = null, options = {}) {
  const standalone = options.standalone === true;
  const card = original ? clone(original) : { spec: 'chara_card_v3', spec_version: '3.0', data: {} };
  card.spec = 'chara_card_v3'; card.spec_version = '3.0';
  const d = card.data;
  const postHistory = c.replaceGlobalNote || c.postHistoryInstructions || '';
  Object.assign(d, { name: c.name, description: c.desc ?? '', personality: c.personality ?? '', scenario: c.scenario ?? '', first_mes: c.firstMessage ?? '', mes_example: c.exampleMessage ?? '', creator_notes: c.creatorNotes ?? '', system_prompt: c.systemPrompt ?? '', post_history_instructions: postHistory, alternate_greetings: c.alternateGreetings ?? [], tags: c.tags ?? [], creator: c.creator ?? '', character_version: c.characterVersion ?? '', group_only_greetings: c.group_only_greetings ?? [], nickname: c.nickname ?? '', source: c.source ?? [] });
  const bookExt = { ...(c.loreExt ?? {}) };
  if (c.loreSettings?.fullWordMatching !== undefined) bookExt.risu_fullWordMatching = !!c.loreSettings.fullWordMatching;
  else delete bookExt.risu_fullWordMatching;
  d.character_book = { ...(d.character_book ?? {}), scan_depth: c.loreSettings?.scanDepth, token_budget: c.loreSettings?.tokenBudget, recursive_scanning: c.loreSettings?.recursiveScanning, extensions: bookExt, entries: (c.globalLore ?? []).map(l => ({ keys: (l.key ?? '').split(',').map(x => x.trim()), secondary_keys: l.selective ? (l.secondkey ?? '').split(',').map(x => x.trim()) : [], content: l.content, extensions: { ...l.extentions, risu_activationPercent: l.activationPercent }, enabled: l.enabled !== false, insertion_order: l.insertorder, constant: l.alwaysActive, selective: l.selective, name: l.comment, comment: l.comment, case_sensitive: !!l.extentions?.risu_case_sensitive, use_regex: !!l.useRegex, mode: l.mode, folder: l.folder, id: l.id })) };
  d.extensions = { ...(d.extensions ?? {}), ...(c.extentions ?? {}), risuai: { ...(d.extensions?.risuai ?? {}) } };
  if (c.depth_prompt && typeof c.depth_prompt === 'object') d.extensions.depth_prompt = clone(c.depth_prompt);
  else delete d.extensions.depth_prompt;
  const r = d.extensions.risuai;
  for (const field of ['bias', 'viewScreen', 'utilityBot', 'sdData', 'backgroundHTML', 'license', 'additionalText', 'largePortrait', 'lorePlus', 'inlayViewScreen', 'newGenData', 'lowLevelAccess', 'defaultVariables', 'prebuiltAssetCommand', 'prebuiltAssetExclude', 'prebuiltAssetStyle', 'moduleNamespace', 'hideChatIcon', 'onboarding', 'translatorNote']) {
    if (c[field] !== undefined) r[field] = clone(c[field]);
    else delete r[field];
  }
  // Canonical upstream key for RisuAI / PocketRisu / RisuBard is `risuai.toggles`.
  if (c.customModuleToggle !== undefined) r.toggles = clone(c.customModuleToggle);
  else delete r.toggles;
  delete r.customModuleToggle;
  if (standalone) {
    // Standalone PNG/JSON cards must retain scripts inline since there is no module.risum sibling,
    // and reconstruct assets strictly from sanitized ccAssets so rejected local URIs never reappear.
    r.customScripts = clone(c.customscript ?? []);
    r.triggerscript = clone(luaFirstTriggers(c.triggerscript ?? []));
    delete r.additionalAssets;
    d.assets = Array.isArray(c.ccAssets)
      ? clone(c.ccAssets.filter((a) => a && typeof a.uri === 'string' && SAFE_IMPORT_URI_RE.test(a.uri)))
      : [];
  } else {
    delete r.customScripts;
    delete r.triggerscript;
  }
  return card;
}
export function characterToCardV2(c, original = null) {
  const v3 = characterToCard(c, original, { standalone: true });
  return { spec: 'chara_card_v2', spec_version: '2.0', data: v3.data };
}
export async function importCharx(api, data) {
  const { card, module, moduleAssets, files } = unpack(data), character = cardToCharacter(card, module);
  const paths = /* @__PURE__ */ new Map();
  const save = async (uri) => {
    const path = uri.replace(EMBEDED_URI_RE, "");
    assert(files[path], "카드가 참조하는 에셋이 없습니다: " + path);
    if (!paths.has(path)) {
      await tick();
      paths.set(path, await api.saveAsset(files[path]));
    }
    return paths.get(path);
  };
  character.additionalAssets = [];
  character.emotionImages = [];
  const nextCcAssets = [];
  for (const asset of card.data.assets ?? []) {
    assert(typeof asset.uri === "string", "에셋 URI가 없습니다.");
    if (REMOTE_OR_DEFAULT_URI_RE.test(asset.uri)) {
      nextCcAssets.push(clone(asset));
      continue;
    }
    if (EMBEDED_URI_RE.test(asset.uri) && !files[asset.uri.replace(EMBEDED_URI_RE, "")]) {
      nextCcAssets.push(clone(asset));
      continue;
    }
    assert(EMBEDED_URI_RE.test(asset.uri), "지원하지 않는 에셋 URI 형식입니다.");
    const path = await save(asset.uri);
    if (asset.type === "icon" && asset.name === "main") character.image = path;
    else if (asset.type === "emotion") character.emotionImages.push([asset.name, path]);
    else character.additionalAssets.push([asset.name, path, asset.ext ?? "png"]);
    // Track saved host path so renaming/removing updates identity cleanly without duplicate ghost entries.
    nextCcAssets.push({ ...clone(asset), uri: path });
  }
  character.ccAssets = nextCcAssets;
  for (const tuple of card.data.extensions?.risuai?.additionalAssets ?? []) {
    if (!character.additionalAssets.some((a) => a[0] === tuple[0])) {
      const path = EMBEDED_URI_RE.test(tuple[1] ?? "") ? await save(tuple[1]) : null;
      assert(path, "이전 형식의 내장 에셋을 해석할 수 없습니다. 본체로 먼저 가져와 주세요.");
      character.additionalAssets.push([tuple[0], path, tuple[2] ?? "png"]);
    }
  }
  // Import embedded module.risum assets (if present) safely via api.saveAsset.
  if (Array.isArray(moduleAssets) && moduleAssets.length > 0 && Array.isArray(module?.assets)) {
    const existingNames = new Set(character.additionalAssets.map((a) => a[0]));
    for (let i = 0; i < moduleAssets.length; i++) {
      const meta = module.assets[i];
      const name = String(meta?.[0] || `module_asset_${i}`);
      const ext = String(meta?.[2] || 'png');
      if (existingNames.has(name)) continue;
      await tick();
      const path = await api.saveAsset(moduleAssets[i]);
      if (typeof path === 'string' && path) {
        character.additionalAssets.push([name, path, ext]);
        existingNames.add(name);
      }
    }
  }
  return { character, cardMeta: { card, module } };
}
export async function assetBytes(api, path) {
  const value = await api.readImage(path);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Array.isArray(value)) return Uint8Array.from(value);
  if (typeof value === 'string' && value.startsWith('data:') && value.includes(';base64,')) return Uint8Array.from(atob(value.split(',')[1]), x => x.charCodeAt(0));
  throw new Error('에셋을 읽을 수 없습니다: ' + path);
}
export async function exportCharx(api, character, cardMeta, notices = []) {
  const card = characterToCard(character, cardMeta?.card), files = {}, assets = [], refs = /* @__PURE__ */ new Map();
  const names = (character.additionalAssets ?? []).map((a) => a[0]);
  assert(names.every((n) => typeof n === "string" && n.trim()) && new Set(names).size === names.length, "에셋 이름이 비어 있거나 중복됩니다. 목록에서 수정해 주세요.");
  async function add(type, name, path, ext) {
    assert(typeof path === "string" && path, "누락된 에셋 참조: " + name);
    const suffix = /^[a-zA-Z0-9]{1,8}$/.test(ext ?? "") ? ext : "bin";
    let file = refs.get(path);
    if (!file) {
      file = type === "icon" && name === "main" ? `assets/icon/image/main.${suffix}` : `assets/${refs.size}.${suffix}`;
      await tick();
      const data = await assetBytes(api, path);
      files[file] = data;
      refs.set(path, file);
    }
    assets.push({ type, name, uri: "embeded://" + file, ext: suffix });
  }
  if (character.image) await add("icon", "main", character.image, "png");
  for (const a of character.emotionImages ?? []) await add("emotion", a[0], a[1], "png");
  for (const a of character.additionalAssets ?? []) {
    const original =
      character.ccAssets?.find((asset) => isAdditionalMeta(asset) && asset.uri === a[1] && asset.name === a[0]) ??
      character.ccAssets?.find((asset) => isAdditionalMeta(asset) && asset.name === a[0]) ??
      cardMeta?.card?.data?.assets?.find((asset) => isAdditionalMeta(asset) && asset.name === a[0]);
    await add(original?.type ?? "x-risu-asset", a[0], a[1], a[2]);
  }
  for (const asset of character.ccAssets ?? []) {
    if (assets.some((a) => a.name === asset.name && a.type === asset.type)) continue;
    const tuple = isAdditionalMeta(asset) ? character.additionalAssets?.find((a) => a[0] === asset.name) : null;
    if (tuple) await add(asset.type, asset.name, tuple[1], asset.ext);
    else if (typeof asset.uri === "string" && SAFE_IMPORT_URI_RE.test(asset.uri)) {
      assets.push(clone(asset));
      notices.push({
        type: asset.type,
        name: asset.name,
        kind: EMBEDED_URI_RE.test(asset.uri) ? "unresolved-embedded" : "reference"
      });
    } else if (typeof asset.uri === "string" && asset.uri) {
      await add(asset.type, asset.name, asset.uri, asset.ext);
    } else {
      throw new Error("CCv3 에셋 URI가 없습니다: " + asset.name);
    }
  }
  card.data.assets = assets;
  delete card.data.extensions.risuai.additionalAssets;
  files["card.json"] = strToU8(JSON.stringify(card, null, 2));
  files["module.risum"] = encodeModule(character, cardMeta?.module);
  await tick();
  return zipSync(files, { level: 0 });
}
