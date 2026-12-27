import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  extractFencedProposalBlocks,
  extractFencedJsonBlocks,
  parseFencedProposals,
  stripLeadingOocHeading,
} from '../src/proposal-blocks.js';
import {
  blankCharacter,
  newSession,
  parseResponse,
  applyPacket,
  reviewPacket,
  repairJson,
  extractBlocks,
  composeMessages,
  defaultPrompt,
  hybridContract,
  hybridFormatFor,
  TruncatedResponseError,
  JsonSyntaxError,
  BlockReferenceError,
} from '../src/core.js';

test('proposal-blocks.js is a pure leaf module and neither file uses regex lookbehind', () => {
  const pbSrc = readFileSync(new URL('../src/proposal-blocks.js', import.meta.url), 'utf8');
  const coreSrc = readFileSync(new URL('../src/core.js', import.meta.url), 'utf8');
  assert.doesNotMatch(pbSrc, /^\s*import\s/m, 'proposal-blocks.js must have zero internal/external imports');
  assert.doesNotMatch(pbSrc, /\(\?<[=!]/, 'proposal-blocks.js must not use regex lookbehind literals');
  assert.doesNotMatch(coreSrc, /\(\?<[=!]/, 'core.js must not use regex lookbehind literals');
});

test('dynamic fences, embedded triple backticks with <<<END>>> lookahead, and sibling boundary', () => {
  const withEmbedded = [
    '## OOC Response',
    '',
    '수정안을 드립니다.',
    '',
    '```botbuilder-proposal',
    '{"task":"description","field":"text"}',
    '<<<CONTENT>>>',
    '예시 코드:',
    '```lua',
    'print("hi")',
    '```',
    '끝 문장입니다.',
    '<<<END>>>',
    '```',
  ].join('\n');
  const extracted = extractFencedProposalBlocks(withEmbedded);
  assert.equal(extracted.unclosedKind, null);
  assert.equal(extracted.proposalBlocks.length, 1);
  assert.match(stripLeadingOocHeading(extracted.prose), /^수정안을 드립니다\.$/);
  const parsed = parseResponse(withEmbedded, 'workshop', blankCharacter(), false, { salvage: true });
  assert.equal(parsed.data.changes.length, 1);
  assert.match(parsed.data.changes[0].data.text, /```lua\nprint\("hi"\)\n```/);
  assert.equal(parsed.data.reply, '수정안을 드립니다.');

  // 4-backtick outer fence wrapping 3-backtick snippet.
  const fourTick = [
    '````bb-proposal',
    '{"task":"description"}',
    '<<<TEXT>>>',
    '```md',
    '내용',
    '```',
    '<<<END>>>',
    '````',
  ].join('\n');
  assert.equal(parseResponse(fourTick, 'description', blankCharacter()).data.text, '```md\n내용\n```');

  // Block 1 omits <<<END>>>, block 2 has <<<END>>>: block 1 must NOT swallow block 2.
  const twoBlocks = [
    '```botbuilder-proposal',
    '{"task":"description"}',
    '<<<CONTENT>>>',
    '첫 번째 블록',
    '```',
    '',
    '```botbuilder-proposal',
    '{"task":"greeting"}',
    '<<<TEXT>>>',
    '두 번째 블록',
    '<<<END>>>',
    '```',
  ].join('\n');
  const p2 = parseResponse(twoBlocks, 'workshop', blankCharacter());
  assert.equal(p2.data.changes.length, 2);
  assert.equal(p2.data.changes[0].data.text, '첫 번째 블록');
  assert.equal(p2.data.changes[1].data.text, '두 번째 블록');

  // Single-line inline proposal and plan blocks.
  const inline = [
    '```bb-proposal {"task":"description","text":"인라인 설명"} ```',
    '```botbuilder-plan [{"title":"2부","instruction":"나머지 작성"}] ```',
  ].join('\n');
  const pInline = parseResponse(inline, 'description', blankCharacter());
  assert.equal(pInline.data.text, '인라인 설명');
  assert.deepEqual(pInline.plan, [{ title: '2부', instruction: '나머지 작성' }]);
});

test('all 6 task types, workshop multi-block merging, and applyPacket round-trip', () => {
  const c = blankCharacter();
  c.desc = '그는 온화한 안내인이다. 지리에 밝다.';
  c.firstMessage = '지도를 펼쳤다.';
  c.alternateGreetings = ['첫 번째 대체 인사'];
  c.globalLore = [{ comment: '항구', key: '항구', secondkey: '', content: '북쪽 섬으로 가는 배가 있다.', mode: 'normal', insertorder: 100, alwaysActive: false, selective: false }];
  c.customscript = [{ comment: '강조', in: '점수: (\\d+)', out: '<span>$1</span>', type: 'editdisplay', flag: 'g', ableFlag: true }];
  c.triggerscript = [{ comment: '시작', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: 'local mood = "calm"' }] }];

  // 1) description (two BEFORE/AFTER blocks merge into edits[] + depth_prompt)
  const descRaw = [
    '설명을 다듬었습니다.',
    '```botbuilder-proposal',
    '{"task":"description","field":"text"}',
    '<<<BEFORE>>>',
    '온화한',
    '<<<AFTER>>>',
    '신중한',
    '<<<END>>>',
    '```',
    '```botbuilder-proposal',
    '{"task":"description","field":"text"}',
    '<<<BEFORE>>>',
    '지리에 밝다.',
    '<<<AFTER>>>',
    '밤길 지리에 밝다.',
    '<<<END>>>',
    '```',
    '```botbuilder-proposal',
    '{"task":"description","field":"depth_prompt","depth":4,"role":"system"}',
    '<<<CONTENT>>>',
    '항상 차분한 어조 유지',
    '<<<END>>>',
    '```',
  ].join('\n');
  const pDesc = parseResponse(descRaw, 'description', c);
  assert.equal(pDesc.prose, '설명을 다듬었습니다.');
  const appliedDesc = applyPacket(c, pDesc);
  assert.equal(appliedDesc.desc, '그는 신중한 안내인이다. 밤길 지리에 밝다.');
  assert.deepEqual(appliedDesc.depth_prompt, { depth: 4, role: 'system', prompt: '항상 차분한 어조 유지' });

  // 2) greeting + alternateGreetings
  const greetRaw = [
    '```botbuilder-proposal',
    '{"task":"greeting","field":"text"}',
    '<<<BEFORE>>>',
    '지도를',
    '<<<AFTER>>>',
    '낡은 지도를',
    '<<<END>>>',
    '```',
    '```botbuilder-proposal',
    '{"task":"greeting","ref":null,"field":"alternateGreetings"}',
    '<<<TEXT>>>',
    '두 번째 대체 인사',
    '<<<END>>>',
    '```',
  ].join('\n');
  const appliedGreet = applyPacket(c, parseResponse(greetRaw, 'greeting', c));
  assert.equal(appliedGreet.firstMessage, '낡은 지도를 펼쳤다.');
  assert.deepEqual(appliedGreet.alternateGreetings, ['첫 번째 대체 인사', '두 번째 대체 인사']);

  // 3) lorebook (edit existing + add new + remove note)
  const loreRaw = [
    '```botbuilder-proposal',
    '{"task":"lorebook","ref":"l0","field":"content"}',
    '<<<BEFORE>>>',
    '북쪽 섬으로',
    '<<<AFTER>>>',
    '안개 낀 북쪽 섬으로',
    '<<<END>>>',
    '```',
    '```botbuilder-proposal',
    '{"task":"lorebook","ref":null,"comment":"등대","key":"등대","mode":"normal","alwaysActive":false}',
    '<<<CONTENT>>>',
    '오래된 등대',
    '<<<END>>>',
    '```',
  ].join('\n');
  const appliedLore = applyPacket(c, parseResponse(loreRaw, 'lorebook', c));
  assert.equal(appliedLore.globalLore.length, 2);
  assert.equal(appliedLore.globalLore[0].content, '안개 낀 북쪽 섬으로 가는 배가 있다.');
  assert.equal(appliedLore.globalLore[1].content, '오래된 등대');

  // 4) regex (<<<IN>>> and <<<OUT>>>)
  const regexRaw = [
    '```botbuilder-proposal',
    '{"task":"regex","ref":null,"comment":"체력","type":"editdisplay","flag":"g","ableFlag":true}',
    '<<<IN>>>',
    'HP:\\s*(\\d+)',
    '<<<OUT>>>',
    '<b class="hp">$1</b>',
    '<<<END>>>',
    '```',
  ].join('\n');
  const appliedRegex = applyPacket(c, parseResponse(regexRaw, 'regex', c));
  assert.equal(appliedRegex.customscript.length, 2);
  assert.equal(appliedRegex.customscript[1].in, 'HP:\\s*(\\d+)');
  assert.equal(appliedRegex.customscript[1].out, '<b class="hp">$1</b>');

  // 5) lua + variables
  const luaRaw = [
    '```botbuilder-proposal',
    '{"task":"lua","ref":"s0_0","field":"code","variables":{"mood":"curious"}}',
    '<<<BEFORE>>>',
    '"calm"',
    '<<<AFTER>>>',
    '"curious"',
    '<<<END>>>',
    '```',
  ].join('\n');
  const appliedLua = applyPacket(c, parseResponse(luaRaw, 'lua', c));
  assert.match(appliedLua.triggerscript[0].effect[0].code, /"curious"/);
  assert.equal(appliedLua.defaultVariables, 'mood=curious');

  // 6) choiceGreeting
  const choiceRaw = [
    '```botbuilder-proposal',
    '{"task":"choiceGreeting","choices":[{"id":"scene_a","label":"시작","content":"선택한 장면"}],"scripts":[{"ref":null,"comment":"시작 상황","code":"function onButtonClick(accessKey, buttonKey)\\n  if buttonKey == \\"scene_a\\" then\\n    setChatVar(accessKey, \\"scene\\", \\"a\\")\\n  end\\nend"}],"variables":{"scene":"none"},"regex":[]}',
    '<<<TEXT>>>',
    '<button risu-btn="scene_a">시작</button>',
    '{{#if {{equal::{{getvar::scene}}::a}}}}선택한 장면{{/if}}',
    '<<<END>>>',
    '```',
  ].join('\n');
  const appliedChoice = applyPacket(blankCharacter(), parseResponse(choiceRaw, 'choiceGreeting', blankCharacter()));
  assert.match(appliedChoice.firstMessage, /risu-btn="scene_a"/);

  // 7) workshop multi-block merge + plan block
  const wsRaw = [
    '두 가지 변경안을 제안합니다.',
    '```botbuilder-proposal',
    '{"task":"lorebook","ref":null,"comment":"항구A","key":"항구A","mode":"normal"}',
    '<<<CONTENT>>>',
    'A 설명',
    '<<<END>>>',
    '```',
    '```botbuilder-proposal',
    '{"task":"lorebook","ref":null,"comment":"항구B","key":"항구B","mode":"normal"}',
    '<<<CONTENT>>>',
    'B 설명',
    '<<<END>>>',
    '```',
    '```botbuilder-proposal',
    '{"task":"description","field":"text"}',
    '<<<BEFORE>>>',
    '온화한',
    '<<<AFTER>>>',
    '담담한',
    '<<<END>>>',
    '```',
    '```botbuilder-plan',
    '[{"title":"후속 Lua","instruction":"상태 변수 추가"}]',
    '```',
  ].join('\n');
  const pWs = parseResponse(wsRaw, 'workshop', c);
  assert.equal(pWs.data.changes.length, 2);
  assert.equal(pWs.data.changes[0].task, 'lorebook');
  assert.equal(pWs.data.changes[0].data.upsert.length, 2);
  assert.equal(pWs.data.changes[1].task, 'description');
  assert.equal(pWs.plan.length, 1);
  assert.equal(pWs.data.reply, '두 가지 변경안을 제안합니다.');
});

