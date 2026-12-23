// SPDX-License-Identifier: GPL-3.0-only
// Approximate permanent character-card token & lorebook budget estimator (zero dependencies).
// Uses a lightweight CJK/Latin hybrid heuristic; actual tokenizer counts depend on the host model.

import { isLoreFolder } from './core.js';

/**
 * Estimates tokens for a text string using a CJK/Latin hybrid heuristic.
 * Clearly approximate: ~0.75 tok/CJK char, ~1 tok/3.8 non-CJK chars.
 */
export function estimateTokens(text) {
  const s = String(text ?? '');
  if (!s) return 0;
  let cjk = 0, other = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (
      (code >= 0xAC00 && code <= 0xD7AF) || // Hangul syllables
      (code >= 0x1100 && code <= 0x11FF) || // Hangul jamo
      (code >= 0x3130 && code <= 0x318F) || // Hangul compat jamo
      (code >= 0x3040 && code <= 0x30FF) || // Kana
      (code >= 0x4E00 && code <= 0x9FFF)    // CJK Unified Ideographs
    ) cjk++;
    else other++;
  }
  return Math.ceil(cjk * 0.75 + other / 3.8);
}

function measure(label, text) {
  const value = String(text ?? '');
  return { label, chars: value.length, tokens: estimateTokens(value) };
}

/**
 * Computes a categorized permanent-prompt vs conditional/non-permanent budget summary.
 * Explicitly separates folders, RisuBard hidden entries (enabled === false), and 0%-probability lore.
 */
export function estimateCharacterBudget(draft = {}) {
  const permanent = [
    measure('캐릭터 설명', draft.desc),
    measure('성격 요약', draft.personality),
    measure('시나리오', draft.scenario),
    measure('추가 디스크립션', draft.additionalText),
    measure('시스템 프롬프트', draft.systemPrompt),
    measure('글로벌 노트 / 히스토리 이후 지시', draft.replaceGlobalNote || draft.postHistoryInstructions || ''),
    measure('깊이 프롬프트', draft.depth_prompt?.prompt),
    measure('예시 대화', draft.exampleMessage),
  ].filter((row) => row.chars > 0);

  let alwaysActiveLoreChars = 0, alwaysActiveLoreTokens = 0, alwaysActiveLoreCount = 0;
  let conditionalLoreChars = 0, conditionalLoreTokens = 0, conditionalLoreCount = 0;
  let disabledLoreCount = 0, folderCount = 0, zeroProbLoreCount = 0;

  for (const entry of Array.isArray(draft.globalLore) ? draft.globalLore : []) {
    if (!entry) continue;
    if (isLoreFolder(entry)) { folderCount++; continue; }
    if (entry.enabled === false) { disabledLoreCount++; continue; }
    const content = String(entry.content ?? '');
    const prob = entry.activationPercent;
    if (prob !== undefined && prob !== null && Number(prob) === 0) {
      zeroProbLoreCount++;
      continue;
    }
    const toks = estimateTokens(content);
    if (entry.alwaysActive) {
      alwaysActiveLoreCount++;
      alwaysActiveLoreChars += content.length;
      alwaysActiveLoreTokens += toks;
    } else {
      conditionalLoreCount++;
      conditionalLoreChars += content.length;
      conditionalLoreTokens += toks;
    }
  }
  if (alwaysActiveLoreCount > 0) {
    permanent.push({
      label: `항상 활성 로어북 (${alwaysActiveLoreCount}개)`,
      chars: alwaysActiveLoreChars,
      tokens: alwaysActiveLoreTokens,
    });
  }

  const totalPermanentChars = permanent.reduce((n, r) => n + r.chars, 0);
  const totalPermanentTokens = permanent.reduce((n, r) => n + r.tokens, 0);

  const firstMsg = String(draft.firstMessage ?? '');
  const altList = Array.isArray(draft.alternateGreetings) ? draft.alternateGreetings : [];
  const altChars = altList.reduce((n, g) => n + String(g ?? '').length, 0);
  const altTokens = altList.reduce((n, g) => n + estimateTokens(g), 0);

  const regexOut = (Array.isArray(draft.customscript) ? draft.customscript : []).reduce((n, r) => n + String(r?.out ?? '').length, 0);
  const bgLen = String(draft.backgroundHTML ?? '').length;
  const luaLen = (Array.isArray(draft.triggerscript) ? draft.triggerscript : []).reduce(
    (n, t) => n + (Array.isArray(t?.effect) ? t.effect.reduce((m, e) => m + (e?.type === 'triggerlua' ? String(e.code ?? '').length : 0), 0) : 0),
    0,
  );

  const rawBudget = Number(draft.loreSettings?.tokenBudget);
  const loreBudget = Number.isFinite(rawBudget) && rawBudget >= 0 ? rawBudget : 99999;
  const loreUsedEstimate = alwaysActiveLoreTokens + conditionalLoreTokens;
  const loreBudgetPct = loreBudget > 0 ? Math.round((loreUsedEstimate / loreBudget) * 1000) / 10 : (loreUsedEstimate > 0 ? null : 0);
  const alwaysBudgetPct = loreBudget > 0 ? Math.round((alwaysActiveLoreTokens / loreBudget) * 1000) / 10 : null;

  return {
    permanent,
    totalPermanentChars,
    totalPermanentTokens,
    conditionalLore: {
      count: conditionalLoreCount,
      chars: conditionalLoreChars,
      tokens: conditionalLoreTokens,
    },
    alwaysActiveLore: {
      count: alwaysActiveLoreCount,
      chars: alwaysActiveLoreChars,
      tokens: alwaysActiveLoreTokens,
    },
    greetings: {
      firstChars: firstMsg.length,
      firstTokens: estimateTokens(firstMsg),
      alternateCount: altList.length,
      alternateChars: altChars,
      alternateTokens: altTokens,
    },
    scripts: {
      regexOutChars: regexOut,
      backgroundChars: bgLen,
      luaChars: luaLen,
    },
    loreBudget,
    loreBudgetPct,
    alwaysBudgetPct,
    alwaysActiveLoreCount,
    conditionalLoreCount,
    disabledLoreCount,
    folderCount,
    zeroProbLoreCount,
    approximate: true,
  };
}
