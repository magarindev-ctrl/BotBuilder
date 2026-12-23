// SPDX-License-Identifier: GPL-3.0-only
// Deterministic cross-character importer for lorebooks (preserving nested ancestor folders,
// remapping folder-key collisions), regex rules (flag-aware dedup), Lua triggers (append/replace
// preserving V2 triggers and luaFirstTriggers ordering), and defaultVariables.

import { clone, stable, uid, isLoreFolder, luaEntries, luaFirstTriggers, parseVariables } from './core.js';

function loreSignature(entry) {
  if (isLoreFolder(entry)) return 'folder:' + String(entry.comment ?? '').trim() + ':' + String(entry.folder ?? '');
  return JSON.stringify([
    entry.comment ?? '', entry.key ?? '', entry.secondkey ?? '', entry.content ?? '',
    entry.mode ?? 'normal', Boolean(entry.alwaysActive), Boolean(entry.selective),
    Boolean(entry.useRegex), Number(entry.insertorder ?? 100),
    entry.activationPercent ?? null, entry.enabled !== false,
    Boolean(entry.extentions?.risu_case_sensitive),
  ]);
}

function regexSignature(rule) {
  return JSON.stringify([
    rule.comment ?? '', rule.in ?? '', rule.out ?? '',
    rule.type ?? 'editdisplay', rule.flag ?? 'g', Boolean(rule.ableFlag),
  ]);
}

function collectAncestorFolders(srcLore, selectedIndices) {
  const folderIdxByKey = new Map();
  srcLore.forEach((entry, i) => {
    if (isLoreFolder(entry) && typeof entry.key === 'string' && entry.key && !folderIdxByKey.has(entry.key)) {
      folderIdxByKey.set(entry.key, i);
    }
  });
  const ordered = [];
  const added = new Set();
  const visit = (idx, stack = new Set()) => {
    if (idx < 0 || idx >= srcLore.length || added.has(idx) || stack.has(idx)) return;
    stack.add(idx);
    const parentKey = srcLore[idx]?.folder;
    if (typeof parentKey === 'string' && parentKey && folderIdxByKey.has(parentKey)) {
      visit(folderIdxByKey.get(parentKey), stack);
    }
    stack.delete(idx);
    if (!added.has(idx)) { added.add(idx); ordered.push(idx); }
  };
  for (const idx of selectedIndices) visit(idx);
  return ordered;
}

