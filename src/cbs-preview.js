// SPDX-License-Identifier: GPL-3.0-only
// Draft-aware local CBS text preview reusing preset-engine's bounded CBS renderer.
// Strictly evaluates against the current unsaved draft + optional temporary overrides;
// never mutates host chat variables and never renders HTML.

import { parseVariables, cbsIssues } from './core.js';
import { renderPresetText } from './preset-engine.js';
import { parseToggleTree, toggleDefault } from './preset-v2.js';

/**
 * Evaluates CBS strictly as plain text using the current draft's fields, defaultVariables,
 * and customModuleToggle defaults (plus optional temporary overrides).
 */
export function previewDraftCbs(source, draft = {}, options = {}) {
  const text = String(source ?? '');
  const issues = cbsIssues(text);
  const relaxed = [];
  const nativeLiterals = new Set();

  const baseVars = parseVariables(String(draft.defaultVariables ?? ''));
  const overrideVars = parseVariables(String(options.varOverrides ?? ''));
  const variables = Object.assign(Object.create(null), baseVars, overrideVars);

  const globals = Object.create(null);
  if (typeof draft.customModuleToggle === 'string' && draft.customModuleToggle.trim()) {
    try {
      const tree = parseToggleTree(draft.customModuleToggle);
      for (const def of tree.definitions) globals[def.key] = toggleDefault(def);
    } catch (error) {
      relaxed.push('커스텀 토글 기본값 해석 생략: ' + (error?.message ?? error));
    }
  }
  if (options.toggleOverrides && typeof options.toggleOverrides === 'object') {
    for (const [k, v] of Object.entries(options.toggleOverrides)) {
      if (['__proto__', 'constructor', 'prototype'].includes(k)) continue;
      globals[k] = String(v ?? '');
    }
  }

  const fields = {
    char: String(draft.name || '캐릭터'),
    user: String(options.userName || '사용자'),
    description: String(draft.desc ?? ''),
    personality: String(draft.personality ?? ''),
    scenario: String(draft.scenario ?? ''),
    firstmessage: String(draft.firstMessage ?? ''),
    first_message: String(draft.firstMessage ?? ''),
    systemprompt: String(draft.systemPrompt ?? ''),
    persona: String(options.persona ?? ''),
    original: '',
    slot: '',
  };

  try {
    const output = renderPresetText(text, {
      fields,
      variables,
      globals,
      modules: [],
      loreUsage: { used: false },
      lenient: true,
      relaxed,
      nativeLiterals,
    });
    return {
      ok: true,
      output,
      issues,
      relaxed,
      nativeLiterals: [...nativeLiterals],
      variableKeys: Object.keys(variables),
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      output: '',
      issues,
      relaxed,
      nativeLiterals: [...nativeLiterals],
      variableKeys: Object.keys(variables),
      error: String(error?.message ?? error),
    };
  }
}
