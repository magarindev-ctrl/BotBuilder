// SPDX-License-Identifier: GPL-3.0-only
// Read-only host database library for external module lorebooks, other characters' lorebooks,
// and persona cards. Leaf module: ZERO imports from core.js, modules.js, or porting.js.

export const MAX_EXTERNAL_REFS = 100;
export const MAX_EXTERNAL_REFS_BYTES = 32 * 1024 * 1024;
export const EXTERNAL_REF_KINDS = ['moduleLore', 'characterLore', 'persona'];
export const PERSONA_CLONE_MODES = ['lorebook', 'desc', 'brief', 'preset'];

const VALID_KINDS = new Set(EXTERNAL_REF_KINDS);
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const encoder = new TextEncoder();

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const utf8Bytes = (text) => encoder.encode(text).length;
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const makeId = () => globalThis.crypto?.randomUUID?.()
  ? 'ext-' + globalThis.crypto.randomUUID()
  : 'ext-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);

function checkSafeTree(value, depth = 0, state = { n: 0 }) {
  assert(depth < 40 && ++state.n < 100000, '외부 참고자료 구조가 너무 큽니다.');
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) checkSafeTree(value[i], depth + 1, state);
    return;
  }
  for (const key of Object.keys(value)) {
    assert(!DANGEROUS_KEYS.has(key), '허용하지 않는 외부 참고자료 키: ' + key);
    checkSafeTree(value[key], depth + 1, state);
  }
}

function sanitizeLoreEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  if (entry.mode === 'folder') {
    return {
      mode: 'folder',
      key: typeof entry.key === 'string' ? entry.key : '',
      comment: typeof entry.comment === 'string' ? entry.comment : '',
      content: typeof entry.content === 'string' ? entry.content : '',
      ...(typeof entry.folder === 'string' && entry.folder ? { folder: entry.folder } : {}),
    };
  }
  if (typeof entry.content !== 'string') return null;
  const out = {
    comment: typeof entry.comment === 'string' ? entry.comment : '',
    key: typeof entry.key === 'string' ? entry.key : '',
    secondkey: typeof entry.secondkey === 'string' ? entry.secondkey : '',
    content: entry.content,
    insertorder: Number.isFinite(entry.insertorder) ? entry.insertorder : 100,
    mode: typeof entry.mode === 'string' ? entry.mode : 'normal',
    alwaysActive: Boolean(entry.alwaysActive),
    selective: Boolean(entry.selective),
    useRegex: Boolean(entry.useRegex),
  };
  if (typeof entry.folder === 'string' && entry.folder) out.folder = entry.folder;
  if (Number.isFinite(entry.activationPercent)) {
    out.activationPercent = Math.max(0, Math.min(100, entry.activationPercent));
  }
  if (entry.enabled === false) out.enabled = false;
  if (entry.extentions && typeof entry.extentions === 'object' && Object.hasOwn(entry.extentions, 'risu_case_sensitive')) {
    out.extentions = { risu_case_sensitive: Boolean(entry.extentions.risu_case_sensitive) };
  }
  return out;
}

export function externalRefNum(ref, fallbackIndex = 0) {
  return Number.isInteger(ref?.refNum) && ref.refNum >= 1 ? ref.refNum : fallbackIndex + 1;
}

function collectSanitizedAncestors(sourceLore, startFolderKey) {
  if (!Array.isArray(sourceLore) || typeof startFolderKey !== 'string' || !startFolderKey) return [];
  const folderByKey = new Map();
  for (const entry of sourceLore) {
    if (entry && typeof entry === 'object' && entry.mode === 'folder' && typeof entry.key === 'string' && entry.key && !folderByKey.has(entry.key)) {
      folderByKey.set(entry.key, entry);
    }
  }
  const chain = [];
  const visited = new Set();
  let cur = startFolderKey;
  while (cur && folderByKey.has(cur) && !visited.has(cur) && chain.length < 20) {
    visited.add(cur);
    const node = folderByKey.get(cur);
    const out = {
      mode: 'folder',
      key: node.key,
      comment: typeof node.comment === 'string' ? node.comment : '',
      content: '',
    };
    if (typeof node.folder === 'string' && node.folder && node.folder !== node.key) out.folder = node.folder;
    chain.push(out);
    cur = typeof node.folder === 'string' ? node.folder : '';
  }
  return chain.reverse();
}