export function planDraftPort(sourceChar, targetDraft, options = {}) {
  const loreIndices = Array.isArray(options.loreIndices) ? [...new Set(options.loreIndices.filter((i) => Number.isInteger(i)))] : [];
  const regexIndices = Array.isArray(options.regexIndices) ? [...new Set(options.regexIndices.filter((i) => Number.isInteger(i)))] : [];
  const includeLua = options.includeLua === true;
  const luaMode = options.luaMode === 'replace' ? 'replace' : 'append';
  const includeVariables = options.includeVariables === true;
  const variableMode = options.variableMode === 'overwrite' ? 'overwrite' : 'missing';

  const next = clone(targetDraft);
  const summary = [];
  let addedLoreCount = 0, skippedLoreCount = 0;
  let addedRegexCount = 0, skippedRegexCount = 0;
  let importedLuaCount = 0;
  let changedVarCount = 0;

  // 1. Lorebooks: parent-first ancestor walk, folder-ID collision remap, behavior-aware dedup
  if (loreIndices.length > 0) {
    const srcLore = Array.isArray(sourceChar?.globalLore) ? sourceChar.globalLore : [];
    const dstLore = Array.isArray(next.globalLore) ? next.globalLore : (next.globalLore = []);
    const existingFolderByKey = new Map();
    const existingFolderKeyBySig = new Map();
    const existingSigs = new Set();
    for (const entry of dstLore) {
      if (!entry) continue;
      const sig = loreSignature(entry);
      if (isLoreFolder(entry) && entry.key) {
        existingFolderByKey.set(entry.key, entry);
        if (!existingFolderKeyBySig.has(sig)) existingFolderKeyBySig.set(sig, entry.key);
      }
      existingSigs.add(sig);
    }
    const remap = new Map();
    const validSelected = loreIndices.filter((i) => srcLore[i]);
    const selectedSet = new Set(validSelected);
    const walkOrder = collectAncestorFolders(srcLore, validSelected);
    const autoAddedFolders = [];
    const addedItems = [];

    for (const idx of walkOrder) {
      const original = srcLore[idx];
      if (!original) continue;
      const item = clone(original);
      if (typeof item.folder === 'string' && remap.has(item.folder)) {
        item.folder = remap.get(item.folder);
      }
      if (isLoreFolder(item)) {
        const oldKey = item.key;
        const sig = loreSignature(item);
        if (existingFolderKeyBySig.has(sig)) {
          // Reuse identical destination folder and remap descendants onto its key.
          const targetKey = existingFolderKeyBySig.get(sig);
          if (oldKey && oldKey !== targetKey) remap.set(oldKey, targetKey);
          skippedLoreCount++;
          continue;
        }
        if (oldKey && existingFolderByKey.has(oldKey)) {
          const newKey = '\uf000folder:' + uid();
          remap.set(oldKey, newKey);
          item.key = newKey;
        }
        dstLore.push(item);
        addedItems.push(item);
        if (!selectedSet.has(idx)) autoAddedFolders.push(item);
        if (item.key) {
          existingFolderByKey.set(item.key, item);
          existingFolderKeyBySig.set(sig, item.key);
        }
        existingSigs.add(sig);
        addedLoreCount++;
      } else {
        if (item.folder && !existingFolderByKey.has(item.folder)) delete item.folder;
        const sig = loreSignature(item);
        if (existingSigs.has(sig)) { skippedLoreCount++; continue; }
        dstLore.push(item);
        addedItems.push(item);
        existingSigs.add(sig);
        addedLoreCount++;
      }
    }
    // Prune auto-added ancestor folders left empty because all selected descendants were skipped as duplicates.
    for (let i = autoAddedFolders.length - 1; i >= 0; i--) {
      const folder = autoAddedFolders[i];
      if (!folder.key) continue;
      const hasChild = addedItems.some((entry) => entry !== folder && entry.folder === folder.key);
      if (!hasChild) {
        const dstIdx = dstLore.indexOf(folder);
        if (dstIdx >= 0) dstLore.splice(dstIdx, 1);
        const addIdx = addedItems.indexOf(folder);
        if (addIdx >= 0) addedItems.splice(addIdx, 1);
        addedLoreCount--;
      }
    }
    if (addedLoreCount || skippedLoreCount) {
      summary.push(`로어북 +${addedLoreCount}개${skippedLoreCount ? ` (중복 ${skippedLoreCount}개 건너뜀)` : ''}`);
    }
  }

  // 2. Regex rules: flag-aware dedup
  if (regexIndices.length > 0) {
    const srcRegex = Array.isArray(sourceChar?.customscript) ? sourceChar.customscript : [];
    const dstRegex = Array.isArray(next.customscript) ? next.customscript : (next.customscript = []);
    const existingSigs = new Set(dstRegex.filter(Boolean).map(regexSignature));
    for (const idx of regexIndices) {
      const rule = srcRegex[idx];
      if (!rule) continue;
      const sig = regexSignature(rule);
      if (existingSigs.has(sig)) { skippedRegexCount++; continue; }
      dstRegex.push(clone(rule));
      existingSigs.add(sig);
      addedRegexCount++;
    }
    if (addedRegexCount || skippedRegexCount) {
      summary.push(`정규식 +${addedRegexCount}개${skippedRegexCount ? ` (중복 ${skippedRegexCount}개 건너뜀)` : ''}`);
    }
  }

  // 3. Lua scripts: append or replace while preserving non-Lua V2 triggers & conditions, then luaFirstTriggers
  if (includeLua) {
    const srcLuas = luaEntries(sourceChar ?? {});
    if (srcLuas.length > 0) {
      let triggers = Array.isArray(next.triggerscript) ? clone(next.triggerscript) : [];
      if (luaMode === 'replace') {
        triggers = triggers.flatMap((t) => {
          if (!t || !Array.isArray(t.effect)) return [t];
          const kept = t.effect.filter((e) => e?.type !== 'triggerlua');
          if (!t.effect.some((e) => e?.type === 'triggerlua')) return [t];
          return kept.length ? [{ ...t, effect: kept }] : [];
        });
      }
      const existingCodes = new Set(luaEntries({ triggerscript: triggers }).map((e) => e.code));
      for (const src of srcLuas) {
        if (luaMode === 'append' && existingCodes.has(src.code)) continue;
        triggers.push({
          comment: src.comment || '가져온 Lua',
          type: src.type || 'start',
          conditions: [],
          effect: [{ type: 'triggerlua', code: src.code }],
        });
        existingCodes.add(src.code);
        importedLuaCount++;
      }
      if (importedLuaCount > 0) {
        next.triggerscript = luaFirstTriggers(triggers);
        summary.push(`Lua ${luaMode === 'replace' ? '교체' : '추가'} ${importedLuaCount}개`);
      }
    }
  }

  // 4. defaultVariables: first `=` split preserving untouched raw lines
  if (includeVariables) {
    const srcVars = parseVariables(sourceChar?.defaultVariables ?? '');
    const srcKeys = Object.keys(srcVars);
    if (srcKeys.length > 0) {
      const dstRaw = String(next.defaultVariables ?? '');
      const dstVars = parseVariables(dstRaw);
      const updates = Object.create(null);
      for (const key of srcKeys) {
        if (variableMode === 'missing' && Object.hasOwn(dstVars, key)) continue;
        if (Object.hasOwn(dstVars, key) && dstVars[key] === srcVars[key]) continue;
        updates[key] = srcVars[key];
        changedVarCount++;
      }
      if (changedVarCount > 0) {
        const used = new Set();
        const lines = dstRaw ? dstRaw.split(/\r?\n/) : [];
        const out = lines.map((line) => {
          const eq = line.indexOf('=');
          if (eq <= 0) return line;
          const k = line.slice(0, eq);
          if (Object.hasOwn(updates, k) && !used.has(k)) { used.add(k); return k + '=' + updates[k]; }
          return line;
        });
        for (const [k, v] of Object.entries(updates)) {
          if (!used.has(k)) out.push(k + '=' + v);
        }
        next.defaultVariables = out.filter((l, i) => l || i !== 0).join('\n');
        summary.push(`초기 변수 ${changedVarCount}개`);
      }
    }
  }

  const changed = addedLoreCount > 0 || addedRegexCount > 0 || importedLuaCount > 0 || changedVarCount > 0;
  return {
    changed,
    draft: next,
    summary,
    addedLoreCount,
    skippedLoreCount,
    addedRegexCount,
    skippedRegexCount,
    importedLuaCount,
    changedVarCount,
    needsLowLevelWarning: Boolean(targetDraft?.lowLevelAccess && importedLuaCount > 0),
  };
}

