import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { Workshop } from '../src/ui.js';
import { PREFIX, newSession, snapshot, restoreSnapshot, editable } from '../src/core.js';
import { applyImportedPreset, importPresetFile, savePresetWorkspace, selectModules } from '../src/preset-ui.js';
import { samplePreset, encodePreset } from './preset-fixture.mjs';
import { installedModules, modulePreset } from './modules-fixture.mjs';
import { selectInstalledModules } from '../src/modules.js';

const wait = () => new Promise(resolve => setTimeout(resolve, 12));
async function make(initial = {}, response = { schemaVersion: 1, task: 'workshop', data: { reply: '세계관부터 함께 정해보죠.', changes: [] } }, systemDark = false) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'https://local.test/' });
  const media = new dom.window.EventTarget(); media.matches = systemDark;
  dom.window.matchMedia = query => query.includes('prefers-color-scheme') ? media : { matches: false };
  const store = new Map(Object.entries(initial)), calls = [], regs = {};
  const api = { pluginStorage: { getItem: async k => store.get(k) ?? null, setItem: async (k, v) => store.set(k, v), removeItem: async k => store.delete(k) }, registerSetting: async (name, callback) => regs.open = callback, registerButton: async () => ({}), onUnload: async fn => regs.unload = fn, showContainer: async () => {}, hideContainer: async () => {}, runLLMModel: async options => { calls.push(options); return { type: 'success', result: JSON.stringify(response) }; } };
  const app = new Workshop(api, dom.window.document); await app.init(); app.confirmRetry = async () => true; return { app, dom, store, calls, regs, setSystemDark: dark => { media.matches = dark; media.dispatchEvent(new dom.window.Event('change')); }, close: () => { app.destroy(); dom.window.close(); } };
}
const button = (dom, text) => [...dom.window.document.querySelectorAll('button')].find(e => e.textContent === text);

test('character picker renders real buttons, filters search and loads the selected latest character by ID', async () => {
  const x=await make();
  try {
    const chars=['리아','Cattleya','리온'].map((name,i)=>({...newSession().draft,chaId:'char-'+i,name}));
    chars.push({type:'group',name:'그룹',chaId:'group'});
    x.app.api.getDatabase=async()=>({characters:chars});
    const pending=x.app.loadCharacters();await wait();
    const dialog=x.dom.window.document.querySelector('[role=dialog]');
    assert.doesNotMatch(dialog.textContent,/\[object HTML/);
    for(const name of ['리아','Cattleya','리온'])assert.ok(button(x.dom,name));
    assert.equal(button(x.dom,'그룹'),undefined);
    const search=dialog.querySelector('input');
    const query=text=>{search.value=text;search.dispatchEvent(new x.dom.window.Event('input'));};
    query('없는 캐릭터');assert.equal(button(x.dom,'리아'),undefined);assert.equal(button(x.dom,'Cattleya'),undefined);
    query('cAtTl');assert.ok(button(x.dom,'Cattleya'));assert.equal(button(x.dom,'리온'),undefined);
    query('');assert.ok(button(x.dom,'리온'));
    chars[2].desc='선택 직전 최신 설명';button(x.dom,'리온').click();await pending;
    assert.equal(x.app.s.targetId,'char-2');assert.equal(x.app.s.draft.desc,'선택 직전 최신 설명');
  } finally {x.close();}
});
test('alternate greeting arrays render editable controls and redraw after addition and deletion', async () => {
  const x=await make();
  try {
    x.app.s.tab='greeting';x.app.s.draft.alternateGreetings=['첫 상황','둘째 상황'];x.app.render();
    assert.doesNotMatch(x.app.editor.textContent,/\[object HTML/);
    const get=n=>x.dom.window.document.querySelector(`[aria-label="대체 인사말 ${n}"]`);
    assert.equal(get(1).value,'첫 상황');assert.equal(get(2).value,'둘째 상황');
    get(1).value='수정 상황';get(1).dispatchEvent(new x.dom.window.Event('input'));
    assert.equal(x.app.s.draft.alternateGreetings[0],'수정 상황');
    button(x.dom,'대체 인사말 추가').click();await wait();assert.ok(get(3));
    button(x.dom,'삭제').click();await wait();assert.equal(get(1).value,'둘째 상황');assert.equal(get(3),null);
  } finally {x.close();}
});

test('bot icon menu registers, replaces, confirms removal and keeps additional assets', async () => {
  const x=await make();
  try {
    x.app.s.tab='assets';x.app.s.draft.additionalAssets=[['keep','shared','png']];x.app.render();
    assert.ok(button(x.dom,'봇 아이콘 등록'));assert.equal(button(x.dom,'봇 아이콘 해제').disabled,true);
    x.app.file=async()=>({size:3,type:'image/png',arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer});
    let saves=0;x.app.api.saveAsset=async()=>`assets/icon-${++saves}`;
    await x.app.editIcon();assert.equal(x.app.s.draft.image,'assets/icon-1');assert.ok(button(x.dom,'봇 아이콘 교체'));
    await x.app.editIcon();assert.equal(x.app.s.draft.image,'assets/icon-2');
    await x.app.saveSlot('manual');assert.equal(restoreSnapshot(x.app.slots.manual).draft.image,'assets/icon-2');
    x.app.confirm=async()=>false;await x.app.editIcon(true);assert.equal(x.app.s.draft.image,'assets/icon-2');
    x.app.confirm=async()=>true;await x.app.editIcon(true);assert.equal(x.app.s.draft.image,'');
    assert.equal(x.app.s.draft.additionalAssets[0][0],'keep');assert.equal(x.app.s.revision,3);
  } finally { x.close(); }
});
test('cancelled, invalid, failed and stale icon registrations leave the prior icon intact', async () => {
  const x=await make();
  try {
    x.app.s.draft.image='original';x.app.file=async()=>null;await x.app.editIcon();assert.equal(x.app.s.revision,0);
    x.app.file=async()=>({size:21*1024*1024,type:'image/png'});await assert.rejects(x.app.editIcon(),/20MiB/);
    x.app.file=async()=>({size:3,type:'text/plain'});await assert.rejects(x.app.editIcon(),/이미지 파일/);
    x.app.file=async()=>({size:3,type:'image/png',arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer});
    x.app.api.saveAsset=async()=>{throw Error('storage failed');};await assert.rejects(x.app.editIcon(),/storage failed/);
    x.app.api.saveAsset=async()=>{x.app.touch();return 'new';};await assert.rejects(x.app.editIcon(),/원고가 변경/);
    assert.equal(x.app.s.draft.image,'original');
  } finally { x.close(); }
});

test('request locks manuscript controls, cancellation unlocks them and discards late responses', async () => {
  const x=await make();
  try {
    let resolve; x.app.api.runLLMModel=()=>new Promise(r=>{resolve=r;});
    x.app.s.requests.workshop='request'; const pending=x.app.sendRequest(); await wait();
    assert.equal(x.app.root.getAttribute('aria-busy'),'true');
    assert.ok([...x.app.root.querySelectorAll('input,textarea,select,button')].every(el=>el.disabled || el.dataset.action==='cancel-request'));
    button(x.dom,'요청 취소').click(); await pending;
    assert.equal(x.app.root.getAttribute('aria-busy'),'false');assert.equal(x.app.requestInput.disabled,false);
    resolve({type:'success',result:JSON.stringify({schemaVersion:2,task:'workshop',data:{reply:'late',changes:[]}})});await wait();
    assert.ok(!x.app.s.thread.some(m=>m.content==='late'));assert.equal(x.app.s.candidates.length,0);
  } finally { x.close(); }
});
test('prose dialog supports candidate selection, manual ranges and editable replacement before explicit apply', async () => {
  const x=await make();
  try {
    x.app.task='description';x.app.s.requests.description='change';x.app.s.draft.desc='same same';
    x.app.api.runLLMModel=async()=>({type:'success',result:JSON.stringify({schemaVersion:2,task:'description',data:{text:{edits:[{before:'same',after:'new'}]}}})});
    const pending=x.app.sendRequest();await wait();
    button(x.dom,'정확히 일치 · 1행 · 이 구간 선택').click();await wait();
    button(x.dom,'선택 구간으로 수정안 준비').click();await pending;
    assert.equal(x.app.s.draft.desc,'same same');assert.equal(x.app.s.candidates.length,1);
    await x.app.applyCandidate(x.app.s.candidates[0]);assert.equal(x.app.s.draft.desc,'new same');
    const manual=x.app.chooseTextRange({source:'abcdef',edit:{before:'missing',after:'x'},label:'text',candidates:[]});
    const source=x.dom.window.document.querySelector('[aria-label="실제 원문에서 교체 구간 선택"]');
    source.setSelectionRange(1,4);button(x.dom,'선택한 원문 구간 사용').click();await wait();
    const replacement=x.dom.window.document.querySelector('[aria-label="교체할 내용"]');replacement.value='manual';replacement.dispatchEvent(new x.dom.window.Event('input'));
    button(x.dom,'선택 구간으로 수정안 준비').click();
    assert.deepEqual(await manual,{start:1,end:4,after:'manual'});
  } finally { x.close(); }
});

test('asset selection supports cancel, multiple deletion, select all, clear and delete all', async () => {
  const x = await make();
  try {
    x.app.s.draft.additionalAssets = ['one', 'two', 'three'].map(name => [name, name, 'png']);
    x.app.s.tab = 'assets'; x.app.render();
    const boxes = () => [...x.dom.window.document.querySelectorAll('[data-asset-row] input[type=checkbox]')];
    assert.equal(button(x.dom, '선택 삭제').disabled, true);
    boxes()[0].click(); boxes()[2].click(); assert.equal(x.app.s.revision, 0);
    button(x.dom, '선택 삭제').click(); await wait(); button(x.dom, '취소').click(); await wait();
    assert.equal(x.app.s.draft.additionalAssets.length, 3);
    button(x.dom, '선택 삭제').click(); await wait(); button(x.dom, '확인').click(); await wait();
    assert.deepEqual(x.app.s.draft.additionalAssets.map(a => a[0]), ['two']); assert.equal(x.app.s.revision, 1);
    assert.equal(button(x.dom, '선택 삭제').disabled, true);
    button(x.dom, '전체 선택').click(); await wait(); assert.equal(boxes()[0].checked, true);
    button(x.dom, '선택 해제').click(); await wait(); assert.equal(boxes()[0].checked, false);
    button(x.dom, '전체 삭제').click(); await wait(); button(x.dom, '확인').click(); await wait();
    assert.equal(x.app.s.draft.additionalAssets.length, 0); assert.equal(x.app.s.revision, 2);
    assert.equal(button(x.dom, '전체 삭제').disabled, true); assert.equal(boxes().length, 0);
  } finally { x.close(); }
});
test('asset deletion refuses a changed draft or session while confirmation is pending', async () => {
  const x = await make();
  try {
    for (const change of ['revision', 'session']) {
      x.app.s.draft.additionalAssets = [['one', 'path', 'png']];
      let approve; x.app.confirm = () => new Promise(resolve => { approve = resolve; });
      const pending = x.app.deleteAssets([...x.app.s.draft.additionalAssets]);
      if (change === 'revision') x.app.touch(); else x.app.s = { ...x.app.s };
      approve(true); await assert.rejects(pending, /원고가 변경/);
      assert.equal(x.app.s.draft.additionalAssets.length, 1);
    }
    x.app.s.tab = 'assets'; x.app.render();
    x.dom.window.document.querySelector('[data-asset-row] input[type=checkbox]').click();
    x.app.s = { ...newSession(), preset: x.app.s.preset }; x.app.s.tab = 'assets'; x.app.s.draft.additionalAssets = [['new', 'new', 'png']]; x.app.render();
    assert.equal(x.dom.window.document.querySelector('[data-asset-row] input[type=checkbox]').checked, false);
  } finally { x.close(); }
});

test('direct and preset requests review compact v2 patches, recover them, and apply only on explicit approval', async () => {
  for (const mode of ['direct', 'preset']) {
    const x = await make();
    try {
      x.app.settings.responseFormat = 'json';
      if (mode === 'preset') await applyImportedPreset(x.app, new TextEncoder().encode(JSON.stringify(samplePreset())), 'preset.json');
      x.app.s.draft.desc = '유지할 첫 줄\n원래 설명\n유지할 마지막 줄';
      x.app.s.draft.triggerscript = [{ comment: '코드 이름', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: 'local mood = "calm"\nprint(mood)' }] }];
      const packet = { schemaVersion: 2, task: 'workshop', data: { reply: '두 구간의 수정안을 제안합니다.', changes: [
        { task: 'description', data: { text: { edits: [{ before: '원래 설명', after: '수정한 설명' }] } } },
        { task: 'lua', data: { scripts: [{ ref: 's0_0', code: { edits: [{ before: '"calm"', after: '"curious"' }] } }], removeScripts: [], variables: {}, removeVariables: [] } }
      ] } };
      x.app.api.runLLMModel = async options => { x.calls.push(options); return { type: 'success', result: '## OOC\n' + JSON.stringify(packet) + '\n설명 끝' }; };
      x.app.s.requests.workshop = '기존 설명과 Lua 일부를 고쳐줘'; await x.app.sendRequest();
      assert.equal(x.calls.length, 1); assert.match(JSON.stringify(x.calls[0].messages), /schemaVersion/); assert.match(JSON.stringify(x.calls[0].messages), /before/);
      assert.equal(x.app.s.candidates.length, 1); assert.match(x.app.s.draft.desc, /원래 설명/);
      const candidate = x.app.s.candidates[0], view = x.app.diffView(candidate);
      assert.match(view.textContent, /부분편집 · 기존 2행/); assert.doesNotMatch(view.textContent, /유지할 마지막 줄|print\(mood\)/);
      await x.app.saveSlot('manual'); const recovered = restoreSnapshot(x.app.slots.manual);
      assert.deepEqual(recovered.candidates[0].packet, packet); await x.app.replaceSession(recovered);
      await x.app.applyCandidate(x.app.s.candidates[0]);
      assert.equal(x.app.s.draft.desc, '유지할 첫 줄\n수정한 설명\n유지할 마지막 줄');
      assert.equal(x.app.s.draft.triggerscript[0].effect[0].code, 'local mood = "curious"\nprint(mood)');
      assert.equal(x.app.s.candidates[0].status, 'applied');
    } finally { x.close(); }
  }
});

test('skipped ambiguous prose edits do not retry or create candidates; later draft changes invalidate proposals', async () => {
  const x = await make();
  try {
    x.app.task = 'description'; x.app.s.requests.description = '부분 수정'; x.app.s.draft.desc = 'same same';
    x.app.api.runLLMModel = async options => { x.calls.push(options); return { type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: { edits: [{ before: 'same', after: 'changed' }] } } }) }; };
    x.app.chooseTextRange = async item => { assert.equal(item.candidates.length, 2); return null; };
    await x.app.sendRequest(); assert.equal(x.calls.length, 1); assert.equal(x.app.s.candidates.length, 0); assert.match(x.app.s.thread.at(-1).content, /변경 사항이 없습니다/); assert.equal(x.app.s.draft.desc, 'same same');
    x.app.s.draft.desc = 'same'; x.app.touch(); x.app.s.requests.description = '부분 수정'; await x.app.sendRequest(); assert.equal(x.app.s.candidates.length, 1);
    x.app.s.draft.desc = 'manual edit'; x.app.touch();
    await assert.rejects(x.app.applyCandidate(x.app.s.candidates[0]), /다른 시점/); assert.equal(x.app.s.draft.desc, 'manual edit');
  } finally { x.close(); }
});

test('preset file picker accepts the expanded size range and rejects files over 32MiB', async () => {
  const x = await make();
  try {
    const bytes = new TextEncoder().encode(JSON.stringify({ ...samplePreset(), mainPrompt: 'x'.repeat(9 * 1024 * 1024) }));
    x.app.file = async () => ({ name: 'large.json', size: bytes.length, arrayBuffer: async () => bytes.buffer });
    await importPresetFile(x.app); assert.equal(x.app.s.preset.preset.mainPrompt.length, 9 * 1024 * 1024);
    x.app.file = async () => ({ name: 'too-large.json', size: 32 * 1024 * 1024 + 1, arrayBuffer: async () => { throw new Error('must not read oversized file'); } });
    await assert.rejects(importPresetFile(x.app), /32MiB/);
  } finally { x.close(); }
});

test('lore checkbox state follows reorder and persists in both recovery slots', async () => {
  const x = await make();
  try {
    x.app.s.draft.globalLore = [{ key: 'a', comment: 'A', content: 'A' }, { key: 'b', comment: 'B', content: 'B' }];
    x.app.s.tab = 'lorebook'; x.app.task = 'lorebook'; x.app.render();
    x.dom.window.document.querySelectorAll('.lore-request-list input')[1].click();
    assert.deepEqual(x.app.s.loreIncluded, [true, false]);
    button(x.dom, '2. B').click(); button(x.dom, '위로').click(); await wait();
    assert.equal(x.app.s.draft.globalLore[0].key, 'b'); assert.deepEqual(x.app.s.loreIncluded, [false, true]);
    x.app.scopeOnly = true; assert.throws(() => x.app.previewRequest(), /요청에서 제외/); x.app.scopeOnly = false;
    await x.app.saveSlot('manual'); await x.app.autosave();
    for (const slot of ['manual', 'autosave']) assert.deepEqual(x.app.slots[slot].session.loreIncluded, [false, true]);
    button(x.dom, '전체 제외').click(); await wait(); assert.deepEqual(x.app.s.loreIncluded, [false, false]);
    button(x.dom, '전체 포함').click(); await wait(); assert.deepEqual(x.app.s.loreIncluded, [true, true]);
  } finally { x.close(); }
});

test('array response with OOC prose creates no accepted reply or candidate', async () => {
  const x = await make();
  try {
    x.app.task = 'description'; x.app.s.requests.description = '설명 작성';
    x.app.api.runLLMModel = async () => ({ type: 'success', result: 'OOC\n[{"schemaVersion":1,"task":"description","data":{"text":"must not apply"}}]\nend' });
    await x.app.sendRequest();
    assert.equal(x.app.s.candidates.length, 0); assert.equal(x.app.s.draft.desc, ''); assert.ok(x.app.s.thread.at(-1).error);
  } finally { x.close(); }
});