function sanitizeAncestors(raw) {
  if (!Array.isArray(raw) || !raw.length) return [];
  const out = [];
  for (const item of raw) {
    if (out.length >= 20) break;
    if (!item || typeof item !== 'object' || Array.isArray(item) || item.mode !== 'folder') continue;
    const key = typeof item.key === 'string' ? item.key : '';
    if (!key) continue;
    const folderNode = {
      mode: 'folder',
      key,
      comment: typeof item.comment === 'string' ? item.comment : '',
      content: '',
    };
    if (typeof item.folder === 'string' && item.folder && item.folder !== key) folderNode.folder = item.folder;
    out.push(folderNode);
  }
  return out;
}

/**
 * Reads modules, other character cards, and personas independently from the host database.
 * Strictly read-only: never calls setDatabase or mutates host objects.
 */
export async function readDbSources(api, currentTargetId = null) {
  const result = {
    modules: [],
    characters: [],
    personas: [],
    selectedPersona: -1,
    personaActiveOnly: false,
    errors: {},
  };
  if (!api || typeof api.getDatabase !== 'function') {
    const msg = '이 호스트에는 데이터베이스 조회 API(getDatabase)가 없습니다.';
    result.errors = { modules: msg, characters: msg, personas: msg };
    return result;
  }

  // 1. Modules
  try {
    const db = await api.getDatabase(['modules']);
    if (!db || !Array.isArray(db.modules)) {
      result.errors.modules = '설치 모듈 조회 권한이 필요하거나 호스트가 modules 조회를 지원하지 않습니다.';
    } else {
      const seen = new Set();
      for (const raw of db.modules) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        if (typeof raw.id !== 'string' || !raw.id.trim() || DANGEROUS_KEYS.has(raw.id) || seen.has(raw.id)) continue;
        seen.add(raw.id);
        const lorebook = Array.isArray(raw.lorebook)
          ? raw.lorebook.map(sanitizeLoreEntry).filter(Boolean)
          : [];
        result.modules.push({
          id: raw.id,
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : raw.id,
          namespace: typeof raw.namespace === 'string' ? raw.namespace : '',
          description: typeof raw.description === 'string' ? raw.description : '',
          lorebook,
        });
      }
    }
  } catch (error) {
    result.errors.modules = error?.message || '설치 모듈을 읽지 못했습니다.';
  }

  // 2. Other characters
  try {
    const db = await api.getDatabase(['characters']);
    if (!db || !db.characters || typeof db.characters !== 'object') {
      result.errors.characters = '캐릭터 조회 권한이 필요하거나 호스트가 characters 조회를 지원하지 않습니다.';
    } else {
      const list = Array.isArray(db.characters) ? db.characters : Object.values(db.characters);
      const seen = new Set();
      for (const raw of list) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        if (raw.type === 'group' || raw.trashTime) continue;
        if (typeof raw.chaId !== 'string' || !raw.chaId.trim() || DANGEROUS_KEYS.has(raw.chaId)) continue;
        if (raw.chaId === '§temp' || raw.chaId === '§playground') continue;
        if (currentTargetId && raw.chaId === currentTargetId) continue;
        if (seen.has(raw.chaId)) continue;
        seen.add(raw.chaId);
        const globalLore = Array.isArray(raw.globalLore)
          ? raw.globalLore.map(sanitizeLoreEntry).filter(Boolean)
          : [];
        result.characters.push({
          chaId: raw.chaId,
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : '(이름 없음)',
          desc: typeof raw.desc === 'string' ? raw.desc : '',
          globalLore,
        });
      }
    }
  } catch (error) {
    result.errors.characters = error?.message || '다른 캐릭터를 읽지 못했습니다.';
  }

  // 3. Personas
  try {
    const db = await api.getDatabase(['personas', 'selectedPersona']);
    if (!db || !Array.isArray(db.personas)) {
      result.errors.personas = '페르소나 조회 권한이 필요하거나 호스트가 personas 조회를 지원하지 않습니다.';
    } else {
      if (Number.isInteger(db.selectedPersona) && db.selectedPersona >= 0) {
        if (db.selectedPersona < db.personas.length) {
          result.selectedPersona = db.selectedPersona;
        } else if (db.personas.length === 1) {
          // Haejeok returns only the active persona in a singleton array while keeping its global index.
          result.selectedPersona = 0;
          result.personaActiveOnly = true;
        }
      }
      db.personas.forEach((raw, index) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
        const safeId = typeof raw.id === 'string' && raw.id.trim() && !DANGEROUS_KEYS.has(raw.id)
          ? raw.id
          : `persona-${index}`;
        result.personas.push({
          id: safeId,
          index,
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : `페르소나 ${index + 1}`,
          personaPrompt: typeof raw.personaPrompt === 'string' ? raw.personaPrompt : '',
          note: typeof raw.note === 'string' ? raw.note : '',
        });
      });
    }
  } catch (error) {
    result.errors.personas = error?.message || '페르소나를 읽지 못했습니다.';
  }

  return result;
}

