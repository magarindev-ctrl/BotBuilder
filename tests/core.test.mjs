import test from 'node:test';
import assert from 'node:assert/strict';
import { ReadableStream } from 'node:stream/web';
import { blankCharacter, newSession, sessionFromCharacter, snapshot, restoreSnapshot, defaultPrompt, responseExamples, TASKS, composeMessages, parseResponse, applyPacket, mergeCharacter, saveExisting, callModel, regexTest, clone, editable, cbsIssues } from '../src/core.js';
import { characterToCard, cardToCharacter, encodeModule, decodeModule, exportCharx, importCharx, unpack } from '../src/charx.js';
import { DEFAULT_INPUT_CHARS, MAX_INPUT_CHARS, PROMPT_BYTES_LIMIT, inputSize, migrateInputSettings, loreSelection, requestLorebook, validateLoreSelection, loreSelectionAfterPacket, reconcileLoreSelection } from '../src/core.js';

const envelope = (task, data) => JSON.stringify({ schemaVersion: 1, task, data });
const lore = (name, content = name) => ({ comment: name, key: name, secondkey: '', content, insertorder: 100, mode: 'normal', selective: false, alwaysActive: false });

test('large-request settings migrate legacy limits and preserve explicit current limits', () => {
  assert.equal(DEFAULT_INPUT_CHARS, 3000000);
  assert.equal(MAX_INPUT_CHARS, 10000000);
  assert.equal(migrateInputSettings({ maxInputChars: 100000 }).maxInputChars, DEFAULT_INPUT_CHARS);
  assert.equal(migrateInputSettings({ maxInputChars: 12000, inputLimitVersion: 2 }).maxInputChars, 12000);
  assert.equal(migrateInputSettings({ maxInputChars: -1 }).maxInputChars, DEFAULT_INPUT_CHARS);
  assert.equal(inputSize([{ content: 'a'.repeat(DEFAULT_INPUT_CHARS) }], DEFAULT_INPUT_CHARS).chars, DEFAULT_INPUT_CHARS);
  assert.throws(() => inputSize([{ content: 'a'.repeat(DEFAULT_INPUT_CHARS + 1) }], DEFAULT_INPUT_CHARS), /한도/);
  assert.throws(() => inputSize([{ content: 'a'.repeat(PROMPT_BYTES_LIMIT + 1) }], Infinity), /32MiB/);
});

test('selected lore is included once with stable refs and excluded proposal data stays out', () => {
  const s = newSession(); s.draft.globalLore = [lore('A', 'INCLUDED_BODY'), lore('B', 'EXCLUDED_BODY'), lore('C', 'THIRD_BODY')]; s.loreIncluded = [true, false, true];
  s.candidates = [{ id: 'pending', packet: { task: 'lorebook', data: { upsert: [{ ref: 'l1', entry: { content: 'EXCLUDED_PROPOSAL' } }], remove: [] } } }];
  assert.deepEqual(requestLorebook(s).map(x => x.ref), ['l0', 'l2']);
  for (const task of ['lorebook', 'workshop']) {
    const text = composeMessages(s, task, 'edit', defaultPrompt(task)).map(x => x.content).join('\n');
    assert.equal(text.split('INCLUDED_BODY').length - 1, 1);
    assert.doesNotMatch(text, /EXCLUDED_BODY|EXCLUDED_PROPOSAL/);
    assert.match(text, /THIRD_BODY/);
  }
  assert.equal(s.draft.globalLore.length, 3);
});

test('lore selections survive recovery, removal, insertion and host reorder', () => {
  const s = newSession(); s.draft.globalLore = [lore('A'), lore('B'), lore('C')]; s.loreIncluded = [true, false, true];
  assert.deepEqual(restoreSnapshot(snapshot(s)).loreIncluded, s.loreIncluded);
  const old = clone(s); delete old.loreIncluded;
  assert.deepEqual(restoreSnapshot(snapshot(old)).loreIncluded, [true, true, true]);
  assert.deepEqual(reconcileLoreSelection(s, [s.draft.globalLore[1], lore('new'), s.draft.globalLore[0]]), [false, true, true]);
  const packet = { task: 'lorebook', data: { upsert: [{ ref: null, entry: { key: 'new', content: 'new' } }], remove: ['l0'] } };
  assert.deepEqual(loreSelectionAfterPacket(s, packet), [false, true, true]);
  s.loreIncluded = loreSelectionAfterPacket(s, packet); s.draft = applyPacket(s.draft, packet);
  assert.deepEqual(loreSelection(s), [false, true, true]);
});

test('sparse lore response drops no-ops while preserving omitted entries and native settings', () => {
  const s = newSession(); s.draft.globalLore = [{ ...lore('A'), custom: 'keep', alwaysActive: true }, lore('B')];
  const packet = parseResponse(envelope('lorebook', { upsert: [{ ref: 'l0', entry: { comment: 'A', content: 'new' } }, { ref: 'l1', entry: { content: 'B' } }], remove: [] }), 'lorebook', s.draft);
  assert.deepEqual(packet.data.upsert, [{ ref: 'l0', entry: { content: 'new' } }]);
  const next = applyPacket(s.draft, packet);
  assert.equal(next.globalLore[0].custom, 'keep'); assert.equal(next.globalLore[0].alwaysActive, true);
  assert.deepEqual(next.globalLore[1], s.draft.globalLore[1]);
  s.loreIncluded = [false, true];
  assert.throws(() => validateLoreSelection(packet, s), /제외한 로어북/);
  assert.throws(() => validateLoreSelection({ task: 'workshop', data: { reply: '', changes: [packet] } }, s), /제외한 로어북/);
});

