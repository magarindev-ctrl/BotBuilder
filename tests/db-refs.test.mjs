import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_EXTERNAL_REFS,
  readDbSources,
  makeModuleLoreRef,
  makeCharacterLoreRef,
  makePersonaRef,
  validateExternalRefs,
  addExternalRefs,
  buildExternalRefsPayload,
  clonePersonasToDraft,
} from '../src/db-refs.js';
import {
  FIELDS,
  INTEROP_DRAFT_FIELDS,
  newSession,
  snapshot,
  restoreSnapshot,
  defaultPrompt,
  composeMessages,
} from '../src/core.js';
import { cloneModuleLorebooks } from '../src/porting.js';
import { newPresetState, assemblePreset } from '../src/preset-engine.js';
import { samplePreset } from './preset-fixture.mjs';

test('readDbSources reads all 3 sources independently, filters invalid entries, and stays strictly read-only', async () => {
  const setCalls = [];
  const rawChars = [
    { chaId: 'current', name: '현재 봇', globalLore: [] },
    { chaId: 'other-1', name: '유나', desc: '설명', globalLore: [{ comment: '항구', key: '항구', content: '북쪽 부두' }] },
    { chaId: 'other-1', name: '중복 ID', globalLore: [] },
    { chaId: 'grp-1', type: 'group', name: '그룹', globalLore: [] },
    { chaId: 'trash-1', name: '휴지통', trashTime: 12345, globalLore: [] },
    { chaId: '§temp', name: '임시', globalLore: [] },
    { chaId: '§playground', name: '놀이터', globalLore: [] },
  ];
  const rawModules = [
    { id: 'mod-1', name: '세계관 모듈', namespace: 'world', description: '설명', lorebook: [{ comment: '폴더', mode: 'folder', key: 'f1', content: '' }, { comment: '도시', key: '아르카디아', content: '해상 도시', folder: 'f1', extentions: { risu_case_sensitive: true } }] },
    { id: 'mod-1', name: '중복 모듈', lorebook: [] },
  ];
  const rawPersonas = [
    { id: 'p-1', name: '여행자', personaPrompt: '조용한 여행자', note: '메모1' },
    { id: 'p-2', name: '학자', personaPrompt: '고서 수집가', note: '' },
  ];
  const api = {
    getDatabase: async (keys) => {
      if (keys.includes('modules')) return { modules: rawModules };
      if (keys.includes('characters')) return { characters: rawChars };
      if (keys.includes('personas')) return { personas: rawPersonas, selectedPersona: 1 };
      return {};
    },
    setDatabase: async (...args) => { setCalls.push(args); },
  };

  const res = await readDbSources(api, 'current');
  assert.equal(setCalls.length, 0);
  assert.deepEqual(res.errors, {});
  assert.equal(res.modules.length, 1);
  assert.equal(res.modules[0].lorebook.length, 2);
  assert.equal(res.characters.length, 1);
  assert.equal(res.characters[0].chaId, 'other-1');
  assert.equal(res.personas.length, 2);
  assert.equal(res.selectedPersona, 1);
  assert.equal(res.personas[1].name, '학자');

  // Verify partial denial tolerance
  const partialApi = {
    getDatabase: async (keys) => {
      if (keys.includes('modules')) throw new Error('modules denied');
      if (keys.includes('characters')) return { characters: { a: { chaId: 'a', name: '알파', globalLore: [] } } };
      if (keys.includes('personas')) return { personas: [{ id: 'x', name: '테스터', personaPrompt: '설명' }], selectedPersona: 0 };
      return {};
    },
  };
  const partial = await readDbSources(partialApi, null);
  assert.match(partial.errors.modules, /modules denied/);
  assert.equal(partial.errors.characters, undefined);
  assert.equal(partial.errors.personas, undefined);
  assert.equal(partial.characters.length, 1);
  assert.equal(partial.personas.length, 1);
});