function makeLoreRef(kind, sourceId, sourceName, entry, index, sourceLore = null) {
  assert(entry && typeof entry === 'object' && entry.mode !== 'folder', '폴더 항목은 개별 참고자료로 추가할 수 없습니다.');
  const idx = Number.isInteger(index) ? index : -1;
  const rawComment = typeof entry.comment === 'string' ? entry.comment : '';
  const label = String(entry.comment || entry.key || `로어북 ${idx >= 0 ? idx + 1 : ''}`).trim() || '로어북';
  const ref = {
    id: makeId(),
    kind,
    sourceId: String(sourceId ?? ''),
    sourceName: String(sourceName || sourceId || (kind === 'moduleLore' ? '모듈' : '캐릭터')),
    entryIndex: idx,
    label,
    rawComment,
    key: String(entry.key ?? ''),
    secondkey: String(entry.secondkey ?? ''),
    content: String(entry.content ?? ''),
    mode: typeof entry.mode === 'string' ? entry.mode : 'normal',
    alwaysActive: Boolean(entry.alwaysActive),
    selective: Boolean(entry.selective),
    useRegex: Boolean(entry.useRegex),
    insertorder: Number.isFinite(entry.insertorder) ? entry.insertorder : 100,
    enabled: true,
  };
  if (Number.isFinite(entry.activationPercent)) {
    ref.activationPercent = Math.max(0, Math.min(100, entry.activationPercent));
  }
  if (entry.enabled === false) ref.sourceEnabled = false;
  if (entry.extentions && typeof entry.extentions === 'object' && Object.hasOwn(entry.extentions, 'risu_case_sensitive')) {
    ref.caseSensitive = Boolean(entry.extentions.risu_case_sensitive);
  }
  if (typeof entry.folder === 'string' && entry.folder) {
    const ancestors = collectSanitizedAncestors(sourceLore, entry.folder);
    if (ancestors.length > 0) {
      ref.folder = entry.folder;
      ref.ancestors = ancestors;
    }
  }
  return ref;
}

export function makeModuleLoreRef(module, entry, index) {
  return makeLoreRef('moduleLore', module?.id, module?.name || module?.id, entry, index, module?.lorebook);
}

export function makeCharacterLoreRef(character, entry, index) {
  return makeLoreRef('characterLore', character?.chaId, character?.name || character?.chaId, entry, index, character?.globalLore);
}

export function makePersonaRef(persona, index) {
  assert(persona && typeof persona === 'object', '페르소나 객체가 필요합니다.');
  const idx = Number.isInteger(index) ? index : (Number.isInteger(persona.index) ? persona.index : -1);
  const name = String(persona.name || `페르소나 ${idx >= 0 ? idx + 1 : ''}`).trim() || '페르소나';
  return {
    id: makeId(),
    kind: 'persona',
    sourceId: String(persona.id ?? (idx >= 0 ? `persona-${idx}` : 'persona')),
    sourceName: name,
    entryIndex: idx,
    label: name,
    content: String(persona.personaPrompt ?? ''),
    note: String(persona.note ?? ''),
    enabled: true,
  };
}