test('array or nested envelopes stay rejected with prose, fences and BOM', () => {
  const good = envelope('description', { text: 'keep {braces} and "quotes"' });
  for (const body of ['[' + good + ']', '[[' + good + ']]', '{"wrapper":' + good + '}']) {
    for (const wrapper of [x => x, x => 'OOC\n' + x + '\nend', x => '\uFEFF```json\n' + x + '\n```']) {
      assert.throws(() => parseResponse(wrapper(body), 'description', blankCharacter()));
    }
  }
  assert.equal(parseResponse('OOC\n' + good + '\nend', 'description', blankCharacter()).data.text, 'keep {braces} and "quotes"');
});
test('templates expand only once and include complete working context + conversation', () => {
  const s = newSession(); s.draft.desc = '<<USER_REQUEST>>'; s.thread.push({ role: 'assistant', content: 'earlier idea' });
  const messages = composeMessages(s, 'description', 'write it', defaultPrompt('description'));
  assert.equal(messages.length, 2); assert.match(messages[1].content, /<<USER_REQUEST>>/); assert.match(messages[1].content, /earlier idea/);
  assert.throws(() => composeMessages(s, 'description', 'x', { system: '', user: '<<USER_REQUEST>>' }), /누락/);
});
test('prompt examples are rendered with prose and code in raw blocks, parse back to the same packets, and the contract makes blocks the default', async () => {
  const { exampleText, textEditExample, jsonContract } = await import('../src/core.js');
  for (const task of Object.keys(TASKS)) {
    for (const example of responseExamples(task)) assert.deepEqual(parseResponse(exampleText(example), task, blankCharacter()), example);
    const patch = textEditExample(task), text = exampleText(patch.packet);
    const draft = blankCharacter();
    if (task === 'description' || task === 'workshop') draft.desc = patch.source; else if (task === 'greeting' || task === 'choiceGreeting') draft.firstMessage = patch.source;
    else if (task === 'lorebook') draft.globalLore = [{ comment: 'x', key: 'k', content: patch.source }];
    else if (task === 'regex') draft.customscript = [{ comment: 'x', in: 'a', out: patch.source, type: 'editdisplay', flag: 'g', ableFlag: true }];
    else draft.triggerscript = [{ comment: 'x', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: patch.source }] }];
    assert.doesNotThrow(() => parseResponse(text, task, draft), task + ' patch example');
  }
  const lua = exampleText(responseExamples('lua')[0]);
  assert.match(lua, /"code": \{\s*"block": "code1"\s*\}/); assert.match(lua, /<<<code1>>>\nfunction onStart/); assert.doesNotMatch(lua, /\\n  setChatVar/);
  assert.match(exampleText(responseExamples('description')[0]), /"text": "유나는/, 'a short one-line value stays inline');
  const contract = jsonContract('description');
  assert.match(contract, /\[원문 블록 — 기본 규칙\]/); assert.match(contract, /가장 짧은 유일 구간/); assert.match(contract, /\{"before":\{"block":"b1"\}/);
  assert.match(defaultPrompt('lua').system, /JSON에는 ref·comment·key·설정값·plan 같은 짧은 값만/);
});
test('responses retain strict key, task, range and prototype validation after wrapper cleanup', () => {
  const c = blankCharacter();
  for (const raw of [envelope('greeting', { text: 'x' }), envelope('description', { text: 'x', chats: [{ id: 'c' }] }), '{"schemaVersion":1,"task":"description","data":{"text":"x","__proto__":{}}}']) assert.throws(() => parseResponse(raw, 'description', c));
  assert.throws(() => parseResponse(envelope('lorebook', { upsert: [{ ref: null, entry: { key: 'x', content: 'y', activationPercent: 101 } }], remove: [] }), 'lorebook', c));
});
test('task-specific output examples validate and distinguish dialogue from explicit manuscript changes',()=>{
  for(const task of Object.keys(TASKS)) {
    const examples=responseExamples(task);for(const example of examples)assert.deepEqual(parseResponse(JSON.stringify(example),task,blankCharacter()),example);
    const messages=composeMessages(newSession(),task,'이번 요청',defaultPrompt(task));
    assert.match(messages[1].content,/올바른 출력 예시/);assert.match(messages[1].content,/잘못된 출력 예시/);assert.doesNotMatch(messages[1].content,/## OOC Response/);
  }
  assert.deepEqual(responseExamples('workshop')[0].data.changes,[]);assert.equal(responseExamples('workshop')[1].data.changes[0].task,'description');
});
test('OOC headings, code fences, BOM and trailing explanations are removed around one valid response',()=>{
  const packet={schemaVersion:1,task:'workshop',data:{reply:"현재 이름은 '리아'로 설정되어 있습니다.\n\n1. 원하는 장르를 알려주세요.",changes:[]}},json=JSON.stringify(packet);
  for(const raw of ['## OOC Response\n'+json,'```json\n'+json+'\n```','\uFEFF설명입니다.\n```JSON\n'+json+'\n```\n완료했습니다.','{note}\n'+json+'\n{"usage":1}'])assert.deepEqual(parseResponse(raw,'workshop',blankCharacter()),packet);
});
test('wrapper cleanup preserves JSON string content including braces, escaped quotes and embedded code fences',()=>{
  const text=['## 제목','```lua','local t = { marker = "}" }','```','literal='+JSON.stringify('"[x]{y}"')].join('\n');
  const packet={schemaVersion:1,task:'description',data:{text}};
  assert.deepEqual(parseResponse('앞 설명 [OOC]\n```json\n'+JSON.stringify(packet)+'\n```\n뒷 설명','description',blankCharacter()),packet);
});
test('multiple response objects, arrays, nested envelopes and damaged JSON are never guessed or repaired',()=>{
  const good=envelope('description',{text:'x'});
  assert.throws(()=>parseResponse('prefix\n'+good+'\n'+good,'description',blankCharacter()),/여러 개/);
  for(const raw of ['```json\n['+good+']\n```','prefix {"wrapper":'+good+'}','prefix {"schemaVersion":1,"task":"description","data":{"text":"bad",}}','prefix {"schemaVersion":1,"task":"description","data":{"text":"unfinished}'])assert.throws(()=>parseResponse(raw,'description',blankCharacter()));
});
test('cleanup keeps size limits and does not discard schema errors from the candidate object',()=>{
  assert.throws(()=>parseResponse('x'.repeat(4 * 1024 * 1024 + 1)+envelope('description',{text:'x'}),'description',blankCharacter()),/4MiB/);
  assert.throws(()=>parseResponse('## OOC\n'+envelope('description',{text:'x',unknown:true})+'\nend','description',blankCharacter()),/허용하지 않는/);
  assert.throws(()=>parseResponse('## OOC\n'+envelope('greeting',{text:'x'}),'description',blankCharacter()),/작업 종류/);
});
test('proposal validation and apply preserve unrelated native fields', () => {
  const c = blankCharacter(); c.globalLore = [{ ...lore('one'), custom: 'keep', id: 'a' }, lore('two')]; c.chats[0].message.push({ data: 'conversation' });
  const packet = parseResponse(envelope('lorebook', { upsert: [{ ref: 'l0', entry: { content: 'new' } }], remove: [] }), 'lorebook', c);
  const after = applyPacket(c, packet);
  assert.equal(c.globalLore[0].content, 'one'); assert.equal(after.globalLore[0].content, 'new'); assert.equal(after.globalLore[0].custom, 'keep'); assert.deepEqual(after.chats, c.chats); assert.deepEqual(after.globalLore[1], c.globalLore[1]);
  assert.throws(() => parseResponse(envelope('lorebook', { upsert: [{ ref: 'l2', entry: { content: 'bad' } }], remove: [] }), 'lorebook', c));
});
test('Lua apply retains trigger conditions, other effects, variable names and untouched raw lines', () => {
  const c = blankCharacter(); c.defaultVariables = 'keep=1\nmodify=old\ninvalid line';
  c.triggerscript = [{ comment: 'old', type: 'input', conditions: [{ type: 'var', var: 'keep' }], effect: [{ type: 'triggerlua', code: 'old' }, { type: 'setvar', var: 'keep', value: '1' }], extra: true }];
  const packet = { task: 'lua', data: { scripts: [{ ref: 's0_0', comment: 'new', code: 'new' }], removeScripts: [], variables: { modify: 'new' }, removeVariables: [] } };
  const after = applyPacket(c, packet);
  assert.equal(after.triggerscript[0].effect[1].type, 'setvar'); assert.deepEqual(after.triggerscript[0].conditions, c.triggerscript[0].conditions); assert.match(after.defaultVariables, /invalid line/); assert.match(after.defaultVariables, /modify=new/); assert.equal(after.triggerscript[0].type, 'input');
});
test('bad multi-task changes fail without any partial mutation', () => {
  const c = blankCharacter(), original = clone(c);
  assert.throws(() => applyPacket(c, { task: 'workshop', data: { reply: 'x', changes: [{ task: 'description', data: { text: 'new' } }, { task: 'lua', data: { scripts: [], removeScripts: [], variables: { bad: 'a=b' }, removeVariables: [] } }] } }));
  assert.deepEqual(c, original);
});
test('choice bundle checks button/handler/content + existing handler conflicts', () => {
  const c = blankCharacter(), data = { text: '<button risu-btn="scene_a">A</button>opening scene', choices: [{ id: 'scene_a', label: 'A', content: 'opening scene' }], scripts: [{ ref: null, comment: 'choice', code: 'function onButtonClick(id,key) if key == "scene_a" then setChatVar(id,"scene","a") end end' }], variables: { scene: 'none' }, regex: [] };
  const after = applyPacket(c, { task: 'choiceGreeting', data }); assert.equal(after.triggerscript.length, 1); assert.equal(after.firstMessage, data.text);
  assert.throws(() => applyPacket(c, { task: 'choiceGreeting', data: { ...data, text: 'no button' } }));
  c.triggerscript = after.triggerscript; assert.throws(() => applyPacket(c, { task: 'choiceGreeting', data }), /충돌/);
});
test('three-way save preserves fresh chats and unedited fields, rejects same-field conflicts', () => {
  const c = blankCharacter(), base = editable(c), draft = clone(c), latest = clone(c);
  draft.desc = 'my edit'; latest.chats[0].message.push({ data: 'new chat' }); latest.personality = 'external'; latest.unknown = true;
  const result = mergeCharacter(base, draft, latest);
  assert.deepEqual(result.conflicts, []); assert.equal(result.merged.desc, 'my edit'); assert.equal(result.merged.personality, 'external'); assert.equal(result.merged.unknown, true); assert.equal(result.merged.chats[0].message.length, 1);
  latest.desc = 'other edit'; assert.deepEqual(mergeCharacter(base, draft, latest).conflicts, ['desc']);
});
test('item merge keeps external edits to a different lore item and external additions', () => {
  const c = blankCharacter(); c.globalLore = [{ ...lore('a'), id: 'a' }, { ...lore('b'), id: 'b' }];
  const d = clone(c), latest = clone(c); d.globalLore[0].content = 'mine'; latest.globalLore[1].content = 'theirs'; latest.globalLore.push(lore('third'));
  const r = mergeCharacter(editable(c), d, latest); assert.deepEqual(r.conflicts, []); assert.equal(r.merged.globalLore[0].content, 'mine'); assert.equal(r.merged.globalLore[1].content, 'theirs'); assert.equal(r.merged.globalLore.length, 3);
});
test('ambiguous duplicate arrays and external edits to a modified item conflict', () => {
  const c = blankCharacter(); c.globalLore = [lore('same'), lore('same')]; const d = clone(c), f = clone(c);
  d.globalLore[0].content = 'mine'; f.globalLore.push(lore('extra')); assert.ok(mergeCharacter(editable(c), d, f).conflicts.length);
  const x = blankCharacter(); x.globalLore = [{ ...lore('a'), id: 'a' }]; const y = clone(x), z = clone(x); y.globalLore[0].content = 'mine'; z.globalLore[0].content = 'theirs'; assert.ok(mergeCharacter(editable(x), y, z).conflicts.length);
});
test('indexed save resolves stable character ID after reorder and checks readback', async () => {
  const a = blankCharacter(), b = blankCharacter(), s = sessionFromCharacter(a); s.draft.desc = 'edited'; let items = [b, a], savedIndex;
  const api = { getDatabase: async () => ({ characters: items }), getCharacterFromIndex: async i => clone(items[i]), setCharacterToIndex: async (i, c) => { savedIndex = i; items[i] = clone(c); } };
  await saveExisting(api, s); assert.equal(savedIndex, 1); assert.equal(items[1].desc, 'edited'); assert.equal(items[0].desc, '');
});
test('snapshot excludes chats, keeps full draft state, candidates and unsaved prompt edits', () => {
  const s = newSession(); s.thread.push({ role: 'user', content: 'idea' }); s.candidates.push({ id: 'finished', status: 'applied' }); s.promptDrafts.workshop = { system: 'unsaved', user: 'draft' }; s.draft.chats[0].message.push({ data: 'private chat' });
  const value = snapshot(s), back = restoreSnapshot(JSON.stringify(value)); assert.equal(back.draft.chats, undefined); assert.deepEqual(back.thread, s.thread); assert.deepEqual(back.candidates, s.candidates); assert.equal(back.promptDrafts.workshop.system, 'unsaved'); assert.throws(() => restoreSnapshot({ schemaVersion: 2 }));
});
test('model mode, plugin-provider permission and successful response use one request', async () => {
  let calls = 0; const text = await callModel({ runLLMModel: async options => { calls++; assert.equal(options.mode, 'model'); assert.equal(options.allowPlugins, true); return { type: 'success', result: 'ok' }; } }, [], 'model', 1, {});
  assert.equal(text, 'ok'); assert.equal(calls, 1);
});
test('waiting can stop even if provider never resolves, with no automatic retry', async () => {
  let calls = 0; const job = {};
  const pending = callModel({ runLLMModel: () => { calls++; return new Promise(() => {}); } }, [], 'submodel', 1, job); await Promise.resolve(); job.stop(); await assert.rejects(pending, /중단/); assert.equal(calls, 1);
});
test('cumulative host stream is read as snapshots rather than concatenated', async () => {
  const stream = new ReadableStream({ start(c) { c.enqueue({ 0: 'o' }); c.enqueue({ 0: 'ok' }); c.close(); } });
  const result = await callModel({ runLLMModel: async () => ({ type: 'streaming', result: stream }) }, [], 'submodel', 1, {}); assert.equal(result, 'ok');
});
test('regex text test captures, global/first, HTML-as-text and Risu replacement syntax', async () => {
  const rule = { in: '(cat)', out: '<b>$1</b>', ableFlag: true, flag: 'g' };
  const r = await regexTest(rule, 'cat cat'); assert.equal(r.matches.length, 2); assert.equal(r.output, '<b>cat</b>\n <b>cat</b>\n');
  assert.equal((await regexTest({ ...rule, flag: 'i', out: '$1:$n{{data}}' }, 'cat cat')).output, 'cat:\n{{data}} cat');
  assert.equal((await regexTest({ ...rule, in: '' }, 'cat')).output, 'cat');
});
test('regex rejects unsupported constructs, flags, over-limit input and obeys stop', async () => {
  for (const pattern of ['(a)\\1', 'a(?=b)']) await assert.rejects(regexTest({ in: pattern, out: '', ableFlag: true, flag: 'g' }, 'ab'), /미지원/);
  await assert.rejects(regexTest({ in: '.', out: '', ableFlag: true, flag: 'y' }, 'x'), /플래그/);
  await assert.rejects(regexTest({ in: '.', out: '', flag: 'g' }, 'x'.repeat(65537)), /65,536/);
  await assert.rejects(regexTest({ in: '.', out: '', flag: 'g' }, 'x', { cancelled: true }), /중단/);
});
test('regex zero-width matches terminate and match limit is clearly partial', async () => {
  const r = await regexTest({ in: '^|$', out: '-', ableFlag: true, flag: 'g' }, 'abc'); assert.equal(r.output, '-abc-');
  const limited = await regexTest({ in: '.', out: 'y', ableFlag: true, flag: 'g' }, 'x'.repeat(1001)); assert.equal(limited.limited, true); assert.equal(limited.matches.length, 1000);
});
test('charx module codec preserves native regex, Lua effects and lore extensions', () => {
  const c = blankCharacter(); c.globalLore = [{ ...lore('one'), extentions: { unknown: 42 } }]; c.customscript = [{ in: 'a', out: 'b', type: 'editdisplay', extra: true }]; c.triggerscript = [{ type: 'input', conditions: [], effect: [{ type: 'triggerlua', code: 'x' }, { type: 'setvar' }] }];
  const decoded = decodeModule(encodeModule(c)); assert.deepEqual(decoded.lorebook, c.globalLore); assert.deepEqual(decoded.regex, c.customscript); assert.deepEqual(decoded.trigger, c.triggerscript);
});
test('CCv3 conversion retains extension data and never grants imported low-level permissions', () => {
  const c = blankCharacter(); c.extentions = { thirdParty: { keep: true } }; c.defaultVariables = 'x=1'; c.lowLevelAccess = true;
  const card = characterToCard(c), round = cardToCharacter(card);
  assert.equal(round.extentions.thirdParty.keep, true); assert.equal(round.defaultVariables, 'x=1'); assert.equal(round.lowLevelAccess, false);
});
test('charx full roundtrip embeds referenced image bytes and preserves native Lua/lore', async () => {
  const c = blankCharacter(); c.globalLore = [lore('a')]; c.defaultVariables = 'scene=none'; c.triggerscript = [{ comment: 'x', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: '-- code' }] }]; c.additionalAssets = [['map', 'assets/source', 'png']];
  const buffer = await exportCharx({ readImage: async () => Uint8Array.from([1, 2, 3]) }, c); const { card, files } = unpack(buffer); assert.equal(card.data.assets[0].uri, 'embeded://assets/0.png'); assert.deepEqual([...files['assets/0.png']], [1, 2, 3]);
  let saves = 0; const imported = await importCharx({ saveAsset: async value => { saves++; assert.deepEqual([...value], [1, 2, 3]); return 'assets/imported'; } }, buffer);
  assert.equal(saves, 1); assert.equal(imported.character.additionalAssets[0][1], 'assets/imported'); assert.deepEqual(imported.character.triggerscript, c.triggerscript); assert.deepEqual(imported.character.globalLore, c.globalLore);
});