test('lore diff displays changed fields only and JSON guide uses current included refs', async () => {
  const x = await make();
  try {
    x.app.settings.responseFormat = 'json';
    x.app.s.draft.globalLore = [{ key: 'a', content: 'hidden-old' }, { key: 'b', comment: 'B', content: 'old' }]; x.app.s.loreIncluded = [false, true];
    const view = x.app.diffView({ before: structuredClone(x.app.s.draft), packet: { task: 'lorebook', data: { upsert: [{ ref: 'l1', entry: { content: 'new' } }], remove: [] } } });
    assert.match(view.textContent, /old/); assert.match(view.textContent, /new/); assert.doesNotMatch(view.textContent, /hidden-old/);
    const pending = x.app.showPrompt('lorebook'); await wait();
    const guide = [...x.dom.window.document.querySelectorAll('details')].find(e => e.querySelector('summary')?.textContent === 'JSON 응답 형식과 예시');
    assert.ok(guide); assert.match(guide.textContent, /올바른 출력 예시/); assert.match(guide.textContent, /"ref": "l1"/);
    x.app.activeModal.close(null); await pending;
  } finally { x.close(); }
});
test('preset OOC prefill stays configured while response leftovers are removed before conversation and proposal handling',async()=>{
  const x=await make();try {
    const preset={...samplePreset(),promptSettings:{assistantPrefill:'## OOC Response\n'}};
    await applyImportedPreset(x.app,new TextEncoder().encode(JSON.stringify(preset)),'p.json');
    x.app.api.runLLMModel=async options=>{x.calls.push(options);return {type:'success',result:'## OOC Response\n```json\n'+JSON.stringify({schemaVersion:1,task:x.app.task,data:x.app.task==='workshop'?{reply:'리아의 장르부터 정해볼까요?',changes:[]}:{text:'원고 안의 ## 제목과 {중괄호}는 유지합니다.'}})+'\n```\n부가 설명'};};
    x.app.s.requests.workshop='같이 만들자';await x.app.sendRequest();assert.equal(x.app.s.thread.at(-1).content,'리아의 장르부터 정해볼까요?');assert.equal(x.app.s.thread.at(-1).error,undefined);
    assert.equal(x.calls[0].messages.at(-1).content,'## OOC Response\n');
    x.app.task='description';x.app.s.requests.description='설명을 작성해줘';await x.app.sendRequest();
    assert.equal(x.app.s.candidates.length,1);assert.equal(x.app.s.draft.desc,'');assert.equal(x.app.s.candidates[0].packet.data.text,'원고 안의 ## 제목과 {중괄호}는 유지합니다.');
  }finally{x.close();}
});
test('installed-module dialog selects referenced modules read-only and persists modules/toggles through import and recovery',async()=>{
  const x=await make();let y;try {
    const modules=installedModules(),before=JSON.stringify(modules),reads=[];
    x.app.api.getDatabase=async keys=>{reads.push(keys);return {modules};};
    x.app.api.setDatabaseLite=()=>{throw new Error('Host must stay unchanged');};
    await applyImportedPreset(x.app,new TextEncoder().encode(JSON.stringify(modulePreset())),'p.json');
    const pending=selectModules(x.app);await wait();button(x.dom,'프리셋 참조 모듈 선택').click();await wait();button(x.dom,'선택 모듈 적용').click();await pending;
    assert.deepEqual(reads,[['modules']]);assert.equal(x.app.s.preset.modules.length,1);assert.equal(JSON.stringify(modules),before);
    x.app.s.preset.values.toggle_focus='1';x.app.presetChanged();await savePresetWorkspace(x.app);await x.app.saveSlot('manual');await x.app.autosave();
    await applyImportedPreset(x.app,new TextEncoder().encode(JSON.stringify(modulePreset())),'new.json');
    assert.equal(x.app.s.preset.modules[0].id,'world-id');assert.equal(x.app.s.preset.values.toggle_focus,'1');
    y=await make(Object.fromEntries(x.store));assert.equal(y.app.s.preset.modules[0].namespace,'world');assert.equal(y.app.s.preset.values.toggle_focus,'1');
    assert.equal(y.app.slots.manual.session.preset.modules.length,1);assert.equal(y.app.slots.autosave.session.preset.modules.length,1);
    x.app.s.requests.workshop='모듈 사용';await x.app.sendRequest();assert.match(JSON.stringify(x.calls[0].messages),/상세 모드/);
    x.app.s.preset.mode='direct';x.app.s.requests.workshop='모듈 사용';await x.app.sendRequest();assert.doesNotMatch(JSON.stringify(x.calls[1].messages),/모듈 자료|모듈 원문 자료/);
  }finally{y?.close();x.close();}
});
test('module selection cancellation, permission refusal and a session change preserve the current selection',async()=>{
  const x=await make();try {
    const before=JSON.stringify(x.app.s.preset);x.app.api.getDatabase=async()=>({modules:installedModules()});
    const cancelled=selectModules(x.app);await wait();button(x.dom,'취소').click();await cancelled;assert.equal(JSON.stringify(x.app.s.preset),before);
    x.app.api.getDatabase=async()=>null;await assert.rejects(selectModules(x.app),/권한/);assert.equal(JSON.stringify(x.app.s.preset),before);
    let resolve;x.app.api.getDatabase=()=>new Promise(done=>resolve=done);const stale=selectModules(x.app);
    await x.app.replaceSession(newSession());resolve({modules:installedModules()});await assert.rejects(stale,/작업이 바뀌어/);assert.equal(x.app.s.preset.modules.length,0);
  }finally{x.close();}
});
test('runtime exclusion controls block dispatch until explicitly changed and persist their choice',async()=>{
  const x=await make();try {
    await applyImportedPreset(x.app,new TextEncoder().encode(JSON.stringify({...modulePreset(),moduleIntergration:'script'})),'p.json');
    x.app.s.preset=selectInstalledModules(x.app.s.preset,installedModules(),['script-id']);x.app.s.preset.pane='modules';x.app.s.tab='preset';x.app.render();
    x.app.s.requests.workshop='검토';await assert.rejects(x.app.sendRequest(),/실행은 지원하지/);assert.equal(x.calls.length,0);
    const row=[...x.dom.window.document.querySelectorAll('label')].find(label=>label.textContent.includes('이 모듈의 요청 관련'));
    const revision=x.app.s.promptRevision,checkbox=row.querySelector('input');checkbox.checked=true;checkbox.dispatchEvent(new x.dom.window.Event('change'));
    assert.ok(x.app.s.promptRevision>revision);await x.app.sendRequest();assert.equal(x.calls.length,1);assert.equal(globalThis.__moduleExecuted,undefined);
    await savePresetWorkspace(x.app);assert.equal(JSON.parse(x.store.get(PREFIX+'preset-workspace')).moduleOptions['script-id'].skipRuntime,true);
  }finally{x.close();}
});
test('presentation-only modules allow dispatch and preserve structured chapter text; diagnostic sources remain text',async()=>{
  const x=await make({},{schemaVersion:1,task:'workshop',data:{reply:'## 제1장',changes:[]}});try {
    await applyImportedPreset(x.app,new TextEncoder().encode(JSON.stringify({...modulePreset(),moduleIntergration:'presentation'})),'p.json');
    x.app.s.preset=selectInstalledModules(x.app.s.preset,installedModules(),['presentation-id']);x.app.s.preset.pane='modules';x.app.render();
    assert.match(x.dom.window.document.body.textContent,/출력 정규식 1개/);assert.match(x.dom.window.document.body.textContent,/챕터 표기 수정/);
    assert.equal(x.dom.window.document.querySelectorAll('.editor pre b').length,0);
    x.app.s.requests.workshop='제작하자';await x.app.sendRequest();assert.equal(x.calls.length,1);assert.equal(x.app.s.thread.at(-1).content,'## 제1장');
    assert.equal(x.app.s.preset.moduleOptions['presentation-id'].skipRuntime,false);assert.equal(globalThis.__moduleExecuted,undefined);
  }finally{x.close();}
});
test('preset postprocessing diagnostics and literal user_input allow structured requests without changing exclusion settings',async()=>{
  const x=await make();try {
    const preset={mainPrompt:'',name:'후처리 프리셋',regex:installedModules()[2].regex,promptTemplate:[{type:'plain',role:'system',text:'{{user_input}}'},{type:'chat',rangeStart:0,rangeEnd:'end'}]};
    await applyImportedPreset(x.app,new TextEncoder().encode(JSON.stringify(preset)),'p.json');x.app.s.preset.pane='context';x.app.render();
    assert.match(x.dom.window.document.body.textContent,/프리셋 정규식 처리 내역/);assert.match(x.dom.window.document.body.textContent,/챕터 표기 수정/);
    x.app.s.requests.workshop='이번 제작 요청';await x.app.sendRequest();assert.equal(x.calls.length,1);assert.equal(x.calls[0].messages[0].content,'{{user_input}}');
    assert.equal(x.app.s.preset.excluded.regex,false);assert.equal(x.app.s.thread.at(-1).error,undefined);
  }finally{x.close();}
});
test('binary preset import, local save, reload and both recovery slots preserve editable toggles',async()=>{
  const x=await make();let y;
  try {
    await applyImportedPreset(x.app,await encodePreset(samplePreset()),'test.risup');
    x.app.s.preset.values.toggle_extra='1';x.app.presetChanged();await savePresetWorkspace(x.app);
    x.app.s.preset.preset.promptTemplate[0].text='편집한 프롬프트';x.app.presetChanged();
    await x.app.saveSlot('manual');await x.app.autosave();
    y=await make(Object.fromEntries(x.store));
    assert.equal(y.app.s.preset.mode,'preset');assert.equal(y.app.s.preset.values.toggle_extra,'1');
    assert.notEqual(y.app.s.preset.preset.promptTemplate[0].text,'편집한 프롬프트');
    assert.equal(y.app.slots.manual.session.preset.preset.promptTemplate[0].text,'편집한 프롬프트');
    assert.equal(y.app.slots.autosave.session.preset.values.toggle_extra,'1');
    y.app.replaceSession(y.app.slots.manual.session);assert.equal(y.app.s.preset.preset.promptTemplate[0].text,'편집한 프롬프트');
    const before=JSON.stringify(y.app.s.preset);
    await assert.rejects(applyImportedPreset(y.app,new Uint8Array([0]),'broken.risup'));assert.equal(JSON.stringify(y.app.s.preset),before);
  } finally{y?.close();x.close();}
});
test('preset preview equals actual transmission, history appears once and unsupported blocks never send',async()=>{
  const x=await make();try {
    await applyImportedPreset(x.app,new TextEncoder().encode(JSON.stringify(samplePreset())),'p.json');
    x.app.s.thread=[{role:'user',content:'unique_history_token'},{role:'assistant',content:'이전 답'}];
    x.app.s.requests.workshop='구상하자';const report=x.app.previewRequest();
    assert.deepEqual(report.issues,[]);await x.app.sendRequest();assert.deepEqual(x.calls[0].messages,report.messages);
    assert.equal(x.calls[0].messages.filter(m=>m.content.includes('unique_history_token')).length,1);
    x.app.s.preset.preset.promptTemplate[0].text='{{unsupported_macro}}';x.app.s.requests.workshop='구상하자';
    await assert.rejects(x.app.sendRequest(),/CBS/);assert.equal(x.calls.length,1);
    x.app.s.preset.mode='direct';await x.app.sendRequest();assert.equal(x.calls.length,2);
  }finally{x.close();}
});
test('incomplete condition edits survive preset save and reload, and correction unblocks assembly',async()=>{
  const x=await make();let y;try {
    await applyImportedPreset(x.app,new TextEncoder().encode(JSON.stringify(samplePreset())),'p.json');
    button(x.dom,'조건 추가').click();await wait();
    const input=x.dom.window.document.querySelector('[aria-label="조건 변수 키"]');input.value='';input.dispatchEvent(new x.dom.window.Event('input'));
    const body=x.dom.window.document.querySelector('[aria-label="블록 본문"]');body.value='편집 중인 본문';body.dispatchEvent(new x.dom.window.Event('input'));
    await savePresetWorkspace(x.app);y=await make(Object.fromEntries(x.store));y.app.s.tab='preset';y.app.render();
    assert.equal(y.dom.window.document.querySelector('[aria-label="블록 본문"]').value,'편집 중인 본문');
    assert.ok(y.app.previewRequest().issues.length);
    const key=y.dom.window.document.querySelector('[aria-label="조건 변수 키"]');key.value='toggle_extra';key.dispatchEvent(new y.dom.window.Event('input'));
    assert.equal(y.app.s.preset.preset.promptTemplate[0].workshopError,undefined);assert.deepEqual(y.app.previewRequest().issues,[]);
  }finally{y?.close();x.close();}
});
test('changing a preset toggle discards a pending response and older snapshots still restore',async()=>{
  const x=await make();try {
    await applyImportedPreset(x.app,new TextEncoder().encode(JSON.stringify(samplePreset())),'p.json');
    let resolve;x.app.api.runLLMModel=()=>new Promise(done=>resolve=done);
    x.app.s.requests.workshop='구상';const pending=x.app.sendRequest();await wait();
    x.app.s.preset.values.toggle_extra='1';x.app.presetChanged();
    resolve({type:'success',result:JSON.stringify({schemaVersion:1,task:'workshop',data:{reply:'late',changes:[]}})});
    await pending;assert.equal(x.app.s.thread.at(-1).error,true);
    x.app.replaceSession(newSession());assert.ok(x.app.s.preset);assert.equal(x.app.s.preset.mode,'preset');
  }finally{x.close();}
});
test('workshop renders manuscript + persistent chat, with prompt beside every send action', async () => {
  const x = await make(); try {
    assert.match(x.dom.window.document.body.textContent, /봇빌더/); assert.equal(x.dom.window.document.querySelectorAll('.editor').length, 1); assert.equal(x.dom.window.document.querySelectorAll('.conversation').length, 1);
    assert.ok(x.dom.window.document.querySelector('[data-action="send-request"]')); assert.ok(x.dom.window.document.querySelector('[data-action="prompt"]'));
    const presetTab=x.dom.window.document.querySelector('.navitem[data-tab="preset"]');presetTab.click();await wait();
    assert.ok(x.dom.window.document.querySelector('[data-action="import-preset"]'));assert.equal(x.app.task,'workshop');
    x.app.s.draft.desc = '<img src=x onerror=alert(1)>'; x.app.s.tab = 'description'; x.app.render(); assert.equal(x.dom.window.document.querySelectorAll('img').length, 0);
  } finally { x.close(); }
});
test('autosave does not overwrite initial recovery data and two slots are independent', async () => {
  const previous = newSession(); previous.draft.name = 'recover me';
  const initial = JSON.stringify(snapshot(previous)), x = await make({ [PREFIX + 'autosave']: initial });
  try {
    await x.app.autosave(); assert.equal(x.store.get(PREFIX + 'autosave'), initial);
    x.app.started = true; x.app.s.draft.name = 'manual draft'; x.app.touch(); await x.app.saveSlot('manual');
    assert.equal(x.store.get(PREFIX + 'autosave'), initial);
    x.app.s.draft.name = 'auto draft'; x.app.touch(); await x.app.autosave();
    assert.equal(JSON.parse(x.store.get(PREFIX + 'manual')).name, 'manual draft'); assert.equal(JSON.parse(x.store.get(PREFIX + 'autosave')).name, 'auto draft');
  } finally { x.close(); }
});
test('send dispatches once without a confirmation dialog and preserves the manuscript', async () => {
  const x = await make(); try {
    x.app.s.requests.workshop = '판타지 시뮬레이션을 구상해보자'; const before = x.app.s.draft.desc;
    x.app.dialog = () => { throw new Error('Request must not open a confirmation dialog'); };
    await x.app.sendRequest();
    assert.equal(x.calls.length, 1); assert.equal(x.calls[0].mode, 'submodel'); assert.equal(x.app.s.thread.length, 2); assert.equal(x.app.s.draft.desc, before); assert.equal(x.app.s.thread[1].content, '세계관부터 함께 정해보죠.');
  } finally { x.close(); }
});
test('generated proposals require explicit apply and stale candidates cannot apply', async () => {
  const x = await make({}, { schemaVersion: 1, task: 'description', data: { text: 'A new character' } });
  try {
    x.app.task = 'description'; x.app.s.requests.description = 'write';
    await x.app.sendRequest();
    assert.equal(x.app.s.draft.desc, ''); assert.equal(x.app.s.candidates.length, 1);
    await x.app.applyCandidate(x.app.s.candidates[0]); assert.equal(x.app.s.draft.desc, 'A new character');
    x.app.s.candidates[0].status = null; x.app.touch(); await assert.rejects(x.app.applyCandidate(x.app.s.candidates[0]), /다른 시점/);
  } finally { x.close(); }
});
test('prompt save and reset affect only selected task', async () => {
  const x = await make(); try {
    const opening = x.app.showPrompt('description'); await wait();
    const area = x.dom.window.document.querySelector('[aria-label="시스템 프롬프트 전체"]'); area.value += '\ncustom'; area.dispatchEvent(new x.dom.window.Event('input'));
    assert.equal(x.store.has(PREFIX + 'prompt:description'), false);
    button(x.dom, '프롬프트 저장').click(); await wait(); assert.match(JSON.parse(x.store.get(PREFIX + 'prompt:description')).system, /custom/);
    x.store.set(PREFIX + 'manual', 'untouched'); x.store.set(PREFIX + 'prompt:greeting', 'untouched');
    button(x.dom, '기본값으로 초기화').click(); await wait(); assert.equal(x.store.has(PREFIX + 'prompt:description'), false); assert.equal(x.store.get(PREFIX + 'manual'), 'untouched'); assert.equal(x.store.get(PREFIX + 'prompt:greeting'), 'untouched');
    x.app.activeModal.close(null); await opening;
  } finally { x.close(); }
});
test('saved prompt survives reload while unsaved prompt edits remain drafts', async () => {
  const x = await make(); let y;
  try {
    const saved = { system: 'saved system', user: 'saved template' };
    await x.app.store('prompt:description', saved);
    x.app.s.promptDrafts.description = { system: 'unsaved change', user: 'unsaved template' };
    x.app.started = true; await x.app.saveSlot('manual');
    y = await make(Object.fromEntries(x.store));
    assert.deepEqual(y.app.prompts.description, saved);
    assert.equal(y.app.slots.manual.session.promptDrafts.description.system, 'unsaved change');
  } finally { y?.close(); x.close(); }
});
test('late model result is discarded after manuscript changes', async () => {
  const x = await make();
  try {
    let resolve;
    x.app.api.runLLMModel = () => new Promise(done => resolve = done);
    x.app.task = 'description'; x.app.s.requests.description = 'write';
    const pending = x.app.sendRequest(); await wait();
    x.app.setField('desc', 'typed while waiting');
    resolve({ type: 'success', result: JSON.stringify({ schemaVersion: 1, task: 'description', data: { text: 'late' } }) });
    await pending;
    assert.equal(x.app.s.draft.desc, 'typed while waiting'); assert.equal(x.app.s.candidates.length, 0); assert.equal(x.app.job, null); assert.equal(x.app.s.thread.at(-1).error, true);
  } finally { x.close(); }
});
test('direct send still blocks duplicate requests and over-limit input', async () => {
  const x = await make();
  try {
    x.app.s.requests.workshop = 'draft';
    x.app.settings.maxInputChars = 1;
    await assert.rejects(x.app.sendRequest(), /한도를 초과/); assert.equal(x.calls.length, 0);
    x.app.settings.maxInputChars = 100000;
    let resolve;
    x.app.api.runLLMModel = () => { x.calls.push('one'); return new Promise(done => resolve = done); };
    const pending = x.app.sendRequest();
    await assert.rejects(x.app.sendRequest(), /진행 중/); await wait(); assert.equal(x.calls.length, 1);
    resolve({ type: 'success', result: JSON.stringify({ schemaVersion: 1, task: 'workshop', data: { reply: 'done', changes: [] } }) }); await pending;
  } finally { x.close(); }
});
test('theme follows system changes until a saved explicit preference overrides them', async () => {
  const x = await make(); let y;
  try {
    assert.equal(x.dom.window.document.documentElement.dataset.theme, 'light');
    x.setSystemDark(true); assert.equal(x.dom.window.document.documentElement.dataset.theme, 'dark');
    const settings = x.app.showSettings(); await wait();
    const select = x.dom.window.document.querySelector('[aria-label="화면 테마"]'); select.value = 'light'; select.dispatchEvent(new x.dom.window.Event('change'));
    button(x.dom, '저장').click(); await settings;
    x.setSystemDark(false); x.setSystemDark(true); assert.equal(x.dom.window.document.documentElement.dataset.theme, 'light');
    y = await make(Object.fromEntries(x.store), undefined, true);
    assert.equal(y.app.settings.theme, 'light'); assert.equal(y.dom.window.document.documentElement.dataset.theme, 'light');
  } finally { y?.close(); x.close(); }
});