test('validation rejections, unclosed fence truncation, and partial block salvage', () => {
  const c = blankCharacter();
  // translatorNote rejected.
  assert.throws(
    () => parseResponse('```botbuilder-proposal\n{"task":"description","translatorNote":"no"}\n<<<CONTENT>>>\nx\n<<<END>>>\n```', 'description', c),
    (e) => /translatorNote/.test(e.message) && e.schemaValidation === true,
  );
  // Unknown key rejected.
  assert.throws(
    () => parseResponse('```botbuilder-proposal\n{"task":"description","bogus":1}\n<<<CONTENT>>>\nx\n<<<END>>>\n```', 'description', c),
    (e) => /허용하지 않는 필드: bogus/.test(e.message) && e.schemaValidation === true,
  );
  // Dangerous key rejected.
  assert.throws(
    () => parseResponse('```botbuilder-proposal\n{"task":"description","__proto__":{"polluted":true}}\n<<<CONTENT>>>\nx\n<<<END>>>\n```', 'description', c),
    /허용하지 않는 키: __proto__/,
  );
  // Mixed CONTENT + BEFORE/AFTER rejected.
  assert.throws(
    () => parseResponse('```botbuilder-proposal\n{"task":"description"}\n<<<CONTENT>>>\na\n<<<BEFORE>>>\nb\n<<<AFTER>>>\nc\n<<<END>>>\n```', 'description', c),
    /함께 사용할 수 없습니다/,
  );
  // BEFORE/AFTER with ref:null on list tasks rejected.
  for (const [task, extra] of [['lorebook', ''], ['regex', ''], ['lua', ''], ['greeting', ',"field":"alternateGreetings"']]) {
    assert.throws(
      () => parseResponse(`\`\`\`botbuilder-proposal\n{"task":"${task}","ref":null${extra}}\n<<<BEFORE>>>\na\n<<<AFTER>>>\nb\n<<<END>>>\n\`\`\``, task, c),
      /ref: null/,
    );
  }
  // Unclosed proposal fence triggers TruncatedResponseError.
  assert.throws(
    () => parseResponse('```botbuilder-proposal\n{"task":"description"}\n<<<CONTENT>>>\n잘림', 'description', c, false, { salvage: true }),
    (e) => e instanceof TruncatedResponseError && !e.schemaValidation,
  );
  // Header JSON repair works inside proposal block.
  const repairedHeader = '```botbuilder-proposal\n{"task":"description","field":"text",}\n<<<CONTENT>>>\n보정됨\n<<<END>>>\n```';
  const pRep = parseResponse(repairedHeader, 'description', c);
  assert.equal(pRep.data.text, '보정됨');
  assert.ok(pRep.repairs?.length);

  // 2-of-3 partial salvage keeps valid sibling blocks and populates blockErrors; strict mode throws.
  const mixed = [
    '```botbuilder-proposal',
    '{"task":"lorebook","ref":null,"comment":"A","key":"a"}',
    '<<<CONTENT>>>',
    '유효 A',
    '<<<END>>>',
    '```',
    '```botbuilder-proposal',
    '{"task":"lorebook","ref":null, bad json}',
    '<<<CONTENT>>>',
    '깨진 B',
    '<<<END>>>',
    '```',
    '```botbuilder-proposal',
    '{"task":"lorebook","ref":null,"comment":"C","key":"c"}',
    '<<<CONTENT>>>',
    '유효 C',
    '<<<END>>>',
    '```',
  ].join('\n');
  assert.throws(() => parseResponse(mixed, 'lorebook', c, false, { salvage: false }), (e) => e instanceof JsonSyntaxError);
  const salvaged = parseResponse(mixed, 'lorebook', c, false, { salvage: true });
  assert.equal(salvaged.data.upsert.length, 2);
  assert.equal(salvaged.data.upsert[0].entry.content, '유효 A');
  assert.equal(salvaged.data.upsert[1].entry.content, '유효 C');
  assert.equal(salvaged.blockErrors.length, 1);
  assert.match(salvaged.blockErrors[0], /제안 블록 #2/);
});

test('classic JSON hardening: OOC + fenced json repair, CRLF/C0 escape, <<<END>>> fallback, strict rejection', () => {
  const c = blankCharacter();
  const brokenFenced = '## OOC Response\n좋은 아이디어예요.\n\n```json\n{\n  // 주석\n  "schemaVersion": 2,\n  "task": "description",\n  "data": { "text": "첫 줄\r\n둘째 줄\u0001끝" },\n}\n```\n';
  assert.deepEqual(extractFencedJsonBlocks(brokenFenced).length, 1);
  assert.throws(() => parseResponse(brokenFenced, 'description', c, false, { lenient: false }), (e) => e instanceof JsonSyntaxError);
  const repaired = parseResponse(brokenFenced, 'description', c, false, { lenient: true });
  assert.equal(repaired.data.text, '첫 줄\n둘째 줄\u0001끝');
  assert.ok(repaired.repairs?.length);

  // Un-fenced prose + repaired envelope succeeds, while bare prose objects are NOT promoted.
  const proseEnvelope = '여기에 제안합니다:\n{\n  // 주석\n  "schemaVersion": 2,\n  "task": "description",\n  "data": { "text": "OK" },\n}';
  assert.equal(parseResponse(proseEnvelope, 'description', c, false, { lenient: true }).data.text, 'OK');
  assert.throws(() => parseResponse('참고 예시: { "text": "not an answer", }', 'description', c, false, { lenient: true }), (e) => e instanceof JsonSyntaxError);
  assert.throws(() => parseResponse('참고 예시: { "text": "not an answer" }', 'description', c, false, { lenient: true }), (e) => e.noJson === true);

  // Two valid fenced ```json blocks in lenient mode are rejected as ambiguous multiple answers.
  const twoFencedJson = [
    '첫 번째:',
    '```json',
    '{\n  "schemaVersion": 2,\n  "task": "description",\n  "data": { "text": "A" },\n}',
    '```',
    '두 번째:',
    '```json',
    '{\n  "schemaVersion": 2,\n  "task": "description",\n  "data": { "text": "B" },\n}',
    '```',
  ].join('\n');
  assert.throws(() => parseResponse(twoFencedJson, 'description', c, false, { lenient: true }), /유효한 JSON 응답이 여러 개/);

  // repairJson still refuses ambiguous \b/\f alongside non-standard escapes.
  assert.equal(repairJson(String.raw`{"in":"\bHP: (\d+)\b"}`), null);

  // extractBlocks <<<END>>> fallback works only in lenient mode.
  const endFallback = '{"schemaVersion":2,"task":"description","data":{"text":{"block":"t1"}}}\n<<<t1>>>\n본문 내용\n<<<END>>>';
  assert.throws(() => extractBlocks(endFallback, { lenient: false }), TruncatedResponseError);
  const ex = extractBlocks(endFallback, { lenient: true });
  assert.equal(ex.unclosed, null);
  assert.equal(ex.blocks.get('t1'), '본문 내용');
  assert.equal(parseResponse(endFallback, 'description', c, false, { salvage: true }).data.text, '본문 내용');

  // schemaValidation is not tagged on BlockReferenceError or prose-wrapped protocol arrays.
  const missingRef = JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: { block: 'missing1' } } });
  assert.throws(() => parseResponse(missingRef, 'description', c), (e) => (e instanceof TruncatedResponseError || e instanceof BlockReferenceError) && !e.schemaValidation);
  assert.throws(() => parseResponse('OOC\n[{"schemaVersion":2,"task":"description","data":{"text":"x"}}]\nend', 'description', c), (e) => !e.noJson && !e.schemaValidation);
  assert.throws(() => parseResponse('[{"schemaVersion":2,"task":"description","data":{"text":"x"}}]', 'description', c), (e) => /응답: 객체가 필요합니다/.test(e.message) && !e.noJson);
});