test('empty foreign fields such as "choices": [] are dropped instead of rejecting the whole proposal', () => {
  const draft = blankCharacter(); draft.globalLore = [{ key: 'k', content: 'old rule', comment: 'rules' }];
  const raw = JSON.stringify({ schemaVersion: 2, task: 'workshop', data: { reply: '제안', changes: [{ task: 'lorebook', data: { upsert: [{ ref: null, entry: { comment: '새 항목', key: 'a', content: 'b' } }], remove: [], scripts: [] } }], choices: [], text: '', variables: {} } });
  const packet = parseResponse(raw, 'workshop', draft);
  assert.deepEqual(Object.keys(packet.data).sort(), ['changes', 'reply']);
  assert.deepEqual(Object.keys(packet.data.changes[0].data).sort(), ['remove', 'upsert']);
  assert.equal(applyPacket(draft, packet).globalLore.length, 2);
  const filled = JSON.stringify({ schemaVersion: 2, task: 'workshop', data: { reply: '제안', changes: [], choices: [{ id: 'a', label: 'x', content: 'y' }] } });
  assert.throws(() => parseResponse(filled, 'workshop', draft), /허용하지 않는 필드: choices/);
  assert.throws(() => parseResponse(JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'ok', notes: 'extra' } }), 'description', draft), /허용하지 않는 필드: notes/);
});