test('direct and preset image-only requests preserve preview, clear pending images, restore and require explicit reattachment', async()=>{
 for(const mode of ['direct','preset']) {
  const x=await make();try {
   if(mode==='preset')await applyImportedPreset(x.app,new TextEncoder().encode(JSON.stringify(samplePreset())),'p.json');
   const image={id:'pending',name:'capture.png',mime:'image/png',data:'data:image/png;base64,AQID',width:1,height:1};
   x.app.s.requestImages={workshop:[image]};const expected=x.app.previewRequest().messages;
   await x.app.sendRequest();assert.deepEqual(x.calls[0].messages,expected);assert.match(x.app.s.thread[0].content,/첨부한 화면/);
   assert.equal(x.app.s.requests.workshop,'');assert.deepEqual(x.app.s.requestImages.workshop,[]);assert.deepEqual(x.app.s.thread[0].images,[image]);
   await x.app.saveSlot('manual');const restored=restoreSnapshot(x.app.slots.manual);assert.deepEqual(restored.thread[0].images,[image]);
   x.app.s.requests.workshop='다음 요청';await x.app.sendRequest();assert.equal(x.calls[1].messages.flatMap(m=>m.multimodals??[]).length,0);
   button(x.dom,'이미지 다시 첨부').click();await wait();assert.equal(x.app.s.requestImages.workshop.length,1);assert.notEqual(x.app.s.requestImages.workshop[0].id,image.id);
   button(x.dom,'첨부 삭제').click();await wait();assert.deepEqual(x.app.s.requestImages.workshop,[]);
  }finally{x.close();}
 }
});
test('conflict dialog requires an explicit selection and cancellation leaves host untouched', async()=>{
 const x=await make();try {
  const {sessionFromCharacter,clone}=await import('../src/core.js');
  const initial=newSession().draft;initial.desc='base';let current=clone(initial),writes=0;
  await x.app.replaceSession(sessionFromCharacter(initial));x.app.s.draft.desc='BB draft';x.app.touch();current.desc='host edit';
  x.app.api.getDatabase=async()=>({characters:[current]});x.app.api.getCharacterFromIndex=async()=>clone(current);x.app.api.setCharacterToIndex=async(_,next)=>{writes++;current=clone(next);};x.app.confirm=async()=>true;
  let pending=x.app.saveHost();await wait();assert.match(x.dom.window.document.querySelector('[role=dialog]').textContent,/처음 불러왔던 내용/);
  button(x.dom,'선택한 내용으로 저장').click();await wait();assert.equal(writes,0);assert.ok(x.app.activeModal);
  button(x.dom,'취소 · 원고 유지').click();await pending;assert.equal(writes,0);assert.equal(x.app.s.draft.desc,'BB draft');assert.equal(x.app.ioBusy,false);
  pending=x.app.saveHost();await wait();const choice=x.dom.window.document.querySelector('[aria-label="캐릭터 설명 저장 방식"]');choice.value='draft';choice.dispatchEvent(new x.dom.window.Event('change'));
  button(x.dom,'선택한 내용으로 저장').click();await pending;assert.equal(writes,1);assert.equal(current.desc,'BB draft');assert.equal(x.app.s.base.desc,'BB draft');
 }finally{x.close();}
});
test('changing the draft during save-conflict review prevents the write', async()=>{
 const x=await make();try {
  const {sessionFromCharacter,clone}=await import('../src/core.js');const initial=newSession().draft;initial.desc='base';const current=clone(initial);current.desc='host';
  await x.app.replaceSession(sessionFromCharacter(initial));x.app.s.draft.desc='draft';x.app.touch();let writes=0;
  x.app.api.getDatabase=async()=>({characters:[current]});x.app.api.getCharacterFromIndex=async()=>clone(current);x.app.api.setCharacterToIndex=async()=>{writes++;};x.app.confirm=async()=>true;
  x.app.reviewSaveConflicts=async()=>{x.app.setField('desc','new draft');return {desc:'draft'};};
  await assert.rejects(x.app.saveHost(),/검토 중/);assert.equal(writes,0);assert.equal(x.app.s.draft.desc,'new draft');assert.equal(x.app.ioBusy,false);
 }finally{x.close();}
});

test('tab clicks, list selection and model choice never start a session or trigger an autosave', async () => {
  const x = await make(); try {
    const doc = x.dom.window.document;
    doc.querySelector('.navitem[data-tab="description"]').click(); await wait();
    doc.querySelector('.navitem[data-tab="lorebook"]').click(); await wait();
    assert.equal(x.app.started, false); assert.equal(x.app.dirty(), false);
    assert.match(x.app.statusEl.textContent, /^변경 없음 · 자동 저장 없음 · 임시 저장 없음$/);
    const model = doc.querySelector('select[aria-label="LLM 모델"]'); model.value = 'model'; model.dispatchEvent(new x.dom.window.Event('change')); await wait();
    assert.equal(x.app.settings.model, 'model'); assert.equal(x.app.started, false);
    await x.app.autosave(); assert.equal(x.store.has(PREFIX + 'autosave'), false);
    x.app.setField('desc', '실제 편집'); assert.equal(x.app.started, true); assert.match(x.app.statusEl.textContent, /^원고 편집 중/);
    await x.app.autosave(); assert.equal(x.store.has(PREFIX + 'autosave'), true);
  } finally { x.close(); }
});

test('error toasts stay until closed and notices fade; both are replaced by the next toast', async () => {
  const x = await make(); try {
    const doc = x.dom.window.document;
    x.app.toast('프리셋 조립 오류:\n첫 줄\n둘째 줄', true);
    const bad = doc.querySelector('.toast.bad'); assert.ok(bad); assert.equal(bad.getAttribute('role'), 'alert');
    assert.equal(bad.querySelector('.toast-text').textContent, '프리셋 조립 오류:\n첫 줄\n둘째 줄');
    await new Promise(resolve => setTimeout(resolve, 30)); assert.ok(doc.querySelector('.toast.bad'), 'error toast must not fade on its own');
    bad.querySelector('.toast-close').click(); await wait(); assert.equal(doc.querySelector('.toast'), null);
    x.app.toast('안내'); const notice = doc.querySelector('.toast'); assert.ok(notice); assert.equal(notice.querySelector('.toast-close'), null); assert.equal(notice.getAttribute('role'), 'status');
    x.app.toast('다음 안내'); assert.equal(doc.querySelectorAll('.toast').length, 1);
  } finally { x.close(); }
});

test('autosave keeps the three most recent snapshots in order and recovery lists them', async () => {
  const x = await make(); try {
    for (const name of ['첫 저장', '둘째 저장', '셋째 저장', '넷째 저장']) { x.app.setField('name', name); await x.app.autosave(); }
    const slot = key => JSON.parse(x.store.get(PREFIX + key)).name;
    assert.equal(slot('autosave'), '넷째 저장'); assert.equal(slot('autosave-1'), '셋째 저장'); assert.equal(slot('autosave-2'), '둘째 저장');
    assert.equal(x.app.slots['autosave-2'].name, '둘째 저장');
    await x.app.autosave(); assert.equal(slot('autosave'), '넷째 저장'); assert.equal(slot('autosave-1'), '셋째 저장');
    const y = await make(Object.fromEntries([...x.store]));
    try {
      const dialog = y.app.showRecovery(); await wait();
      const cards = [...y.dom.window.document.querySelectorAll('.modal .card h3')].map(e => e.textContent);
      assert.deepEqual(cards, ['자동 저장 · 최근', '자동 저장 · 1회 전', '자동 저장 · 2회 전', '수동 임시 저장']);
      y.dom.window.document.querySelectorAll('.modal .card button')[2].click(); await dialog;
      assert.equal(y.app.s.draft.name, '둘째 저장');
    } finally { y.close(); }
  } finally { x.close(); }
});

test('applied proposal can be undone once until the draft changes again', async () => {
  const x = await make(); try {
    x.app.task = 'description'; x.app.s.requests.description = '수정'; x.app.s.draft.desc = 'same same'; x.app.touch();
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'rewritten' } }) });
    await x.app.sendRequest(); const candidate = x.app.s.candidates[0]; assert.ok(candidate);
    const revision = x.app.s.revision;
    await x.app.applyCandidate(candidate); assert.equal(x.app.s.draft.desc, 'rewritten'); assert.equal(candidate.status, 'applied');
    const undo = x.dom.window.document.querySelector('[data-action="undo-candidate"]'); assert.ok(undo);
    undo.click(); await wait();
    assert.equal(x.app.s.draft.desc, 'same same'); assert.equal(candidate.status, undefined); assert.equal(x.app.s.revision, revision);
    assert.ok(x.app.candidateValid(candidate)); assert.equal(x.dom.window.document.querySelector('[data-action="undo-candidate"]'), null);
    await x.app.applyCandidate(candidate); assert.equal(x.app.s.draft.desc, 'rewritten');
    x.app.setField('desc', 'manual'); assert.equal(x.app.undoAvailable(), false);
    assert.equal(x.dom.window.document.querySelector('.undo-bar').hidden, true, 'undo bar hides as soon as the draft is edited');
    x.app.render(); assert.equal(x.dom.window.document.querySelector('[data-action="undo-candidate"]'), null);
    assert.throws(() => x.app.undoApplied(), /되돌릴 수 없습니다/);
  } finally { x.close(); }
});

test('sidebar marks tabs whose fields differ from the loaded character or blank draft', async () => {
  const x = await make(); try {
    const changed = () => [...x.dom.window.document.querySelectorAll('.navitem[data-changed="true"]')].map(e => e.dataset.tab);
    assert.deepEqual(changed(), []);
    x.app.setField('desc', '설명'); assert.deepEqual(changed(), ['description']);
    x.app.s.draft.globalLore = [{ key: 'k', content: 'c', comment: '' }]; x.app.touch(); assert.deepEqual(changed(), ['description', 'lorebook']);
    assert.equal(x.dom.window.document.querySelector('.navitem[data-tab="lorebook"] .navcount').textContent, '1');
    const base = newSession(); base.targetId = 'cha-1'; base.draft.desc = '원본'; base.base = editable(base.draft);
    await x.app.replaceSession(base); assert.deepEqual(changed(), []);
    x.app.setField('firstMessage', '첫 장면'); assert.deepEqual(changed(), ['greeting']);
  } finally { x.close(); }
});

test('conversation labels are Korean', async () => {
  const x = await make(); try {
    x.app.s.requests.workshop = '시작'; await x.app.sendRequest();
    assert.deepEqual([...x.dom.window.document.querySelectorAll('.msglabel')].map(e => e.textContent), ['나', '작성 파트너']);
  } finally { x.close(); }
});

test('mobile shows save status under the title, opens proposal details by default and tracks tab-strip overflow', async () => {
  const x = await make(); try {
    const doc = x.dom.window.document, media = x.dom.window.matchMedia;
    x.dom.window.matchMedia = query => query.includes('max-width') ? { matches: true } : media(query);
    x.app.render();
    assert.equal(doc.querySelector('.mobile-top .mobile-status').textContent, '변경 없음 · 자동 없음 · 임시 없음');
    assert.equal(doc.querySelector('.sidebar').dataset.overflow, 'false');
    x.app.task = 'description'; x.app.s.requests.description = '수정'; x.app.s.draft.desc = 'same'; x.app.touch();
    assert.match(doc.querySelector('.mobile-top .mobile-status').textContent, /^편집 중 · 자동 없음/);
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'rewritten' } }) });
    await x.app.sendRequest();
    assert.equal(doc.querySelector('.candidate details').open, true, 'mobile proposal details start expanded');
    x.dom.window.matchMedia = media; x.app.render();
    assert.equal(doc.querySelector('.candidate details').open, false, 'desktop proposal details stay collapsed');
  } finally { x.close(); }
});

test('the active request task is shown beside the input, on the mobile settings toggle and on each message', async () => {
  const x = await make(); try {
    const doc = x.dom.window.document;
    assert.equal(doc.querySelector('.mode-strip .mode-pill').textContent, '설계 대화');
    assert.equal(doc.querySelector('.request-settings-toggle').textContent, '설계 대화 ▾');
    x.app.task = 'lorebook'; x.app.s.draft.globalLore = [{ key: 'k', content: 'c', comment: '' }]; x.app.scopeOnly = true; x.app.render();
    assert.equal(doc.querySelector('.mode-strip').dataset.task, 'lorebook');
    assert.equal(doc.querySelector('.mode-strip .mode-pill').textContent, '로어북');
    assert.match(doc.querySelector('.mode-strip .mode-scope').textContent, /로어북 항목을 추가·수정·삭제합니다\. 현재 선택한 항목만 수정합니다\./);
    assert.equal(doc.querySelector('.request-settings-toggle').textContent, '로어북 ▾');
    x.app.task = 'description'; x.app.scopeOnly = false; x.app.s.requests.description = '수정'; x.app.s.draft.desc = 'same'; x.app.touch();
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'rewritten' } }) });
    await x.app.sendRequest();
    assert.deepEqual([...doc.querySelectorAll('.msglabel')].map(e => e.textContent), ['나캐릭터 설명', '작성 파트너캐릭터 설명']);
    assert.equal(x.app.s.thread.at(-1).task, 'description');
    x.app.task = 'workshop'; x.app.s.requests.workshop = '의논'; x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'workshop', data: { reply: '네', changes: [] } }) });
    await x.app.sendRequest();
    assert.equal(doc.querySelectorAll('.msgtask').length, 2, 'workshop messages carry no task tag');
  } finally { x.close(); }
});

test('mobile job status asks to keep the screen on while a request is running', async () => {
  const x = await make(); try {
    const doc = x.dom.window.document, media = x.dom.window.matchMedia;
    x.app.job = { label: '캐릭터 설명 · 응답 대기', start: Date.now() };
    x.app.jobStatus(); assert.equal(doc.querySelector('.job-hint'), null, 'desktop shows no screen hint');
    x.dom.window.matchMedia = query => query.includes('max-width') ? { matches: true } : media(query);
    x.app.jobStatus(); assert.match(doc.querySelector('.job-hint').textContent, /화면을 켜 두세요/);
    x.app.job = null; x.app.jobStatus(); assert.equal(doc.querySelector('.job-hint'), null);
  } finally { x.close(); }
});

test('proposal review shows CBS warnings for {{else}} in a proposed first message', async () => {
  const x = await make(); try {
    x.app.task = 'greeting'; x.app.s.requests.greeting = '콘솔'; x.app.touch();
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'greeting', data: { text: '{{#if {{equal::{{getvar::z1}}::1}}}}선택됨{{else}}선택하기{{/if}}' } }) });
    await x.app.sendRequest();
    const doc = x.dom.window.document;
    assert.match(doc.querySelector('.candidate summary').textContent, /CBS 경고 1건/);
    assert.match(doc.querySelector('.candidate .cbs-summary').textContent, /CBS 검사 경고 1건/);
    assert.match(doc.querySelector('.candidate .cbs-warn').textContent, /\{\{else\}\}/);
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'greeting', data: { text: '{{#if {{equal::{{getvar::z1}}::1}}}}선택됨{{:else}}선택하기{{/if}}' } }) });
    x.app.s.requests.greeting = '수정'; await x.app.sendRequest();
    const cards = doc.querySelectorAll('.candidate');
    assert.equal(cards[cards.length - 1].querySelector('.cbs-warn'), null, 'valid CBS has no warning');
  } finally { x.close(); }
});

test('restoring a saved session keeps global settings (timeout, input limit) and only restores model, task and scope', async () => {
  const x = await make(); try {
    x.app.task = 'lorebook'; x.app.scopeOnly = true; x.app.settings.model = 'model'; x.app.setField('desc', '원고'); await x.app.saveSlot('manual');
    x.app.settings = { ...x.app.settings, timeout: 1800, maxInputChars: 500000, model: 'submodel', chunkTokens: 3000 }; await x.app.store('settings', x.app.settings);
    x.app.task = 'workshop'; x.app.scopeOnly = false;
    await x.app.replaceSession(x.app.slots.manual.session);
    assert.equal(x.app.settings.timeout, 1800); assert.equal(x.app.settings.maxInputChars, 500000); assert.equal(x.app.settings.chunkTokens, 3000);
    assert.equal(x.app.settings.model, 'model'); assert.equal(x.app.task, 'lorebook'); assert.equal(x.app.scopeOnly, true);
    assert.equal(JSON.parse(x.store.get(PREFIX + 'settings')).timeout, 1800);
  } finally { x.close(); }
});

test('lorebook tab shows folders as a tree: folder checkbox covers its entries, new entries join the selected folder, folder delete removes the contents', async () => {
  const x = await make();
  try {
    const { newLoreFolder } = await import('../src/core.js');
    const folder = newLoreFolder('세계관');
    x.app.s.draft.globalLore = [folder, { key: 'a', comment: 'A', content: 'A', folder: folder.key }, { key: 'b', comment: 'B', content: 'B', folder: folder.key }, { key: 'c', comment: 'C', content: 'C' }];
    x.app.s.tab = 'lorebook'; x.app.task = 'lorebook'; x.app.render();
    const doc = x.dom.window.document;
    const folderRow = doc.querySelector('.lore-folder-item'); assert.ok(folderRow);
    assert.equal(folderRow.querySelectorAll('.lore-folder-children .lore-request-item').length, 2);
    assert.equal(doc.querySelectorAll('.lore-request-list > .lore-request-item').length, 1);
    assert.match(doc.querySelector('.lore-request-list').textContent, /폴더 전체 포함 · 2\/2/);
    // The folder checkbox clears both entries; a single entry back on makes the folder box indeterminate.
    folderRow.querySelector('.lore-folder-toggle input').click(); await wait();
    assert.deepEqual(x.app.s.loreIncluded, [true, false, false, true]);
    doc.querySelector('.lore-folder-children .lore-request-toggle input').click(); await wait();
    assert.deepEqual(x.app.s.loreIncluded, [true, true, false, true]);
    assert.equal(doc.querySelector('.lore-folder-toggle input').indeterminate, true);
    // Folders never reach the model; refs keep the original indexes.
    assert.deepEqual(x.app.previewRequest('lorebook').messages[1].content.match(/"ref":"l\d+"/g), ['"ref":"l1"', '"ref":"l3"']);
    // Collapsing hides the children without changing the data.
    doc.querySelector('.lore-folder-disclosure').click(); await wait();
    assert.equal(doc.querySelector('.lore-folder-children'), null); assert.equal(doc.querySelector('.lore-folder-disclosure').getAttribute('aria-expanded'), 'false');
    doc.querySelector('.lore-folder-disclosure').click(); await wait();
    assert.equal(doc.querySelectorAll('.lore-folder-children .lore-request-item').length, 2);
    // Selecting the folder opens the folder editor with the bulk switches; adding an entry puts it inside.
    button(x.dom, '1. 📁 세계관').click(); await wait();
    assert.match(doc.querySelector('.editor').textContent, /폴더 단위 설정/);
    const enable = [...doc.querySelectorAll('.editor label.row')].find(l => /리스에서 활성화/.test(l.textContent)).querySelector('input');
    enable.click(); await wait();
    assert.equal(x.app.s.draft.globalLore[1].enabled, false); assert.equal(x.app.s.draft.globalLore[2].enabled, false); assert.equal(x.app.s.draft.globalLore[3].enabled, undefined);
    button(x.dom, '＋ 항목 추가').click(); await wait();
    assert.equal(x.app.s.draft.globalLore.at(-1).folder, folder.key); assert.equal(x.app.s.loreIncluded.length, 5);
    button(x.dom, '＋ 폴더 추가').click(); await wait();
    assert.equal(x.app.s.draft.globalLore.at(-1).mode, 'folder'); assert.equal(x.app.s.draft.globalLore.at(-1).folder, folder.key);
    // Moving acts among siblings: C (top level) moves above the folder even though they are not adjacent in the array.
    button(x.dom, '4. C').click(); await wait(); button(x.dom, '위로').click(); await wait();
    assert.equal(x.app.s.draft.globalLore[0].key, 'c'); assert.equal(x.app.s.draft.globalLore[3].mode, 'folder'); assert.equal(x.app.s.selected.lorebook, 0);
    // Deleting the folder removes it with everything inside and keeps the selection array aligned.
    x.app.confirm = async () => true;
    button(x.dom, '4. 📁 세계관').click(); await wait(); button(x.dom, '폴더 삭제').click(); await wait();
    assert.deepEqual(x.app.s.draft.globalLore.map(e => e.key), ['c']); assert.deepEqual(x.app.s.loreIncluded, [true]);
  } finally { x.close(); }
});

