// SPDX-License-Identifier: GPL-3.0-only
// Deterministic lorebook activation simulator using RE2JS (zero ReDoS).
// Traces primary/secondary keys, case sensitivity, full-word matching, core @@ decorators,
// bounded recursion, insertorder priority, activationPercent annotations, and tokenBudget cutoffs.

import { RE2JS } from 're2js';
import { isLoreFolder } from './core.js';
import { estimateTokens } from './tokens.js';

const SUPPORTED_DECORATORS = new Set([
  'dont_activate', 'activate', 'activate_only_after', 'activate_only_every',
  'scan_depth', 'additional_keys', 'exclude_keys', 'exclude_keys_all',
  'match_full_word', 'match_partial_word', 'unrecursive', 'no_recursive_search',
  'probability',
]);
const UNSUPPORTED_RUNTIME_DECORATORS = new Set([
  'end', 'keep_activate_after_match', 'dont_activate_after_match',
  'depth', 'reverse_depth', 'instruct_depth', 'reverse_instruct_depth', 'instruct_scan_depth',
  'role', 'is_greeting', 'position', 'inject_lore', 'inject_at', 'inject_replace',
  'inject_prepend', 'ignore_on_max_context', 'match_word_boundary', 'is_user_icon',
  'disable_ui_prompt', 'priority', 'recursive',
]);

