// SPDX-License-Identifier: GPL-3.0-only
// `@` manuscript target autocomplete & exact BotBuilder ref-hint resolver.
// Respects lorebook inclusion selection so excluded entries are labeled without leaking content.
import { externalRefNum } from './db-refs.js';

const FIXED_TARGETS = [
  { insert: '@설명', field: 'desc', badge: '필드', subtitle: '캐릭터 설명 (desc)', search: '설명 desc description' },
  { insert: '@성격', field: 'personality', badge: '필드', subtitle: '성격 요약 (personality)', search: '성격 personality' },
  { insert: '@시나리오', field: 'scenario', badge: '필드', subtitle: '시나리오 (scenario)', search: '시나리오 scenario' },
  { insert: '@첫메시지', field: 'firstMessage', badge: '필드', subtitle: '첫 메시지 (firstMessage)', search: '첫메시지 퍼메 firstMessage greeting' },
  { insert: '@백그라운드', field: 'backgroundHTML', badge: 'HTML', subtitle: '백그라운드 임베딩 (backgroundHTML)', search: '백그라운드 backgroundHTML html css' },
  { insert: '@깊이프롬프트', field: 'depth_prompt', badge: '필드', subtitle: '깊이 프롬프트 (depth_prompt)', search: '깊이프롬프트 뎁스 depth_prompt' },
  { insert: '@시스템프롬프트', field: 'systemPrompt', badge: '필드', subtitle: '시스템 프롬프트 (systemPrompt)', search: '시스템프롬프트 시프 systemPrompt' },
  { insert: '@글로벌노트', field: 'replaceGlobalNote', badge: '필드', subtitle: '글로벌 노트 덮어쓰기 (replaceGlobalNote)', search: '글로벌노트 글노 replaceGlobalNote' },
  { insert: '@추가설명', field: 'additionalText', badge: '필드', subtitle: '추가 디스크립션 (additionalText)', search: '추가설명 additionalText' },
  { insert: '@커스텀토글', field: 'customModuleToggle', badge: '필드', subtitle: '캐릭터 커스텀 토글 (customModuleToggle)', search: '커스텀토글 토글 customModuleToggle' },
  { insert: '@번역노트', field: 'translatorNote', badge: '참조', subtitle: '번역가의 노트 (참조 표식 · 본문 미자동포함)', search: '번역노트 translatorNote' },
  { insert: '@초기변수', field: 'defaultVariables', badge: '변수', subtitle: '초기 변수 (defaultVariables)', search: '초기변수 변수 defaultVariables' },
  { insert: '@제작노트', field: 'brief', badge: '노트', subtitle: '제작 노트 (brief)', search: '제작노트 노트 brief' },
  { insert: '@Lua', field: 'triggerscript', badge: 'Lua', subtitle: 'Lua 스크립트 전체', search: 'lua 루아 트리거 스크립트' },
];

const FIXED_BY_TOKEN = new Map(FIXED_TARGETS.map((t) => [t.insert.toLowerCase(), t]));