test('the list splitter resizes the list column by keyboard and drag, persists in settings, and the list can be folded', async () => {
  const x = await make();
  try {
    x.app.s.draft.globalLore = [{ key: 'a', comment: 'A', content: 'A' }];
    x.app.s.tab = 'lorebook'; x.app.task = 'lorebook'; x.app.render(); await wait();
    const doc = x.dom.window.document, handle = doc.querySelector('.list-splitter'), pane = doc.querySelector('.list-editor');
    assert.ok(handle); assert.equal(handle.getAttribute('role'), 'separator');
    handle.dispatchEvent(new x.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); await wait();
    assert.equal(x.app.settings.listNavWidth, 186); assert.equal(pane.style.getPropertyValue('--list-nav'), '186px');
    assert.equal(JSON.parse(x.store.get(PREFIX + 'settings')).listNavWidth, 186);
    const down = new x.dom.window.Event('pointerdown', { bubbles: true }); down.clientX = 100; down.button = 0; handle.dispatchEvent(down);
    const move = new x.dom.window.Event('pointermove', { bubbles: true }); move.clientX = 160; handle.dispatchEvent(move);
    handle.dispatchEvent(new x.dom.window.Event('pointerup', { bubbles: true })); await wait();
    assert.equal(x.app.settings.listNavWidth, 246);
    handle.dispatchEvent(new x.dom.window.Event('dblclick', { bubbles: true })); await wait();
    assert.equal(x.app.settings.listNavWidth, null); assert.equal(pane.style.getPropertyValue('--list-nav'), '');
    button(x.dom, '목록 접기').click(); await wait();
    assert.equal(doc.querySelector('.list-editor').dataset.collapsed, 'true'); assert.equal(x.app.settings.collapsedLists.lorebook, true);
    assert.equal(JSON.parse(x.store.get(PREFIX + 'settings')).collapsedLists.lorebook, true);
    button(x.dom, '목록 펼치기').click(); await wait();
    assert.equal(doc.querySelector('.list-editor').dataset.collapsed, 'false');
    x.app.s.tab = 'regex'; x.app.s.draft.customscript = [{ comment: 'R', in: 'a', out: 'b', type: 'editdisplay', flag: 'g', ableFlag: true }]; x.app.render(); await wait();
    assert.ok(doc.querySelector('.list-editor[data-list=regex] .list-splitter'));
  } finally { x.close(); }
});

test('the job marker clears after a response even when drawing the result fails', async () => {
  const x = await make();
  try {
    x.app.task = 'workshop'; x.app.s.requests.workshop = '의논';
    x.app.api.runLLMModel = async () => { x.app.renderEditor = () => { throw new Error('그리기 실패'); }; return { type: 'success', result: JSON.stringify({ schemaVersion: 1, task: 'workshop', data: { reply: '답', changes: [] } }) }; };
    await x.app.sendRequest();
    assert.equal(x.app.job, null); assert.equal(x.app.root.getAttribute('aria-busy'), 'false');
    assert.match(x.dom.window.document.body.textContent, /화면 갱신 실패/);
    assert.equal(x.app.s.thread.at(-1).content, '답');
  } finally { x.close(); }
});

test('preset block list has the splitter and fold button, module cards and preview messages fold', async () => {
  const x = await make();
  try {
    await applyImportedPreset(x.app, new TextEncoder().encode(JSON.stringify(modulePreset())), 'p.json'); await wait();
    const doc = x.dom.window.document;
    assert.ok(doc.querySelector('.list-editor[data-list=preset] .list-splitter')); assert.ok(button(x.dom, '목록 접기'));
    x.app.s.preset.modules = selectInstalledModules(x.app.s.preset, installedModules(), installedModules().map(m => m.id)).modules;
    x.app.s.preset.pane = 'modules'; x.app.renderEditor(); await wait();
    const cards = [...doc.querySelectorAll('details.module-card')]; assert.ok(cards.length >= 1); assert.ok(cards.every(c => c.open));
    cards[0].open = false; cards[0].dispatchEvent(new x.dom.window.Event('toggle')); x.app.renderEditor(); await wait();
    assert.equal(doc.querySelector('details.module-card').open, false);
    x.app.s.preset.pane = 'preview'; x.app.renderEditor(); await wait();
    const previews = [...doc.querySelectorAll('details.preview-message')]; assert.ok(previews.length >= 2); assert.match(previews[0].querySelector('summary').textContent, /^1\. system · [\d,]+자/);
  } finally { x.close(); }
});

test('a saved prompt still in the old default order is upgraded to the cache-friendly order; an edited one is kept', async () => {
  const { USER_TEMPLATE, LEGACY_USER_TEMPLATE, defaultPrompt } = await import('../src/core.js');
  const x = await make({ [PREFIX + 'prompt:description']: JSON.stringify({ system: defaultPrompt('description').system, user: LEGACY_USER_TEMPLATE }), [PREFIX + 'prompt:greeting']: JSON.stringify({ system: 'custom', user: LEGACY_USER_TEMPLATE + '\n추가 지시' }) });
  try {
    assert.equal(x.app.prompts.description.user, USER_TEMPLATE);
    assert.equal(JSON.parse(x.store.get(PREFIX + 'prompt:description')).user, USER_TEMPLATE);
    assert.equal(x.app.prompts.greeting.user, LEGACY_USER_TEMPLATE + '\n추가 지시');
    x.app.task = 'greeting'; x.app.s.requests.greeting = '요청';
    assert.match(x.app.previewRequest('greeting').messages[1].content, /pendingProposalNote/);
  } finally { x.close(); }
});

test('folder scopeOnly is rejected, workshop summary mode shows in mode-strip, and candidate.before is pruned on apply/discard and restored on undo', async () => {
  const { newLoreFolder } = await import('../src/core.js');
  const x = await make();
  try {
    // Selecting a lorebook folder with scopeOnly enabled must block the request before sending.
    const folder = newLoreFolder('폴더');
    x.app.s.draft.globalLore = [folder, { key: 'a', comment: 'A', content: 'A', folder: folder.key }];
    x.app.s.selected.lorebook = 0; x.app.task = 'lorebook'; x.app.scopeOnly = true; x.app.s.requests.lorebook = '수정해 줘';
    assert.throws(() => x.app.requestWithScope('lorebook'), /로어북 폴더입니다/);

    // Workshop summary mode shows clearly in mode-strip.
    x.app.task = 'workshop'; x.app.s.workshopSummary = true; x.app.render();
    assert.match(x.dom.window.document.querySelector('.mode-strip').textContent, /요약 모드/);

    // Applied candidate drops its duplicate before snapshot and restores it on undoApplied.
    x.app.task = 'description'; x.app.s.draft.desc = '초기 설명'; x.app.s.requests.description = '수정';
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: '새 설명' } }) });
    await x.app.sendRequest();
    const cand = x.app.s.candidates[0];
    assert.ok(cand.before);
    await x.app.applyCandidate(cand);
    assert.equal(cand.before, undefined);
    assert.equal(x.app.s.draft.desc, '새 설명');
    x.app.undoApplied();
    assert.ok(cand.before);
    assert.equal(cand.status, undefined);
    assert.equal(x.app.s.draft.desc, '초기 설명');
  } finally { x.close(); }
});

test('workshop plain-text response with no JSON asks user via confirmPlainReply (reply, retry, stop) while non-workshop rejects it', async () => {
  const x = await make();
  try {
    x.app.settings.responseFormat = 'json';
    // 1) Choosing "reply" accepts plain prose as conversation reply with zero draft/candidate mutation.
    x.app.task = 'workshop'; x.app.s.requests.workshop = '장르 추천해 줘';
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: '어반 판타지와 추리물의 결합을 추천합니다.' }; };
    let seenText = null;
    x.app.confirmPlainReply = async (text) => { seenText = text; return 'reply'; };
    await x.app.sendRequest();
    assert.equal(x.calls.length, 1);
    assert.equal(seenText, '어반 판타지와 추리물의 결합을 추천합니다.');
    assert.equal(x.app.s.candidates.length, 0);
    assert.equal(x.app.s.draft.desc, '');
    assert.equal(x.app.s.thread.at(-1).error, undefined);
    assert.match(x.app.s.thread.at(-1).content, /어반 판타지와 추리물의 결합/);
    assert.match(x.app.s.thread.at(-1).content, /대화 답변\(원고 변경 없음\)으로 반영/);

    // 2) Choosing "retry" sends one pointed JSON retry and parses the response.
    x.calls.length = 0;
    const responses = ['일반 설명문입니다.', JSON.stringify({ schemaVersion: 2, task: 'workshop', data: { reply: 'JSON으로 다시 답했습니다.', changes: [] } })];
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: responses.shift() }; };
    x.app.confirmPlainReply = async () => 'retry';
    x.app.s.requests.workshop = '계속 논의하자';
    await x.app.sendRequest();
    assert.equal(x.calls.length, 2);
    assert.match(x.calls[1].messages.at(-1).content, /직전 응답에 JSON 객체가 없었다/);
    assert.equal(x.app.s.thread.at(-1).error, undefined);
    assert.match(x.app.s.thread.at(-1).content, /JSON으로 다시 답했습니다/);

    // 3) Choosing "stop" keeps the error without sending a second request.
    x.calls.length = 0;
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: '그냥 텍스트만 보냅니다.' }; };
    x.app.confirmPlainReply = async () => 'stop';
    x.app.s.requests.workshop = '다시 물어볼게';
    await x.app.sendRequest();
    assert.equal(x.calls.length, 1);
    assert.equal(x.app.s.thread.at(-1).error, true);
    assert.match(x.app.s.thread.at(-1).content, /재요청하지 않았습니다/);

    // 4) Non-workshop task also opens confirmPlainReply(raw, task): 'reply' saves plain conversation without draft changes,
    // and 'stop' leaves an error bubble with one-click recovery via [data-action="accept-plain-reply"].
    x.calls.length = 0;
    let seenTask = null;
    x.app.confirmPlainReply = async (_text, taskArg) => { seenTask = taskArg; return 'reply'; };
    x.app.task = 'description'; x.app.s.requests.description = '설명 검토해 줘';
    await x.app.sendRequest();
    assert.equal(seenTask, 'description');
    assert.equal(x.app.s.candidates.length, 0);
    assert.equal(x.app.s.draft.desc, '');
    assert.equal(x.app.s.thread.at(-1).error, undefined);
    assert.match(x.app.s.thread.at(-1).content, /설계 대화/);

    x.app.confirmPlainReply = async () => 'stop';
    x.app.s.requests.description = '다시 검토해 줘';
    await x.app.sendRequest();
    assert.equal(x.app.s.thread.at(-1).error, true);
    assert.equal(x.app.s.thread.at(-1).noJson, true);
    const acceptBtns = [...x.dom.window.document.querySelectorAll('[data-action="accept-plain-reply"]')];
    const acceptBtn = acceptBtns.at(-1);
    assert.ok(acceptBtn, 'error bubble shows one-click accept-plain-reply recovery button');
    acceptBtn.click();
    assert.equal(x.app.s.thread.at(-1).error, undefined);
    assert.equal(x.app.s.thread.at(-1).raw, undefined);
    assert.equal(x.app.s.draft.desc, '');
    assert.equal(x.app.s.candidates.length, 0);
    assert.match(x.app.s.thread.at(-1).content, /그냥 텍스트만 보냅니다/);

    // 5) Real confirmPlainReply dialog renders preview and all three buttons.
    const real = Object.getPrototypeOf(x.app).confirmPlainReply.bind(x.app);
    const pending = real('모델의 일반 문장 응답 미리보기');
    await wait();
    const modal = x.dom.window.document.querySelector('.modal');
    assert.match(modal.textContent, /JSON 형식 없이 일반 문장으로 응답했습니다/);
    assert.match(modal.textContent, /모델의 일반 문장 응답 미리보기/);
    const labels = [...modal.querySelectorAll('.modalfoot button')].map(b => b.textContent);
    assert.deepEqual(labels, ['중단', 'JSON으로 다시 요청', '대화 답변으로 받기']);
    button(x.dom, '대화 답변으로 받기').click();
    assert.equal(await pending, 'reply');
  } finally { x.close(); }
});

test('sendRequest transparently normalizes bare task data with missing empty defaults and mechanical slips in one call', async () => {
  const x = await make();
  try {
    x.app.task = 'lorebook'; x.app.s.requests.lorebook = '로어북 하나 추가해 줘';
    x.app.api.runLLMModel = async (opts) => {
      x.calls.push(opts);
      return { type: 'success', result: '{\n  // 로어북\n  "upsert": [{ "ref": null, "entry": { "key": "세계", "content": "첫 줄\n둘째 줄" } }],\n}' };
    };
    await x.app.sendRequest();
    assert.equal(x.calls.length, 1);
    assert.equal(x.app.s.candidates.length, 1);
    assert.equal(x.app.s.candidates[0].packet.repairs, undefined);
    assert.equal(x.app.s.candidates[0].packet.data.upsert[0].entry.content, '첫 줄\n둘째 줄');
    assert.deepEqual(x.app.s.candidates[0].packet.data.remove, []);
    assert.match(x.app.s.thread.at(-1).content, /주석 1개 제거.*문자열 안 제어문자 1개 이스케이프.*후행 쉼표 1개 제거.*누락된 응답 봉투.*누락된 빈 목록\(remove\) 보완/);
  } finally { x.close(); }
});

test('v1.2.4 UI regressions: {{user}} plain reply opens confirmPlainReply and file picker does not drop slow selections on window focus', async () => {
  const x = await make();
  try {
    x.app.settings.responseFormat = 'json';
    // Plain prose containing {{user}} and {{char}} must open confirmPlainReply in workshop.
    x.app.task = 'workshop'; x.app.s.requests.workshop = '도입부 아이디어';
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: '{{user}}와 {{char}}가 비 오는 정거장에서 만나는 도입부를 추천합니다.' }; };
    let seen = null;
    x.app.confirmPlainReply = async (text) => { seen = text; return 'reply'; };
    await x.app.sendRequest();
    assert.equal(seen, '{{user}}와 {{char}}가 비 오는 정거장에서 만나는 도입부를 추천합니다.');
    assert.equal(x.app.s.thread.at(-1).error, undefined);
    assert.match(x.app.s.thread.at(-1).content, /대화 답변\(원고 변경 없음\)으로 반영/);

    // File picker survives window focus returning well before the change event fires.
    const firstPick = x.app.file('.charx');
    const firstInput = x.dom.window.document.querySelector('input[type=file][accept=".charx"]');
    assert.ok(firstInput);
    x.dom.window.dispatchEvent(new x.dom.window.Event('focus'));
    await new Promise(r => setTimeout(r, 450));
    assert.ok(firstInput.isConnected, 'file input must stay alive while waiting for slow file selection');
    const fakeFile = { name: 'big.charx', size: 1024 };
    Object.defineProperty(firstInput, 'files', { value: [fakeFile], configurable: true });
    firstInput.dispatchEvent(new x.dom.window.Event('change'));
    assert.equal(await firstPick, fakeFile);
    assert.equal(firstInput.isConnected, false);

    // Opening another picker or destroying the app cleans up an unsettled picker.
    const secondPick = x.app.file('.charx');
    const thirdPick = x.app.file('.charx');
    assert.equal(await secondPick, null);
    assert.equal(x.dom.window.document.querySelectorAll('input[type=file][accept=".charx"]').length, 1);
    x.app.destroy();
    assert.equal(await thirdPick, null);
    assert.equal(x.dom.window.document.querySelectorAll('input[type=file][accept=".charx"]').length, 0);
  } finally { x.close(); }
});

test('v1.2.5 UI regressions: JS-style JSON prompts syntax retry instead of plain reply, and file picker uses focus fallback only when cancel is unsupported', async () => {
  const x = await make();
  try {
    // Workshop response with single-quoted JSON must prompt syntax retry, never confirmPlainReply.
    x.app.task = 'workshop'; x.app.s.requests.workshop = '장르 정리해 줘';
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: "{'schemaVersion': 2, 'task': 'workshop', 'data': {'reply': '안녕', 'changes': []}}" }; };
    let plainOpened = false, retryPurpose = null;
    x.app.confirmPlainReply = async () => { plainOpened = true; return 'reply'; };
    x.app.confirmRetry = async (purpose) => { retryPurpose = purpose; return false; };
    await x.app.sendRequest();
    assert.equal(plainOpened, false);
    assert.match(retryPurpose, /JSON 문법이 깨졌습니다/);

    // Modern browser ('oncancel' in input): focus never triggers timer cancel; explicit cancel event settles immediately.
    const modernPick = x.app.file('.charx', 30);
    const modernInput = x.dom.window.document.querySelector('input[type=file][accept=".charx"]');
    x.dom.window.dispatchEvent(new x.dom.window.Event('focus'));
    await new Promise(r => setTimeout(r, 80));
    assert.ok(modernInput.isConnected, 'modern browser with oncancel must not cancel via focus timer');
    modernInput.dispatchEvent(new x.dom.window.Event('cancel'));
    assert.equal(await modernPick, null);
    assert.equal(modernInput.isConnected, false);

    // Legacy browser (!('oncancel' in input)): focus fallback unlocks cancelled picker after cancelFallbackMs.
    const proto = x.dom.window.HTMLElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'oncancel');
    delete proto.oncancel;
    try {
      const legacyPick = x.app.file('.charx', 50);
      x.dom.window.dispatchEvent(new x.dom.window.Event('focus'));
      assert.equal(await legacyPick, null);
      assert.equal(x.dom.window.document.querySelectorAll('input[type=file][accept=".charx"]').length, 0);
    } finally {
      if (desc) Object.defineProperty(proto, 'oncancel', desc);
    }
  } finally { x.close(); }
});

test('v1.2.6 UI regressions: workshop plain prose containing CSS rules or {hp: 10} opens confirmPlainReply instead of syntax retry', async () => {
  const x = await make();
  try {
    x.app.settings.responseFormat = 'json';
    const replyText = '상태창은 .status { color: red; text-align: center; }로 꾸미고 변수는 {hp: 10, mp: 5}처럼 잡으면 좋습니다.';
    x.app.task = 'workshop'; x.app.s.requests.workshop = '상태창 디자인 방향 추천해 줘';
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: replyText }; };
    let seenPlain = null, retryOpened = false;
    x.app.confirmPlainReply = async (text) => { seenPlain = text; return 'reply'; };
    x.app.confirmRetry = async () => { retryOpened = true; return false; };
    await x.app.sendRequest();
    assert.equal(retryOpened, false);
    assert.equal(seenPlain, replyText);
    assert.equal(x.app.s.thread.at(-1).error, undefined);
    assert.match(x.app.s.thread.at(-1).content, /대화 답변\(원고 변경 없음\)으로 반영/);
  } finally { x.close(); }
});

test('Astra B1: host reorder save invalidates stale proposal and undo invalidates unrelated proposal despite revision reuse', async () => {
  const { composeMessages, defaultPrompt } = await import('../src/core.js');
  const x = await make();
  try {
    // 1) Undo invalidates unrelated proposal b even though revision resets, and composeMessages excludes it.
    x.app.task = 'description';
    x.app.s.draft.desc = 'orig';
    x.app.s.requests.description = 'change a';
    x.app.touch();
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'cand-a' } }) });
    await x.app.sendRequest();
    const candA = x.app.s.candidates[0];
    x.app.s.requests.description = 'change b';
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'cand-b' } }) });
    await x.app.sendRequest();
    const candB = x.app.s.candidates[1];
    assert.ok(x.app.candidateValid(candA) && x.app.candidateValid(candB));

    await x.app.applyCandidate(candA);
    x.app.undoApplied();
    assert.equal(x.app.candidateValid(candA), true, 'undone candidate remains reviewable');
    assert.equal(candB.invalidated, true, 'unrelated proposal must be invalidated on undo');
    assert.equal(x.app.candidateValid(candB), false, 'revision reuse must never reactivate unrelated proposal');
    const msgs = composeMessages(x.app.s, 'description', 'next', defaultPrompt('description'));
    const joined = msgs.map(m => m.content).join('\n');
    assert.doesNotMatch(joined, /cand-b/, 'invalidated proposal must not leak into composeMessages');
    assert.match(joined, /cand-a/, 'valid undone proposal stays visible');

    // 2) Host merge rebase during saveHost increments revision & draftGen and invalidates stale proposals.
    const hostChar = { ...newSession().draft, chaId: 'c1', name: 'Hero', desc: 'base', personality: 'base-p' };
    const loaded = { ...newSession(), targetId: 'c1', draft: { ...hostChar, desc: 'my-desc' }, base: editable(hostChar) };
    await x.app.replaceSession(loaded);
    x.app.task = 'description';
    x.app.s.requests.description = 'make proposal';
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'stale-proposal' } }) });
    await x.app.sendRequest();
    const preSaveCand = x.app.s.candidates[0];
    assert.equal(x.app.candidateValid(preSaveCand), true);
    let current = { ...hostChar, personality: 'host-updated-p' };
    x.app.api.getDatabase = async () => ({ characters: [{ chaId: 'other' }, current] });
    x.app.api.getCharacterFromIndex = async (idx) => idx === 1 ? structuredClone(current) : { chaId: 'other' };
    x.app.api.setCharacterToIndex = async (idx, next) => { assert.equal(idx, 1); current = structuredClone(next); };
    x.app.confirm = async () => true;
    await x.app.saveHost();
    assert.equal(x.app.s.draft.personality, 'host-updated-p');
    assert.equal(x.app.candidateValid(preSaveCand), false, 'host rebase must invalidate pre-save proposal');
  } finally { x.close(); }
});