test('hybrid prompts avoid literal OOC Response, preserve chunkRules, and swap only unmodified defaults', () => {
  for (const task of ['workshop', 'description', 'greeting', 'lorebook', 'regex', 'lua', 'choiceGreeting']) {
    const prompt = defaultPrompt(task, { responseFormat: 'hybrid' });
    const msgs = composeMessages(newSession(), task, '요청', defaultPrompt(task), { responseFormat: 'hybrid', chunkTokens: 3200 });
    const combined = msgs.map((m) => m.content).join('\n');
    assert.doesNotMatch(combined, /OOC Response/);
    assert.match(combined, /botbuilder-proposal/);
    assert.match(combined, /약 3,200토큰/);
    assert.match(hybridContract(task, { chunking: false }), /plan 필드는 사용하지 마라/);
    assert.match(prompt.system, /안정형 제안 블록 형식/);
    assert.match(hybridFormatFor(task, newSession()), /\[부분편집 예시\]/);
  }
  const custom = { ...defaultPrompt('description'), system: '사용자 커스텀 시스템 프롬프트' };
  const customMsgs = composeMessages(newSession(), 'description', '요청', custom, { responseFormat: 'hybrid' });
  assert.match(customMsgs[0].content, /^사용자 커스텀 시스템 프롬프트/);
});

