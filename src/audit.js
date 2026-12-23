// SPDX-License-Identifier: GPL-3.0-only
// 0-token static health check & pre-export validation gate for BotBuilder character-card drafts.
// Distinguishes confirmed structural errors from advisory compatibility warnings.
// Never executes untrusted regexes or Lua code, and never leaks excluded lorebook bodies.

import { RE2JS } from 're2js';
import { cbsIssues, isLoreFolder, luaEntries, loreSelection, clone } from './core.js';

const ASSET_REF_RE = /\{\{(?:img|image|bg|audio|video|raw|asset)::([^}|]+)(?:\|[^}]*)?\}\}/gi;
const RISU_BTN_RE = /\brisu-btn\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
const STD_JS_FLAGS = /^[dgimsuvy]*$/;

// Exact 34 upstream RisuAI / RisuBard lorebook decorator names.
export const KNOWN_LORE_DECORATORS = new Set([
  'end', 'activate_only_after', 'activate_only_every', 'keep_activate_after_match',
  'dont_activate_after_match', 'depth', 'reverse_depth', 'instruct_depth',
  'reverse_instruct_depth', 'instruct_scan_depth', 'role', 'scan_depth',
  'is_greeting', 'position', 'inject_lore', 'inject_at', 'inject_replace',
  'inject_prepend', 'ignore_on_max_context', 'additional_keys', 'exclude_keys',
  'exclude_keys_all', 'match_full_word', 'match_partial_word', 'match_word_boundary',
  'is_user_icon', 'activate', 'dont_activate', 'disable_ui_prompt',
  'probability', 'priority', 'unrecursive', 'recursive', 'no_recursive_search',
]);
const NUMERIC_DECORATORS = new Set([
  'activate_only_after', 'activate_only_every', 'depth', 'reverse_depth',
  'instruct_depth', 'reverse_instruct_depth', 'instruct_scan_depth', 'scan_depth',
  'probability', 'priority',
]);
const LOW_LEVEL_LUA_API_RE = /\b(?:LLM|axLLM|simpleLLM|similarity|generateImage|hash)\s*\(/;

function checkCbsBraces(text) {
  const s = String(text ?? '');
  if (!s.includes('{{') && !s.includes('}}')) return null;
  let depth = 0, extraClose = false;
  for (let i = 0; i < s.length - 1; i++) {
    if (s[i] === '{' && s[i + 1] === '{') { depth++; i++; }
    else if (s[i] === '}' && s[i + 1] === '}') { depth--; if (depth < 0) { extraClose = true; depth = 0; } i++; }
  }
  if (depth !== 0 || extraClose) return `CBS 중괄호({{ / }}) 짝 불일치(잔여 깊이 ${depth})`;
  return null;
}

function checkLuaBalance(code) {
  const src = String(code ?? '');
  if (!src.trim()) return [];
  const cleaned = src
    .replace(/--\[\[[\s\S]*?\]\]/g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''");
  const openers = (cleaned.match(/\b(?:function|if|for|while|repeat)\b/g) || []).length;
  const closers = (cleaned.match(/\b(?:end|until)\b/g) || []).length;
  return openers !== closers ? [`Lua 블록 짝 불일치 의심 (시작 키워드 ${openers}개 vs 종료 end/until ${closers}개)`] : [];
}

// Counts capturing groups in a JS regex pattern without compiling or executing it.
function countCaptureGroups(pattern) {
  const s = String(pattern ?? '');
  let count = 0, inClass = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\') { i++; continue; }
    if (inClass) { if (ch === ']') inClass = false; continue; }
    if (ch === '[') { inClass = true; continue; }
    if (ch === '(') {
      if (s[i + 1] !== '?') count++;
      else if (s[i + 2] === '<' && s[i + 3] !== '=' && s[i + 3] !== '!') count++; // named capturing group (?<name>...)
    }
  }
  return count;
}

// Checks $1..$99 replacement tokens matching src/core.js expandReplacement semantics ($$ escape & $12 -> $1 + '2').
function checkRegexCaptureOverflow(pattern, outText) {
  const out = String(outText ?? '');
  if (!out.includes('$')) return [];
  const groupCount = countCaptureGroups(pattern);
  const warnings = [];
  const seen = new Set();
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i] !== '$') continue;
    const next = out[i + 1];
    if (next === '$') { i++; continue; } // escaped literal $$
    if (/[0-9]/.test(next)) {
      const two = i + 2 < out.length && /[0-9]/.test(out[i + 2]) ? out.slice(i + 1, i + 3) : next;
      if (two.length === 2) i += 2; else i += 1;
      const n = Number(two);
      if (n === 0) continue;
      const valid = n <= groupCount || (two.length === 2 && Number(two[0]) > 0 && Number(two[0]) <= groupCount);
      if (!valid && !seen.has('$' + two)) {
        seen.add('$' + two);
        warnings.push(`치환문 $${two}가 IN 패턴의 캡처 그룹 수(${groupCount}개)를 초과합니다.`);
      }
    }
  }
  return warnings;
}