test('Astra M3: tail delete suspends linked candidate, restore brings it back, failed resend preserves state, commit clears suspended', async () => {
  const x = await make();
  try {
    x.app.task = 'description';
    x.app.s.draft.desc = '초안';
    x.app.s.requests.description = '설명 수정 요청';
    x.app.touch();
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: '수정된 설명' } }) });
    await x.app.sendRequest();
    const cand = x.app.s.candidates[0];
    assert.equal(x.app.s.thread.length, 2);

    // Delete assistant message -> linked candidate is suspended, hidden from pending list, stashed for restore.
    x.app.deleteLastMessage();
    assert.equal(x.app.s.thread.length, 1);
    assert.equal(cand.suspended, true);
    assert.equal(x.app.candidateValid(cand), false);
    assert.equal(x.app.s.deletedTailStash.length, 1);
    assert.ok(x.dom.window.document.querySelector('.recovery-bar'));

    // Restore brings message and candidate back.
    x.app.restoreLastDeleted();
    assert.equal(x.app.s.thread.length, 2);
    assert.equal(cand.suspended, undefined);
    assert.equal(x.app.candidateValid(cand), true);

    // Delete again and test failed resend preflight preserves thread, stash, and unrelated composer text.
    x.app.deleteLastMessage();
    x.app.s.requests.description = '작성 중이던 초안';
    const origLimit = x.app.settings.maxInputChars;
    x.app.settings.maxInputChars = 10;
    await assert.rejects(() => x.app.resendLastUser(), /한도/);
    assert.equal(x.app.s.thread.length, 1);
    assert.equal(x.app.s.deletedTailStash.length, 1);
    assert.equal(x.app.s.requests.description, '작성 중이던 초안');
    x.app.settings.maxInputChars = origLimit;

    // Commit permanently removes suspended candidates and clears stash.
    await x.app.commitDeleted();
    assert.equal(x.app.s.deletedTailStash.length, 0);
    assert.equal(x.app.s.candidates.length, 0);
  } finally { x.close(); }
});

test('v1.3.0 UI smoke: otherAx selector, health check repair/dialog, and cross-character porting dialog', async () => {
  const x = await make();
  try {
    const doc = x.dom.window.document;
    const modelSel = doc.querySelector('select[aria-label="LLM 모델"]');
    assert.ok([...modelSel.options].some(o => o.value === 'otherAx'));
    modelSel.value = 'otherAx';
    modelSel.dispatchEvent(new x.dom.window.Event('change'));
    await wait();
    assert.equal(x.app.settings.model, 'otherAx');

    // Health check detects orphan lorebook and repairs safely.
    x.app.s.draft.globalLore = [{ comment: '고아', key: 'k', content: 'c', folder: 'missing-folder' }];
    x.app.touch();
    const healthPromise = x.app.showHealthCheck();
    await wait();
    assert.match(doc.querySelector('.modal').textContent, /고아 로어북/);
    button(x.dom, '고아 로어북 최상위 복구').click();
    await healthPromise;
    assert.equal(x.app.s.draft.globalLore[0].folder, undefined);

    // Cross-character porting imports selected lorebook from another character.
    const src = { ...newSession().draft, chaId: 'src-1', name: '원본봇', globalLore: [{ comment: '이식항목', key: 'port', content: '이식 본문', secondkey: '' }] };
    x.app.api.getDatabase = async () => ({ characters: [src] });
    const portPromise = x.app.showPortFromCharacter();
    await wait();
    button(x.dom, '원본봇').click();
    await wait();
    const portModal = doc.querySelector('.modal');
    assert.match(portModal.textContent, /이식항목/);
    const loreCheckbox = [...portModal.querySelectorAll('.port-list input[type=checkbox]')][0];
    loreCheckbox.checked = true;
    loreCheckbox.dispatchEvent(new x.dom.window.Event('change'));
    button(x.dom, '선택 항목 가져오기').click();
    await portPromise;
    assert.ok(x.app.s.draft.globalLore.some(e => e.comment === '이식항목'));
    assert.equal(x.app.s.loreIncluded.length, x.app.s.draft.globalLore.length);
  } finally { x.close(); }
});

test('Astra B1: resend, edited resend, and failed retry transmit the intended text (never unrelated composer) and keep recovery state on preflight failure', async () => {
  const x = await make();
  try {
    x.app.task = 'description';
    x.app.s.draft.desc = 'orig';
    x.app.s.requests.description = 'FIRST_MSG_MARK';
    x.app.touch();
    x.app.api.runLLMModel = async (opts) => {
      x.calls.push(opts);
      return { type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'first-resp' } }) };
    };
    await x.app.sendRequest();
    assert.equal(x.app.s.thread.length, 2);

    // Put an unrelated draft in composer, delete assistant reply, edit last user message, and resend.
    x.app.s.requests.description = 'NOT_SENT_COMPOSER_MARK';
    x.app.deleteLastMessage();
    x.app.startEditLastUser();
    const editBox = x.dom.window.document.querySelector('.user-edit-textarea');
    editBox.value = 'ACTUAL_EDIT_MARK';
    x.calls.length = 0;
    await x.app.submitEditedLastUser();
    assert.equal(x.calls.length, 1);
    const editPayload = x.calls[0].messages.map(m => m.content).join('\n');
    assert.match(editPayload, /ACTUAL_EDIT_MARK/);
    assert.doesNotMatch(editPayload, /NOT_SENT_COMPOSER_MARK/);
    assert.equal(x.app.s.requests.description, 'NOT_SENT_COMPOSER_MARK');

    // Failed retry also sends the recorded user message, never the composer draft.
    x.app.s.thread.push(
      { id: 'u-retry', role: 'user', task: 'description', content: 'RETRY_USER_MARK' },
      { id: 'err-1', role: 'assistant', task: 'description', content: '실패', error: true },
    );
    x.calls.length = 0;
    await x.app.retryFailedLast();
    const retryPayload = x.calls[0].messages.map(m => m.content).join('\n');
    assert.match(retryPayload, /RETRY_USER_MARK/);
    assert.doesNotMatch(retryPayload, /NOT_SENT_COMPOSER_MARK/);

    // Oversized unrelated composer draft must NOT cause resend preflight failure or clear thread/stash.
    x.app.deleteLastMessage();
    x.app.s.requests.description = 'X'.repeat(50000);
    const origLimit = x.app.settings.maxInputChars;
    x.app.settings.maxInputChars = 30000;
    x.calls.length = 0;
    await x.app.resendLastUser();
    assert.equal(x.calls.length, 1);
    assert.doesNotMatch(x.calls[0].messages.map(m => m.content).join('\n'), /XXXXX/);
    x.app.settings.maxInputChars = origLimit;

    // Real preflight failure on resend itself preserves thread and recovery stash intact.
    x.app.deleteLastMessage();
    const beforeLen = x.app.s.thread.length;
    const beforeStash = x.app.s.deletedTailStash.length;
    x.app.settings.maxInputChars = 10;
    await assert.rejects(() => x.app.resendLastUser(), /한도/);
    assert.equal(x.app.s.thread.length, beforeLen);
    assert.equal(x.app.s.deletedTailStash.length, beforeStash);
  } finally { x.close(); }
});

test('Astra M1 & M9: concurrent host edit is preserved across saves and first save rebinds compatible proposals', async () => {
  const { composeMessages, defaultPrompt } = await import('../src/core.js');
  const x = await make();
  try {
    // M9: first registration of new manuscript rebinds compatible targetId=null proposal to new chaId.
    x.app.task = 'description';
    x.app.s.draft.desc = 'new-bot-desc';
    x.app.s.requests.description = 'proposal';
    x.app.touch();
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'PROPOSAL_REBOUND' } }) });
    await x.app.sendRequest();
    const cand = x.app.s.candidates[0];
    assert.equal(cand.targetId, null);
    let stored = [];
    x.app.api.getDatabase = async () => ({ characters: stored });
    x.app.api.setDatabaseLite = async (db) => { stored = structuredClone(db.characters); };
    x.app.api.setDatabase = async (db) => { stored = structuredClone(db.characters); };
    x.app.api.getCharacterFromIndex = async (i) => structuredClone(stored[i]);
    x.app.api.setCharacterToIndex = async (i, c) => { stored[i] = structuredClone(c); };
    x.app.confirm = async () => true;
    await x.app.saveHost();
    assert.equal(x.app.s.targetId, cand.targetId);
    assert.equal(x.app.candidateValid(cand), true);
    assert.match(composeMessages(x.app.s, 'description', 'next', defaultPrompt('description')).map(m => m.content).join('\n'), /PROPOSAL_REBOUND/);

    // M1: concurrent host edit while save is in flight is preserved on the next save.
    let resolveWrite;
    const hostChar = { ...newSession().draft, chaId: 'c-m1', name: 'Hero', desc: 'd0', personality: 'host0' };
    stored = [{ ...structuredClone(hostChar), personality: 'host1' }];
    const loaded = { ...newSession(), targetId: 'c-m1', draft: { ...hostChar, desc: 'd1' }, base: editable(hostChar) };
    await x.app.replaceSession(loaded);
    x.app.api.getCharacterFromIndex = async (i) => structuredClone(stored[i]);
    x.app.api.setCharacterToIndex = async (i, next) => new Promise((resolve) => {
      resolveWrite = () => { stored[i] = structuredClone(next); resolve(); };
    });
    const firstSave = x.app.saveHost();
    await wait();
    x.app.setField('scenario', 'user-concurrent-scenario');
    resolveWrite();
    await firstSave;
    assert.equal(x.app.s.draft.personality, 'host1');
    assert.equal(x.app.s.draft.scenario, 'user-concurrent-scenario');
    // Second save must NOT overwrite host1 back to host0.
    x.app.api.setCharacterToIndex = async (i, next) => { stored[i] = structuredClone(next); };
    await x.app.saveHost();
    assert.equal(stored[0].personality, 'host1');
    assert.equal(stored[0].scenario, 'user-concurrent-scenario');
  } finally { x.close(); }
});

test('Astra M2 & M8: scoped regex rejects backgroundHTML and confirmed retry preserves attached files', async () => {
  const x = await make();
  try {
    // M2: scoped regex request rejects global backgroundHTML change.
    x.app.task = 'regex';
    x.app.scopeOnly = true;
    x.app.s.draft.customscript = [{ comment: 'R1', in: 'a', out: 'b', type: 'editdisplay', flag: 'g', ableFlag: true }];
    x.app.s.selected.regex = 0;
    x.app.s.requests.regex = 'R1 수정';
    x.app.touch();
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'regex', data: { upsert: [], remove: [], backgroundHTML: '<style>.hack{}</style>' } }) });
    await x.app.sendRequest();
    assert.equal(x.app.s.candidates.length, 0);
    assert.match(x.app.s.thread.at(-1).content, /backgroundHTML/);

    // M8: confirmed retry after truncated response keeps attached files in retry call.
    x.app.task = 'description';
    x.app.scopeOnly = false;
    x.app.s.requests.description = '파일 참고해서 설명';
    x.app.s.requestFiles = { description: [{ id: 'f1', name: 'notes.md', ext: '.md', mime: 'text/markdown', size: 20, lines: 1, content: 'ATTACHED_FILE_M8' }] };
    x.calls.length = 0;
    const replies = [
      '{"schemaVersion":2,"task":"description","data":{"text":"잘림',
      JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: '완성 설명' } }),
    ];
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: replies.shift() }; };
    await x.app.sendRequest();
    assert.equal(x.calls.length, 2);
    assert.match(x.calls[0].messages.map(m => m.content).join('\n'), /ATTACHED_FILE_M8/);
    assert.match(x.calls[1].messages.map(m => m.content).join('\n'), /ATTACHED_FILE_M8/);
  } finally { x.close(); }
});

test('Astra M4, N1, N5, N7, N8: autoCompact opt-in/limit, no null text nodes, destroy stops compaction, health check appends, audio gated', async () => {
  const x = await make();
  try {
    const doc = x.dom.window.document;
    // M4: autoCompact defaults to false.
    assert.equal(x.app.settings.autoCompact, false);

    // N1: no literal "null" text nodes inside .conversation or .jobbar.
    const textNodes = (root) => {
      const w = doc.createTreeWalker(root, x.dom.window.NodeFilter.SHOW_TEXT);
      const out = [];
      let n;
      while ((n = w.nextNode())) if (n.nodeValue === 'null') out.push(n);
      return out;
    };
    assert.deepEqual(textNodes(doc.querySelector('.conversation')), []);
    x.app.job = { label: '테스트', start: Date.now() };
    x.app.jobStatus();
    assert.deepEqual(textNodes(x.app.jobEl), []);
    x.app.job = null;
    x.app.jobStatus();

    // N8: sending with notifications disabled never allocates AudioContext.
    let audioAlloc = 0;
    x.dom.window.AudioContext = class { constructor() { audioAlloc++; } close() {} };
    doc.querySelector('[data-action="send-request"]').dispatchEvent(new x.dom.window.Event('pointerdown'));
    assert.equal(audioAlloc, 0);

    // N7: health check 'ask' appends to nonempty workshop request instead of overwriting.
    x.app.s.requests.workshop = 'EXISTING_WORKSHOP_DRAFT';
    x.app.s.draft.globalLore = [{ key: '', content: 'x' }];
    const hp = x.app.showHealthCheck();
    await wait();
    button(x.dom, '설계 대화에 수정 요청 보내기').click();
    await hp;
    assert.match(x.app.s.requests.workshop, /^EXISTING_WORKSHOP_DRAFT\n\n/);

    // M4: previewRequest discloses auto-compaction when enabled, and compactThread enforces maxInputChars.
    x.app.settings.autoCompact = true;
    x.app.settings.compactThresholdChars = 100;
    x.app.settings.maxInputChars = 12000;
    x.app.s.thread = Array.from({ length: 8 }, (_, i) => ({ id: 't' + i, role: i % 2 ? 'assistant' : 'user', content: '가'.repeat(3000) }));
    const prev = x.app.previewRequest('workshop');
    assert.ok(prev.notes.some(n => /자동 요약 활성/.test(n)));
    x.calls.length = 0;
    const { compactThread } = await import('../src/compaction.js');
    const cRes = await compactThread({
      api: x.app.api,
      callModelFn: async (_api, msgs) => { x.calls.push(msgs); return '요약됨'; },
      thread: x.app.s.thread,
      keepRecent: 2,
      maxInputChars: 2000,
    });
    assert.equal(cRes.ok, true);
    if (x.calls.length) {
      const sentLen = x.calls[0].reduce((n, m) => n + m.content.length, 0);
      assert.ok(sentLen <= 2000);
    } else assert.equal(cRes.usedFallback, true);

    // N5: destroy() during auto-compaction cancels before main model call can dispatch.
    x.app.s.requests.workshop = '요약 후 메인 요청';
    x.app.s.thread = Array.from({ length: 8 }, (_, i) => ({ id: 'd' + i, role: i % 2 ? 'assistant' : 'user', content: '나'.repeat(400) }));
    x.app.settings.compactThresholdChars = 100;
    x.app.settings.maxInputChars = 100000;
    let finishCompact;
    x.calls.length = 0;
    x.app.api.runLLMModel = async (opts) => {
      x.calls.push(opts);
      if (x.calls.length === 1) return new Promise((resolve) => { finishCompact = () => resolve({ type: 'success', result: '요약 결과' }); });
      return { type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'workshop', data: { reply: 'BAD_MAIN_CALL', changes: [] } }) };
    };
    const sending = x.app.sendRequest();
    await wait();
    assert.equal(x.calls.length, 1);
    x.app.destroy();
    finishCompact?.();
    await sending;
    assert.equal(x.calls.length, 1, 'destroy() during compaction must never dispatch main model call');
  } finally { x.close(); }
});

test('Astra M1 & M9 follow-up: host-deleted FIELDS stay deleted across saves and recoverable proposals stay valid across first save', async () => {
  const x = await make();
  try {
    // M1: host deletions of non-OPTIONAL FIELDS (image, replaceGlobalNote) survive both ordinary and concurrent-edit saves.
    const hostChar = { ...newSession().draft, chaId: 'c-del', name: 'Hero', desc: 'd0', image: 'old-img.png', replaceGlobalNote: 'old-note' };
    const afterHostDelete = structuredClone(hostChar);
    delete afterHostDelete.image;
    delete afterHostDelete.replaceGlobalNote;
    let stored = [structuredClone(afterHostDelete)];
    let resolveWrite;
    const loaded = { ...newSession(), targetId: 'c-del', draft: { ...structuredClone(hostChar), desc: 'd1' }, base: editable(hostChar) };
    await x.app.replaceSession(loaded);
    x.app.api.getDatabase = async () => ({ characters: stored });
    x.app.api.getCharacterFromIndex = async (i) => structuredClone(stored[i]);
    x.app.api.setCharacterToIndex = async (i, next) => new Promise((resolve) => {
      resolveWrite = () => { stored[i] = structuredClone(next); resolve(); };
    });
    x.app.confirm = async () => true;
    const p1 = x.app.saveHost();
    await wait();
    x.app.setField('scenario', 'concurrent-edit');
    resolveWrite();
    await p1;
    assert.equal(Object.hasOwn(x.app.s.draft, 'image'), false);
    assert.equal(Object.hasOwn(x.app.s.draft, 'replaceGlobalNote'), false);
    x.app.api.setCharacterToIndex = async (i, next) => { stored[i] = structuredClone(next); };
    await x.app.saveHost();
    assert.equal(Object.hasOwn(stored[0], 'image'), false);
    assert.equal(Object.hasOwn(stored[0], 'replaceGlobalNote'), false);

    // Ordinary (non-concurrent) save also clears host-deleted fields.
    const hostChar2 = { ...newSession().draft, chaId: 'c-del2', name: 'Hero2', desc: 'd0', image: 'img2.png', replaceGlobalNote: 'note2' };
    const del2 = structuredClone(hostChar2);
    delete del2.image;
    delete del2.replaceGlobalNote;
    stored = [structuredClone(del2)];
    await x.app.replaceSession({ ...newSession(), targetId: 'c-del2', draft: { ...structuredClone(hostChar2), desc: 'd1' }, base: editable(hostChar2) });
    await x.app.saveHost();
    assert.equal(Object.hasOwn(x.app.s.draft, 'image'), false);
    assert.equal(Object.hasOwn(x.app.s.draft, 'replaceGlobalNote'), false);

    // M9 (a): temporarily deleted (suspended) proposal remains valid when restored after first registration.
    await x.app.replaceSession(newSession());
    x.app.task = 'description';
    x.app.s.draft.desc = 'orig';
    x.app.s.requests.description = 'p1';
    x.app.touch();
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'cand-susp' } }) });
    await x.app.sendRequest();
    const suspCand = x.app.s.candidates[0];
    x.app.deleteLastMessage();
    assert.equal(suspCand.suspended, true);
    stored = [];
    x.app.api.setDatabaseLite = async (db) => { stored = structuredClone(db.characters); };
    x.app.api.setDatabase = async (db) => { stored = structuredClone(db.characters); };
    await x.app.saveHost();
    assert.equal(suspCand.targetId, x.app.s.targetId);
    x.app.restoreLastDeleted();
    assert.equal(x.app.candidateValid(suspCand), true);

    // M9 (b): applied proposal with active undo remains valid when undone after first registration.
    await x.app.replaceSession(newSession());
    x.app.task = 'description';
    x.app.s.draft.desc = 'before-apply';
    x.app.s.requests.description = 'p2';
    x.app.touch();
    x.app.api.runLLMModel = async () => ({ type: 'success', result: JSON.stringify({ schemaVersion: 2, task: 'description', data: { text: 'after-apply' } }) });
    await x.app.sendRequest();
    const undoCand = x.app.s.candidates[0];
    await x.app.applyCandidate(undoCand);
    stored = [];
    await x.app.saveHost();
    assert.equal(undoCand.targetId, x.app.s.targetId);
    x.app.undoApplied();
    assert.equal(x.app.candidateValid(undoCand), true);
  } finally { x.close(); }
});