test('a response cut off mid-stream is reported as truncated with the received length', () => {
  const draft = blankCharacter();
  const whole = JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: '아주 긴 본문 '.repeat(50) } });
  const cut = whole.slice(0, Math.floor(whole.length * 0.6));
  assert.throws(() => parseResponse(cut, 'description', draft), /응답이 중간에 끊겼습니다 · [\d,]+자 수신/);
  assert.throws(() => parseResponse('설명만 있고 JSON은 없습니다.', 'description', draft), /완성된 JSON 응답 객체를 찾지 못했습니다/);
  assert.equal(parseResponse('{"schemaVersion":2,"task":"description","data":{"text":"ok"}} 뒤에 {"열린', 'description', draft).data.text, 'ok', 'a complete object before trailing junk still wins');
  assert.equal(parseResponse(whole, 'description', draft).data.text, '아주 긴 본문 '.repeat(50));
});

test('default prompts carry the output-length rules', () => {
  const prompt = defaultPrompt('workshop');
  assert.match(prompt.system, /출력 길이 규칙/);
  assert.match(prompt.system, /edits 부분편집으로만/);
  assert.match(prompt.system, /긴 본문이 필요한 작업은 한 응답의 changes에 하나만/);
  assert.match(defaultPrompt('greeting').system, /출력 길이 규칙/);
});

test('a nested object or a number as a Lua variable value is rejected with a one-line-string message, alone and inside workshop', () => {
  const c = blankCharacter();
  const lua = value => JSON.stringify({ schemaVersion: 2, task: 'lua', data: { scripts: [], removeScripts: [], variables: { partners: value }, removeVariables: [] } });
  assert.throws(() => parseResponse(lua({ slot1: [{ name: '윤서아', status: '| 가치:4900G | 배치:휴식' }] }), 'lua', c), /변수 partners: 값은 한 줄 문자열이어야 합니다/);
  assert.throws(() => parseResponse(lua(['윤서아']), 'lua', c), /변수 partners: 값은 한 줄 문자열이어야 합니다/);
  assert.throws(() => parseResponse(lua(4900), 'lua', c), /변수 partners: 값은 한 줄 문자열이어야 합니다/);
  const workshop = JSON.stringify({ schemaVersion: 2, task: 'workshop', data: { reply: '파트너 설정', changes: [{ task: 'lua', data: { scripts: [{ ref: null, comment: '파트너', code: 'function onStart(accessKey) end' }], removeScripts: [], variables: { partners: { slot1: [{ status: '배치:휴식' }] } }, removeVariables: [] } }] } });
  assert.throws(() => parseResponse('## OOC Response\n' + workshop, 'workshop', c), /변수 partners: 값은 한 줄 문자열이어야 합니다/);
  assert.equal(parseResponse(lua('윤서아 | 가치:4900G | 배치:휴식'), 'lua', c).data.variables.partners, '윤서아 | 가치:4900G | 배치:휴식');
  c.defaultVariables = 'partners=윤서아';
  const edited = parseResponse(lua({ edits: [{ before: '윤서아', after: '윤서아 | 배치:휴식' }] }), 'lua', c);
  assert.equal(applyPacket(c, edited).defaultVariables, 'partners=윤서아 | 배치:휴식');
});

test('the prompt forbids structured variable values and no longer quotes an OOC heading literally', () => {
  for (const task of ['lua', 'choiceGreeting', 'workshop']) {
    const text = composeMessages(newSession(), task, '요청', defaultPrompt(task)).map(m => m.content).join('\n');
    assert.match(text, /변수 값에 객체·배열을 넣지 마라/);
    assert.doesNotMatch(text, /OOC Response/);
    assert.match(text, /잘못된 출력 예시/);
  }
});