export function validateExternalRefs(raw) {
  if (raw === undefined || raw === null) return [];
  assert(Array.isArray(raw), '외부 참고자료는 배열이어야 합니다.');
  assert(raw.length <= MAX_EXTERNAL_REFS, `외부 참고자료는 최대 ${MAX_EXTERNAL_REFS}개까지 보관할 수 있습니다.`);
  checkSafeTree(raw);
  const seenIds = new Set();
  const usedNums = new Set();
  let nextFreeNum = 1;
  const takeNum = (candidate) => {
    if (Number.isInteger(candidate) && candidate >= 1 && !usedNums.has(candidate)) {
      usedNums.add(candidate);
      return candidate;
    }
    while (usedNums.has(nextFreeNum)) nextFreeNum++;
    usedNums.add(nextFreeNum);
    return nextFreeNum;
  };
  const out = [];
  for (const item of raw) {
    assert(item && typeof item === 'object' && !Array.isArray(item), '외부 참고자료 항목 형식이 올바르지 않습니다.');
    assert(VALID_KINDS.has(item.kind), '지원하지 않는 외부 참고자료 유형입니다: ' + String(item.kind));
    assert(typeof item.content === 'string', '외부 참고자료 본문은 문자열이어야 합니다.');
    let id = typeof item.id === 'string' && item.id.trim() && !DANGEROUS_KEYS.has(item.id) ? item.id : makeId();
    while (seenIds.has(id)) id = makeId();
    seenIds.add(id);
    const refNum = takeNum(item.refNum);
    if (item.kind === 'persona') {
      const sourceName = String(item.sourceName ?? item.label ?? '페르소나');
      out.push({
        id,
        refNum,
        kind: 'persona',
        sourceId: String(item.sourceId ?? ''),
        sourceName,
        entryIndex: Number.isInteger(item.entryIndex) ? item.entryIndex : -1,
        label: String(item.label ?? sourceName),
        content: item.content,
        note: typeof item.note === 'string' ? item.note : '',
        enabled: item.enabled !== false,
      });
    } else {
      const normalized = {
        id,
        refNum,
        kind: item.kind,
        sourceId: String(item.sourceId ?? ''),
        sourceName: String(item.sourceName ?? (item.kind === 'moduleLore' ? '모듈' : '캐릭터')),
        entryIndex: Number.isInteger(item.entryIndex) ? item.entryIndex : -1,
        label: String(item.label ?? '로어북'),
        key: typeof item.key === 'string' ? item.key : '',
        secondkey: typeof item.secondkey === 'string' ? item.secondkey : '',
        content: item.content,
        mode: typeof item.mode === 'string' ? item.mode : 'normal',
        alwaysActive: Boolean(item.alwaysActive),
        selective: Boolean(item.selective),
        useRegex: Boolean(item.useRegex),
        insertorder: Number.isFinite(item.insertorder) ? item.insertorder : 100,
        enabled: item.enabled !== false,
      };
      if (typeof item.rawComment === 'string') normalized.rawComment = item.rawComment;
      if (Number.isFinite(item.activationPercent)) {
        normalized.activationPercent = Math.max(0, Math.min(100, item.activationPercent));
      }
      if (item.sourceEnabled === false) normalized.sourceEnabled = false;
      if (typeof item.caseSensitive === 'boolean') normalized.caseSensitive = item.caseSensitive;
      const ancestors = sanitizeAncestors(item.ancestors);
      if (typeof item.folder === 'string' && item.folder && ancestors.length > 0) {
        normalized.folder = item.folder;
        normalized.ancestors = ancestors;
      }
      out.push(normalized);
    }
  }
  assert(utf8Bytes(JSON.stringify(out)) <= MAX_EXTERNAL_REFS_BYTES, '외부 참고자료 크기가 32MiB를 초과했습니다.');
  return out;
}

export function externalRefSignature(ref) {
  if (!ref || typeof ref !== 'object') return '';
  if (ref.kind === 'persona') {
    return JSON.stringify([ref.kind, ref.sourceId ?? '', ref.sourceName ?? '', ref.content ?? '', ref.note ?? '']);
  }
  return JSON.stringify([
    ref.kind,
    ref.sourceId ?? '',
    ref.entryIndex ?? -1,
    Object.hasOwn(ref, 'rawComment') ? ref.rawComment : (ref.label ?? ''),
    ref.key ?? '',
    ref.secondkey ?? '',
    ref.content ?? '',
    ref.mode ?? 'normal',
    Boolean(ref.alwaysActive),
    Boolean(ref.selective),
    Boolean(ref.useRegex),
    Number.isFinite(ref.insertorder) ? ref.insertorder : 100,
    ref.activationPercent ?? null,
    ref.sourceEnabled !== false,
    Boolean(ref.caseSensitive),
    ref.folder ?? '',
  ]);
}