test('v1.3.0 expansion UI: retained features intact, budget card, local CBS preview, simulator, lore controls, emotions, and pre-export gate', async () => {
  const x = await make();
  try {
    const doc = x.dom.window.document;
    // Retained features: autoCompact setting, notification setting, bias editor, postHistoryInstructions, host CBS preview.
    x.app.s.tab = 'description';
    x.app.render();
    assert.match(doc.body.textContent, /postHistoryInstructions/);
    assert.match(doc.body.textContent, /로짓 바이어스/);
    assert.ok([...doc.querySelectorAll('select')].some((el) => el.getAttribute('aria-label') === '깊이 프롬프트 역할'));

    // Overview budget card
    x.app.s.tab = 'overview';
    x.app.render();
    assert.ok(doc.querySelector('.budget-card'));

    // Greeting has BOTH local draft CBS preview AND preserved host CBS preview.
    x.app.s.tab = 'greeting';
    x.app.s.draft.name = '유나';
    x.app.s.draft.firstMessage = '{{char}}: 안녕 {{getvar::m}}';
    x.app.s.draft.defaultVariables = 'm=반가워';
    x.app.render();
    assert.match(doc.body.textContent, /원고 기준 로컬 CBS 미리보기/);
    assert.match(doc.body.textContent, /호스트 CBS 텍스트 미리보기/);
    doc.querySelector('[data-action="local-cbs-preview"]').click();
    await wait();
    assert.match(doc.querySelector('.cbs-local-box pre').textContent, /유나: 안녕 반가워/);

    // Lorebook has activationPercent, case_sensitive, budget card, and simulator modal.
    x.app.s.tab = 'lorebook';
    x.app.s.draft.globalLore = [{ comment: '항구', key: '항구', content: '달빛 항구', insertorder: 100, mode: 'normal', alwaysActive: false, selective: false }];
    x.app.render();
    assert.match(doc.body.textContent, /발동 확률/);
    assert.match(doc.body.textContent, /대소문자 구분/);
    assert.ok(doc.querySelector('[data-action="lore-simulator"]'));
    const sim = x.app.showLoreSimulator();
    await wait();
    assert.match(doc.querySelector('.modal').textContent, /로어북 활성화 시뮬레이터/);
    [...doc.querySelectorAll('.modal .modalfoot button')].find((b) => b.textContent === '닫기').click();
    await sim;

    // Lua tab shows read-only lowLevelAccess status pill.
    x.app.s.tab = 'lua';
    x.app.render();
    assert.equal(doc.querySelector('.badge-lowlevel').dataset.lowlevel, 'false');

    // Assets tab shows viewScreen select and emotionImages controls.
    x.app.s.tab = 'assets';
    x.app.s.draft.emotionImages = [['happy', 'emo/happy.png']];
    x.app.render();
    assert.ok(doc.querySelector('select[aria-label="화면 표시 모드"]'));
    assert.ok(doc.querySelector('[data-emotion-row]'));

    // Pre-export gate blocks empty emotion path before downloading.
    x.app.s.draft.emotionImages = [['broken', '']];
    const blocked = x.app.confirmPreExport(x.app.s.draft, x.app.s.cardMeta, 'charx');
    await wait();
    assert.match(doc.querySelector('.modal').textContent, /내보내기 차단/);
    [...doc.querySelectorAll('.modal .modalfoot button')].find((b) => b.textContent === '닫기').click();
    assert.equal(await blocked, false);
  } finally { x.close(); }
});