test('validateExternalRefs guards keys/bounds and round-trips through snapshot/restoreSnapshot', () => {
  const modRef = makeModuleLoreRef({ id: 'm1', name: '모듈A' }, {
    comment: '숨김 로어', key: 'secret', content: '본문', enabled: false, activationPercent: 40,
    extentions: { risu_case_sensitive: true },
  }, 2);
  assert.equal(modRef.sourceEnabled, false);
  assert.equal(modRef.caseSensitive, true);
  assert.equal(modRef.activationPercent, 40);

  const dangerousObj = JSON.parse('[{"kind":"persona","sourceId":"p","content":"ok","__proto__":{"polluted":true}}]');
  assert.throws(() => validateExternalRefs(dangerousObj), /허용하지 않는/);
  assert.throws(() => validateExternalRefs([{ kind: 'unknown', content: 'x' }]), /지원하지 않는/);
  assert.throws(() => validateExternalRefs([{ kind: 'persona', content: 123 }]), /문자열/);
  assert.throws(() => validateExternalRefs(Array.from({ length: MAX_EXTERNAL_REFS + 1 }, () => modRef)), /최대/);

  const s = newSession();
  const charRef = makeCharacterLoreRef({ chaId: 'c1', name: '다른 봇' }, { comment: '설정', key: 'k', content: 'v' }, 0);
  const personaRef = makePersonaRef({ id: 'p1', name: '주인공', personaPrompt: '성격', note: '메모' }, 0);
  const { refs, addedCount, skippedCount } = addExternalRefs([], [modRef, modRef, charRef, personaRef]);
  assert.equal(addedCount, 3);
  assert.equal(skippedCount, 1);
  s.externalRefs = refs;
  const restored = restoreSnapshot(JSON.stringify(snapshot(s)));
  assert.equal(restored.externalRefs.length, 3);
  assert.equal(restored.externalRefs[0].sourceEnabled, false);
  assert.equal(restored.externalRefs[0].caseSensitive, true);
  assert.equal(restored.externalRefs[2].note, '메모');
});