test('Astra audit M1-M8, N1-N7 parser & prompt regressions', async () => {
  const { isBuiltinDefaultSystem, reviewPacket } = await import('../src/core.js');
  const c = blankCharacter();
  c.desc = '원래 설명 abc';
  c.firstMessage = 'old hello';
  c.alternateGreetings = ['one', 'two'];
  c.globalLore = [{ comment: 'port', key: 'harbor', secondkey: '', content: 'abc', mode: 'normal', insertorder: 100, alwaysActive: false, selective: false }];
  c.customscript = [{ comment: 'rule', in: 'old', out: 'out', type: 'editdisplay', flag: 'g', ableFlag: true }];
  c.triggerscript = [{ comment: 'lua', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: 'local x=0' }] }];
  c.defaultVariables = 'pair=AB';

  // M1: alternateGreetings upsert with remove: [] updates g0 instead of deleting it.
  const m1 = parseResponse('```bb-proposal\n{"task":"greeting","field":"alternateGreetings","op":"upsert","ref":"g0","text":"Updated","remove":[]}\n```', 'greeting', c);
  assert.deepEqual(m1.data, { alternateGreetings: { upsert: [{ ref: 'g0', text: 'Updated' }], remove: [] } });

  // M2: explicit field honored & conflicting inline fields rejected.
  const m2Desc = parseResponse('```bb-proposal\n{"task":"description","field":"personality","text":"Quiet"}\n```', 'description', c);
  assert.deepEqual(m2Desc.data, { personality: 'Quiet' });
  const m2Greet = parseResponse('```bb-proposal\n{"task":"greeting","field":"firstMessage","ref":null,"text":"Main"}\n```', 'greeting', c);
  assert.deepEqual(m2Greet.data, { text: 'Main' });
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"lorebook","ref":"l0","field":"comment","content":"Label"}\n```', 'lorebook', c), /충돌/);
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"lua","ref":"s0_0","field":"comment","code":"Title"}\n```', 'lua', c), /충돌/);

  // M3: section boundary & sibling opener rejections.
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"description"}\n<<<TEXT>>>\nA\n<<<CONTENT>>>\nB\n<<<END>>>\n```', 'description', c), /하나만/);
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"regex","ref":"r0","field":"in"}\n<<<IN>>>\nA\n<<<CONTENT>>>\nB\n<<<END>>>\n```', 'regex', c), /함께 지정/);
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"regex","ref":"r0"}\n<<<IN>>>\nA\n<<<END>>>\n<<<OUT>>>\nB\n<<<END>>>\n```', 'regex', c), /<<<END>>> 뒤에/);
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"lorebook","ref":"l0","op":"remove"}\n<<<BEFORE>>>\na\n<<<AFTER>>>\nb\n<<<END>>>\n```', 'lorebook', c), /함께 지정/);
  const missingCloseBeforeSibling = '```bb-proposal\n{"task":"description"}\n<<<CONTENT>>>\none\n<<<END>>>\n```bb-proposal\n{"task":"greeting"}\n<<<TEXT>>>\ntwo\n<<<END>>>\n```';
  assert.throws(() => parseResponse(missingCloseBeforeSibling, 'workshop', c, false, { salvage: true }), TruncatedResponseError);

  // M4: per-block semantic salvage keeps valid siblings.
  const m4Ws = parseResponse([
    '```bb-proposal\n{"task":"description"}\n<<<CONTENT>>>\nvalid desc\n<<<END>>>\n```',
    '```bb-proposal\n{"task":"lorebook","ref":"l9"}\n<<<CONTENT>>>\nbad ref\n<<<END>>>\n```',
  ].join('\n'), 'workshop', c, true, { salvage: true });
  assert.equal(m4Ws.data.changes.length, 1);
  assert.equal(m4Ws.data.changes[0].task, 'description');
  assert.equal(m4Ws.blockErrors.length, 1);

  const m4Lore = parseResponse([
    '```bb-proposal\n{"task":"lorebook","ref":null,"key":"k"}\n<<<CONTENT>>>\ngood\n<<<END>>>\n```',
    '```bb-proposal\n{"task":"lorebook","ref":null,"comment":"no key"}\n<<<CONTENT>>>\nbad\n<<<END>>>\n```',
  ].join('\n'), 'lorebook', c, false, { salvage: true });
  assert.equal(m4Lore.data.upsert.length, 1);
  assert.equal(m4Lore.data.upsert[0].entry.key, 'k');
  assert.equal(m4Lore.blockErrors.length, 1);

  const m4Plan = parseResponse([
    '```bb-proposal\n{"task":"description"}\n<<<CONTENT>>>\nvalid desc\n<<<END>>>\n```',
    '```bb-plan\n[{"title":"no instruction"}]\n```',
  ].join('\n'), 'workshop', c, true, { salvage: true });
  assert.equal(m4Plan.data.changes.length, 1);
  assert.equal(m4Plan.plan, undefined);
  assert.equal(m4Plan.blockErrors.length, 1);

  // M5: atomic rollback when second alternateGreetings merge fails midway.
  const m5 = parseResponse([
    '```bb-proposal\n{"task":"greeting","alternateGreetings":{"upsert":[{"ref":"g0","text":"first ok"},{"ref":"g1","text":"second ok"}],"remove":[]}}\n```',
    '```bb-proposal\n{"task":"greeting","alternateGreetings":{"upsert":[{"ref":"g0","text":"leaked"},{"ref":"g1","text":{"edits":[{"before":"two","after":"edit"}]}}],"remove":[]}}\n```',
  ].join('\n'), 'greeting', c, false, { salvage: true });
  assert.equal(m5.data.alternateGreetings.upsert[0].text, 'first ok');
  assert.equal(m5.data.alternateGreetings.upsert[1].text, 'second ok');
  assert.equal(m5.blockErrors.length, 1);

  // M6: multi-block lua variable edits & choiceGreeting edits merge losslessly; duplicate full replacement rejected.
  const m6Lua = parseResponse([
    '```bb-proposal\n{"task":"lua","variables":{"pair":{"edits":[{"before":"A","after":"Z"}]}}}\n```',
    '```bb-proposal\n{"task":"lua","variables":{"pair":{"edits":[{"before":"B","after":"Y"}]}}}\n```',
  ].join('\n'), 'lua', c);
  assert.equal(applyPacket(c, m6Lua).defaultVariables, 'pair=ZY');
  const m6Choice = parseResponse([
    '```bb-proposal\n{"task":"choiceGreeting","choices":[{"id":"s1","label":"Go","content":"world"}],"scripts":[{"ref":null,"comment":"btn","code":"function onButtonClick(k,b) if b==\\"s1\\" then setChatVar(k,\\"v\\",\\"1\\") end end"}],"variables":{"v":"0"},"regex":[]}\n<<<BEFORE>>>\nold\n<<<AFTER>>>\nnew <button risu-btn="s1">Go</button>\n<<<END>>>\n```',
    '```bb-proposal\n{"task":"choiceGreeting"}\n<<<BEFORE>>>\nhello\n<<<AFTER>>>\nworld\n<<<END>>>\n```',
  ].join('\n'), 'choiceGreeting', c, true);
  assert.equal(m6Choice.data.text.edits.length, 2);
  assert.throws(() => parseResponse([
    '```bb-proposal\n{"task":"description"}\n<<<CONTENT>>>\nfirst\n<<<END>>>\n```',
    '```bb-proposal\n{"task":"description"}\n<<<CONTENT>>>\nsecond\n<<<END>>>\n```',
  ].join('\n'), 'description', c), /중복/);

  // M7: exact + repairable answers in both orders rejected as multiple valid answers.
  const envA = JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'A' } });
  const envB = JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'B' } });
  const fixA = envA.replace(/\}$/, ',}');
  const fixB = envB.replace(/\}$/, ',}');
  assert.throws(() => parseResponse(`설명:\n${envA}\n${fixB}`, 'description', c, false, { lenient: true }), /유효한 JSON 응답이 여러 개/);
  assert.throws(() => parseResponse(`설명:\n${fixA}\n${envB}`, 'description', c, false, { lenient: true }), /유효한 JSON 응답이 여러 개/);
  assert.throws(() => parseResponse(`\`\`\`json\n${envA}\n\`\`\`\n\`\`\`json\n${fixB}\n\`\`\``, 'description', c, false, { lenient: true }), /유효한 JSON 응답이 여러 개/);

  // M8: prose-wrapped bare JSON fence (json or unlabeled) NOT promoted to a proposal.
  assert.throws(() => parseResponse('예시입니다.\n```json\n{"text":"not the answer"}\n```\n끝.', 'description', c, false, { salvage: true }), (e) => e.noJson === true);
  assert.throws(() => parseResponse('예시입니다.\n```\n{"text":"not the answer"}\n```\n끝.', 'description', c, false, { salvage: true }), (e) => e.noJson === true);

  // N1: CSS with block comment before valid envelope passes in strict & lenient; brace in comment & comment-leading array stay safe.
  const cssThenEnv = `스타일 예시: .status { /* match */ color:red; }\n${envA}`;
  assert.equal(parseResponse(cssThenEnv, 'description', c, false, { lenient: false }).data.text, 'A');
  assert.equal(parseResponse(cssThenEnv, 'description', c, false, { lenient: true }).data.text, 'A');
  assert.equal(parseResponse(`설명:\n{/* closing } */ "schemaVersion":2,"task":"description","data":{"text":"C"},}`, 'description', c, false, { lenient: true }).data.text, 'C');
  assert.throws(() => parseResponse(`[ /* options */ ${fixA} ]`, 'description', c, false, { lenient: true }), (e) => !e.noJson);

  // N2: { lenient: true } activates classic <<<END>>> fallback.
  const endClassic = '{"schemaVersion":2,"task":"description","data":{"text":{"block":"t1"}}}\n<<<t1>>>\nbody\n<<<END>>>';
  assert.equal(parseResponse(endClassic, 'description', c, false, { lenient: true }).data.text, 'body');

  // N3: empty BEFORE -> schemaValidation: true; unmatched Lua patch -> NOT schemaValidation; invalid plan JSON -> JsonSyntaxError.
  await assert.rejects(
    () => reviewPacket({ schemaVersion: 2, task: 'description', data: { text: { edits: [{ before: '', after: 'x' }] } } }, c, async () => null),
    (e) => e.schemaValidation === true,
  );
  await assert.rejects(
    () => reviewPacket({ schemaVersion: 2, task: 'lua', data: { scripts: [{ ref: 's0_0', code: { edits: [{ before: 'no-such-code', after: 'y' }] } }], removeScripts: [], variables: {}, removeVariables: [] } }, c, async () => null),
    (e) => e.textMismatch === true && !e.schemaValidation,
  );
  assert.throws(() => parseResponse('```bb-plan\n[{bad json}]\n```', 'workshop', c), (e) => e instanceof JsonSyntaxError && !e.schemaValidation);

  // N4: [1단계] and Lua table code fences remain noJson in workshop markdown.
  assert.throws(() => parseResponse('## OOC Response\n[1단계] 약간 수정해 보세요.', 'workshop', c, false, { salvage: true }), (e) => e.noJson === true);
  assert.throws(() => parseResponse('예시입니다.\n```lua\nlocal likes = {"apple", "pear"}\n```', 'workshop', c, false, { salvage: true }), (e) => e.noJson === true);

  // N5: heading-only OOC prose becomes empty string inside fenced proposal reply.
  const oocOnly = parseResponse('## OOC Response\n```bb-proposal\n{"task":"description"}\n<<<CONTENT>>>\n새 설명\n<<<END>>>\n```', 'workshop', c);
  assert.equal(oocOnly.data.reply, '');
  assert.equal(oocOnly.prose, undefined);

  // N6 & M11: hybrid prompt coherence (no plan contradiction when chunking off; bidirectional default detection).
  const offSys = defaultPrompt('workshop', { responseFormat: 'hybrid' }).system;
  assert.doesNotMatch(offSys, /botbuilder-plan/);
  assert.doesNotMatch(hybridContract('workshop', { chunking: false }), /botbuilder-plan/);
  assert.match(hybridContract('workshop', { chunking: true }), /botbuilder-plan/);
  assert.doesNotMatch(defaultPrompt('description', { responseFormat: 'hybrid' }).system, /data\.text/);
  assert.equal(isBuiltinDefaultSystem('description', defaultPrompt('description', { responseFormat: 'json' }).system), true);
  assert.equal(isBuiltinDefaultSystem('description', defaultPrompt('description', { responseFormat: 'hybrid' }).system), true);
  const jsonSwapped = composeMessages(newSession(), 'description', '요청', defaultPrompt('description', { responseFormat: 'hybrid' }), { responseFormat: 'json' });
  assert.match(jsonSwapped[0].content, /\[필수 JSON 응답 규칙\]/);
  assert.doesNotMatch(jsonSwapped[0].content, /\[안정형 제안 블록 응답 규칙\]/);

  // N7: malformed lua.variables array and extra keys on plan wrapper rejected.
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"lua","variables":[]}\n```', 'lua', c), /객체가 필요합니다/);
  assert.throws(() => parseResponse('```bb-plan\n{"plan":[{"title":"a","instruction":"b"}],"translatorNote":"x"}\n```', 'workshop', c), /허용하지 않는 필드/);
});

test('Astra re-verification fixes: M2 nested fields, M4 group/plan salvage, M7 fenced extra brace, N1 comment array, N3 fenced textMismatch, N4 non-JSON fences', () => {
  const c = blankCharacter();
  c.desc = 'old text';
  c.firstMessage = 'old hello';
  c.globalLore = [{ comment: 'title', key: 'harbor', secondkey: '', content: 'content here', mode: 'normal', insertorder: 100, alwaysActive: false, selective: false }];
  c.customscript = [{ comment: 'rule', in: 'old pattern', out: 'old output', type: 'editdisplay', flag: 'g', ableFlag: true }];
  c.triggerscript = [{ comment: 'hello', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: 'local x=0' }] }];

  // M2: nested & sibling explicit-field conflicts rejected.
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"lorebook","ref":"l0","field":"comment","entry":{"content":"new title"}}\n```', 'lorebook', c), /충돌/);
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"lorebook","ref":"l0","field":"content","comment":"new text"}\n```', 'lorebook', c), /충돌/);
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"description","field":"personality","scenario":"shy"}\n```', 'description', c), /충돌/);
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"lua","field":"code","ref":"s0_0","comment":"x=10"}\n```', 'lua', c), /충돌/);
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"regex","field":"backgroundHTML","ref":"r0","backgroundHTML":"bg","out":"meant to change output"}\n```', 'regex', c), /함께 지정/);

  // M4: incomplete choiceGreeting sibling and oversized 13-item plan both salvage valid description.
  const badChoice = parseResponse([
    '```bb-proposal\n{"task":"description","text":"valid desc"}\n```',
    '```bb-proposal\n{"task":"choiceGreeting","text":"plain old hello"}\n```',
  ].join('\n'), 'workshop', c, true, { salvage: true });
  assert.equal(badChoice.data.changes.length, 1);
  assert.equal(badChoice.data.changes[0].task, 'description');
  assert.equal(badChoice.blockErrors.length, 1);

  const bigPlan = Array.from({ length: 13 }, (_, i) => ({ title: 'step' + i, instruction: 'write more' }));
  const badPlan = parseResponse([
    '```bb-proposal\n{"task":"description","text":"valid desc"}\n```',
    '```bb-plan\n' + JSON.stringify(bigPlan) + '\n```',
  ].join('\n'), 'workshop', c, true, { salvage: true });
  assert.equal(badPlan.data.changes.length, 1);
  assert.equal(badPlan.plan, undefined);
  assert.equal(badPlan.blockErrors.length, 1);

  // M7: intro prose + fenced JSON with extra '}' between edits repairs cleanly; adding a 2nd valid answer rejects both.
  const extraBraceFenced = '{"schemaVersion":2,"task":"description","data":{"text":{"edits":[{"before":"old","after":"new"}]},}}}';
  const fixedWithProse = parseResponse('설명을 수정했습니다:\n```json\n' + extraBraceFenced + '\n```', 'description', c, false, { lenient: true });
  assert.equal(fixedWithProse.data.text.edits[0].after, 'new');
  const secondValid = JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'other' } });
  assert.throws(
    () => parseResponse('첫째:\n```json\n' + extraBraceFenced + '\n```\n둘째:\n```json\n' + secondValid + '\n```', 'description', c, false, { lenient: true }),
    /유효한 JSON 응답이 여러 개/,
  );

  // N1: comment-leading array containing a workshop envelope stays non-noJson in lenient hybrid mode.
  const commentArray = '[ /* options */ {"schemaVersion":2,"task":"workshop","data":{"reply":"x","changes":[]}} ]';
  assert.throws(() => parseResponse(commentArray, 'workshop', c, false, { salvage: true }), (e) => !e.noJson);

  // N3: unmatched fenced Lua & regex edits preserve textMismatch: true and !schemaValidation through parseResponse.
  assert.throws(
    () => parseResponse('```bb-proposal\n{"task":"lua","ref":"s0_0"}\n<<<BEFORE>>>\nlocal x = 0\n<<<AFTER>>>\nlocal x=1\n<<<END>>>\n```', 'lua', c, true, { salvage: true }),
    (e) => e.textMismatch === true && !e.schemaValidation,
  );
  assert.throws(
    () => parseResponse('```bb-proposal\n{"task":"regex","ref":"r0"}\n<<<BEFORE>>>\nno-match\n<<<AFTER>>>\nnext\n<<<END>>>\n```', 'regex', c, true, { salvage: true }),
    (e) => e.textMismatch === true && !e.schemaValidation,
  );

  // N4: JavaScript code fences containing {"data":[1,2]} or an example envelope stay noJson (never promoted or retried).
  assert.throws(
    () => parseResponse('예시 코드:\n```js\nconst obj = {"data":[1,2]};\n```', 'workshop', c, false, { salvage: true }),
    (e) => e.noJson === true,
  );
  assert.throws(
    () => parseResponse('예시 코드:\n```javascript\n' + JSON.stringify({ schemaVersion: 2, task: 'workshop', data: { reply: 'fake', changes: [] } }) + '\n```', 'workshop', c, false, { salvage: true }),
    (e) => e.noJson === true,
  );
});