test('cbsIssues flags {{else}} spellings and unbalanced condition blocks, and accepts valid CBS', () => {
  assert.deepEqual(cbsIssues('{{#if {{equal::{{getvar::z1}}::1}}}}선택됨{{:else}}선택하기{{/if}}'), []);
  assert.deepEqual(cbsIssues('그냥 문장'), []);
  const bad = cbsIssues('{{#if {{equal::{{getvar::z1}}::1}}}}선택됨{{else}}선택하기{{/if}} {{#if 1}}열림');
  assert.equal(bad.length, 2);
  assert.match(bad[0], /1곳의 \{\{else\}\}: 리스 CBS의 else는 \{\{:else\}\}/);
  assert.match(bad[1], /짝이 맞지 않습니다: \{\{#if\}\} 계열 2개, \{\{\/if\}\} 계열 1개/);
  assert.match(cbsIssues('{{#else}}a{{/if}}{{ else }}')[0], /2곳의/);
  assert.match(cbsIssues('a{{:else}}b')[0], /\{\{:else\}\}가 1개로 조건 블록 0개보다/);
  assert.match(defaultPrompt('greeting').system, /else는 반드시 \{\{:else\}\}/);
  assert.match(composeMessages(newSession(), 'greeting', '요청', defaultPrompt('greeting'))[1].content, /\{\{:else\}\}/);
});

test('lorebook folders follow the Risu layout: folder entries group their children, never reach the model, and nested or broken folders are handled', async () => {
  const { loreTree, loreDescendants, newLoreFolder, isLoreFolder, LORE_FOLDER_PREFIX } = await import('../src/core.js');
  const folder = newLoreFolder('세계관'), inner = newLoreFolder('도시', folder.key);
  assert.ok(folder.key.startsWith(LORE_FOLDER_PREFIX)); assert.equal(folder.mode, 'folder'); assert.equal(folder.content, ''); assert.equal(inner.folder, folder.key);
  assert.ok(isLoreFolder(folder)); assert.ok(!isLoreFolder({ mode: 'normal' }));
  const list = [folder, { key: 'a', content: 'A', folder: folder.key }, { key: 'top', content: 'T' }, inner, { key: 'c', content: 'C', folder: inner.key }, { key: 'orphan', content: 'O', folder: 'missing' }];
  const tree = loreTree(list);
  assert.deepEqual(tree.roots.map(n => n.index), [0, 2, 5]);
  assert.deepEqual(tree.roots[0].children.map(n => n.index), [1, 3]);
  assert.deepEqual(tree.roots[0].children[1].children.map(n => n.index), [4]);
  assert.equal(tree.nodes[4].depth, 2); assert.equal(tree.nodes[4].parent, 3);
  assert.deepEqual(loreDescendants(list, 0), [1, 3, 4]); assert.deepEqual(loreDescendants(list, 3), [4]); assert.deepEqual(loreDescendants(list, 2), []);
  // A folder cycle cannot hide entries: both folders surface at the top level.
  const a = newLoreFolder('A'), b = newLoreFolder('B', a.key); a.folder = b.key;
  const cyclic = loreTree([a, b, { key: 'x', content: 'X', folder: b.key }]);
  assert.deepEqual(cyclic.roots.map(n => n.index), [0, 1]); assert.deepEqual(cyclic.roots[1].children.map(n => n.index), [2]);
  // Requests carry entries only; refs keep their original index so numbering is unaffected by folders.
  const session = { ...newSession(), draft: { ...blankCharacter(), globalLore: list }, loreIncluded: [] };
  assert.deepEqual(requestLorebook(session).map(x => x.ref), ['l1', 'l2', 'l4', 'l5']);
  const user = composeMessages(session, 'lorebook', '요청', defaultPrompt('lorebook'))[1].content;
  assert.match(user, /"lorebookSelection":\{"included":4,"total":4/); assert.doesNotMatch(user, /"ref":"l0"/); assert.doesNotMatch(user, /folder:/);
});

test('a long cumulative stream is assembled in linear time and still enforces the 4MiB limit', async () => {
  const text = 'x'.repeat(200000), chunks = 4000, stream = new ReadableStream({ start(controller) { for (let i = 1; i <= chunks; i++) controller.enqueue({ '0': text.slice(0, Math.round(text.length * i / chunks)) }); controller.close(); } });
  const started = Date.now();
  const result = await callModel({ runLLMModel: async () => ({ type: 'streaming', result: stream }) }, [], 'submodel', 30, {});
  assert.equal(result, text); assert.ok(Date.now() - started < 3000, 'cumulative chunks must not re-encode the whole text each time');
  const appended = new ReadableStream({ start(controller) { for (let i = 0; i < 3; i++) controller.enqueue(new TextEncoder().encode('한글' + i)); controller.close(); } });
  assert.equal(await callModel({ runLLMModel: async () => ({ type: 'streaming', result: appended }) }, [], 'submodel', 30, {}), '한글0한글1한글2');
  const big = new ReadableStream({ start(controller) { controller.enqueue({ '0': 'y'.repeat(4 * 1024 * 1024 + 1) }); controller.close(); } });
  await assert.rejects(callModel({ runLLMModel: async () => ({ type: 'streaming', result: big }) }, [], 'submodel', 30, {}), /4MiB/);
});

test('the user template keeps stable material first and the request last, and an old saved template still works', async () => {
  const { USER_TEMPLATE, LEGACY_USER_TEMPLATE } = await import('../src/core.js');
  const s = newSession(); s.draft.desc = '설명'; s.thread.push({ role: 'user', content: '이전 질문' }, { role: 'assistant', content: '이전 답' });
  s.candidates.push({ id: 'cand', packet: { task: 'description', data: { text: '제안 본문' } }, before: clone(s.draft) });
  const user = composeMessages(s, 'description', '이번 요청', defaultPrompt('description'))[1].content;
  const at = (label) => user.indexOf(label);
  assert.ok(at('[현재안]') < at('[참고자료]') && at('[참고자료]') < at('[출력 형식]') && at('[출력 형식]') < at('[설계 대화 기록]') && at('[설계 대화 기록]') < at('[미적용 제안]') && at('[미적용 제안]') < at('[사용자 요청사항]'));
  assert.ok(user.trimEnd().endsWith('이번 요청'), 'the request is the last thing in the message');
  // The reference no longer repeats the conversation or proposals; they live in their own slots after the stable prefix.
  const reference = user.slice(at('[참고자료]'), at('[출력 형식]'));
  assert.doesNotMatch(reference, /이전 답/); assert.doesNotMatch(reference, /제안 본문/); assert.match(reference, /lorebookSelection/);
  assert.match(user.slice(at('[설계 대화 기록]'), at('[미적용 제안]')), /이전 답/); assert.match(user.slice(at('[미적용 제안]'), at('[사용자 요청사항]')), /제안 본문/);
  // Two requests on the same draft share everything up to the conversation; only the tail differs.
  const again = composeMessages(s, 'description', '다른 요청', defaultPrompt('description'))[1].content;
  assert.equal(again.slice(0, again.indexOf('[설계 대화 기록]')), user.slice(0, at('[설계 대화 기록]')));
  // A custom template in the old order still receives the conversation and proposals inside the reference.
  const legacy = composeMessages(s, 'description', '이번 요청', { ...defaultPrompt('description'), user: LEGACY_USER_TEMPLATE })[1].content;
  assert.match(legacy, /이전 답/); assert.match(legacy, /제안 본문/); assert.match(legacy, /pendingProposalNote/); assert.doesNotMatch(legacy, /\[설계 대화 기록\]/);
  assert.notEqual(USER_TEMPLATE, LEGACY_USER_TEMPLATE);
});

test('parseVariables handles = in values, empty values and CRLF; LLM cannot emit folder mode; CHARX preserves enabled:false and replaceGlobalNote', async () => {
  const { parseVariables } = await import('../src/core.js');
  assert.deepEqual({ ...parseVariables('url=https://a.test?x=1\r\nempty=\r\nok=2') }, { url: 'https://a.test?x=1', empty: '', ok: '2' });
  const c = blankCharacter(); c.defaultVariables = 'empty=\r\nkeep=1';
  const removed = applyPacket(c, { task: 'lua', data: { scripts: [], removeScripts: [], variables: { keep: '2' }, removeVariables: ['empty'] } });
  assert.equal(removed.defaultVariables, 'keep=2');
  assert.throws(() => parseResponse(JSON.stringify({ schemaVersion: 2, task: 'lorebook', data: { upsert: [{ ref: null, entry: { key: 'k', content: 'v', mode: 'folder' } }], remove: [] } }), 'lorebook', c), /로어북 모드/);
  // CHARX roundtrip preserves enabled:false and replaceGlobalNote (also kept by editable()).
  c.replaceGlobalNote = '글로벌 노트';
  c.globalLore = [{ ...lore('active') }, { ...lore('hidden'), enabled: false }];
  assert.equal(editable(c).replaceGlobalNote, '글로벌 노트');
  const card = characterToCard(c);
  assert.equal(card.data.character_book.entries[0].enabled, true);
  assert.equal(card.data.character_book.entries[1].enabled, false);
  const round = cardToCharacter(card);
  assert.equal(round.globalLore[0].enabled, undefined);
  assert.equal(round.globalLore[1].enabled, false);
  assert.equal(round.replaceGlobalNote, '글로벌 노트');
});

test('cancelling an in-flight streaming callModel does not leak an unhandled rejection', async () => {
  const unhandled = [];
  const onReject = (err) => unhandled.push(err);
  process.on('unhandledRejection', onReject);
  try {
    let pullResolve;
    const stream = new ReadableStream({ pull() { return new Promise((resolve) => { pullResolve = resolve; }); } });
    const job = {};
    const pending = callModel({ runLLMModel: async () => ({ type: 'streaming', result: stream }) }, [], 'submodel', 10, job);
    await new Promise((r) => setTimeout(r, 15));
    job.stop();
    await assert.rejects(pending, /중단/);
    pullResolve?.();
    await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(unhandled, []);
  } finally { process.off('unhandledRejection', onReject); }
});

test('legacy v1.2.x snapshot migration for OPTIONAL_FIELDS avoids false dirty state and phantom conflicts', async () => {
  const { OPTIONAL_FIELDS } = await import('../src/core.js');
  const char = blankCharacter();
  char.chaId = 'c1';
  char.translatorNote = 'from-source';
  delete char.additionalText;
  const s = sessionFromCharacter(char);
  for (const key of OPTIONAL_FIELDS) delete s.base[key];
  s.draft.additionalText = ''; // matches blankCharacter() default while absent from source/base
  const restored = restoreSnapshot(snapshot(s));
  assert.equal(restored.base.translatorNote, 'from-source');
  assert.equal(Object.hasOwn(restored.draft, 'additionalText'), false);
  const fresh = clone(char);
  fresh.additionalText = '';
  const merged = mergeCharacter(restored.base, restored.draft, fresh);
  assert.deepEqual(merged.conflicts, []);
});

test('mergeCharacter preserves luaFirstTriggers ordering when host adds a concurrent trigger', () => {
  const luaTrigger = { id: 'lua-1', comment: 'Lua', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: 'v1' }] };
  const v2Trigger = { id: 'v2-1', comment: 'V2', type: 'input', conditions: [], effect: [{ type: 'setvar', var: 'a', value: '1' }] };
  const baseChar = blankCharacter();
  baseChar.triggerscript = [luaTrigger];
  const draftChar = clone(baseChar);
  draftChar.triggerscript[0].effect[0].code = 'v2';
  const freshChar = clone(baseChar);
  freshChar.triggerscript = [v2Trigger, clone(luaTrigger)];
  const result = mergeCharacter(editable(baseChar), draftChar, freshChar);
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.merged.triggerscript[0].effect[0].type, 'triggerlua');
  assert.equal(result.merged.triggerscript[0].effect[0].code, 'v2');
  assert.equal(result.merged.triggerscript.length, 2);
});

test('regex task supports optional backgroundHTML across parseResponse, proposalDiff, applyPacket and salvageResponse', async () => {
  const { proposalDiff, salvageResponse } = await import('../src/core.js');
  const draft = blankCharacter();
  draft.backgroundHTML = '<style>.old{}</style>';
  const raw = JSON.stringify({
    schemaVersion: 2,
    task: 'regex',
    data: {
      upsert: [{ ref: null, rule: { comment: 'R1', in: 'foo', out: 'bar', type: 'editdisplay', flag: 'g', ableFlag: true } }],
      remove: [],
      backgroundHTML: '<style>.hp{}</style>',
    },
  });
  const packet = parseResponse(raw, 'regex', draft);
  const diff = proposalDiff(draft, packet);
  assert.ok(diff.some((row) => row.label === '백그라운드 임베딩'));
  const applied = applyPacket(draft, packet);
  assert.equal(applied.backgroundHTML, '<style>.hp{}</style>');
  assert.equal(applied.customscript.length, 1);

  const salvaged = salvageResponse({
    schemaVersion: 2,
    task: 'regex',
    data: {
      upsert: [{ ref: null, rule: { comment: 'R2', in: 'a', out: 'b', type: 'editdisplay', flag: 'g', ableFlag: true } }],
      remove: [],
      backgroundHTML: { block: 'bg' },
    },
  }, new Map());
  assert.ok(salvaged.missing.some((m) => m.label === '백그라운드 임베딩'));
  assert.equal(Object.hasOwn(salvaged.response.data, 'backgroundHTML'), false);
  assert.equal(salvaged.response.data.upsert.length, 1);
});

test('INTEROP_DRAFT_FIELDS excludes private translatorNote and keeps public optional fields', async () => {
  const { INTEROP_DRAFT_FIELDS } = await import('../src/core.js');
  assert.equal(INTEROP_DRAFT_FIELDS.includes('translatorNote'), false);
  assert.equal(INTEROP_DRAFT_FIELDS.includes('brief'), false);
  assert.equal(INTEROP_DRAFT_FIELDS.includes('chats'), false);
  assert.ok(INTEROP_DRAFT_FIELDS.includes('nickname'));
  assert.ok(INTEROP_DRAFT_FIELDS.includes('backgroundHTML'));
  assert.ok(INTEROP_DRAFT_FIELDS.includes('depth_prompt'));
});

test('callModel accepts otherAx mode and resets idle timeout on stream progress', async (t) => {
  let seenMode = null;
  const plain = await callModel({ runLLMModel: async (opts) => { seenMode = opts.mode; return { type: 'success', result: 'ok' }; } }, [], 'otherAx', 10, {});
  assert.equal(seenMode, 'otherAx');
  assert.equal(plain, 'ok');

  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
    let ctrl;
    const progressStream = new ReadableStream({ start(c) { ctrl = c; } });
    const progressJob = {};
    const pendingProgress = callModel({ runLLMModel: async () => ({ type: 'streaming', result: progressStream }) }, [], 'otherAx', 10, progressJob);
    await flush();
    t.mock.timers.tick(6000);
    ctrl.enqueue({ 0: 'part1' });
    await flush();
    t.mock.timers.tick(6000); // 12s elapsed > 10s idle limit, but stream made progress at 6s
    ctrl.enqueue({ 0: 'part1-part2' });
    ctrl.close();
    assert.equal(await pendingProgress, 'part1-part2');
    assert.equal(Boolean(progressJob.timedOut), false);

    const stalledStream = new ReadableStream({ start() {} });
    const stalledJob = {};
    const pendingStalled = callModel({ runLLMModel: async () => ({ type: 'streaming', result: stalledStream }) }, [], 'otherAx', 10, stalledJob);
    await flush();
    t.mock.timers.tick(10500);
    await assert.rejects(pendingStalled, /시간이 초과/);
    assert.equal(stalledJob.timedOut, true);
    assert.equal(stalledJob.userCancelled, false);
  } finally {
    t.mock.timers.reset();
  }
});