test('Astra Phase 2 audit UI fixes: chooseCardOrModule completes all formats & cancels cleanly (B1/M2/M3), hydrated save stays intact (M1), asset renames stay editable/deletable (M7), zero budget refreshes live (N5)', async () => {
  const { exportJsonCard, exportPngCard, exportRisumModule } = await import('../src/card-io.js');
  const { exportCharx } = await import('../src/charx.js');
  const { blankCharacter, clone, sessionFromCharacter } = await import('../src/core.js');
  const x = await make();
  try {
    const doc = x.dom.window.document;
    let savedAssets = 0;
    const samplePng = Uint8Array.from([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1,
      8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84, 120, 156, 99, 0, 1, 0,
      0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ]);
    x.app.api.saveAsset = async () => { savedAssets++; return 'asset-' + savedAssets; };
    x.app.api.readImage = async () => samplePng;
    x.app.confirm = async () => true;

    const orig = blankCharacter();
    orig.name = '모듈봇';
    orig.additionalAssets = [['logo', 'p1', 'png']];
    orig.triggerscript = [
      { comment: 'cond', type: 'manual', conditions: [{ type: 'var', var: 'k', value: '1', operator: '=' }], effect: [{ type: 'triggerlua', code: '-- c' }] },
      { comment: 'act', type: 'start', conditions: [], effect: [{ type: 'setvar', var: 'n', value: '1' }] },
    ];
    const jsonBytes = exportJsonCard(orig);
    const pngBytes = (await exportPngCard({}, orig)).bytes;
    const charxBytes = await exportCharx(x.app.api, orig);
    const risumBytes = await exportRisumModule(x.app.api, orig);

    // B1: .json, .png, .charx, .risum (new) all succeed without self-blocking on ioBusy.
    for (const [name, bytes] of [['c.json', jsonBytes], ['c.png', pngBytes], ['c.charx', charxBytes], ['c.risum', risumBytes]]) {
      x.app.file = async () => ({ name, size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
      x.app.dialog = async () => 'new';
      savedAssets = 0;
      await x.app.chooseCardOrModule();
      assert.equal(x.app.s.draft.name, name === 'c.risum' ? '모듈봇 Module' : '모듈봇');
    }

    // M3: Cancelling .risum performs ZERO saveAsset writes.
    x.app.file = async () => ({ name: 'cancel.risum', size: risumBytes.length, arrayBuffer: async () => risumBytes.buffer.slice(risumBytes.byteOffset, risumBytes.byteOffset + risumBytes.byteLength) });
    x.app.dialog = async () => null;
    savedAssets = 0;
    await x.app.chooseCardOrModule();
    assert.equal(savedAssets, 0);

    // M2: Merging .risum preserves conditional Lua and non-Lua triggers + undo works.
    x.app.s.draft = blankCharacter();
    x.app.s.draft.name = '대상';
    x.app.dialog = async () => 'merge';
    await x.app.chooseCardOrModule();
    assert.equal(x.app.s.draft.triggerscript.length, 2);
    assert.equal(x.app.s.draft.triggerscript.find((t) => t.comment === 'cond').conditions.length, 1);
    assert.ok(x.app.s.draft.triggerscript.some((t) => t.comment === 'act' && t.effect[0].type === 'setvar'));
    x.app.undoApplied();
    assert.equal(x.app.s.draft.triggerscript.length, 0);

    // M1: Unrelated desc save keeps hydrated additionalData values in active draft.
    let hostChar = { ...blankCharacter(), chaId: 'h1', creator: '', characterVersion: '1.0', tags: [], additionalData: { creator: 'Alice', character_version: '2.0', tag: ['RPG'] } };
    x.app.api.getDatabase = async () => ({ characters: [hostChar] });
    x.app.api.getCharacterFromIndex = async () => clone(hostChar);
    x.app.api.setCharacterToIndex = async (_, next) => { hostChar = clone(next); };
    await x.app.replaceSession(sessionFromCharacter(hostChar));
    x.app.setField('desc', 'updated desc');
    await x.app.saveHost();
    assert.equal(x.app.s.draft.creator, 'Alice');
    assert.equal(x.app.s.draft.characterVersion, '2.0');
    assert.deepEqual(x.app.s.draft.tags, ['RPG']);

    // M10: Duplicate-only .risum merge performs 0 saveAsset writes and keeps active editor connected to draft.
    x.app.s.tab = 'lorebook';
    x.app.s.draft = blankCharacter();
    x.app.s.draft.additionalAssets = [['badge', 'orig-file', 'png']];
    x.app.s.draft.globalLore = [{ key: 'test', comment: 'one', content: 'prior text' }];
    const dupMod = await exportRisumModule(x.app.api, x.app.s.draft);
    x.app.file = async () => ({ name: 'dup.risum', size: dupMod.length, arrayBuffer: async () => dupMod.buffer.slice(dupMod.byteOffset, dupMod.byteOffset + dupMod.byteLength) });
    x.app.dialog = async () => 'merge';
    x.app.render();
    const oldDraftRef = x.app.s.draft;
    savedAssets = 0;
    await x.app.chooseCardOrModule();
    assert.equal(savedAssets, 0);
    assert.equal(x.app.s.draft, oldDraftRef);
    const bodyEl = doc.querySelector('[aria-label="본문"]');
    bodyEl.value = 'new text';
    bodyEl.dispatchEvent(new x.dom.window.Event('input'));
    assert.equal(x.app.s.draft.globalLore[0].content, 'new text');

    // M7: Asset/emotion rename keeps subsequent ref edits, multi-selection, and deletions working cleanly.
    x.app.s.tab = 'assets';
    x.app.s.draft.additionalAssets = [['first', 'p1', 'png'], ['second', 'p2', 'png']];
    x.app.s.draft.emotionImages = [['happy', 'e1']];
    x.app.render();
    const setVal = (label, value) => {
      const el = doc.querySelector(`[aria-label="${label}"]`);
      el.value = value;
      el.dispatchEvent(new x.dom.window.Event('input'));
    };
    const cb1 = doc.querySelector('[aria-label="에셋 1 선택"]');
    const cb2 = doc.querySelector('[aria-label="에셋 2 선택"]');
    cb1.checked = true; cb1.dispatchEvent(new x.dom.window.Event('change'));
    cb2.checked = true; cb2.dispatchEvent(new x.dom.window.Event('change'));
    setVal('에셋 1 이름', 'badge');
    setVal('에셋 1 참조', 'p1-edited');
    setVal('감정 1 이름', 'smile');
    setVal('감정 1 참조', 'e1-edited');
    assert.deepEqual(x.app.s.draft.additionalAssets[0], ['badge', 'p1-edited', 'png']);
    assert.deepEqual(x.app.s.draft.emotionImages[0], ['smile', 'e1-edited']);
    // Multi-selection survives renaming one tuple and deletes both cleanly.
    [...doc.querySelectorAll('button')].find((b) => b.textContent === '선택 삭제').click();
    await wait();
    assert.equal(x.app.s.draft.additionalAssets.length, 0);
    doc.querySelector('[data-emotion-row] button').click();
    await wait();
    assert.equal(x.app.s.draft.emotionImages.length, 0);

    // N5: Zero tokenBudget updates live budget card to '0 (예산 없음)' immediately.
    x.app.s.tab = 'lorebook';
    x.app.s.draft.globalLore = [{ comment: 'L', key: 'k', content: 'body' }];
    x.app.render();
    const bud = doc.querySelector('[aria-label*="tokenBudget"]');
    bud.value = '0';
    bud.dispatchEvent(new x.dom.window.Event('input'));
    assert.match(doc.querySelector('.budget-card').textContent, /0 \(예산 없음\)/);
  } finally { x.close(); }
});

test('v1.3.1 UI responsiveness: sync buttons, partial renders, markdown cache, in-place budget card & debounce, and dirty cache', async () => {
  const { clone } = await import('../src/core.js');
  const x = await make();
  try {
    const doc = x.dom.window.document;
    // 1. Seed a markdown assistant message and check partial rendering + WeakMap cache.
    const msg = { id: 'm1', role: 'assistant', task: 'workshop', content: '안녕 **세상**\n\n```lua\nlocal a = 1\n```' };
    x.app.s.thread.push(msg);
    x.app.render();

    const headerBefore = doc.querySelector('.topbar');
    const toolbarBefore = doc.querySelector('.toolbar');
    const chatBefore = x.app.chatEl;
    const editorBefore = x.app.editor;
    const bubbleBefore = doc.querySelector('.message.assistant .bubble');

    // Sync tab switch updates editor only — preserves header, toolbar, and chat panel (task unchanged).
    doc.querySelector('.navitem[data-tab="assets"]').click();
    assert.equal(x.app.s.tab, 'assets', 'tab switch executes synchronously');
    assert.equal(doc.querySelector('.topbar'), headerBefore);
    assert.equal(doc.querySelector('.toolbar'), toolbarBefore);
    assert.equal(x.app.chatEl, chatBefore);

    // Sync view toggle changes data-view without replacing editor or chat DOM.
    doc.querySelector('[data-view-btn="chat"]').click();
    assert.equal(x.app.workspace.dataset.view, 'chat', 'view toggle executes synchronously');
    assert.equal(x.app.editor, editorBefore);
    assert.equal(x.app.chatEl, chatBefore);

    // Chat-only rawView toggle executes synchronously, keeps editor untouched, and reuses cached markdown bubble on return.
    button(x.dom, '원문 보기').click();
    assert.equal(msg.rawView, true, 'rawView toggle executes synchronously');
    assert.equal(x.app.editor, editorBefore);
    button(x.dom, '서식 보기').click();
    assert.equal(msg.rawView, false);
    assert.equal(doc.querySelector('.message.assistant .bubble'), bubbleBefore, 'markdown bubble reused from WeakMap cache');

    // Async button disables immediately to block double-clicks.
    let resolveAsync;
    const asyncBtn = x.app.b('비동기테스트', () => new Promise((r) => { resolveAsync = r; }));
    doc.body.append(asyncBtn);
    asyncBtn.click();
    assert.equal(asyncBtn.disabled, true);
    resolveAsync();
    await wait();
    assert.equal(asyncBtn.disabled, false);
    asyncBtn.remove();

    // 2. Dirty cache stays valid on chat composer touch(false) and updates incrementally on setField.
    x.app.s.base = editable(clone(x.app.s.draft));
    x.app.s.targetId = 'c1';
    x.app.status();
    const cacheRef = x.app._dirtyCache;
    let scans = 0;
    const origSync = x.app.syncDirtyCache.bind(x.app);
    x.app.syncDirtyCache = (hint) => { scans++; return origSync(hint); };
    x.app.touch(false);
    assert.equal(x.app._dirtyCache, cacheRef);
    assert.equal(scans, 1);
    x.app.setField('desc', '변경된 설명');
    assert.equal(x.app._dirtyCache.changedTabs.has('description'), true);
    assert.equal(x.app._dirtyCache.anyDirty, true);
    x.app.syncDirtyCache = origSync;

    // 3. In-place budget card keeps DOM nodes across synchronous tokenBudget & debounced lorebook content edits.
    x.app.switchTab('lorebook');
    x.app.s.draft.globalLore = [{ comment: 'L', key: 'k', content: 'short' }];
    x.app.renderEditor();
    const cardEl = doc.querySelector('.budget-card');
    const firstStat = cardEl.querySelector('.budget-stat strong');
    const budInput = doc.querySelector('[aria-label*="tokenBudget"]');
    budInput.value = '0';
    budInput.dispatchEvent(new x.dom.window.Event('input'));
    assert.equal(doc.querySelector('.budget-card'), cardEl);
    assert.equal(cardEl.querySelector('.budget-stat strong'), firstStat);
    assert.match(cardEl.textContent, /0 \(예산 없음\)/);

    const bodyInput = doc.querySelector('[aria-label="본문"]');
    const beforeChars = cardEl.textContent;
    bodyInput.value = '아주 긴 로어북 본문 '.repeat(40);
    bodyInput.dispatchEvent(new x.dom.window.Event('input'));
    assert.ok(x.app.budgetTimer, 'lorebook typing debounces budget refresh');
    assert.equal(cardEl.textContent, beforeChars, 'not recomputed synchronously during typing');
    await new Promise((r) => setTimeout(r, 150));
    assert.notEqual(cardEl.textContent, beforeChars, 'refreshed after debounce window');
    assert.equal(cardEl.querySelector('.budget-stat strong'), firstStat);

    // Tab switch clears pending budget debounce timer (suggestion fix).
    bodyInput.value = '탭 전환 전 변경';
    bodyInput.dispatchEvent(new x.dom.window.Event('input'));
    assert.ok(x.app.budgetTimer);
    x.app.switchTab('assets');
    assert.equal(x.app.budgetTimer, null);

    // 4. Stale candidate card refreshes in-place without rebuilding chat panel (MAJOR fix).
    x.app.s.candidates.push({
      id: 'cand-live',
      sessionId: x.app.s.sessionId,
      targetId: x.app.s.targetId,
      revision: x.app.s.revision,
      promptRevision: x.app.s.promptRevision,
      draftGen: x.app.s.draftGen ?? 0,
      before: clone(x.app.s.draft),
      label: '실시간 테스트 제안',
      packet: { schemaVersion: 2, task: 'description', data: { text: '제안 설명' } },
    });
    x.app.renderChatOnly();
    const chatAfterCand = x.app.chatEl;
    assert.equal(doc.querySelector('.candidate .pill').textContent, '검토 대기');
    assert.equal(doc.querySelector('[data-action="apply-candidate"]').disabled, false);
    assert.equal(doc.querySelector('.candidate .warn').hidden, true);
    x.app.setField('desc', '다른 수정');
    assert.equal(x.app.chatEl, chatAfterCand, 'chat panel kept intact');
    assert.equal(doc.querySelector('.candidate .pill').textContent, '원고가 변경됨');
    assert.equal(doc.querySelector('[data-action="apply-candidate"]').disabled, true);
    assert.equal(doc.querySelector('.candidate .warn').hidden, false);

    // 5. Mobile header title stays synced on rename (MINOR fix).
    x.app.setField('name', '새 이름');
    assert.equal(doc.querySelector('.topbar .document-name').textContent, '새 이름');
    assert.equal(doc.querySelector('.mobile-top .document-name').textContent, '새 이름');
    assert.equal(doc.querySelector('.mobile-top .document-name').title, '새 이름');

    // 6. Hidden mobile chat preserves pre-hide scroll & updates char counter, deferring layout until setView('chat').
    const origMatchMedia = x.dom.window.matchMedia;
    x.dom.window.matchMedia = (q) => q.includes('max-width: 840px') ? { matches: true, addEventListener() {}, removeEventListener() {} } : origMatchMedia(q);
    x.app.setView('chat');
    Object.defineProperty(x.app.messagesEl, 'scrollHeight', { value: 600, configurable: true });
    Object.defineProperty(x.app.messagesEl, 'clientHeight', { value: 200, configurable: true });
    x.app.messagesEl.scrollTop = 120;
    x.app.setView('editor');
    x.app.s.requests.description = 'hello';
    x.app.switchTab('description');
    await Promise.resolve();
    assert.equal(x.app._pendingChatLayout.restoreScrollTop, 120, 'pre-hide scrollTop preserved');
    assert.equal(x.app.charCounterEl.textContent, '5자', 'char counter updates while chat is hidden');
    x.app.setView('chat');
    await Promise.resolve();
    assert.equal(x.app._pendingChatLayout, null, 'deferred layout flushed when switching to chat');
    assert.equal(x.app.messagesEl.scrollTop, 120, 'scrollTop restored on return to chat');
    x.dom.window.matchMedia = origMatchMedia;

    // destroy() clears any pending debounce timer cleanly.
    x.app.switchTab('lorebook');
    const bodyInput2 = doc.querySelector('[aria-label="본문"]');
    bodyInput2.value = '추가 변경';
    bodyInput2.dispatchEvent(new x.dom.window.Event('input'));
    assert.ok(x.app.budgetTimer);
    x.app.destroy();
    assert.equal(x.app.budgetTimer, null);
  } finally { x.close(); }
});

test('v1.3.2 DB library modal references and clones modules, characters, and personas (all 4 modes + undo) without mutating host DB', async () => {
  const x = await make();
  try {
    const doc = x.dom.window.document;
    let setDbCalls = 0;
    const hostModules = [{
      id: 'mod-world', name: '아르카디아 모듈', namespace: 'arc', description: '세계관',
      lorebook: [
        { mode: 'folder', key: '\uf000folder:mf1', comment: '지역', content: '' },
        { comment: '항구 도시', key: '항구', content: 'MOD_LORE_TEXT', folder: '\uf000folder:mf1', extentions: { risu_case_sensitive: true } },
      ],
    }];
    const hostChars = [
      { chaId: 'self-id', name: '현재 봇', globalLore: [{ comment: '자기 자신', key: 'self', content: 'SELF' }] },
      { chaId: 'other-bot', name: '다른 캐릭터', globalLore: [{ comment: '길드 규칙', key: '길드', content: 'CHAR_LORE_TEXT' }] },
    ];
    const hostPersonas = [
      { id: 'p1', name: '세린', personaPrompt: 'PERSONA_SERIN_BODY', note: 'SERIN_NOTE' },
    ];
    const origSnapshot = JSON.stringify({ hostModules, hostChars, hostPersonas });
    x.app.api.getDatabase = async (keys) => {
      if (keys.includes('modules')) return { modules: hostModules };
      if (keys.includes('characters')) return { characters: hostChars };
      if (keys.includes('personas')) return { personas: hostPersonas, selectedPersona: 0 };
      return {};
    };
    x.app.api.setDatabase = async () => { setDbCalls++; };

    const clickCheckbox = (labelSubstr) => {
      const lbl = [...doc.querySelectorAll('.modal label')].find((el) => el.textContent.includes(labelSubstr));
      assert.ok(lbl, `checkbox not found: ${labelSubstr}`);
      const cb = lbl.querySelector('input[type="checkbox"]');
      cb.checked = !cb.checked;
      cb.dispatchEvent(new x.dom.window.Event('change'));
    };

    // 1. Reference all 3 source types in one modal pass.
    x.app.s.targetId = 'self-id';
    x.app.render();
    let pending = x.app.showDbLibraryModal('modules');
    await wait();
    assert.ok(doc.querySelector('[data-db-tab="modules"]'));
    clickCheckbox('항구 도시');
    doc.querySelector('[data-db-tab="characters"]').click();
    assert.doesNotMatch(doc.querySelector('.modal').textContent, /현재 봇/);
    clickCheckbox('길드 규칙');
    doc.querySelector('[data-db-tab="personas"]').click();
    assert.match(doc.querySelector('.modal').textContent, /세린 \(현재 선택\)/);
    clickCheckbox('세린');
    doc.querySelector('[data-action="db-add-ref"]').click();
    await pending;

    assert.equal(x.app.s.externalRefs.length, 3);
    assert.equal(x.app.s.draft.globalLore.length, 0);

    // Check overview card renders & previewRequest contains all 3 active refs.
    x.app.switchTab('overview');
    const card = doc.querySelector('.ext-ref-card');
    assert.ok(card);
    assert.match(card.textContent, /3\/3개 활성/);
    const reportAll = x.app.previewRequest('workshop');
    const allText = reportAll.messages.map((m) => m.content).join('\n');
    assert.match(allText, /MOD_LORE_TEXT/);
    assert.match(allText, /CHAR_LORE_TEXT/);
    assert.match(allText, /PERSONA_SERIN_BODY/);

    // Toggle off module ref -> excluded from previewRequest, badge flips to 제외됨.
    const firstToggle = card.querySelector('.ext-ref-row input[type="checkbox"]');
    firstToggle.checked = false;
    firstToggle.dispatchEvent(new x.dom.window.Event('change'));
    assert.match(doc.querySelector('.ext-ref-card').textContent, /2\/3개 활성/);
    assert.match(doc.querySelector('.ext-ref-row .ext-ref-badge').textContent, /제외됨/);
    const reportFiltered = x.app.previewRequest('workshop');
    const filteredText = reportFiltered.messages.map((m) => m.content).join('\n');
    assert.doesNotMatch(filteredText, /MOD_LORE_TEXT/);
    assert.match(filteredText, /CHAR_LORE_TEXT/);
    assert.match(filteredText, /PERSONA_SERIN_BODY/);

    // Mention catalog cache invalidates when ext refs change and resolves @외부참고#1 safely.
    x.app.requestInput.value = '@외부참고';
    x.app.requestInput.selectionStart = 5;
    x.app.updateMentionPopup();
    assert.match(x.app.mentionPopupEl.textContent, /제외됨/);
    assert.match(x.app.mentionPopupEl.textContent, /봇로어/);
    assert.match(x.app.mentionPopupEl.textContent, /페르소나/);

    // Quick clone from overview card preserves ancestor folder (N2) + undo.
    doc.querySelector('.ext-ref-row [data-action="ext-ref-clone"]').click();
    assert.equal(x.app.s.draft.globalLore.length, 2);
    assert.equal(x.app.s.draft.globalLore[0].mode, 'folder');
    assert.equal(x.app.s.draft.globalLore[1].extentions?.risu_case_sensitive, true);
    assert.equal(x.app.s.draft.globalLore[1].folder, x.app.s.draft.globalLore[0].key);
    assert.equal(x.app.undoAvailable(), true);
    x.app.undoApplied();
    assert.equal(x.app.s.draft.globalLore.length, 0);

    // Remove one ref, then clear all.
    doc.querySelector('.ext-ref-row [data-action="ext-ref-remove"]').click();
    assert.equal(x.app.s.externalRefs.length, 2);
    doc.querySelector('[data-action="ext-ref-clear"]').click();
    assert.equal(x.app.s.externalRefs.length, 0);

    // 2. Clone module lorebook (with nested ancestor folder), character lorebook, and persona across all 4 modes.
    const cloneWithPersonaMode = async (mode, includeLore = false) => {
      const p = x.app.showDbLibraryModal(includeLore ? 'modules' : 'personas');
      await wait();
      if (includeLore) {
        clickCheckbox('항구 도시');
        doc.querySelector('[data-db-tab="characters"]').click();
        clickCheckbox('길드 규칙');
        doc.querySelector('[data-db-tab="personas"]').click();
      }
      const sel = doc.querySelector('[aria-label="페르소나 복제 위치"]');
      sel.value = mode;
      sel.dispatchEvent(new x.dom.window.Event('change'));
      clickCheckbox('세린');
      doc.querySelector('[data-action="db-clone-to-draft"]').click();
      await p;
    };

    await cloneWithPersonaMode('lorebook', true);
    // folder + module entry + char entry + persona entry = 4
    assert.equal(x.app.s.draft.globalLore.length, 4);
    assert.equal(x.app.undoAvailable(), true);
    x.app.undoApplied();
    assert.equal(x.app.s.draft.globalLore.length, 0);

    await cloneWithPersonaMode('desc', false);
    assert.match(x.app.s.draft.desc, /PERSONA_SERIN_BODY/);
    x.app.undoApplied();
    assert.equal(x.app.s.draft.desc, '');

    await cloneWithPersonaMode('brief', false);
    assert.match(x.app.s.brief, /PERSONA_SERIN_BODY/);
    x.app.undoApplied();
    assert.equal(x.app.s.brief, '');

    // M4: without an imported preset, the 'preset' destination option is disabled.
    const pNoPreset = x.app.showDbLibraryModal('personas');
    await wait();
    assert.equal(doc.querySelector('[aria-label="페르소나 복제 위치"] option[value="preset"]').disabled, true);
    doc.querySelector('.modal .modalfoot button').click();
    await pNoPreset;

    // Preset context tab button defaults to 'preset' persona mode once a preset is loaded.
    x.app.s.preset.preset = samplePreset();
    x.app.switchTab('preset');
    const pPreset = x.app.showDbLibraryModal('personas');
    await wait();
    assert.equal(doc.querySelector('[aria-label="페르소나 복제 위치"]').value, 'preset');
    clickCheckbox('세린');
    doc.querySelector('[data-action="db-clone-to-draft"]').click();
    await pPreset;
    assert.equal(x.app.s.preset.environment.userName, '세린');
    assert.match(x.app.s.preset.environment.persona, /PERSONA_SERIN_BODY/);
    x.app.undoApplied();
    assert.equal(x.app.s.preset.environment.userName, '사용자');
    assert.equal(x.app.s.preset.environment.persona, '');

    // 3. Partial denial still allows remaining tabs to work.
    x.app.api.getDatabase = async (keys) => {
      if (keys.includes('modules')) throw new Error('권한 거부');
      if (keys.includes('characters')) return { characters: hostChars };
      if (keys.includes('personas')) return { personas: hostPersonas, selectedPersona: 0 };
      return {};
    };
    const pPartial = x.app.showDbLibraryModal('modules');
    await wait();
    assert.match(doc.querySelector('.modal').textContent, /권한 거부/);
    doc.querySelector('[data-db-tab="characters"]').click();
    clickCheckbox('길드 규칙');
    doc.querySelector('[data-action="db-add-ref"]').click();
    await pPartial;
    assert.equal(x.app.s.externalRefs.length, 1);

    // Host DB remains completely untouched & read-only.
    assert.equal(setDbCalls, 0);
    assert.equal(JSON.stringify({ hostModules, hostChars, hostPersonas }), origSnapshot);
  } finally { x.close(); }
});

test('v1.3.2 Astra audit UI regressions: M1 undo invalidation, M2 disabled autocomplete leak, M3 stable refNum, M5 guardReplace, N2 quick clone folders, N4 source search, N5 limit keeps selection', async () => {
  const x = await make();
  try {
    const { blankCharacter, sessionFromCharacter } = await import('../src/core.js');
    const doc = x.dom.window.document;
    const src = {
      modules: [{
        id: 'mod-m', name: 'Maritime Atlas', namespace: 'maritime',
        lorebook: [
          { key: '\uf000folder:seas', mode: 'folder', comment: 'Coasts', content: '' },
          { key: 'secret-port', comment: '', content: 'Dock rules', folder: '\uf000folder:seas' },
        ],
      }],
      characters: [],
      personas: [
        { id: 'p1', name: 'Atlas', personaPrompt: 'body1', note: '' },
        { id: 'p2', name: 'Merchant', personaPrompt: 'body2', note: '' },
        { id: 'p3', name: 'Knight', personaPrompt: 'body3', note: '' },
      ],
      selectedPersona: 0,
    };
    x.app.api.getDatabase = async (keys) => Object.fromEntries(keys.map((k) => [k, src[k]]));
    const pick = async (tab, act, mode) => {
      const p = x.app.showDbLibraryModal(tab);
      await wait();
      if (mode) {
        const sel = doc.querySelector('[aria-label="페르소나 복제 위치"]');
        sel.value = mode;
        sel.dispatchEvent(new x.dom.window.Event('change'));
      }
      doc.querySelector('.db-ref-item input').click();
      doc.querySelector(`[data-action="db-${act}"]`).click();
      await p;
    };

    // M1: preset edit after persona clone invalidates undo; lore exclusion after lore clone invalidates undo.
    x.app.s.preset.preset = samplePreset();
    x.app.s.preset.pane = 'context';
    x.app.s.preset.environment.authorNote = 'original';
    x.app.switchTab('preset');
    await pick('personas', 'clone-to-draft', 'preset');
    assert.equal(x.app.undoAvailable(), true);
    const noteEl = doc.querySelector('[aria-label="작가 노트 블록 입력"]');
    noteEl.value = 'Edited after clone';
    noteEl.dispatchEvent(new x.dom.window.Event('input'));
    assert.equal(x.app.undoAvailable(), false, 'subsequent preset edit must invalidate clone undo');

    x.app.switchTab('overview');
    x.app.s.draft.globalLore = [{ key: 'a', content: 'ORIG', comment: 'A' }];
    x.app.s.loreIncluded = [true];
    await pick('modules', 'clone-to-draft');
    x.app.switchTab('lorebook');
    button(x.dom, '전체 제외').click();
    assert.equal(x.app.undoAvailable(), false, 'lore exclusion toggle must invalidate clone undo');

    // M2: disabled external ref with empty comment & keyword never leaks keyword into autocomplete, preview, or sent message.
    await x.app.replaceSession(newSession());
    await pick('modules', 'add-ref');
    x.app.switchTab('overview');
    doc.querySelector('.ext-ref-row input').click();
    x.app.requestInput.value = '@외부참고';
    x.app.requestInput.setSelectionRange(5, 5);
    x.app.updateMentionPopup();
    assert.equal(x.app.mentionState.items[0].insert, '@외부참고#1');
    assert.doesNotMatch(JSON.stringify(x.app.mentionState.items[0]), /secret-port/);
    x.app.selectMention(0);
    x.app.s.preset.preset = samplePreset();
    for (const mode of ['direct', 'preset']) {
      x.app.s.preset.mode = mode;
      const joined = x.app.previewRequest().messages.map((m) => m.content).join('\n');
      assert.doesNotMatch(joined, /secret-port|Dock rules/);
    }
    x.app.s.preset.mode = 'direct';
    await x.app.sendRequest();
    assert.doesNotMatch(x.calls.at(-1).messages.map((m) => m.content).join('\n'), /secret-port/);
    assert.doesNotMatch(x.app.s.thread[0].content, /secret-port/);

    // M3: removing #1 keeps #2 pointing to Merchant, never Knight, and reports deleted #1.
    await x.app.replaceSession(newSession());
    const pMulti = x.app.showDbLibraryModal('personas');
    await wait();
    doc.querySelectorAll('.db-ref-item input').forEach((el) => el.click());
    doc.querySelector('[data-action="db-add-ref"]').click();
    await pMulti;
    x.app.s.requests.workshop = '@외부참고#2(Merchant)';
    x.app.render();
    doc.querySelector('[data-action="ext-ref-remove"]').click();
    const afterDel1 = x.app.requestWithScope('workshop');
    assert.match(afterDel1.text, /Merchant/);
    assert.doesNotMatch(afterDel1.text, /Knight/);
    x.app.s.requests.workshop = '@외부참고#1(Atlas)';
    assert.match(x.app.requestWithScope('workshop').text, /삭제된 외부 참고자료/);

    // M5: existing host character with refs-only, brief-only, or preset-only triggers guardReplace confirm.
    const hostChar = { ...blankCharacter(), chaId: 'existing-m5' };
    for (const kind of ['ref', 'brief', 'preset']) {
      const s = sessionFromCharacter(hostChar);
      await x.app.replaceSession(s);
      x.app.s.preset.preset = samplePreset();
      x.app.savedPreset = structuredClone(x.app.s.preset);
      let asked = 0;
      x.app.confirm = async () => { asked++; return false; };
      await pick('personas', kind === 'ref' ? 'add-ref' : 'clone-to-draft', kind === 'ref' ? undefined : kind);
      assert.equal(x.app.dirty(), false, `${kind}: host character FIELDS unchanged`);
      const beforeId = x.app.s.sessionId;
      assert.equal(await x.app.guardReplace(), false, `${kind}: guardReplace must prompt`);
      assert.equal(asked, 1, `${kind}: confirm shown`);
      assert.equal(x.app.s.sessionId, beforeId, `${kind}: session retained on cancel`);
    }

    // N2: quick clone from overview preserves nested folder & empty comment; subsequent library clone skips duplicate with zero empty folders.
    await x.app.replaceSession(newSession());
    await pick('modules', 'add-ref');
    x.app.switchTab('overview');
    doc.querySelector('[data-action="ext-ref-clone"]').click();
    assert.equal(x.app.s.draft.globalLore.length, 2);
    assert.equal(x.app.s.draft.globalLore[0].mode, 'folder');
    assert.equal(x.app.s.draft.globalLore[1].comment, '');
    assert.equal(x.app.s.draft.globalLore[1].folder, x.app.s.draft.globalLore[0].key);
    await pick('modules', 'clone-to-draft');
    assert.equal(x.app.s.draft.globalLore.length, 2);

    // N4: searching by source name still lists its lore entries.
    const pSearch = x.app.showDbLibraryModal('modules');
    await wait();
    const searchInput = doc.querySelector('[aria-label="이름 · 키워드 검색"]');
    searchInput.value = 'Maritime';
    searchInput.dispatchEvent(new x.dom.window.Event('input'));
    assert.ok(doc.querySelector('.db-ref-item'));
    doc.querySelector('.modal .modalfoot button').click();
    await pSearch;

    // N5: exceeding 100-ref limit displays error toast while keeping modal open and selections intact.
    src.modules[0].lorebook = Array.from({ length: 101 }, (_, i) => ({ comment: `Loc ${i}`, key: `k${i}`, content: `c${i}` }));
    const pLimit = x.app.showDbLibraryModal('modules');
    await wait();
    [...doc.querySelectorAll('.modal button')].find((b) => b.textContent === '전체 선택').click();
    doc.querySelector('[data-action="db-add-ref"]').click();
    assert.ok(x.app.activeModal, 'modal stays open when ref limit is exceeded');
    assert.equal(doc.querySelectorAll('.db-ref-item input:checked').length, 101);
    assert.match(x.app.toastEl.textContent, /100/);
    doc.querySelector('.modal .modalfoot button').click();
    await pLimit;

    // N6: Haejeok active-only notice displays even when selectedPersona is 0 (singleton array), absent on RisuAI.
    const { detectHost } = await import('../src/host.js');
    src.personas = [{ id: 'p-only', name: 'Rose', personaPrompt: 'Solo', note: '' }];
    src.selectedPersona = 0;
    x.app.hostInfo = await detectHost({ getRuntimeInfo: async () => ({ app: { id: 'haejeok' } }) }, doc);
    const pHaejeok = x.app.showDbLibraryModal('personas');
    await wait();
    assert.match(doc.querySelector('.modal').textContent, /활성 페르소나 1개/);
    assert.match(doc.querySelector('.modal').textContent, /현재 선택/);
    doc.querySelector('.modal .modalfoot button').click();
    await pHaejeok;

    x.app.hostInfo = await detectHost({ getRuntimeInfo: async () => ({ app: { id: 'risuai' } }) }, doc);
    const pRisu = x.app.showDbLibraryModal('personas');
    await wait();
    assert.doesNotMatch(doc.querySelector('.modal').textContent, /활성 페르소나 1개/);
    doc.querySelector('.modal .modalfoot button').click();
    await pRisu;
  } finally { x.close(); }
});

test('v1.3.3 OOC plain-text reply recovery and overview task sync', async () => {
  const x = await make();
  try {
    const doc = x.dom.window.document;
    const oocText = '## OOC Response\n\n좋은 설정이에요, 사용자님.\n\n**잘 짜인 지점**\n\n1. 핵심 규칙이 단순해요.';

    // switchTab('description') -> switchTab('overview') returns task to 'workshop'.
    x.app.switchTab('description');
    assert.equal(x.app.task, 'description');
    x.app.switchTab('overview');
    assert.equal(x.app.task, 'workshop');

    // 1) description tab receiving '## OOC Response' lets user accept it cleanly with leading heading stripped and zero draft change.
    x.app.switchTab('description');
    x.app.s.requests.description = '설정 피드백해 줘';
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: oocText }; };
    x.app.confirmPlainReply = async (_text, taskArg) => { assert.equal(taskArg, 'description'); return 'reply'; };
    await x.app.sendRequest();
    assert.equal(x.app.s.draft.desc, '');
    assert.equal(x.app.s.candidates.length, 0);
    assert.equal(x.app.s.thread.at(-1).error, undefined);
    assert.doesNotMatch(x.app.s.thread.at(-1).content, /^## OOC Response/);
    assert.match(x.app.s.thread.at(-1).content, /좋은 설정이에요, 사용자님/);

    // 2) Real confirmPlainReply dialog shows non-workshop guidance.
    const real = Object.getPrototypeOf(x.app).confirmPlainReply.bind(x.app);
    const pendingDialog = real(oocText, 'description');
    await wait();
    assert.match(doc.querySelector('.modal').textContent, /캐릭터 설명/);
    assert.match(doc.querySelector('.modal').textContent, /설계 대화/);
    doc.querySelector('.modal .modalfoot button').click();
    assert.equal(await pendingDialog, 'stop');

    // 3) workshop retries once, receives '## OOC Response' again -> error bubble offers one-click recovery.
    x.calls.length = 0;
    x.app.settings.responseFormat = 'json';
    x.app.switchTab('overview');
    x.app.s.requests.workshop = '피드백 부탁해';
    x.app.confirmPlainReply = async () => 'retry';
    await x.app.sendRequest();
    assert.equal(x.calls.length, 2);
    assert.equal(x.app.s.thread.at(-1).error, true);
    assert.equal(x.app.s.thread.at(-1).noJson, true);
    assert.equal(x.app.s.draft.desc, '');
    const btn = doc.querySelector('[data-action="accept-plain-reply"]');
    assert.ok(btn);
    btn.click();
    assert.equal(x.app.s.thread.at(-1).error, undefined);
    assert.doesNotMatch(x.app.s.thread.at(-1).content, /^## OOC Response/);
    assert.match(x.app.s.thread.at(-1).content, /좋은 설정이에요, 사용자님/);
    assert.equal(x.app.s.candidates.length, 0);
  } finally { x.close(); }
});

test('v1.4.0 hybrid response format E2E: default hybrid, frictionless prose, multi-block apply/undo, auto-repair, schema retry, salvage', async () => {
  const x = await make();
  try {
    const doc = x.dom.window.document;
    // 1) Default is 'hybrid'; settings modal toggles to 'json' and saves, then back to 'hybrid'.
    assert.equal(x.app.settings.responseFormat, 'hybrid');
    const pSettings = x.app.showSettings();
    await wait();
    const rfSelect = doc.querySelector('.modal select[aria-label="LLM 응답 형식"]');
    assert.ok(rfSelect);
    assert.equal(rfSelect.value, 'hybrid');
    rfSelect.value = 'json';
    rfSelect.dispatchEvent(new x.dom.window.Event('change'));
    button(x.dom, '저장').click();
    await pSettings;
    assert.equal(x.app.settings.responseFormat, 'json');
    assert.equal(JSON.parse(x.store.get(PREFIX + 'settings')).responseFormat, 'json');
    x.app.settings.responseFormat = 'hybrid';

    // 2) Frictionless plain markdown / OOC response in hybrid + workshop opens NO modal.
    let plainModalOpened = false;
    x.app.confirmPlainReply = async () => { plainModalOpened = true; return 'stop'; };
    x.app.switchTab('overview');
    x.app.s.requests.workshop = '연령선 피드백 줘';
    x.app.api.runLLMModel = async () => ({ type: 'success', result: '## OOC Response\n\n연령선을 3단계로 나누면 명확합니다.' });
    await x.app.sendRequest();
    assert.equal(plainModalOpened, false);
    assert.equal(x.app.s.candidates.length, 0);
    assert.equal(x.app.s.thread.at(-1).error, undefined);
    assert.doesNotMatch(x.app.s.thread.at(-1).content, /^## OOC Response/);
    assert.match(x.app.s.thread.at(-1).content, /연령선을 3단계로/);

    // 3) Multi-block botbuilder-proposal apply + undo.
    x.app.s.draft.desc = '그는 온화한 안내인이다.';
    x.app.touch();
    x.app.s.requests.workshop = '성격을 고치고 항구 로어북을 추가해 줘';
    x.app.api.runLLMModel = async () => ({
      type: 'success',
      result: [
        '설명 수정과 로어북 추가를 제안합니다.',
        '```botbuilder-proposal',
        '{"task":"description","field":"text"}',
        '<<<BEFORE>>>',
        '온화한',
        '<<<AFTER>>>',
        '신중한',
        '<<<END>>>',
        '```',
        '```botbuilder-proposal',
        '{"task":"lorebook","ref":null,"comment":"항구","key":"항구","mode":"normal"}',
        '<<<CONTENT>>>',
        '안개 낀 항구다.',
        '<<<END>>>',
        '```',
      ].join('\n'),
    });
    await x.app.sendRequest();
    assert.equal(x.app.s.candidates.length, 1);
    x.app.applyCandidate(x.app.s.candidates[0]);
    assert.equal(x.app.s.draft.desc, '그는 신중한 안내인이다.');
    assert.equal(x.app.s.draft.globalLore.length, 1);
    x.app.undoApplied();
    assert.equal(x.app.s.draft.desc, '그는 온화한 안내인이다.');
    assert.equal(x.app.s.draft.globalLore.length, 0);

    // 4) Non-workshop prose + broken fenced JSON auto-repairs in 1 call and keeps prose in reply.
    x.calls.length = 0;
    x.app.switchTab('description');
    x.app.s.requests.description = '설명 교체';
    x.app.api.runLLMModel = async (opts) => {
      x.calls.push(opts);
      return {
        type: 'success',
        result: '설명 초안을 보냈습니다.\n\n```botbuilder-proposal\n{"task":"description","field":"text",}\n<<<CONTENT>>>\n새 설명 본문\n<<<END>>>\n```',
      };
    };
    await x.app.sendRequest();
    assert.equal(x.calls.length, 1);
    assert.match(x.app.s.thread.at(-1).content, /설명 초안을 보냈습니다/);
    assert.match(x.app.s.thread.at(-1).content, /후행 쉼표 1개 제거/);

    // 5) schemaValidation error offers 1-time confirmRetry and succeeds on retry.
    x.calls.length = 0;
    x.app.switchTab('lorebook');
    x.app.s.requests.lorebook = '로어북 수정';
    let retryPurpose = null;
    x.app.confirmRetry = async (purpose) => { retryPurpose = purpose; return true; };
    const seq = [
      '```botbuilder-proposal\n{"task":"lorebook","ref":"l99","field":"content"}\n<<<CONTENT>>>\n없는 참조\n<<<END>>>\n```',
      '```botbuilder-proposal\n{"task":"lorebook","ref":null,"comment":"정상","key":"정상"}\n<<<CONTENT>>>\n정상 내용\n<<<END>>>\n```',
    ];
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: seq.shift() }; };
    await x.app.sendRequest();
    assert.equal(x.calls.length, 2);
    assert.match(retryPurpose, /응답 구조가 작업 규칙과 맞지 않습니다/);
    assert.equal(x.app.s.candidates.at(-1).packet.data.upsert[0].entry.content, '정상 내용');

    // 6) 2-of-3 block salvage keeps valid 2 blocks and reports blockErrors in chat notes.
    x.app.s.requests.lorebook = '3개 추가';
    x.app.api.runLLMModel = async () => ({
      type: 'success',
      result: [
        '```botbuilder-proposal\n{"task":"lorebook","ref":null,"comment":"A","key":"a"}\n<<<CONTENT>>>\nA\n<<<END>>>\n```',
        '```botbuilder-proposal\n{"task":"lorebook","ref":null, bad}\n<<<CONTENT>>>\nB\n<<<END>>>\n```',
        '```botbuilder-proposal\n{"task":"lorebook","ref":null,"comment":"C","key":"c"}\n<<<CONTENT>>>\nC\n<<<END>>>\n```',
      ].join('\n'),
    });
    await x.app.sendRequest();
    assert.equal(x.app.s.candidates.at(-1).packet.data.upsert.length, 2);
    assert.match(x.app.s.thread.at(-1).content, /일부 제안 블록 1개를 건너뛰었습니다/);
  } finally { x.close(); }
});

test('Astra v1.4.0 audit UI regressions: M9 no-progress guard, M10 atomic retry, M11 promptDraft refresh, N4 post-retry plain reply, N8 hybrid dialog wording', async () => {
  const x = await make();
  try {
    const doc = x.dom.window.document;

    // M9: repeated workshop prose + plan stops after 2 calls instead of looping to chunkMax (8).
    x.calls.length = 0;
    x.app.switchTab('overview');
    x.app.s.requests.workshop = '분할 계획 세워 줘';
    x.app.api.runLLMModel = async (opts) => {
      x.calls.push(opts);
      return { type: 'success', result: '## OOC Response\n계획부터 설명합니다.\n```bb-plan\n[{"title":"1단계","instruction":"작성"}]\n```' };
    };
    await x.app.sendRequest();
    assert.equal(x.calls.length, 2);
    assert.match(x.app.s.thread.at(-1).content, /진행 없는 plan 전용 응답이 반복/);

    // M10: rejected classic response with missing block + bad ref must NOT leak missing record into successful retry.
    x.calls.length = 0;
    x.app.switchTab('lorebook');
    x.app.s.draft.globalLore = [];
    x.app.touch();
    x.app.confirmRetry = async () => true;
    const seq = [
      JSON.stringify({ schemaVersion: 2, task: 'lorebook', data: { upsert: [{ ref: 'l9', entry: { content: 'bad' } }, { ref: null, entry: { key: 'k', content: { block: 'gone1' } } }], remove: [] } }),
      '```bb-proposal\n{"task":"lorebook","ref":null,"comment":"정상","key":"ok"}\n<<<CONTENT>>>\n완료\n<<<END>>>\n```',
    ];
    x.app.s.requests.lorebook = '로어북 추가';
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: seq.shift() }; };
    await x.app.sendRequest();
    assert.equal(x.calls.length, 2, 'must not fire a stale 3rd supplementary request');
    assert.equal(x.app.s.candidates.at(-1).packet.data.upsert.length, 1);
    assert.equal(x.app.s.candidates.at(-1).missing, undefined);

    // M11: untouched promptDraft refreshes when responseFormat switches hybrid -> json, while custom draft stays intact.
    const pHybrid = x.app.showPrompt('description');
    await wait();
    assert.match(doc.querySelector('.modal textarea').value, /안정형 제안 블록 형식/);
    x.app.activeModal.close(null); await pHybrid;
    x.app.settings.responseFormat = 'json';
    const pJson = x.app.showPrompt('description');
    await wait();
    assert.doesNotMatch(doc.querySelector('.modal textarea').value, /안정형 제안 블록 형식/);
    assert.match(doc.querySelector('.modal textarea').value, /schemaVersion:2/);
    x.app.activeModal.close(null); await pJson;

    // N4: post-retry plain workshop reply accepted cleanly in hybrid mode without becoming a noJson error.
    x.calls.length = 0;
    x.app.settings.responseFormat = 'hybrid';
    x.app.switchTab('overview');
    x.app.s.requests.workshop = '피드백';
    x.app.confirmRetry = async () => true;
    const seqN4 = [
      '```bb-proposal\n{"task":"lorebook","ref":"l99"}\n<<<CONTENT>>>\nbad\n<<<END>>>\n```',
      '## OOC Response\n[1단계] 먼저 연령선을 정리하는 편이 좋습니다.',
    ];
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: seqN4.shift() }; };
    await x.app.sendRequest();
    assert.equal(x.calls.length, 2);
    assert.equal(x.app.s.thread.at(-1).error, undefined);
    assert.match(x.app.s.thread.at(-1).content, /연령선을 정리하는 편이/);

    // N8: hybrid confirmPlainReply dialog shows '제안 블록으로 다시 요청'.
    const real = Object.getPrototypeOf(x.app).confirmPlainReply.bind(x.app);
    const pendingDialog = real('일반 문장', 'description');
    await wait();
    const labels = [...doc.querySelectorAll('.modal .modalfoot button')].map((b) => b.textContent);
    assert.deepEqual(labels, ['중단', '제안 블록으로 다시 요청', '대화 답변으로 받기']);
    doc.querySelector('.modal .modalfoot button').click();
    assert.equal(await pendingDialog, 'stop');
  } finally { x.close(); }
});