export function addExternalRefs(existing, incoming, startSeq = 1) {
  const base = validateExternalRefs(existing ?? []);
  const addList = validateExternalRefs(incoming ?? []);
  let seq = Math.max(Number.isInteger(startSeq) && startSeq >= 1 ? startSeq : 1, ...base.map((r, i) => externalRefNum(r, i) + 1));
  const seen = new Set(base.map(externalRefSignature));
  const refs = clone(base);
  let addedCount = 0;
  let skippedCount = 0;
  for (const item of addList) {
    const sig = externalRefSignature(item);
    if (seen.has(sig)) { skippedCount++; continue; }
    assert(refs.length < MAX_EXTERNAL_REFS, `외부 참고자료는 최대 ${MAX_EXTERNAL_REFS}개까지 추가할 수 있습니다.`);
    const copy = clone(item);
    copy.refNum = seq++;
    refs.push(copy);
    seen.add(sig);
    addedCount++;
  }
  assert(utf8Bytes(JSON.stringify(refs)) <= MAX_EXTERNAL_REFS_BYTES, '외부 참고자료 크기가 32MiB를 초과했습니다.');
  return { refs, addedCount, skippedCount, nextSeq: seq };
}

/**
 * Formats enabled external references for composeMessages()/assemblePreset().
 * Uses stable refNum tags so `@외부참고#N` stays aligned even after deletions or disabling.
 */
export function buildExternalRefsPayload(refs, { summaryOnly = false } = {}) {
  if (!Array.isArray(refs) || !refs.length) return null;
  const moduleLorebooks = [];
  const characterLorebooks = [];
  const personas = [];
  refs.forEach((r, idx) => {
    if (!r || typeof r !== 'object' || r.enabled === false) return;
    const refTag = `@외부참고#${externalRefNum(r, idx)}`;
    if (summaryOnly) {
      const slim = {
        ref: refTag,
        sourceName: r.sourceName,
        label: r.label,
        ...(r.kind !== 'persona' && r.key ? { key: r.key } : {}),
        chars: (r.content ?? '').length,
        ...(r.kind === 'persona' && r.note ? { noteChars: r.note.length } : {}),
        omitted: true,
      };
      if (r.kind === 'moduleLore') moduleLorebooks.push(slim);
      else if (r.kind === 'characterLore') characterLorebooks.push(slim);
      else if (r.kind === 'persona') personas.push(slim);
      return;
    }
    if (r.kind === 'moduleLore' || r.kind === 'characterLore') {
      const item = {
        ref: refTag,
        sourceName: r.sourceName,
        label: r.label,
        ...(r.key ? { key: r.key } : {}),
        ...(r.secondkey ? { secondkey: r.secondkey } : {}),
        content: r.content,
        ...(r.mode && r.mode !== 'normal' ? { mode: r.mode } : {}),
        ...(r.alwaysActive ? { alwaysActive: true } : {}),
        ...(r.selective ? { selective: true } : {}),
        ...(r.useRegex ? { useRegex: true } : {}),
        ...(r.caseSensitive ? { caseSensitive: true } : {}),
        ...(Number.isFinite(r.activationPercent) ? { activationPercent: r.activationPercent } : {}),
      };
      if (r.kind === 'moduleLore') moduleLorebooks.push(item);
      else characterLorebooks.push(item);
    } else if (r.kind === 'persona') {
      personas.push({
        ref: refTag,
        name: r.sourceName,
        prompt: r.content,
        ...(r.note ? { note: r.note } : {}),
      });
    }
  });
  if (!moduleLorebooks.length && !characterLorebooks.length && !personas.length) return null;
  const note = '외부 DB 참고자료(읽기 전용)다. 원고 수정안의 ref(l0, r0 등) 대상이 아니며 직접 수정·삭제를 제안하지 마라. 설정·문체·세계관 일관성 참고용으로만 사용하라.'
    + (summaryOnly ? ' (구간 요약 모드: 본문 대신 길이만 제공했다.)' : '');
  return { note, moduleLorebooks, characterLorebooks, personas };
}