function checkLoreDecorators(content) {
  const warnings = [];
  const lines = String(content ?? '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (!/^@@@?[a-z_]+(?:\s|$)/i.test(trimmed)) break;
    const m = /^@@@?([a-z_]+)(?:\s+(.*))?$/i.exec(trimmed);
    const name = m[1].toLowerCase();
    const arg = (m[2] ?? '').trim();
    if (!KNOWN_LORE_DECORATORS.has(name)) {
      warnings.push(`알 수 없는 로어북 데코레이터 @@${name} (오타 여부 확인)`);
      continue;
    }
    if (NUMERIC_DECORATORS.has(name) && (!arg || !/^-?\d+(?:\.\d+)?$/.test(arg))) {
      warnings.push(`데코레이터 @@${name}의 인자가 숫자가 아닙니다("${arg || '없음'}").`);
    } else if (name === 'role' && !['user', 'assistant', 'system', 'char'].includes(arg.toLowerCase())) {
      warnings.push(`데코레이터 @@role 값이 올바르지 않습니다("${arg || '없음'}" · user/assistant/system/char).`);
    }
  }
  return warnings;
}

/**
 * Finds entries whose `folder` key points to no existing folder, or sits inside a folder cycle.
 * Only flags the broken parent link itself so valid child subtrees under recovered folders stay intact.
 */
export function findOrphanLoreIndices(list = []) {
  const folderByKey = new Map();
  list.forEach((entry, i) => {
    if (isLoreFolder(entry) && typeof entry.key === 'string' && entry.key && !folderByKey.has(entry.key)) {
      folderByKey.set(entry.key, i);
    }
  });
  const orphans = [];
  for (let i = 0; i < list.length; i++) {
    const folderKey = list[i]?.folder;
    if (typeof folderKey !== 'string' || !folderKey) continue;
    if (!folderByKey.has(folderKey) || folderByKey.get(folderKey) === i) {
      orphans.push(i);
      continue;
    }
    // Check for cycle involving index i
    const seen = new Set([i]);
    let cur = folderByKey.get(folderKey);
    while (cur !== undefined) {
      if (cur === i) { orphans.push(i); break; }
      if (seen.has(cur)) break;
      seen.add(cur);
      const nextKey = list[cur]?.folder;
      cur = typeof nextKey === 'string' && nextKey ? folderByKey.get(nextKey) : undefined;
    }
  }
  return orphans;
}

export function repairOrphanLorebooks(draft) {
  const next = clone(draft);
  const list = Array.isArray(next.globalLore) ? next.globalLore : [];
  const orphans = findOrphanLoreIndices(list);
  for (const idx of orphans) {
    if (list[idx]) delete list[idx].folder;
  }
  return { draft: next, repairedCount: orphans.length, repairedIndices: orphans };
}