test('Astra final 4 fixes: M2 explicit field conflicts, M4 resolvable choiceGreeting patch, M7 comment-leading & multi-object fences', async () => {
  const c = blankCharacter();
  c.desc = 'old text';
  c.firstMessage = 'old hello world';
  c.globalLore = [{ comment: 'title', key: 'harbor', secondkey: '', content: 'content here', mode: 'normal', insertorder: 100, alwaysActive: false, selective: false }];
  c.customscript = [{ comment: 'rule', in: 'old pattern', out: 'old output', type: 'editdisplay', flag: 'g', ableFlag: true }];
  c.triggerscript = [{ comment: 'hello', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: 'local x=0' }] }];

  // M2: explicit field conflicts rejected across regex/lorebook/lua/greeting bulk and backgroundHTML shortcuts.
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"regex","field":"out","ref":"r0","backgroundHTML":"replacement"}\n```', 'regex', c), /backgroundHTML/);
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"regex","field":"out","backgroundHTML":"replacement"}\n```', 'regex', c), /backgroundHTML/);
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"lorebook","field":"comment","upsert":[{"ref":"l0","entry":{"content":"New"}}]}\n```', 'lorebook', c), /field/);
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"regex","field":"out","upsert":[{"ref":"r0","rule":{"in":"a"}}]}\n```', 'regex', c), /field/);
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"lua","field":"comment","scripts":[{"ref":"s0_0","code":"x"}]}\n```', 'lua', c), /field/);
  assert.throws(() => parseResponse('```bb-proposal\n{"task":"greeting","field":"alternateGreetings","alternateGreetings":{"upsert":[{"ref":null,"text":"alt"}],"remove":[]},"text":"primary"}\n```', 'greeting', c), /alternateGreetings/);

  // M4: resolvable partial choiceGreeting edit missing choices[0].content is rejected inside validateMergedGroup so valid description survives.
  const choiceBase = {
    task: 'choiceGreeting',
    choices: [{ id: 'scene_a', label: 'Start', content: '선택한 장면' }],
    scripts: [{ ref: null, comment: 'btn', code: 'function onButtonClick(k,b) if b=="scene_a" then setChatVar(k,"v","1") end end' }],
    variables: { v: '0' },
    regex: [],
  };
  const m4Resolvable = parseResponse([
    '```bb-proposal\n{"task":"description","text":"valid desc"}\n```',
    '```bb-proposal\n' + JSON.stringify(choiceBase) + '\n<<<BEFORE>>>\nold hello\n<<<AFTER>>>\n<button risu-btn="scene_a">시작</button>\n<<<END>>>\n```',
  ].join('\n'), 'workshop', c, true, { salvage: true });
  assert.equal(m4Resolvable.data.changes.length, 1);
  assert.equal(m4Resolvable.data.changes[0].task, 'description');
  assert.equal(m4Resolvable.blockErrors.length, 1);
  const reviewedM4 = await reviewPacket(m4Resolvable, c, async () => { throw new Error('should not prompt'); });
  assert.equal(reviewedM4.data.changes.length, 1);
  assert.equal(reviewedM4.data.changes[0].data.text, 'valid desc');

  // M4 contrast: unmatched/ambiguous choiceGreeting partial edit (textMismatch) still reaches interactive reviewPacket.
  const m4Mismatch = parseResponse([
    '```bb-proposal\n{"task":"description","text":"valid desc"}\n```',
    '```bb-proposal\n' + JSON.stringify(choiceBase) + '\n<<<BEFORE>>>\nnonexistent prose\n<<<AFTER>>>\n<button risu-btn="scene_a">시작</button> 선택한 장면\n<<<END>>>\n```',
  ].join('\n'), 'workshop', c, true, { salvage: true });
  assert.equal(m4Mismatch.data.changes.length, 2);
  let chooseCalled = 0;
  const reviewedMismatch = await reviewPacket(m4Mismatch, c, async () => {
    chooseCalled++;
    return { start: 0, end: 9, after: '<button risu-btn="scene_a">시작</button> 선택한 장면' };
  });
  assert.equal(chooseCalled, 1);
  assert.equal(reviewedMismatch.data.changes.length, 2);
  assert.equal(reviewedMismatch.data.changes[0].data.text, 'valid desc');
  assert.match(reviewedMismatch.data.changes[1].data.text, /risu-btn="scene_a"/);

  // M7: comment-leading prose-wrapped fenced JSON parses cleanly with repair note.
  const envA = JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'A' } });
  const envB = JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'B' } });
  const commentFenced = parseResponse('설명을 수정했습니다:\n```json\n// Updated description\n' + envA + '\n```', 'description', c, false, { lenient: true });
  assert.equal(commentFenced.data.text, 'A');
  assert.ok(commentFenced.repairs?.some((r) => r.includes('주석')));

  // M7: comment-leading fenced JSON paired with a second valid fenced JSON rejects as multiple answers.
  assert.throws(
    () => parseResponse('첫째:\n```json\n// Updated description\n' + envA + '\n```\n둘째:\n```json\n' + envB + '\n```', 'description', c, false, { lenient: true }),
    /유효한 JSON 응답이 여러 개/,
  );

  // M7: two valid JSON envelopes inside the SAME fenced ```json block reject as multiple answers.
  assert.throws(
    () => parseResponse('응답:\n```json\n' + envA + '\n' + envB + '\n```', 'description', c, false, { lenient: true }),
    /유효한 JSON 응답이 여러 개/,
  );
});