function normalizePersonaInput(p, idx) {
  const name = String(p?.name ?? p?.sourceName ?? p?.label ?? `페르소나 ${idx + 1}`).trim() || `페르소나 ${idx + 1}`;
  const prompt = String(p?.personaPrompt ?? p?.content ?? '');
  const note = String(p?.note ?? '');
  const body = [prompt.trim(), note.trim() ? `[메모]\n${note.trim()}` : ''].filter(Boolean).join('\n');
  return { name, prompt, note, body };
}

/**
 * Clones persona cards into draft lorebook, description, brief, or preset environment with dedup.
 */
export function clonePersonasToDraft(personas, targetDraft, targetBrief = '', targetPreset = null, mode = 'lorebook') {
  assert(PERSONA_CLONE_MODES.includes(mode), '지원하지 않는 페르소나 복제 위치입니다: ' + mode);
  const list = Array.isArray(personas) ? personas.filter(Boolean).map(normalizePersonaInput) : [];
  const draft = clone(targetDraft ?? {});
  let brief = String(targetBrief ?? '');
  const preset = targetPreset ? clone(targetPreset) : null;
  let addedLoreCount = 0;
  let skippedCount = 0;
  let changed = false;
  const summary = [];

  if (!list.length) {
    return { changed: false, draft, brief, preset, addedLoreCount: 0, skippedCount: 0, summary };
  }

  if (mode === 'lorebook') {
    const dstLore = Array.isArray(draft.globalLore) ? draft.globalLore : (draft.globalLore = []);
    const sigs = new Set(dstLore.filter((e) => e && e.mode !== 'folder').map((e) => JSON.stringify([e.comment ?? '', e.key ?? '', e.content ?? ''])));
    for (const p of list) {
      const comment = `[페르소나] ${p.name}`;
      const sig = JSON.stringify([comment, p.name, p.body]);
      if (sigs.has(sig)) { skippedCount++; continue; }
      dstLore.push({
        comment,
        key: p.name,
        secondkey: '',
        content: p.body,
        insertorder: 100,
        mode: 'normal',
        alwaysActive: false,
        selective: false,
      });
      sigs.add(sig);
      addedLoreCount++;
      changed = true;
    }
    if (addedLoreCount || skippedCount) {
      summary.push(`페르소나 로어북 +${addedLoreCount}개${skippedCount ? ` (중복 ${skippedCount}개 건너뜀)` : ''}`);
    }
  } else if (mode === 'desc' || mode === 'brief') {
    let text = mode === 'desc' ? String(draft.desc ?? '') : brief;
    let added = 0;
    for (const p of list) {
      const block = `[페르소나 참고: ${p.name}]\n${p.body}`;
      if (text.includes(block)) { skippedCount++; continue; }
      text = text.trim() ? `${text}\n\n${block}` : block;
      added++;
      changed = true;
    }
    if (mode === 'desc') draft.desc = text;
    else brief = text;
    if (added || skippedCount) {
      const label = mode === 'desc' ? '캐릭터 설명' : '제작 노트';
      summary.push(`페르소나 ${label} +${added}개${skippedCount ? ` (중복 ${skippedCount}개 건너뜀)` : ''}`);
    }
  } else if (mode === 'preset') {
    assert(preset && preset.environment && typeof preset.environment === 'object', '프리셋 환경이 준비되지 않았습니다.');
    let envPersona = String(preset.environment.persona ?? '');
    let envUser = String(preset.environment.userName ?? '');
    let added = 0;
    for (const p of list) {
      const block = p.note.trim() ? `${p.prompt.trim()}\n[메모]\n${p.note.trim()}`.trim() : p.prompt.trim();
      if (block && envPersona.includes(block)) {
        skippedCount++;
      } else if (block) {
        envPersona = envPersona.trim() ? `${envPersona}\n\n${block}` : block;
        added++;
        changed = true;
      }
      if (p.name && (!envUser.trim() || envUser.trim() === '사용자')) {
        envUser = p.name;
        changed = true;
      }
    }
    preset.environment.persona = envPersona;
    preset.environment.userName = envUser;
    if (changed) summary.push(`프리셋 페르소나 반영${added ? ` (+${added}개)` : ''}`);
    else if (skippedCount) summary.push(`프리셋 페르소나 중복 ${skippedCount}개 건너뜀`);
  }

  return { changed, draft, brief, preset, addedLoreCount, skippedCount, summary };
}