/**
 * Module-specific merge for standalone .risum imports:
 * preserves complete trigger objects (conditions, conditional Lua, non-Lua effects),
 * deduplicates identical triggers via stable JSON, and discloses skipped module fields.
 */
export function planModuleMerge(moduleChar, targetDraft) {
  const srcLore = Array.isArray(moduleChar?.globalLore) ? moduleChar.globalLore : [];
  const srcRegex = Array.isArray(moduleChar?.customscript) ? moduleChar.customscript : [];
  const base = planDraftPort(moduleChar, targetDraft, {
    loreIndices: srcLore.map((_, i) => i),
    regexIndices: srcRegex.map((_, i) => i),
    includeLua: false,
    includeVariables: false,
  });
  const next = base.draft;
  const summary = [...base.summary];
  const srcTriggers = Array.isArray(moduleChar?.triggerscript) ? moduleChar.triggerscript : [];
  let addedTriggerCount = 0;
  let skippedTriggerCount = 0;
  if (srcTriggers.length > 0) {
    const existing = Array.isArray(next.triggerscript) ? clone(next.triggerscript) : [];
    const seen = new Set(existing.map((t) => stable(t)));
    for (const trig of srcTriggers) {
      if (!trig || typeof trig !== 'object') continue;
      const sig = stable(trig);
      if (seen.has(sig)) { skippedTriggerCount++; continue; }
      existing.push(clone(trig));
      seen.add(sig);
      addedTriggerCount++;
    }
    if (addedTriggerCount > 0) next.triggerscript = luaFirstTriggers(existing);
    if (addedTriggerCount || skippedTriggerCount) {
      summary.push(`트리거 +${addedTriggerCount}개${skippedTriggerCount ? ` (중복 ${skippedTriggerCount}개 건너뜀)` : ''}`);
    }
  }
  const skippedNotes = [];
  if (String(moduleChar?.backgroundHTML ?? '').trim()) skippedNotes.push('백그라운드 HTML(backgroundHTML)은 자동 병합에서 제외됨');
  if (String(moduleChar?.customModuleToggle ?? '').trim()) skippedNotes.push('커스텀 토글(customModuleToggle)은 자동 병합에서 제외됨');
  const changed = base.addedLoreCount > 0 || base.addedRegexCount > 0 || addedTriggerCount > 0;
  return {
    changed,
    draft: next,
    summary,
    addedLoreCount: base.addedLoreCount,
    skippedLoreCount: base.skippedLoreCount,
    addedRegexCount: base.addedRegexCount,
    skippedRegexCount: base.skippedRegexCount,
    addedTriggerCount,
    skippedTriggerCount,
    needsLowLevelWarning: Boolean(targetDraft?.lowLevelAccess && addedTriggerCount > 0),
    skippedNotes,
  };
}

/**
 * Clones module lorebook entries into targetDraft via planDraftPort (preserving nested ancestor
 * folders, remapping folder-key collisions, and skipping behavior-identical duplicates).
 */
export function cloneModuleLorebooks(moduleLore, targetDraft, selectedIndices = null) {
  const srcLore = Array.isArray(moduleLore) ? moduleLore : [];
  const indices = Array.isArray(selectedIndices) ? selectedIndices : srcLore.map((_, i) => i);
  return planDraftPort({ globalLore: srcLore }, targetDraft, { loreIndices: indices });
}
