// SPDX-License-Identifier: GPL-3.0-only
// Runtime host flavor detection, dbWrite permission preflight, RisuNest character-save fallback,
// and safe host CBS text preview (`parseRisuChat` with `runVar: false`).

const DB_WRITE_PERMISSION_HOSTS = new Set(['RisuAI', 'PocketRisu', 'RisuNest']);
const NO_DB_WRITE_PREFLIGHT_HOSTS = new Set(['RisuBard', 'HaejeokRisuai']);

function isCatchAllProxyApi(api) {
  return Boolean(api && typeof api.__bb_nonexistent_probe__ === 'function');
}

function flavorFromRuntimeInfo(info) {
  if (!info || typeof info !== 'object') return null;
  const appId = String(info.app?.id ?? info.appId ?? info.host ?? '').trim().toLowerCase();
  if (!appId) return null;
  if (appId.includes('risunest')) return 'RisuNest';
  if (appId.includes('pocketrisu')) return 'PocketRisu';
  if (appId.includes('risubard')) return 'RisuBard';
  if (appId.includes('haejeok')) return 'HaejeokRisuai';
  if (appId.includes('hardened')) return 'RisuAI-Hardened';
  if (appId === 'risuai') return 'RisuAI';
  return null;
}

function flavorFromTitle(rawTitle) {
  const title = String(rawTitle ?? '').trim().toLowerCase();
  if (!title) return null;
  if (title.includes('pocketrisu')) return 'PocketRisu';
  if (title.includes('risubard')) return 'RisuBard';
  if (title.includes('risunest')) return 'RisuNest';
  if (title.includes('haejeok') || title.includes('해적')) return 'HaejeokRisuai';
  if (title.includes('hardened')) return 'RisuAI-Hardened';
  if (title.includes('risuai')) return 'RisuAI';
  return null;
}

/**
 * Detects the active RisuAI host flavor without trusting catch-all Proxy properties.
 * Ambiguous metadata explicitly resolves to `'unknown'` (never guesses upstream RisuAI).
 */
export async function detectHost(api, doc = null) {
  const isProxy = isCatchAllProxyApi(api);
  let runtime = null;
  if (api && typeof api.getRuntimeInfo === 'function') {
    try {
      const info = await api.getRuntimeInfo();
      if (info && typeof info === 'object') runtime = info;
    } catch {
      runtime = null;
    }
  }
  const byRuntime = flavorFromRuntimeInfo(runtime);
  const byTitle = flavorFromTitle(doc?.title ?? doc?.defaultView?.document?.title ?? '');
  let flavor = byRuntime || byTitle || 'unknown';
  // Guard against generic `risuai` runtime IDs overridden by fork title (e.g. PocketRisu/RisuBard).
  if (byRuntime === 'RisuAI' && byTitle && byTitle !== 'RisuAI') {
    flavor = byTitle;
  }
  const supportsDbWritePreflight = DB_WRITE_PERMISSION_HOSTS.has(flavor) || (
    !isProxy &&
    !NO_DB_WRITE_PREFLIGHT_HOSTS.has(flavor) &&
    typeof api?.requestPluginPermission === 'function'
  );
  const supportsCbsPreview = isProxy
    ? flavor !== 'RisuAI-Hardened'
    : typeof api?.parseRisuChat === 'function';
  const supportsOtherAx = flavor !== 'RisuAI-Hardened';
  return {
    flavor,
    isProxy,
    runtime,
    supportsDbWritePreflight,
    supportsCbsPreview,
    supportsOtherAx,
  };
}

/**
 * Requests `dbWrite` permission before reading the live DB for merge/save, only on hosts
 * confirmed to support the `dbWrite` permission contract (or non-Proxy mocks implementing it).
 */
export async function ensureDbWritePermission(api, hostInfo = null) {
  if (!api || typeof api.requestPluginPermission !== 'function') return true;
  const info = hostInfo || {
    flavor: 'unknown',
    isProxy: isCatchAllProxyApi(api),
    supportsDbWritePreflight: !isCatchAllProxyApi(api),
  };
  if (NO_DB_WRITE_PREFLIGHT_HOSTS.has(info.flavor)) return true;
  if (!info.supportsDbWritePreflight && !DB_WRITE_PERMISSION_HOSTS.has(info.flavor)) return true;
  let granted;
  try {
    granted = await api.requestPluginPermission('dbWrite');
  } catch (error) {
    if (DB_WRITE_PERMISSION_HOSTS.has(info.flavor)) {
      throw new Error('데이터베이스 쓰기(dbWrite) 권한 확인 중 오류가 발생했습니다: ' + (error?.message ?? error));
    }
    return true;
  }
  if (granted === false) {
    throw new Error('데이터베이스 쓰기(dbWrite) 권한이 거부되어 저장할 수 없습니다.');
  }
  return true;
}

/**
 * Creates a new character using the host-appropriate database write path.
 * Always checks `dbWrite` permission BEFORE reading the live database so delayed approval
 * never writes back a stale `characters` array.
 */
export async function saveNewCharacterToHost(api, makeCharFn, hostInfo = null) {
  await ensureDbWritePermission(api, hostInfo);
  const readFresh = async () => {
    const db = await api.getDatabase(['characters', 'characterOrder']);
    if (!db?.characters) throw new Error('캐릭터 데이터 접근 권한이 필요합니다.');
    return db;
  };
  const writeWith = async (method, db) => {
    const char = makeCharFn();
    if (!char.name.trim()) throw new Error('캐릭터 이름을 입력하세요.');
    const characters = JSON.parse(JSON.stringify(db.characters));
    if (Array.isArray(characters)) characters.push(char);
    else characters[char.chaId] = char;
    const order = Array.isArray(db.characterOrder) ? JSON.parse(JSON.stringify(db.characterOrder)) : null;
    if (order) order.push(char.chaId);
    const payload = { characters, ...(order ? { characterOrder: order } : {}) };
    await api[method](payload);
    return char;
  };
  const info = hostInfo || { flavor: 'unknown', isProxy: isCatchAllProxyApi(api) };
  const canSetDatabase = typeof api.setDatabase === 'function';
  if (info.flavor === 'RisuNest' && canSetDatabase) {
    const db = await readFresh();
    return writeWith('setDatabase', db);
  }
  const db = await readFresh();
  try {
    return await writeWith('setDatabaseLite', db);
  } catch (error) {
    const msg = String(error?.message ?? error);
    const blockedLite = /setDatabaseLite|characters|not allowed|blocked|forbidden|지원하지 않/i.test(msg);
    if (blockedLite && canSetDatabase && !info.isProxy) {
      const freshDb = await readFresh();
      return writeWith('setDatabase', freshDb);
    }
    throw error;
  }
}

/**
 * Evaluates CBS strictly as text using the host's active character/chat context with `runVar: false`.
 * Never modifies chat variables or renders HTML.
 */
export async function previewHostCbs(api, text) {
  if (!api || typeof api.parseRisuChat !== 'function') {
    return { ok: false, unsupported: true, error: '이 호스트는 parseRisuChat API를 지원하지 않습니다.' };
  }
  try {
    const result = await api.parseRisuChat(String(text ?? ''), {
      runVar: false,
      processRegex: false,
      messageIndex: -1,
    });
    if (result === null || result === undefined) {
      return { ok: false, unsupported: true, error: '호스트가 빈 응답을 반환했습니다.' };
    }
    return { ok: true, output: String(result) };
  } catch (error) {
    return { ok: false, unsupported: true, error: '호스트 CBS 미리보기 실패: ' + (error?.message ?? error) };
  }
}