test('Astra M3: reconcileLoreSelection preserves excluded ID-less entries across external host edits', () => {
  const s = newSession();
  s.draft.globalLore = [{ comment: '비밀설정', key: 'secret', content: '원본' }];
  s.loreIncluded = [false];
  assert.deepEqual(reconcileLoreSelection(s, [{ comment: '비밀설정', key: 'secret', content: '호스트에서 수정됨' }]), [false]);
  assert.deepEqual(reconcileLoreSelection(s, [{ comment: '이름도변경', key: 'renamed', content: '호스트에서 수정됨' }]), [false]);
  // Adding a new entry while editing the excluded ID-less entry still preserves the exclusion.
  assert.deepEqual(reconcileLoreSelection(s, [
    { comment: '비밀설정', key: 'secret', content: '수정됨' },
    { comment: '새항목', key: 'new', content: '추가' },
  ]), [false, true]);
  // Moving an excluded ID-less entry into a newly created folder keeps the exclusion on the entry, never the folder.
  const folder = { mode: 'folder', key: '\uf000folder:f1', comment: '폴더', content: '' };
  assert.deepEqual(reconcileLoreSelection(s, [
    folder,
    { comment: '비밀설정', key: 'secret', content: '원본', folder: folder.key },
  ]), [true, false]);
  // Even without comment/key, non-folder body matching still prevents entry->folder stealing.
  const bodyOnly = newSession();
  bodyOnly.draft.globalLore = [{ comment: '', key: '', content: 'ONLY_BODY' }];
  bodyOnly.loreIncluded = [false];
  assert.deepEqual(reconcileLoreSelection(bodyOnly, [
    folder,
    { comment: '', key: '', content: 'ONLY_BODY', folder: folder.key },
  ]), [true, false]);
});