export function auditDraft(draft, loreIncluded = null) {
  const findings = [];
  const push = (severity, category, location, message) => findings.push({ severity, category, location, message });
  const lore = Array.isArray(draft?.globalLore) ? draft.globalLore : [];
  const regexes = Array.isArray(draft?.customscript) ? draft.customscript : [];
  const luaList = luaEntries(draft ?? {});
  const included = Array.isArray(loreIncluded) ? loreIncluded : lore.map(() => true);

  // 1. Orphaned lorebooks, empty keys, CBS & @@ decorators
  const orphanLoreIndices = findOrphanLoreIndices(lore);
  if (orphanLoreIndices.length) {
    push('error', 'lorebook', '로어북 폴더', `존재하지 않는 폴더를 가리키거나 순환하는 로어북 ${orphanLoreIndices.length}개 (${orphanLoreIndices.slice(0, 12).map((i) => 'l' + i).join(', ')})`);
  }
  lore.forEach((entry, i) => {
    if (!entry || isLoreFolder(entry)) return;
    const loc = `로어북 l${i} (${entry.comment || '이름 없음'})`;
    if (!entry.alwaysActive && !String(entry.key ?? '').trim()) {
      push('warn', 'lorebook', loc, '항상 활성화가 꺼져 있는데 키워드가 비어 있습니다.');
    }
    const cbsErr = checkCbsBraces(entry.content);
    if (cbsErr) push('warn', 'cbs', loc, cbsErr);
    for (const issue of cbsIssues(entry.content)) push('warn', 'cbs', loc, issue);
    for (const decWarn of checkLoreDecorators(entry.content)) push('warn', 'decorator', loc, decWarn);
  });
  if (draft?.loreSettings && typeof draft.loreSettings === 'object') {
    const ls = draft.loreSettings;
    if (ls.tokenBudget !== undefined && (!Number.isFinite(Number(ls.tokenBudget)) || Number(ls.tokenBudget) < 0)) {
      push('error', 'loreSettings', '로어북 전역 설정', 'tokenBudget 값이 0 이상 숫자가 아닙니다.');
    }
    if (ls.scanDepth !== undefined && (!Number.isFinite(Number(ls.scanDepth)) || Number(ls.scanDepth) < 0)) {
      push('error', 'loreSettings', '로어북 전역 설정', 'scanDepth 값이 0 이상 숫자가 아닙니다.');
    }
  }

  // 2. Regex syntax (compile only, never execute), RE2JS compatibility & $N capture overflow
  regexes.forEach((rule, i) => {
    if (!rule) return;
    const loc = `정규식 r${i} (${rule.comment || '이름 없음'})`;
    const pattern = String(rule.in ?? '');
    if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(pattern)) {
      push('error', 'regex', loc, 'IN 패턴에 제어문자가 포함되어 있습니다.');
    } else if (pattern && !pattern.startsWith('<cbs>')) {
      const rawFlag = rule.ableFlag ? String(rule.flag ?? 'g') : 'g';
      const cleanedFlag = rawFlag.replace(/<[^>]*>/g, ''); // ignore Risu metadata tokens like <order N>
      if (!STD_JS_FLAGS.test(cleanedFlag) || new Set(cleanedFlag).size !== cleanedFlag.length) {
        push('warn', 'regex', loc, `비표준 또는 중복 플래그("${rawFlag}")입니다. 호스트 전용 메타 플래그가 아니면 확인하세요.`);
      } else {
        try {
          const compiled = new RegExp(pattern, cleanedFlag);
          try { RE2JS.compile(RE2JS.translateRegExp(compiled)); } catch (re2Err) {
            push('warn', 'regex', loc, 'JS 정규식은 유효하지만 봇빌더 RE2JS 테스트기에서 미지원 문법입니다: ' + re2Err.message);
          }
          for (const capWarn of checkRegexCaptureOverflow(pattern, rule.out)) {
            push('warn', 'regex', loc, capWarn);
          }
        } catch (err) {
          push('error', 'regex', loc, '정규식 문법 오류: ' + err.message);
        }
      }
    }
    const cbsErr = checkCbsBraces(rule.out);
    if (cbsErr) push('warn', 'cbs', loc, cbsErr);
    for (const issue of cbsIssues(rule.out)) push('warn', 'cbs', loc, issue);
  });

  // 3. Full-draft CBS check + replaceGlobalNote / postHistoryInstructions divergence warning
  const fieldPairs = [
    ['캐릭터 설명', draft?.desc],
    ['성격 요약', draft?.personality],
    ['시나리오', draft?.scenario],
    ['첫 메시지', draft?.firstMessage],
    ['시스템 프롬프트', draft?.systemPrompt],
    ['글로벌 노트 덮어쓰기', draft?.replaceGlobalNote],
    ['히스토리 이후 지시', draft?.postHistoryInstructions],
    ['추가 디스크립션', draft?.additionalText],
    ['깊이 프롬프트', draft?.depth_prompt?.prompt],
    ['백그라운드 임베딩', draft?.backgroundHTML],
  ];
  (draft?.alternateGreetings ?? []).forEach((g, i) => fieldPairs.push([`대체 인사말 ${i + 1}`, g]));
  for (const [label, value] of fieldPairs) {
    if (typeof value !== 'string' || !value) continue;
    const braceErr = checkCbsBraces(value);
    if (braceErr) push('warn', 'cbs', label, braceErr);
    for (const issue of cbsIssues(value)) push('warn', 'cbs', label, issue);
  }
  const rgn = String(draft?.replaceGlobalNote ?? '').trim();
  const phi = String(draft?.postHistoryInstructions ?? '').trim();
  if (rgn && phi && rgn !== phi) {
    push('warn', 'export', '글로벌 노트 / 히스토리 이후 지시', '두 필드에 서로 다른 값이 있습니다. CHARX/카드 내보내기 시 replaceGlobalNote 값이 우선 사용됩니다.');
  }

  // 4. Lua block balance & lowLevelAccess API check
  for (const entry of luaList) {
    const loc = `Lua ${entry.ref} (${entry.comment || '이름 없음'})`;
    for (const msg of checkLuaBalance(entry.code)) push('warn', 'lua', loc, msg);
    if (draft?.lowLevelAccess !== true && LOW_LEVEL_LUA_API_RE.test(String(entry.code ?? ''))) {
      push('warn', 'permission', loc, '저수준 API(LLM/axLLM/similarity/generateImage/hash 등) 호출이 보이지만 현재 lowLevelAccess가 꺼져 있습니다. 리스 본체에서 권한을 확인하세요.');
    }
  }

  // 5. risu-btn <-> Lua onButtonClick heuristic
  const btnKeys = new Set();
  const btnSources = [draft?.firstMessage, ...(draft?.alternateGreetings ?? []), ...regexes.map((r) => r?.out), draft?.backgroundHTML];
  for (const src of btnSources) {
    if (typeof src !== 'string') continue;
    for (const m of src.matchAll(RISU_BTN_RE)) {
      const key = (m[1] || m[2] || '').trim();
      if (key && !key.includes('{{')) btnKeys.add(key);
    }
  }
  if (btnKeys.size) {
    const luaCombined = luaList.map((e) => String(e.code ?? '')).join('\n');
    if (!luaCombined.includes('onButtonClick')) {
      push('warn', 'button', 'risu-btn ↔ Lua', `단추(${[...btnKeys].slice(0, 8).join(', ')})가 있으나 Lua에 onButtonClick 함수가 보이지 않습니다.`);
    } else {
      for (const key of btnKeys) {
        if (!luaCombined.includes(`"${key}"`) && !luaCombined.includes(`'${key}'`)) {
          push('warn', 'button', 'risu-btn ↔ Lua', `단추 키 "${key}"가 Lua 코드 내 리터럴 분기에 보이지 않습니다(동적 처리라면 무시 가능).`);
        }
      }
    }
  }

  // 6. Assets & emotions check (duplicate/missing path & unregistered CBS refs)
  const additional = Array.isArray(draft?.additionalAssets) ? draft.additionalAssets : [];
  const emotions = Array.isArray(draft?.emotionImages) ? draft.emotionImages : [];
  const seenNames = new Set();
  const seenEmotions = new Set();
  const knownAssets = new Set();
  additional.forEach((a, i) => {
    const name = String(a?.[0] ?? '').trim();
    const path = String(a?.[1] ?? '').trim();
    if (!name) push('error', 'asset', `추가 에셋 ${i + 1}`, '에셋 이름이 비어 있습니다.');
    else if (seenNames.has(name.toLowerCase())) push('error', 'asset', `추가 에셋 ${i + 1} (${name})`, '중복된 에셋 이름입니다.');
    else seenNames.add(name.toLowerCase());
    if (!path) push('error', 'asset', `추가 에셋 ${i + 1} (${name || '이름 없음'})`, '에셋 참조 경로가 비어 있습니다.');
    if (name) knownAssets.add(name.toLowerCase());
  });
  emotions.forEach((e, i) => {
    if (!Array.isArray(e)) return;
    const name = String(e[0] ?? '').trim();
    const path = String(e[1] ?? '').trim();
    if (!name) push('error', 'asset', `감정 이미지 ${i + 1}`, '감정 이름이 비어 있습니다.');
    else if (seenEmotions.has(name.toLowerCase())) push('error', 'asset', `감정 이미지 ${i + 1} (${name})`, '중복된 감정 이미지 이름입니다.');
    else seenEmotions.add(name.toLowerCase());
    if (!path) push('error', 'asset', `감정 이미지 ${i + 1} (${name || '이름 없음'})`, '감정 이미지 경로가 비어 있습니다.');
    if (name) knownAssets.add(name.toLowerCase());
  });
  const missingRefs = new Set();
  const assetScanTexts = [draft?.desc, draft?.firstMessage, draft?.backgroundHTML, ...(draft?.alternateGreetings ?? []), ...lore.map((e, i) => included[i] !== false ? e?.content : ''), ...regexes.map((r) => r?.out)];
  for (const text of assetScanTexts) {
    if (typeof text !== 'string' || !text.includes('{{')) continue;
    for (const m of text.matchAll(ASSET_REF_RE)) {
      const refName = String(m[1] || '').trim();
      if (refName && !refName.includes('{{') && !knownAssets.has(refName.toLowerCase())) missingRefs.add(refName);
    }
  }
  if (missingRefs.size) {
    push('warn', 'asset', '에셋 참조', `등록되지 않은 에셋 참조 의심: ${[...missingRefs].slice(0, 12).join(', ')}`);
  }

  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warnCount = findings.filter((f) => f.severity === 'warn').length;
  return { healthy: findings.length === 0, errorCount, warnCount, findings, orphanLoreIndices };
}