function splitKeys(raw, useRegex = false) {
  const s = String(raw ?? '');
  if (!useRegex) return s.split(',').map((k) => k.trim()).filter(Boolean);
  const out = [];
  let buf = '';
  let escaped = false;
  let inClass = false;
  let inRegex = false;
  let atTokenStart = true;
  let braceDepth = 0;
  let parenDepth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (escaped) {
      buf += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      buf += ch;
      escaped = true;
      atTokenStart = false;
      continue;
    }
    if (inClass) {
      buf += ch;
      if (ch === ']') inClass = false;
      continue;
    }
    if (ch === '[') {
      buf += ch;
      inClass = true;
      atTokenStart = false;
      continue;
    }
    if (inRegex) {
      buf += ch;
      if (ch === '/') inRegex = false;
      continue;
    }
    if (atTokenStart && /\s/.test(ch)) {
      buf += ch;
      continue;
    }
    if (atTokenStart && ch === '/') {
      buf += ch;
      inRegex = true;
      atTokenStart = false;
      continue;
    }
    if (ch === '{') { braceDepth++; buf += ch; atTokenStart = false; continue; }
    if (ch === '}' && braceDepth > 0) { braceDepth--; buf += ch; continue; }
    if (ch === '(') { parenDepth++; buf += ch; atTokenStart = false; continue; }
    if (ch === ')' && parenDepth > 0) { parenDepth--; buf += ch; continue; }
    if (ch === ',' && braceDepth === 0 && parenDepth === 0) {
      const trimmed = buf.trim();
      if (trimmed) out.push(trimmed);
      buf = '';
      atTokenStart = true;
      continue;
    }
    buf += ch;
    atTokenStart = false;
  }
  const tail = buf.trim();
  if (tail) out.push(tail);
  return out;
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseLoreDecorators(content, useRegex = false) {
  const directives = {
    dontActivate: false,
    forceActivate: false,
    onlyAfter: null,
    onlyEvery: null,
    scanDepth: null,
    additionalKeys: [],
    excludeKeys: [],
    excludeKeysAll: [],
    matchMode: null, // 'full' | 'partial' | null
    unrecursive: false,
    noRecursiveSearch: false,
    probability: null,
    unsupported: [],
  };
  const bodyLines = [];
  let inHeader = true;
  for (const line of String(content ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (inHeader && /^@@@?[a-z_]+(?:\s|$)/i.test(trimmed)) {
      const m = /^@@@?([a-z_]+)(?:\s+(.*))?$/i.exec(trimmed);
      const name = m[1].toLowerCase();
      const arg = (m[2] ?? '').trim();
      if (name === 'dont_activate') directives.dontActivate = true;
      else if (name === 'activate') directives.forceActivate = true;
      else if (name === 'activate_only_after' && /^\d+$/.test(arg)) directives.onlyAfter = Number(arg);
      else if (name === 'activate_only_every' && /^[1-9]\d*$/.test(arg)) directives.onlyEvery = Number(arg);
      else if (name === 'scan_depth' && /^\d+$/.test(arg)) directives.scanDepth = Number(arg);
      else if (name === 'additional_keys' && arg) directives.additionalKeys.push(...splitKeys(arg, useRegex));
      else if (name === 'exclude_keys' && arg) directives.excludeKeys.push(...splitKeys(arg, useRegex));
      else if (name === 'exclude_keys_all' && arg) directives.excludeKeysAll.push(...splitKeys(arg, useRegex));
      else if (name === 'match_full_word') directives.matchMode = 'full';
      else if (name === 'match_partial_word') directives.matchMode = 'partial';
      else if (name === 'unrecursive') directives.unrecursive = true;
      else if (name === 'no_recursive_search') directives.noRecursiveSearch = true;
      else if (name === 'probability' && /^\d+(?:\.\d+)?$/.test(arg)) directives.probability = Math.max(0, Math.min(100, Number(arg)));
      else if (UNSUPPORTED_RUNTIME_DECORATORS.has(name)) directives.unsupported.push('@@' + name);
      else if (!SUPPORTED_DECORATORS.has(name)) directives.unsupported.push('@@' + name + ' (미확인)');
      continue;
    }
    if (trimmed) inHeader = false;
    bodyLines.push(line);
  }
  return { directives, body: bodyLines.join('\n') };
}

function matchWordKey(haystack, needle, { caseSensitive, fullWord }) {
  if (!needle) return false;
  const h = caseSensitive ? haystack : haystack.toLowerCase();
  const n = caseSensitive ? needle : needle.toLowerCase();
  if (!fullWord) return h.includes(n);
  // Word-boundary check that handles Unicode/Korean particles safely as non-alphanumeric separators.
  try {
    const re = RE2JS.compile(`(?:^|[^\\p{L}\\p{N}_])${escapeRegExp(n)}(?:$|[^\\p{L}\\p{N}_])`);
    return re.matcher(h).find();
  } catch {
    return h.includes(n);
  }
}

function testRegexKey(key, text, warnings, refLabel) {
  const m = /^\/([\s\S]*)\/([gimsu]*)$/.exec(key);
  const pattern = m ? m[1] : key;
  const flags = m ? m[2] : 'i';
  try {
    const compiled = RE2JS.compile(RE2JS.translateRegExp(new RegExp(pattern, flags)));
    return compiled.matcher(text).find();
  } catch (err) {
    warnings.push(`${refLabel}: 정규식 키 "${key}"는 RE2JS 시뮬레이터 미지원 문법입니다(${err.message}).`);
    return false;
  }
}

function matchAnyKey(keys, corpus, entry, defaultFullWord, warnings, refLabel) {
  const caseSensitive = Boolean(entry.extentions?.risu_case_sensitive);
  const fullWord = defaultFullWord;
  if (entry.useRegex) {
    for (const k of keys) {
      if (testRegexKey(k, corpus, warnings, refLabel)) return k;
    }
    return null;
  }
  for (const k of keys) {
    if (matchWordKey(corpus, k, { caseSensitive, fullWord })) return k;
  }
  return null;
}

/**
 * Simulates lorebook activation deterministically for sample dialogue lines (one message per line).
 * Uses RE2JS only (safe against catastrophic backtracking) and marks token counts approximate.
 */
export function simulateLorebook(draft = {}, sampleText = '', options = {}) {
  const lore = Array.isArray(draft.globalLore) ? draft.globalLore : [];
  const ls = draft.loreSettings && typeof draft.loreSettings === 'object' ? draft.loreSettings : {};
  const defaultScanDepth = Number.isFinite(Number(options.scanDepth ?? ls.scanDepth)) ? Math.max(0, Number(options.scanDepth ?? ls.scanDepth)) : 5;
  const tokenBudget = Number.isFinite(Number(options.tokenBudget ?? ls.tokenBudget)) ? Math.max(0, Number(options.tokenBudget ?? ls.tokenBudget)) : 99999;
  const recursiveScanning = Boolean(options.recursiveScanning ?? ls.recursiveScanning ?? false);
  const maxSteps = Math.max(1, Math.min(10, Number.isInteger(options.maxRecursionSteps) ? options.maxRecursionSteps : 5));
  const defaultFullWord = Boolean(options.fullWordMatching ?? ls.fullWordMatching ?? false);
  const turnCount = Number.isInteger(options.turnCount) && options.turnCount > 0 ? options.turnCount : 1;
  const includeFirstMessage = options.includeFirstMessage === true;

  const sampleLines = String(sampleText ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const baseMessages = includeFirstMessage && draft.firstMessage
    ? [String(draft.firstMessage), ...sampleLines]
    : sampleLines;

  const warnings = [];
  const entries = lore.map((entry, index) => {
    const { directives, body } = parseLoreDecorators(entry?.content ?? '', Boolean(entry?.useRegex));
    const tokens = estimateTokens(body);
    return { index, ref: 'l' + index, entry, directives, body, tokens };
  });

  const inactive = [];
  const triggered = new Map(); // index -> { reason, matchedKey, step, entry, tokens, probability, warnings }
  const recursivePool = [];

  for (let step = 1; step <= (recursiveScanning ? maxSteps : 1); step++) {
    let addedThisStep = false;
    const nextRecursivePool = [];
    for (const item of entries) {
      if (triggered.has(item.index)) continue;
      const e = item.entry;
      const name = e?.comment || item.ref;
      if (!e || isLoreFolder(e)) {
        if (step === 1) inactive.push({ ref: item.ref, name, reason: '폴더 (미발동)' });
        continue;
      }
      if (e.enabled === false) {
        if (step === 1) inactive.push({ ref: item.ref, name, reason: '숨김 (enabled: false)' });
        continue;
      }
      if (item.directives.dontActivate) {
        if (step === 1) inactive.push({ ref: item.ref, name, reason: '@@dont_activate' });
        continue;
      }
      if (item.directives.onlyAfter !== null && turnCount < item.directives.onlyAfter) {
        if (step === 1) inactive.push({ ref: item.ref, name, reason: `@@activate_only_after ${item.directives.onlyAfter} (현재 ${turnCount}턴)` });
        continue;
      }
      if (item.directives.onlyEvery !== null && turnCount % item.directives.onlyEvery !== 0) {
        if (step === 1) inactive.push({ ref: item.ref, name, reason: `@@activate_only_every ${item.directives.onlyEvery} (현재 ${turnCount}턴)` });
        continue;
      }
      const prob = item.directives.probability !== null
        ? item.directives.probability
        : (e.activationPercent !== undefined && e.activationPercent !== null ? Number(e.activationPercent) : null);
      if (prob !== null && Number.isFinite(prob) && prob <= 0) {
        if (step === 1) inactive.push({ ref: item.ref, name, reason: '발동 확률 0% (비활성)' });
        continue;
      }
      if (item.directives.unsupported.length && step === 1) {
        warnings.push(`${item.ref} (${name}): 런타임 전용 데코레이터 ${item.directives.unsupported.join(', ')}는 시뮬레이션에 미반영됩니다.`);
      }

      const depth = item.directives.scanDepth !== null ? item.directives.scanDepth : defaultScanDepth;
      const windowMsgs = depth > 0 ? baseMessages.slice(-depth) : [];
      const searchable = item.directives.noRecursiveSearch ? windowMsgs : [...windowMsgs, ...recursivePool];
      const corpus = searchable.join('\n');
      const fullWord = item.directives.matchMode === 'full' ? true : item.directives.matchMode === 'partial' ? false : defaultFullWord;

      // Exclude checks
      const useRegex = Boolean(e.useRegex);
      if (item.directives.excludeKeys.length) {
        const hitEx = matchAnyKey(item.directives.excludeKeys, corpus, e, fullWord, warnings, item.ref);
        if (hitEx) {
          if (step === 1) inactive.push({ ref: item.ref, name, reason: `제외 키워드 일치 (${hitEx})` });
          continue;
        }
      }
      if (item.directives.excludeKeysAll.length) {
        const allHit = item.directives.excludeKeysAll.every((k) => useRegex
          ? testRegexKey(k, corpus, warnings, item.ref)
          : matchWordKey(corpus, k, { caseSensitive: Boolean(e.extentions?.risu_case_sensitive), fullWord }));
        if (allHit) {
          if (step === 1) inactive.push({ ref: item.ref, name, reason: '@@exclude_keys_all 전체 일치' });
          continue;
        }
      }

      let matchedKey = null;
      let reason = '';
      if (e.alwaysActive) {
        reason = '항상 활성화';
      } else if (item.directives.forceActivate) {
        reason = '@@activate 강제 활성화';
      } else {
        const keys = [...splitKeys(e.key, useRegex), ...item.directives.additionalKeys];
        if (!keys.length) {
          if (step === 1) inactive.push({ ref: item.ref, name, reason: '키워드 없음' });
          continue;
        }
        matchedKey = matchAnyKey(keys, corpus, e, fullWord, warnings, item.ref);
        if (!matchedKey) continue;
        if (e.selective) {
          const secKeys = splitKeys(e.secondkey, useRegex);
          if (secKeys.length) {
            const secHit = matchAnyKey(secKeys, corpus, e, fullWord, warnings, item.ref);
            if (!secHit) {
              if (step === 1) inactive.push({ ref: item.ref, name, reason: `보조 키워드 미일치 (1차: ${matchedKey})` });
              continue;
            }
            reason = step > 1 ? `재귀 발동 (step ${step} · 1차: ${matchedKey}, 2차: ${secHit})` : `키워드 일치 (${matchedKey} + ${secHit})`;
          } else {
            reason = step > 1 ? `재귀 발동 (step ${step} · ${matchedKey})` : `키워드 일치 (${matchedKey})`;
          }
        } else {
          reason = step > 1 ? `재귀 발동 (step ${step} · ${matchedKey})` : `키워드 일치 (${matchedKey})`;
        }
      }

      triggered.set(item.index, {
        index: item.index,
        ref: item.ref,
        name,
        insertorder: Number.isFinite(Number(e.insertorder)) ? Number(e.insertorder) : 100,
        tokens: item.tokens,
        reason,
        matchedKey,
        step,
        probabilityNote: prob !== null && Number.isFinite(prob) && prob < 100 ? `조건부 확률 ${prob}%` : null,
      });
      if (!item.directives.unrecursive && item.body) nextRecursivePool.push(item.body);
      addedThisStep = true;
    }
    if (nextRecursivePool.length) recursivePool.push(...nextRecursivePool);
    if (!addedThisStep) break;
  }

  const triggeredRefs = new Set([...triggered.values()].map((t) => t.ref));
  const finalInactive = inactive.filter((row) => !triggeredRefs.has(row.ref));
  for (const item of entries) {
    if (!triggered.has(item.index) && !finalInactive.some((x) => x.ref === item.ref)) {
      finalInactive.push({ ref: item.ref, name: item.entry?.comment || item.ref, reason: '키워드 미일치' });
    }
  }

  // Apply insertorder priority descending against approximate tokenBudget.
  const ordered = [...triggered.values()].sort((a, b) => (b.insertorder - a.insertorder) || (a.index - b.index));
  const activated = [];
  const excludedByBudget = [];
  let totalTokens = 0;
  for (const row of ordered) {
    if (totalTokens + row.tokens <= tokenBudget || row.tokens === 0) {
      totalTokens += row.tokens;
      activated.push(row);
    } else {
      excludedByBudget.push({ ...row, reason: `${row.reason} · 토큰 예산 초과(${totalTokens + row.tokens} > ${tokenBudget})` });
    }
  }

  return {
    activated,
    excludedByBudget,
    inactive: finalInactive,
    totalTokens,
    tokenBudget,
    steps: Math.max(1, ...[0, ...activated.map((x) => x.step), ...excludedByBudget.map((x) => x.step)]),
    warnings,
    approximate: true,
  };
}