test('additionalData syncs post-conflict on saveExisting and hydrates on sessionFromCharacter (Astra B1)', async () => {
  const char = blankCharacter();
  char.chaId = 'meta-1';
  char.creator = '';
  char.characterVersion = '1.0';
  char.tags = [];
  char.additionalData = { creator: 'Alice', character_version: '2.0', tag: ['RPG'], keepOther: 42 };
  const s = sessionFromCharacter(char);
  assert.equal(s.draft.creator, 'Alice');
  assert.equal(s.draft.characterVersion, '2.0');
  assert.deepEqual(s.draft.tags, ['RPG']);

  let host = clone(char);
  s.draft.creator = 'Bob';
  s.draft.tags = ['SciFi'];
  host.additionalData.creator = 'Eve'; // concurrent host edit
  const api = {
    getDatabase: async () => ({ characters: [host] }),
    getCharacterFromIndex: async () => clone(host),
    setCharacterToIndex: async (_, next) => { host = clone(next); },
  };
  const review = await saveExisting(api, s);
  assert.deepEqual(review.conflicts, ['creator']);
  const resolved = await saveExisting(api, s, { current: review.current, choices: { creator: 'draft' } });
  assert.equal(resolved.saved.creator, 'Bob');
  assert.equal(resolved.saved.additionalData.creator, 'Bob');
  assert.equal(resolved.saved.additionalData.character_version, '2.0');
  assert.deepEqual(resolved.saved.additionalData.tag, ['SciFi']);
  assert.equal(resolved.saved.additionalData.keepOther, 42);
});

test('secondary description/greeting packets, caseSensitive lore, and asset/emotion renames work end-to-end', async () => {
  const { renameAdditionalAsset, renameEmotionImage, removeEmotionImages, proposalDiff, compactLorePacket } = await import('../src/core.js');
  const { exportCharx, importCharx, unpack } = await import('../src/charx.js');

  // Secondary description fields (including intentional empty string, excluding translatorNote from contextOf)
  const s = newSession();
  s.draft.desc = 'KEEP_DESC';
  s.draft.personality = 'old-p';
  s.draft.translatorNote = 'PRIVATE_TRANS';
  const descMsgs = composeMessages(s, 'description', '성격 수정', defaultPrompt('description'));
  const descText = descMsgs.map((m) => m.content).join('\n');
  assert.match(descText, /old-p/);
  assert.doesNotMatch(descText, /PRIVATE_TRANS/);
  const descPacket = parseResponse(JSON.stringify({
    schemaVersion: 2, task: 'description',
    data: { personality: '', scenario: '새 시나리오', depth_prompt: { depth: 4, prompt: '깊이', role: 'user' } },
  }), 'description', s.draft);
  const descApplied = applyPacket(s.draft, descPacket);
  assert.equal(descApplied.desc, 'KEEP_DESC');
  assert.equal(descApplied.personality, '');
  assert.equal(descApplied.scenario, '새 시나리오');
  assert.deepEqual(descApplied.depth_prompt, { depth: 4, prompt: '깊이', role: 'user' });
  assert.ok(proposalDiff(s.draft, descPacket).length >= 3);

  // Greeting alternateGreetings upsert & remove (ref resolved before removal)
  s.draft.firstMessage = 'KEEP_FIRST';
  s.draft.alternateGreetings = ['첫째', '둘째'];
  const greetPacket = parseResponse(JSON.stringify({
    schemaVersion: 2, task: 'greeting',
    data: { alternateGreetings: { upsert: [{ ref: 'g1', text: '둘째수정' }, { ref: null, text: '셋째' }], remove: ['g0'] } },
  }), 'greeting', s.draft);
  const greetApplied = applyPacket(s.draft, greetPacket);
  assert.equal(greetApplied.firstMessage, 'KEEP_FIRST');
  assert.deepEqual(greetApplied.alternateGreetings, ['둘째수정', '셋째']);

  // Lorebook caseSensitive translates cleanly to/from extentions.risu_case_sensitive
  s.draft.globalLore = [{ comment: 'L', key: 'Key', content: 'C', extentions: { custom: 1, risu_case_sensitive: true } }];
  const lorePacket = parseResponse(JSON.stringify({
    schemaVersion: 2, task: 'lorebook',
    data: { upsert: [{ ref: 'l0', entry: { caseSensitive: false } }], remove: [] },
  }), 'lorebook', s.draft);
  assert.equal(compactLorePacket(lorePacket, s.draft).data.upsert.length, 1);
  const loreApplied = applyPacket(s.draft, lorePacket);
  assert.equal(loreApplied.globalLore[0].extentions.risu_case_sensitive, false);
  assert.equal(loreApplied.globalLore[0].extentions.custom, 1);

  // Asset rename & emotion rename/remove avoid duplicate ghost ccAssets entries on CHARX round-trip
  const a = blankCharacter();
  a.additionalAssets = [['logo', 'local/logo.png', 'png']];
  a.emotionImages = [['smile', 'local/smile.png']];
  const api = { readImage: async () => Uint8Array.of(1, 2, 3), saveAsset: async () => 'saved/' + Math.random() };
  const imp = await importCharx(api, await exportCharx(api, a));
  let renamed = renameAdditionalAsset(imp.character, 0, 'badge');
  renamed = renameEmotionImage(renamed, 0, 'happy');
  const notices = [];
  const re = unpack(await exportCharx({ readImage: async () => Uint8Array.of(1, 2, 3) }, renamed, imp.cardMeta, notices));
  assert.deepEqual(re.card.data.assets.map((x) => x.name).sort(), ['badge', 'happy']);
  assert.equal(notices.length, 0);
  const removedEmo = removeEmotionImages(renamed, renamed.emotionImages);
  assert.equal(removedEmo.emotionImages.length, 0);
  assert.equal(removedEmo.ccAssets.some((x) => x.type === 'emotion'), false);
});

test('Astra N3: legacy v1.2.x restoreSnapshot normalizes candidate.before so pending proposals stay compatible', async () => {
  const { OPTIONAL_FIELDS, isCandidateCompatible } = await import('../src/core.js');
  const char = blankCharacter();
  char.chaId = 'c1';
  delete char.additionalText;
  delete char.bias;
  const s = sessionFromCharacter(char);
  for (const key of OPTIONAL_FIELDS) delete s.base[key];
  const beforeDraft = { ...clone(s.draft), additionalText: '', bias: [] };
  s.draft.additionalText = '';
  s.draft.bias = [];
  s.candidates = [{
    id: 'cand-legacy',
    sessionId: s.sessionId,
    targetId: s.targetId,
    revision: s.revision,
    promptRevision: s.promptRevision,
    before: beforeDraft,
    packet: { schemaVersion: 2, task: 'description', data: { text: 'updated' } },
  }];
  const restored = restoreSnapshot(snapshot(s));
  assert.equal(Object.hasOwn(restored.draft, 'additionalText'), false);
  assert.equal(Object.hasOwn(restored.candidates[0].before, 'additionalText'), false);
  assert.equal(isCandidateCompatible(restored.candidates[0], restored), true);
});