function cleanLabel(raw, maxLen = 14) {
  return String(raw ?? '').trim().replace(/\s+/g, '_').replace(/[()[\]{}@/\\,:;"'`]+/g, '').slice(0, maxLen);
}

function indexedToken(prefix, index0, label) {
  const short = cleanLabel(label);
  return short ? `@${prefix}#${index0 + 1}(${short})` : `@${prefix}#${index0 + 1}`;
}

export function detectMentionTrigger(text, cursorPos = null) {
  const raw = String(text ?? '');
  const end = Number.isInteger(cursorPos) && cursorPos >= 0 && cursorPos <= raw.length ? cursorPos : raw.length;
  let start = end;
  while (start > 0 && !/\s/.test(raw[start - 1])) {
    start--;
    if (end - start > 64) return null;
  }
  if (start >= end || raw[start] !== '@') return null;
  return { start, end, query: raw.slice(start + 1, end) };
}

export function applyMention(text, trigger, insertToken) {
  const raw = String(text ?? '');
  if (!trigger || !insertToken) return { value: raw, cursorPos: raw.length };
  const head = raw.slice(0, trigger.start);
  const tail = raw.slice(trigger.end);
  const needsSpace = !tail || !/^\s/.test(tail);
  const inserted = insertToken + (needsSpace ? ' ' : '');
  return { value: head + inserted + tail, cursorPos: head.length + inserted.length };
}

export function buildMentionCatalog(session) {
  const draft = session?.draft ?? {};
  const included = Array.isArray(session?.loreIncluded) ? session.loreIncluded : [];
  const items = FIXED_TARGETS.map((t) => ({ ...t, title: t.insert, ref: null, excluded: false }));

  (draft.globalLore ?? []).forEach((entry, i) => {
    if (!entry || entry.mode === 'folder') return;
    const label = entry.comment || `항목 ${i + 1}`;
    const excluded = included[i] === false;
    const insert = indexedToken('로어북', i, label);
    items.push({
      insert,
      title: `로어북 #${i + 1} · ${label}`,
      badge: excluded ? '제외됨' : '로어북',
      subtitle: excluded ? '현재 요청에서 제외됨 (본문 미전달)' : (entry.key ? `키: ${String(entry.key).slice(0, 40)}` : `${String(entry.content ?? '').length}자`),
      search: `${insert} 로어북 lorebook l${i} ${label} ${entry.key ?? ''}`.toLowerCase(),
      ref: 'l' + i,
      excluded,
    });
  });

  (draft.customscript ?? []).forEach((rule, i) => {
    if (!rule) return;
    const label = rule.comment || `규칙 ${i + 1}`;
    const insert = indexedToken('정규식', i, label);
    items.push({
      insert,
      title: `정규식 #${i + 1} · ${label}`,
      badge: '정규식',
      subtitle: `${rule.type || 'editdisplay'} · ${String(rule.in ?? '').slice(0, 36)}`,
      search: `${insert} 정규식 regex r${i} ${label} ${rule.type ?? ''}`.toLowerCase(),
      ref: 'r' + i,
      excluded: false,
    });
  });

  (draft.triggerscript ?? []).forEach((t, ti) => {
    (t?.effect ?? []).forEach((e, ei) => {
      if (e?.type !== 'triggerlua') return;
      const ref = `s${ti}_${ei}`;
      const label = t.comment || `Lua ${ref}`;
      const insert = `@Lua#${ti + 1}_${ei + 1}${cleanLabel(label) ? '(' + cleanLabel(label) + ')' : ''}`;
      items.push({
        insert,
        title: `Lua ${ref} · ${label}`,
        badge: 'Lua',
        subtitle: `${t.type || 'start'} · ${String(e.code ?? '').length}자`,
        search: `${insert} lua 루아 ${ref} ${label}`.toLowerCase(),
        ref,
        excluded: false,
      });
    });
  });

  (draft.alternateGreetings ?? []).forEach((g, i) => {
    const insert = `@대체인사#${i + 1}`;
    items.push({
      insert,
      title: `대체 인사말 #${i + 1}`,
      badge: '인사',
      subtitle: `g${i} · ${String(g ?? '').length}자`,
      search: `${insert} 대체인사 alternate`.toLowerCase(),
      ref: null,
      excluded: false,
    });
  });

  (Array.isArray(session?.externalRefs) ? session.externalRefs : []).forEach((r, i) => {
    if (!r || typeof r !== 'object') return;
    const num = externalRefNum(r, i);
    const disabled = r.enabled === false;
    const insert = `@외부참고#${num}`;
    if (disabled) {
      items.push({
        insert,
        title: `외부참고 #${num} (제외됨)`,
        badge: '제외됨',
        subtitle: '현재 요청에서 제외됨 (본문 미전달)',
        search: `${insert} 외부참고 external 제외됨`.toLowerCase(),
        ref: `ext${num}`,
        excluded: true,
      });
      return;
    }
    const kindBadge = r.kind === 'moduleLore' ? '모듈로어' : r.kind === 'characterLore' ? '봇로어' : '페르소나';
    const rawLabel = r.label || r.sourceName || `참고 ${num}`;
    items.push({
      insert,
      title: `외부참고 #${num} · ${rawLabel}`,
      badge: kindBadge,
      subtitle: `${r.sourceName || kindBadge}${r.key ? ` · 키: ${String(r.key).slice(0, 32)}` : ` · ${String(r.content ?? '').length}자`}`,
      search: `${insert} 외부참고 external ${kindBadge} ${r.sourceName ?? ''} ${rawLabel} ${r.key ?? ''}`.toLowerCase(),
      ref: `ext${num}`,
      excluded: false,
    });
  });

  return items;
}

export function filterMentions(catalog, query = '', max = 10) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return catalog.slice(0, max);
  const scored = [];
  for (const item of catalog) {
    const titleL = item.title.toLowerCase();
    const insertL = item.insert.toLowerCase();
    let score = 0;
    if (insertL === '@' + q) score = 100;
    else if (insertL.startsWith('@' + q)) score = 70;
    else if (titleL.includes(q)) score = 40;
    else if (item.search.includes(q)) score = 20;
    if (score > 0) scored.push({ score, item });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, max).map((x) => x.item);
}

/**
 * Strips parenthesized labels from `@외부참고#N(label)` tokens whose reference is missing or disabled,
 * so stale/disabled keywords never leak back into outgoing requests or conversation history.
 */
export function sanitizeExternalMentions(text, session) {
  const raw = String(text ?? '');
  if (!raw.includes('@외부참고#')) return raw;
  const byNum = new Map();
  (Array.isArray(session?.externalRefs) ? session.externalRefs : []).forEach((r, i) => {
    if (r && typeof r === 'object') byNum.set(externalRefNum(r, i), r);
  });
  return raw.replace(/@외부참고#([1-9][0-9]*)\([^)\s]+\)/g, (full, numStr) => {
    const r = byNum.get(Number(numStr));
    return !r || r.enabled === false ? `@외부참고#${numStr}` : full;
  });
}