test('Astra v1.4.0 re-verification UI: M9 plan advancement, M10 excluded-lore prose isolation, M11 saved default refresh, N3/N4 no false retry', async () => {
  const { defaultPrompt } = await import('../src/core.js');
  const savedOldDefault = defaultPrompt('description'); // byte-exact v1.3.3 JSON default
  const x = await make({ [PREFIX + 'prompt:description']: JSON.stringify(savedOldDefault) });
  try {
    const doc = x.dom.window.document;

    // M11: saved untouched default refreshes in showPrompt to match active responseFormat bidirectionally.
    const pHybrid = x.app.showPrompt('description');
    await wait();
    assert.match(doc.querySelector('.modal textarea').value, /안정형 제안 블록 형식/);
    assert.ok(x.app.previewRequest('description').messages[0].content.startsWith(doc.querySelector('.modal textarea').value));
    x.app.activeModal.close(null); await pHybrid;

    x.app.settings.responseFormat = 'json';
    const pJson = x.app.showPrompt('description');
    await wait();
    assert.doesNotMatch(doc.querySelector('.modal textarea').value, /안정형 제안 블록 형식/);
    assert.match(doc.querySelector('.modal textarea').value, /schemaVersion:2/);
    x.app.activeModal.close(null); await pJson;
    x.app.settings.responseFormat = 'hybrid';

    // M9: 2-step plan where step 1 is a legitimate no-op (omitting plan) still advances to step 2 (3 calls total).
    x.calls.length = 0;
    x.app.switchTab('overview');
    x.app.s.draft.desc = '초안';
    x.app.s.requests.workshop = '두 단계 진행';
    const seqM9 = [
      '```bb-proposal\n{"task":"description","text":"1단계 수정"}\n```\n```bb-plan\n[{"title":"점검","instruction":"불필요하면 생략"},{"title":"로어 추가","instruction":"항구 추가"}]\n```',
      '```bb-proposal\n{"task":"description","text":"1단계 수정"}\n```',
      '```bb-proposal\n{"task":"lorebook","ref":null,"key":"항구","comment":"항구"}\n<<<CONTENT>>>\n새 항구\n<<<END>>>\n```',
    ];
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: seqM9.shift() }; };
    await x.app.sendRequest();
    assert.equal(x.calls.length, 3);
    assert.equal(x.app.s.candidates.at(-1).packets.length, 2);

    // M10: rejected continuation step targeting excluded lorebook must NOT leak its explanatory prose into partial message.
    x.calls.length = 0;
    x.app.s.draft.globalLore = [{ comment: 'secret', key: 'sec', secondkey: '', content: 'old', mode: 'normal', insertorder: 100, alwaysActive: false, selective: false }];
    x.app.s.loreIncluded = [false];
    x.app.touch();
    x.app.switchTab('lorebook');
    x.app.s.requests.lorebook = '추가 후 계속';
    const seqM10 = [
      '첫 항목 설명\n```bb-proposal\n{"task":"lorebook","ref":null,"key":"ok","comment":"ok"}\n<<<CONTENT>>>\nnew entry\n<<<END>>>\n```\n```bb-plan\n[{"title":"다음","instruction":"l0 수정"}]\n```',
      '제외된 로어북 설명 LEAK_PROSE\n```bb-proposal\n{"task":"lorebook","ref":"l0","field":"content"}\n<<<CONTENT>>>\nblocked\n<<<END>>>\n```',
    ];
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: seqM10.shift() }; };
    await x.app.sendRequest();
    assert.equal(x.app.s.candidates.at(-1).packets.length, 1);
    assert.doesNotMatch(x.app.s.thread.at(-1).content, /LEAK_PROSE/);
    assert.match(x.app.s.thread.at(-1).content, /제외한 로어북/);

    // N3: unmatched fenced Lua patch triggers ZERO schema retries.
    x.calls.length = 0;
    x.app.s.draft.triggerscript = [{ comment: 'lua', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: 'local x=0' }] }];
    x.app.touch();
    x.app.switchTab('lua');
    x.app.s.requests.lua = '수정';
    let retryCount = 0;
    x.app.confirmRetry = async () => { retryCount++; return true; };
    x.app.api.runLLMModel = async (opts) => {
      x.calls.push(opts);
      return { type: 'success', result: '```bb-proposal\n{"task":"lua","ref":"s0_0"}\n<<<BEFORE>>>\nlocal x = 0\n<<<AFTER>>>\nlocal x=1\n<<<END>>>\n```' };
    };
    await x.app.sendRequest();
    assert.equal(retryCount, 0);
    assert.equal(x.calls.length, 1);
    assert.equal(x.app.s.thread.at(-1).error, true);

    // N4: workshop reply with fenced JS example containing {"data":[1,2]} accepts cleanly with 0 retries & 0 candidates.
    x.calls.length = 0;
    retryCount = 0;
    const prevCands = x.app.s.candidates.length;
    x.app.switchTab('overview');
    x.app.s.requests.workshop = 'JS 예시 보여 줘';
    x.app.api.runLLMModel = async (opts) => {
      x.calls.push(opts);
      return { type: 'success', result: '다음처럼 쓸 수 있습니다:\n```js\nconst obj = {"data":[1,2]};\n```' };
    };
    await x.app.sendRequest();
    assert.equal(retryCount, 0);
    assert.equal(x.app.s.candidates.length, prevCands);
    assert.equal(x.app.s.thread.at(-1).error, undefined);
    assert.match(x.app.s.thread.at(-1).content, /const obj/);
  } finally { x.close(); }
});

test('Astra final 4 fixes UI: M9 shortened plan advancement and hybrid plain prose continuation no-op', async () => {
  const x = await make();
  try {
    // 1) Shortened plan [Check desc, Write greeting] -> prose + [Write greeting] -> greeting proposal (3 calls, no abort).
    x.calls.length = 0;
    x.app.settings.responseFormat = 'hybrid';
    x.app.switchTab('overview');
    x.app.s.draft.desc = '초안';
    x.app.s.requests.workshop = '설명 점검 후 인사말 작성';
    const seqShort = [
      '```bb-plan\n[{"title":"Check desc","instruction":"설명 점검"},{"title":"Write greeting","instruction":"인사말 작성"}]\n```',
      '설명 점검 결과 변경할 부분이 없습니다.\n```bb-plan\n[{"title":"Write greeting","instruction":"인사말 작성"}]\n```',
      '```bb-proposal\n{"task":"greeting","text":"새 인사말"}\n```',
    ];
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: seqShort.shift() }; };
    await x.app.sendRequest();
    assert.equal(x.calls.length, 3);
    assert.equal(x.app.s.candidates.at(-1).packet.data.changes[0].data.text, '새 인사말');
    assert.match(x.app.s.thread.at(-1).content, /설명 점검 결과 변경할 부분이 없습니다/);
    assert.doesNotMatch(x.app.s.thread.at(-1).content, /진행 없는 plan 전용 응답/);

    // 2) Plain hybrid prose no-op during continuation (with parts.length === 0) advances to step 2 (3 calls).
    x.calls.length = 0;
    x.app.s.requests.workshop = '설명 점검 후 인사말 작성 (무블록)';
    const seqPlain0 = [
      '```bb-plan\n[{"title":"Check desc","instruction":"설명 점검"},{"title":"Write greeting","instruction":"인사말 작성"}]\n```',
      'Description already fits.',
      '```bb-proposal\n{"task":"greeting","text":"두 번째 인사말"}\n```',
    ];
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: seqPlain0.shift() }; };
    await x.app.sendRequest();
    assert.equal(x.calls.length, 3);
    assert.equal(x.app.s.candidates.at(-1).packet.data.changes[0].data.text, '두 번째 인사말');
    assert.match(x.app.s.thread.at(-1).content, /Description already fits\./);
    assert.equal(x.app.s.thread.at(-1).error, undefined);

    // 3) Plain hybrid prose no-op during continuation AFTER an initial edit (parts.length === 1) still advances to step 2 (3 calls).
    x.calls.length = 0;
    x.app.s.requests.workshop = '초기 수정 후 설명 점검 및 인사말 작성';
    const seqPlain1 = [
      '```bb-proposal\n{"task":"description","text":"1단계 설명"}\n```\n```bb-plan\n[{"title":"Check desc","instruction":"설명 점검"},{"title":"Write greeting","instruction":"인사말 작성"}]\n```',
      'Description already fits.',
      '```bb-proposal\n{"task":"greeting","text":"세 번째 인사말"}\n```',
    ];
    x.app.api.runLLMModel = async (opts) => { x.calls.push(opts); return { type: 'success', result: seqPlain1.shift() }; };
    await x.app.sendRequest();
    assert.equal(x.calls.length, 3);
    assert.equal(x.app.s.candidates.at(-1).packets.length, 2);
    assert.equal(x.app.s.candidates.at(-1).packets[1].data.changes[0].data.text, '세 번째 인사말');
    assert.match(x.app.s.thread.at(-1).content, /Description already fits\./);
    assert.equal(x.app.s.thread.at(-1).error, undefined);
  } finally { x.close(); }
});