/**
 * Pre-export validation gate run on the frozen draft/cardMeta snapshot BEFORE downloading.
 * Audits ALL lorebooks regardless of LLM loreIncluded selection.
 */
export function preExportCheck(draft, cardMeta = null, format = 'charx') {
  const report = auditDraft(draft, null); // Always inspect every lorebook entry on export.
  const blockers = [];
  const warnings = [];
  for (const f of report.findings) {
    if (['asset', 'loreSettings'].includes(f.category) && f.severity === 'error') {
      blockers.push(`${f.location}: ${f.message}`);
    } else {
      warnings.push(`[${f.severity === 'error' ? '오류' : '경고'}] ${f.location}: ${f.message}`);
    }
  }
  const hiddenLore = (Array.isArray(draft?.globalLore) ? draft.globalLore : []).filter((e) => e && !isLoreFolder(e) && e.enabled === false);
  if (hiddenLore.length > 0 && format !== 'risum') {
    warnings.push(`[포크 호환] 숨김 로어북(enabled: false) ${hiddenLore.length}개는 RisuBard 전용입니다. 공식 RisuAI에서는 활성화될 수 있습니다.`);
  }
  if (format === 'charx') {
    const localPaths = new Set([
      draft?.image,
      ...(draft?.additionalAssets ?? []).map((a) => a?.[1]),
      ...(draft?.emotionImages ?? []).map((e) => e?.[1]),
    ].filter(Boolean));
    for (const a of draft?.ccAssets ?? []) {
      if (a && typeof a.uri === 'string' && a.uri.startsWith('embeded://') && !localPaths.has(a.uri)) {
        warnings.push(`[미포함 에셋] ${a.name || '이름 없음'} (${a.type || 'asset'}): 원본 내장 파일을 확보하지 못해 참조 URI만 유지됩니다.`);
      }
    }
  } else if (format === 'png' || format === 'json') {
    const extraCount = (draft?.additionalAssets?.length ?? 0) + (draft?.emotionImages?.length ?? 0);
    if (extraCount > 0) {
      warnings.push(`[형식 한계] ${format.toUpperCase()} 단독 카드에는 추가 에셋/감정 이미지 ${extraCount}개의 바이너리가 포함되지 않습니다. 전체 에셋을 묶으려면 CHARX를 사용하세요.`);
    }
  }
  if (draft?.lowLevelAccess === true) {
    warnings.push('[보안 안내] 내보낸 카드/모듈은 받는 쪽 환경에서 lowLevelAccess가 자동 허용되지 않으며, 원본 권한 플래그만 참고용으로 저장됩니다.');
  }
  return {
    ok: blockers.length === 0,
    blockers,
    warnings,
    auditReport: report,
  };
}

export function formatAuditPrompt(report, session = null) {
  const included = session ? loreSelection(session) : null;
  const lines = (report?.findings ?? []).filter((f) => {
    // Respect lorebook inclusion policy so excluded entries are not surfaced back through audit prompts.
    const match = /^로어북 l(\d+)/.exec(f.location);
    if (match && included) return included[Number(match[1])] !== false;
    return true;
  }).map((f) => `- [${f.severity === 'error' ? '오류' : '경고'}] ${f.location}: ${f.message}`);
  if (!lines.length) return '봇빌더 건강검진에서 수정이 필요한 항목이 없습니다. 현재 원고의 설정 일관성을 한 번 점검해 주세요.';
  return `아래 봇빌더 정적 건강검진 결과를 검토하고, 필요한 수정안을 제안해 주세요.\n\n${lines.join('\n')}`;
}