test('Astra N6: regex task with referenceSummary keeps backgroundHTML body in CURRENT_DRAFT', () => {
  const s = newSession();
  s.draft.backgroundHTML = '<style>.bg-keep-marker{color:red}</style>';
  s.draft.desc = 'DESC_OMIT_MARKER';
  const msgs = composeMessages(s, 'regex', '배경 수정', defaultPrompt('regex'), { referenceSummary: true });
  const joined = msgs.map((m) => m.content).join('\n');
  assert.match(joined, /bg-keep-marker/);
  assert.doesNotMatch(joined, /DESC_OMIT_MARKER/);
  assert.equal(joined.split('bg-keep-marker').length - 1, 1);
});

test('Astra Phase 2 audit core fixes: native additionalData conflict/staleness/clearing (B3/M1), depth_prompt full diff (M9), greeting salvage (N2), LLM caseSensitive contract (N1)', async () => {
  const { proposalDiff } = await import('../src/core.js');

  // B3: native-only additionalData edit while top-level creator is already populated.
  const baseChar = { ...blankCharacter(), chaId: 'ad-1', creator: 'Alice', characterVersion: '2.0', tags: ['old'], additionalData: { creator: 'Alice', character_version: '2.0', tag: ['old'], keep: 7 } };
  let host = clone(baseChar);
  const api = {
    getDatabase: async () => ({ characters: [host] }),
    getCharacterFromIndex: async () => clone(host),
    setCharacterToIndex: async (_, next) => { host = clone(next); },
  };
  const sUnrelated = sessionFromCharacter(host);
  sUnrelated.draft.desc = 'changed';
  host.additionalData.creator = 'Eve';
  const unres = await saveExisting(api, sUnrelated);
  assert.equal(unres.conflicts.length, 0);
  assert.equal(host.additionalData.creator, 'Eve', 'unrelated save must not clobber native edit');

  // Conflict shows effective native value and rejects second native edit during review.
  host = clone(baseChar);
  const sConf = sessionFromCharacter(host);
  sConf.draft.creator = 'Bob';
  host.additionalData.creator = 'Eve';
  const c1 = await saveExisting(api, sConf);
  assert.deepEqual(c1.conflicts, ['creator']);
  assert.equal(c1.current.creator, 'Eve');
  host.additionalData.creator = 'Zed';
  await assert.rejects(() => saveExisting(api, sConf, { current: c1.current, choices: { creator: 'draft' } }), /다시 바뀌었습니다/);

  // Pre-write native edit between fresh and last read is rejected.
  host = clone(baseChar);
  const sRace = sessionFromCharacter(host);
  sRace.draft.creator = 'Bob';
  let reads = 0;
  const raceApi = {
    getDatabase: async () => ({ characters: [host] }),
    getCharacterFromIndex: async () => {
      if (++reads === 2) host.additionalData.creator = 'Late';
      return clone(host);
    },
    setCharacterToIndex: async (_, next) => { host = clone(next); },
  };
  await assert.rejects(() => saveExisting(raceApi, sRace), /저장 직전/);

  // M1: explicit clearing writes empty/default values into additionalData and stays cleared on reopen.
  host = clone(baseChar);
  const sClear = sessionFromCharacter(host);
  sClear.draft.creator = '';
  sClear.draft.characterVersion = '1.0';
  sClear.draft.tags = [];
  await saveExisting(api, sClear);
  assert.equal(host.additionalData.creator, '');
  assert.equal(host.additionalData.character_version, '1.0');
  assert.deepEqual(host.additionalData.tag, []);
  assert.equal(host.additionalData.keep, 7);
  const reopened = sessionFromCharacter(host);
  assert.equal(reopened.draft.creator, '');
  assert.equal(reopened.draft.characterVersion, '1.0');
  assert.deepEqual(reopened.draft.tags, []);

  // M9: depth_prompt diff shows depth, role, and prompt edits independently.
  const dpDraft = blankCharacter();
  dpDraft.depth_prompt = { depth: 5, role: 'user', prompt: 'night' };
  const dpPkt = parseResponse(JSON.stringify({
    schemaVersion: 2, task: 'description',
    data: { depth_prompt: { depth: 2, role: 'system', prompt: { edits: [{ before: 'night', after: 'day' }] } } },
  }), 'description', dpDraft);
  const dpLabels = proposalDiff(dpDraft, dpPkt).map((r) => r.label);
  assert.ok(dpLabels.some((l) => /depth/.test(l)));
  assert.ok(dpLabels.some((l) => /role/.test(l)));
  assert.ok(dpLabels.some((l) => /prompt/.test(l)));

  // N2: greeting salvage handles missing main block + alternateGreetings.remove without upsert.
  const gDraft = blankCharacter();
  gDraft.alternateGreetings = ['keep-me', 'drop-me'];
  const gRaw = JSON.stringify({ schemaVersion: 2, task: 'greeting', data: { text: { block: 'missing' }, alternateGreetings: { remove: ['g1'] } } });
  const gSalv = parseResponse(gRaw, 'greeting', gDraft, false, { salvage: true });
  assert.deepEqual(gSalv.data.alternateGreetings, { upsert: [], remove: ['g1'] });
  assert.deepEqual(applyPacket(gDraft, gSalv).alternateGreetings, ['keep-me']);

  // N1: LLM context/prompts expose caseSensitive (not raw extentions.risu_case_sensitive) & workshop lists secondary fields.
  const lDraft = newSession();
  lDraft.draft.globalLore = [{ key: 'a', content: 'body', extentions: { risu_case_sensitive: true } }];
  const lorePrompt = composeMessages(lDraft, 'lorebook', 'ok', defaultPrompt('lorebook')).map((m) => m.content).join('\n');
  assert.match(lorePrompt, /caseSensitive/);
  assert.doesNotMatch(lorePrompt, /risu_case_sensitive/);
  const wsPrompt = composeMessages(lDraft, 'workshop', 'ok', defaultPrompt('workshop')).map((m) => m.content).join('\n');
  assert.match(wsPrompt, /caseSensitive/);
  assert.match(wsPrompt, /depth_prompt/);
  assert.match(wsPrompt, /alternateGreetings\(\{upsert:\[\{ref:"g0"\|null,text\}\],remove:\["g0"\]\}\)/);
  assert.match(wsPrompt, /backgroundHTML/);
});

test('v1.3.1 structural equal() matches stable(a) === stable(b) across edge cases and scales cleanly', async () => {
  const { equal, stable } = await import('../src/core.js');
  const cases = [
    [NaN, NaN],
    [NaN, null],
    [-0, 0],
    [undefined, undefined],
    [undefined, null],
    [{ a: undefined }, {}],
    [{ a: 1, b: 2 }, { b: 2, a: 1 }],
    [{ a: [1, { x: true, y: 'z' }] }, { a: [1, { y: 'z', x: true }] }],
    [{ a: [1, 2] }, { a: [2, 1] }],
    [{ a: 1 }, { a: 1, b: 2 }],
    ['abc', 'abd'],
    [true, false],
    [[], {}],
    [null, {}],
    [{ a: NaN }, { a: null }],
    [{ a: -0 }, { a: 0 }],
  ];
  for (const [a, b] of cases) {
    assert.equal(equal(a, b), stable(a) === stable(b), `mismatch for ${String(a)} vs ${String(b)}`);
  }
  const d1 = blankCharacter();
  d1.globalLore = Array.from({ length: 120 }, (_, i) => ({ comment: `항목 ${i}`, key: `k${i}`, content: '본문 '.repeat(40), insertorder: i }));
  const d2 = clone(d1);
  assert.equal(equal(d1, d2), true);
  d2.globalLore[119].content += '!';
  assert.equal(equal(d1, d2), false);
});
