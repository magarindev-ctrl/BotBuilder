import test from 'node:test';
import assert from 'node:assert/strict';
import { planDraftPort } from '../src/porting.js';
import { blankCharacter } from '../src/core.js';

test('planDraftPort walks nested ancestor folders, remaps collisions, respects empty selection and preserves V2 triggers', () => {
  const fA = { mode: 'folder', key: '\uf000folder:A', comment: '대분류', content: '' };
  const fB = { mode: 'folder', key: '\uf000folder:B', comment: '소분류', folder: fA.key, content: '' };
  const entryC = { key: 'c', comment: '항목C', content: '본문C', folder: fB.key, mode: 'normal', insertorder: 100 };
  const src = blankCharacter();
  src.globalLore = [fA, fB, entryC];
  src.customscript = [
    { comment: '규칙', in: 'foo', out: 'bar', type: 'editdisplay', flag: 'g', ableFlag: true },
    { comment: '규칙', in: 'foo', out: 'bar', type: 'editdisplay', flag: 'gi', ableFlag: true },
  ];
  src.triggerscript = [{ comment: 'srcLua', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: 'print("src")' }] }];
  src.defaultVariables = 'a=1=extra\nb=2';

  const dst = blankCharacter();
  dst.globalLore = [{ mode: 'folder', key: '\uf000folder:A', comment: '다른기존폴더', content: '' }];
  dst.triggerscript = [{ comment: 'V2', type: 'manual', conditions: [], effect: [{ type: 'v2Header', code: '' }] }];
  dst.defaultVariables = 'b=keep\nkeep=raw';
  dst.lowLevelAccess = true;

  // Explicit empty selection imports nothing.
  assert.equal(planDraftPort(src, dst, { loreIndices: [], regexIndices: [] }).changed, false);

  const plan = planDraftPort(src, dst, {
    loreIndices: [2], regexIndices: [0, 1],
    includeLua: true, luaMode: 'replace',
    includeVariables: true, variableMode: 'missing',
  });
  assert.equal(plan.changed, true);
  assert.equal(plan.addedLoreCount, 3, 'A + B + C imported parent-first');
  const importedA = plan.draft.globalLore[1];
  const importedB = plan.draft.globalLore[2];
  const importedC = plan.draft.globalLore[3];
  assert.notEqual(importedA.key, '\uf000folder:A', 'colliding folder key remapped');
  assert.equal(importedB.folder, importedA.key, 'descendant folder remapped');
  assert.equal(importedC.folder, importedB.key, 'entry remains inside B');
  assert.equal(plan.addedRegexCount, 2, 'different flags are not falsely deduplicated');
  assert.equal(plan.draft.triggerscript[0].effect[0].type, 'triggerlua', 'luaFirstTriggers applied');
  assert.ok(plan.draft.triggerscript.some((t) => t.effect[0].type === 'v2Header'), 'V2 trigger preserved');
  assert.equal(plan.needsLowLevelWarning, true);
  assert.match(plan.draft.defaultVariables, /b=keep/);
  assert.match(plan.draft.defaultVariables, /a=1=extra/);
});

test('Astra M7: porting into same-named existing folder remaps children/subfolders with zero orphans and distinguishes activationPercent/enabled', async () => {
  const { auditDraft } = await import('../src/audit.js');
  const srcFolder = { mode: 'folder', key: '\uf000folder:srcRoot', comment: '세계관', content: '' };
  const srcSub = { mode: 'folder', key: '\uf000folder:srcSub', comment: '지역', folder: srcFolder.key, content: '' };
  const srcChild = { key: 'city', comment: '도시', content: '본문', folder: srcSub.key, mode: 'normal', insertorder: 100 };
  const srcPct = { key: 'pct', comment: '확률', content: '같은본문', mode: 'normal', insertorder: 100, activationPercent: 50, enabled: true };
  const srcOff = { key: 'off', comment: '꺼짐', content: '같은본문', mode: 'normal', insertorder: 100, activationPercent: 100, enabled: false };
  const src = blankCharacter();
  src.globalLore = [srcFolder, srcSub, srcChild, srcPct, srcOff];

  const dstFolder = { mode: 'folder', key: '\uf000folder:dstRoot', comment: '세계관', content: '' };
  const dst = blankCharacter();
  dst.globalLore = [
    dstFolder,
    { key: 'pct', comment: '확률', content: '같은본문', mode: 'normal', insertorder: 100, activationPercent: 100, enabled: true },
    { key: 'off', comment: '꺼짐', content: '같은본문', mode: 'normal', insertorder: 100, activationPercent: 100, enabled: true },
  ];

  const plan = planDraftPort(src, dst, { loreIndices: [2, 3, 4] });
  assert.equal(plan.skippedLoreCount, 1, 'same-named root folder reused');
  assert.equal(plan.addedLoreCount, 4, 'sub-folder + child + pct + off all imported');
  const importedSub = plan.draft.globalLore.find((e) => e.comment === '지역');
  const importedCity = plan.draft.globalLore.find((e) => e.comment === '도시');
  assert.equal(importedSub.folder, dstFolder.key, 'nested subfolder remapped to existing destination folder');
  assert.equal(importedCity.folder, importedSub.key);
  assert.equal(auditDraft(plan.draft).orphanLoreIndices.length, 0);
});

test('planDraftPort distinguishes lore entries differing only by risu_case_sensitive', () => {
  const src = blankCharacter();
  src.globalLore = [{ key: 'Hero', comment: '영웅', content: '본문', mode: 'normal', insertorder: 100, extentions: { risu_case_sensitive: true } }];
  const dst = blankCharacter();
  dst.globalLore = [{ key: 'Hero', comment: '영웅', content: '본문', mode: 'normal', insertorder: 100, extentions: { risu_case_sensitive: false } }];
  const plan = planDraftPort(src, dst, { loreIndices: [0] });
  assert.equal(plan.addedLoreCount, 1);
  assert.equal(plan.draft.globalLore[1].extentions.risu_case_sensitive, true);
});

test('planModuleMerge preserves conditional Lua and non-Lua triggers, deduplicates, and reports skipped fields (M2)', async () => {
  const { planModuleMerge } = await import('../src/porting.js');
  const mod = blankCharacter();
  mod.backgroundHTML = '<div>bg</div>';
  mod.customModuleToggle = 'speed=Speed=switch';
  mod.triggerscript = [
    { comment: 'condLua', type: 'manual', conditions: [{ type: 'var', var: 'btn', value: '1', operator: '=' }], effect: [{ type: 'triggerlua', code: '-- cond' }] },
    { comment: 'nonLua', type: 'start', conditions: [], effect: [{ type: 'setvar', var: 'count', value: '1' }] },
  ];
  const dst = blankCharacter();
  dst.lowLevelAccess = true;
  const plan = planModuleMerge(mod, dst);
  assert.equal(plan.changed, true);
  assert.equal(plan.addedTriggerCount, 2);
  assert.equal(plan.needsLowLevelWarning, true);
  const cond = plan.draft.triggerscript.find((t) => t.comment === 'condLua');
  assert.equal(cond.conditions.length, 1);
  assert.equal(cond.conditions[0].var, 'btn');
  assert.ok(plan.draft.triggerscript.some((t) => t.comment === 'nonLua' && t.effect[0].type === 'setvar'));
  assert.equal(plan.skippedNotes.length, 2);

  // Deduplicating the same module yields 0 added triggers.
  const dup = planModuleMerge(mod, plan.draft);
  assert.equal(dup.addedTriggerCount, 0);
  assert.equal(dup.skippedTriggerCount, 2);
});