/**
 * Resolves `@` tokens in the user's request into a compact exact-ref hint block.
 * Never reveals content or keywords of excluded lorebooks.
 */
export function resolveMentionHints(text, session) {
  const raw = String(text ?? '');
  if (!raw.includes('@')) return '';
  const draft = session?.draft ?? {};
  const included = Array.isArray(session?.loreIncluded) ? session.loreIncluded : [];
  const hints = [];
  const seen = new Set();
  const add = (key, line) => { if (!seen.has(key)) { seen.add(key); hints.push(line); } };

  for (const m of raw.matchAll(/@로어북#([1-9][0-9]*)(?:\([^)\s]+\))?/g)) {
    const idx = Number(m[1]) - 1;
    const entry = draft.globalLore?.[idx];
    if (!entry || entry.mode === 'folder') continue;
    if (included[idx] === false) add('l' + idx, `- l${idx}: 현재 요청에서 제외됨 — 본문 미전달`);
    else add('l' + idx, `- l${idx}: 로어북 #${idx + 1} (${cleanLabel(entry.comment || '항목', 30)})`);
  }
  for (const m of raw.matchAll(/@정규식#([1-9][0-9]*)(?:\([^)\s]+\))?/g)) {
    const idx = Number(m[1]) - 1;
    const rule = draft.customscript?.[idx];
    if (!rule) continue;
    add('r' + idx, `- r${idx}: 정규식 #${idx + 1} (${cleanLabel(rule.comment || '규칙', 30)})`);
  }
  for (const m of raw.matchAll(/@Lua#([1-9][0-9]*)_([1-9][0-9]*)(?:\([^)\s]+\))?/gi)) {
    const ti = Number(m[1]) - 1, ei = Number(m[2]) - 1;
    const trigger = draft.triggerscript?.[ti];
    if (trigger?.effect?.[ei]?.type !== 'triggerlua') continue;
    const ref = `s${ti}_${ei}`;
    add(ref, `- ${ref}: Lua (${cleanLabel(trigger.comment || ref, 30)})`);
  }
  for (const m of raw.matchAll(/@대체인사#([1-9][0-9]*)/g)) {
    const idx = Number(m[1]) - 1;
    if (draft.alternateGreetings?.[idx] !== undefined) add('alt' + idx, `- g${idx}: 대체 인사말 #${idx + 1}`);
  }
  const extByNum = new Map();
  (Array.isArray(session?.externalRefs) ? session.externalRefs : []).forEach((r, i) => {
    if (r && typeof r === 'object') extByNum.set(externalRefNum(r, i), r);
  });
  for (const m of raw.matchAll(/@외부참고#([1-9][0-9]*)(?:\([^)\s]+\))?/g)) {
    const num = Number(m[1]);
    const r = extByNum.get(num);
    if (!r) { add('ext' + num, `- @외부참고#${num}: 삭제된 외부 참고자료 — 본문 미전달`); continue; }
    const kindLabel = r.kind === 'moduleLore' ? '모듈 로어북' : r.kind === 'characterLore' ? '다른 봇 로어북' : '페르소나';
    if (r.enabled === false) add('ext' + num, `- @외부참고#${num}: 현재 요청에서 제외됨 — 본문 미전달`);
    else add('ext' + num, `- @외부참고#${num}: ${kindLabel} · ${cleanLabel(r.sourceName || '', 24)} / ${cleanLabel(r.label || r.sourceName || '참고', 30)}`);
  }
  for (const m of raw.matchAll(/(?:^|\s)(@[A-Za-z가-힣]+)/g)) {
    const found = FIXED_BY_TOKEN.get(m[1].toLowerCase());
    if (found) add('f:' + found.field, `- ${found.insert} → ${found.subtitle}`);
  }
  return hints.length ? `[지목된 원고 대상]\n${hints.join('\n')}` : '';
}