test('composeMessages and assemblePreset include active externalRefs, honor summaryOnly focus, and stay outside FIELDS/INTEROP_DRAFT_FIELDS', () => {
  assert.equal(FIELDS.includes('externalRefs'), false);
  assert.equal(INTEROP_DRAFT_FIELDS.includes('externalRefs'), false);

  const s = newSession();
  const emptyMsgs = composeMessages(s, 'workshop', '안녕', defaultPrompt('workshop'));
  assert.doesNotMatch(emptyMsgs[1].content, /externalReferences/);

  const disabled = makeModuleLoreRef({ id: 'm1', name: '모듈' }, { comment: '제외됨', key: 'off-key', content: 'OFF_SECRET' }, 0);
  disabled.enabled = false;
  const activeChar = makeCharacterLoreRef({ chaId: 'c1', name: '타봇' }, { comment: '항구', key: 'port', content: 'CHAR_LORE_BODY' }, 1);
  const activePersona = makePersonaRef({ id: 'p1', name: '민수', personaPrompt: 'PERSONA_BODY', note: 'PERSONA_NOTE' }, 0);
  s.externalRefs = [disabled, activeChar, activePersona];

  const payload = buildExternalRefsPayload(s.externalRefs);
  assert.equal(payload.moduleLorebooks.length, 0);
  assert.equal(payload.characterLorebooks[0].ref, '@외부참고#2');
  assert.equal(payload.personas[0].ref, '@외부참고#3');

  // Direct mode with cache split: externalReferences lives in stable cached prefix (msg 1).
  const direct = composeMessages(s, 'workshop', '참고해 줘', defaultPrompt('workshop'), { cacheSplit: true });
  assert.equal(direct[1].cachePoint, true);
  assert.match(direct[1].content, /CHAR_LORE_BODY/);
  assert.match(direct[1].content, /PERSONA_BODY/);
  assert.match(direct[1].content, /@외부참고#2/);
  assert.doesNotMatch(direct[1].content, /OFF_SECRET|off-key/);

  // Focus mode sends summaryOnly (no full bodies).
  const focused = composeMessages(s, 'workshop', '구간 작업', defaultPrompt('workshop'), { focus: { fields: ['description'] } });
  assert.match(focused[1].content, /@외부참고#2/);
  assert.doesNotMatch(focused[1].content, /CHAR_LORE_BODY|PERSONA_BODY|PERSONA_NOTE/);

  // Preset mode propagates directMessages including externalReferences.
  const ps = newPresetState();
  ps.mode = 'preset';
  ps.preset = samplePreset();
  const report = assemblePreset(ps, s, 'workshop', direct);
  const joined = report.messages.map((m) => m.content).join('\n');
  assert.match(joined, /CHAR_LORE_BODY/);
  assert.match(joined, /PERSONA_BODY/);
  assert.doesNotMatch(joined, /OFF_SECRET/);
});

test('cloneModuleLorebooks preserves nested ancestor folders, remaps collisions, and deduplicates', () => {
  const target = newSession().draft;
  target.globalLore = [
    { mode: 'folder', key: '\uf000folder:shared', comment: '기존 폴더', content: '' },
  ];
  const moduleLore = [
    { mode: 'folder', key: '\uf000folder:shared', comment: '모듈 루트 폴더', content: '' },
    { mode: 'folder', key: '\uf000folder:sub', comment: '하위 폴더', content: '', folder: '\uf000folder:shared' },
    { comment: '도시 규칙', key: 'city', content: '야간 통행 금지', folder: '\uf000folder:sub' },
  ];
  const first = cloneModuleLorebooks(moduleLore, target, [2]);
  assert.equal(first.changed, true);
  assert.equal(first.addedLoreCount, 3);
  const addedRoot = first.draft.globalLore[1];
  const addedSub = first.draft.globalLore[2];
  const addedEntry = first.draft.globalLore[3];
  assert.notEqual(addedRoot.key, '\uf000folder:shared');
  assert.equal(addedSub.folder, addedRoot.key);
  assert.equal(addedEntry.folder, addedSub.key);

  const dup = cloneModuleLorebooks(moduleLore, first.draft, [2]);
  assert.equal(dup.changed, false);
  assert.ok(dup.skippedLoreCount >= 1);
});

test('clonePersonasToDraft supports all 4 modes with dedup and keeps inputs immutable', () => {
  const personas = [{ id: 'p1', name: '아린', personaPrompt: '북부 기사단 출신', note: '왼손잡이' }];
  const baseDraft = newSession().draft;
  const basePreset = newPresetState();
  const baseBrief = '초기 노트';

  const loreRes = clonePersonasToDraft(personas, baseDraft, baseBrief, basePreset, 'lorebook');
  assert.equal(loreRes.changed, true);
  assert.equal(loreRes.addedLoreCount, 1);
  assert.equal(baseDraft.globalLore.length, 0);
  assert.match(loreRes.draft.globalLore[0].content, /북부 기사단 출신[\s\S]*왼손잡이/);
  assert.equal(clonePersonasToDraft(personas, loreRes.draft, baseBrief, basePreset, 'lorebook').changed, false);

  const descRes = clonePersonasToDraft(personas, baseDraft, baseBrief, basePreset, 'desc');
  assert.equal(descRes.changed, true);
  assert.match(descRes.draft.desc, /\[페르소나 참고: 아린\]/);
  assert.equal(clonePersonasToDraft(personas, descRes.draft, baseBrief, basePreset, 'desc').changed, false);

  const briefRes = clonePersonasToDraft(personas, baseDraft, baseBrief, basePreset, 'brief');
  assert.equal(briefRes.changed, true);
  assert.match(briefRes.brief, /초기 노트[\s\S]*\[페르소나 참고: 아린\]/);
  assert.equal(clonePersonasToDraft(personas, baseDraft, briefRes.brief, basePreset, 'brief').changed, false);

  const presetRes = clonePersonasToDraft(personas, baseDraft, baseBrief, basePreset, 'preset');
  assert.equal(presetRes.changed, true);
  assert.equal(presetRes.preset.environment.userName, '아린');
  assert.match(presetRes.preset.environment.persona, /북부 기사단 출신/);
  assert.equal(basePreset.environment.userName, '사용자');
  assert.equal(clonePersonasToDraft(personas, baseDraft, baseBrief, presetRes.preset, 'preset').changed, false);
});

test('Astra audit fixes: M3 stable refNum, N2 ancestors/rawComment/empty-folder pruning, N3 behavior sig, N6 Haejeok singleton persona', async () => {
  // M3: monotonic refNum/nextSeq survives deletion and payload keeps original ref numbers.
  const rA = makePersonaRef({ id: 'a', name: 'Atlas', personaPrompt: 'A' }, 0);
  const rB = makePersonaRef({ id: 'b', name: 'Merchant', personaPrompt: 'B' }, 1);
  const rC = makePersonaRef({ id: 'c', name: 'Knight', personaPrompt: 'C' }, 2);
  const step1 = addExternalRefs([], [rA, rB, rC], 1);
  assert.deepEqual(step1.refs.map((r) => r.refNum), [1, 2, 3]);
  assert.equal(step1.nextSeq, 4);
  const afterDelete = step1.refs.slice(1);
  const payload = buildExternalRefsPayload(afterDelete);
  assert.deepEqual(payload.personas.map((p) => p.ref), ['@외부참고#2', '@외부참고#3']);
  const step2 = addExternalRefs(afterDelete, [makePersonaRef({ id: 'd', name: 'Mage', personaPrompt: 'D' }, 3)], step1.nextSeq);
  assert.equal(step2.refs[2].refNum, 4);
  assert.equal(step2.nextSeq, 5);

  const s = newSession();
  s.externalRefs = afterDelete;
  s.externalRefSeq = 4;
  const restored = restoreSnapshot(snapshot(s));
  assert.deepEqual(restored.externalRefs.map((r) => r.refNum), [2, 3]);
  assert.equal(restored.externalRefSeq, 4);

  // N2: nested ancestor folders & rawComment preserved on ref, excluded from LLM payload, pruned on duplicate clone.
  const mod = {
    id: 'm-nest', name: 'Atlas',
    lorebook: [
      { mode: 'folder', key: '\uf000folder:f1', comment: 'Coasts', content: '' },
      { mode: 'folder', key: '\uf000folder:f2', comment: 'Ports', content: '', folder: '\uf000folder:f1' },
      { comment: '', key: 'Dock', content: 'Rules', folder: '\uf000folder:f2' },
    ],
  };
  const nestedRef = makeModuleLoreRef(mod, mod.lorebook[2], 2);
  assert.equal(nestedRef.rawComment, '');
  assert.equal(nestedRef.folder, '\uf000folder:f2');
  assert.equal(nestedRef.ancestors.length, 2);
  const nestedPayload = buildExternalRefsPayload([nestedRef]);
  assert.equal(Object.hasOwn(nestedPayload.moduleLorebooks[0], 'rawComment'), false);
  assert.equal(Object.hasOwn(nestedPayload.moduleLorebooks[0], 'folder'), false);
  assert.equal(Object.hasOwn(nestedPayload.moduleLorebooks[0], 'ancestors'), false);

  const firstClone = cloneModuleLorebooks(mod.lorebook, newSession().draft, [2]);
  assert.equal(firstClone.draft.globalLore.length, 3);
  assert.equal(firstClone.draft.globalLore[2].comment, '');
  const dupClone = cloneModuleLorebooks(mod.lorebook, firstClone.draft, [2]);
  assert.equal(dupClone.changed, false);
  assert.equal(dupClone.draft.globalLore.length, 3, 'duplicate clone must not leave empty ancestor folders');

  // N3: activation metadata changes prevent false deduplication.
  const baseLore = makeModuleLoreRef({ id: 'm1' }, { comment: 'Zone', key: 'K', content: 'C', alwaysActive: true }, 0);
  for (const patch of [
    { alwaysActive: false },
    { activationPercent: 25 },
    { useRegex: true },
    { extentions: { risu_case_sensitive: true } },
    { enabled: false },
  ]) {
    const changed = makeModuleLoreRef({ id: 'm1' }, { comment: 'Zone', key: 'K', content: 'C', alwaysActive: true, ...patch }, 0);
    const res = addExternalRefs([baseLore], [changed]);
    assert.equal(res.addedCount, 1, `expected metadata diff to be added: ${JSON.stringify(patch)}`);
  }

  // N6: Haejeok singleton persona array with global selectedPersona index.
  const haejeokApi = {
    getDatabase: async (keys) => {
      if (keys.includes('personas')) return { personas: [{ id: 'p9', name: 'Monk', personaPrompt: 'Active' }], selectedPersona: 4 };
      return {};
    },
  };
  const hRes = await readDbSources(haejeokApi);
  assert.equal(hRes.selectedPersona, 0);
  assert.equal(hRes.personaActiveOnly, true);
});
