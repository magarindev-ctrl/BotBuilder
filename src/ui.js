import {
  conflictFields, requestImages, validateRequestImages, withRequestImages, readRequestImage, REQUEST_IMAGE_MAX,
  candidatePackets, chunkOptions, CHUNK_MIN_TOKENS, CHUNK_MAX_TOKENS, CHUNK_HARD_MAX,
  VERSION, USER_TEMPLATE, LEGACY_USER_TEMPLATE, historyOptions, HISTORY_TURNS_MIN, HISTORY_TURNS_MAX,
  DEFAULT_INPUT_CHARS, MAX_INPUT_CHARS, INPUT_LIMIT_VERSION, migrateInputSettings, inputSize,
  isLoreFolder, newLoreFolder, loreTree, loreDescendants, loreSelection, loreSelectionAfterPacket,
  reconcileLoreSelection, validateLoreSelection, PREFIX, FIELDS, OPTIONAL_FIELDS, INTEROP_DRAFT_FIELDS,
  TASKS, clone, equal, stable, uid, tick, assert, editable, blankCharacter, newSession,
  sessionFromCharacter, snapshot, restoreSnapshot, luaEntries, defaultPrompt, isBuiltinDefaultSystem, formatFor, hybridFormatFor, stripLeadingOocHeading,
  composeMessages, parseResponse, applyPacket, mergeCharacter, listCharacters, saveExisting, saveNew, callModel,
  regexTest, proposalDiff, removeAdditionalAssets, renameAdditionalAsset, renameEmotionImage, removeEmotionImages,
  luaFirstTriggers, reviewPacket, withCharacterIcon, cbsIssues, hydrateMetaFields,
} from './core.js';
import { CSS } from './style.js';
import { importCharx, exportCharx } from './charx.js';
import { newPresetState, validatePresetState, assemblePreset } from './preset-engine.js';
import { renderPresetEditor } from './preset-ui.js';
import { registerInterop, DA_WORKSHOP_INTEROP_MARK } from './interop.js';
import { detectHost, previewHostCbs } from './host.js';
import { renderMarkdown } from './markdown.js';
import {
  requestFiles, validateRequestFiles, readRequestFile, classifyDropFile,
  withRequestFiles, formatFileSize, FILE_ACCEPT_ATTR, MAX_REQUEST_FILES, serializeFilesForSnapshot,
} from './attachments.js';
import {
  DEFAULT_AUTO_COMPACT, DEFAULT_COMPACT_THRESHOLD_CHARS, COMPACT_THRESHOLD_OPTIONS,
  compactThread, shouldAutoCompact, normalizeCompaction, clampSummary,
} from './compaction.js';
import { detectMentionTrigger, applyMention, buildMentionCatalog, filterMentions, resolveMentionHints, sanitizeExternalMentions } from './mentions.js';
import { CompletionNotifier, buildCompletionNoticeText } from './notifier.js';
import { auditDraft, repairOrphanLorebooks, formatAuditPrompt, preExportCheck } from './audit.js';
import { planDraftPort, planModuleMerge, cloneModuleLorebooks } from './porting.js';
import { MAX_EXTERNAL_REFS, externalRefNum, readDbSources, makeModuleLoreRef, makeCharacterLoreRef, makePersonaRef, addExternalRefs, clonePersonasToDraft } from './db-refs.js';
import { estimateCharacterBudget } from './tokens.js';
import { previewDraftCbs } from './cbs-preview.js';
import { simulateLorebook } from './lore-sim.js';
import { importPngCard, exportPngCard, importJsonCard, exportJsonCard, parseRisumModule, persistRisumAssets, exportRisumModule, MAX_CARD_FILE_BYTES, MAX_CARD_JSON_BYTES } from './card-io.js';

const TABS = [['overview', '제작 노트'], ['description', '캐릭터 설명'], ['lorebook', '로어북'], ['regex', '정규식'], ['lua', 'Lua · 변수'], ['greeting', '첫 메시지'], ['assets', '에셋 목록'], ['preset', '프롬프트 프리셋', '프리셋']];
const TAB_FIELDS = {
  overview: ['name'],
  description: ['desc', 'personality', 'scenario', 'systemPrompt', 'postHistoryInstructions', 'replaceGlobalNote', 'exampleMessage', 'creatorNotes', 'creator', 'characterVersion', 'tags', 'nickname', 'additionalText', 'depth_prompt', 'customModuleToggle', 'translatorNote', 'bias'],
  lorebook: ['globalLore', 'loreSettings'],
  regex: ['customscript', 'backgroundHTML'],
  lua: ['triggerscript', 'defaultVariables'],
  greeting: ['firstMessage', 'alternateGreetings'],
  assets: ['image', 'additionalAssets', 'emotionImages', 'viewScreen', 'ccAssets'],
};
const BLANK_EDITABLE = editable(blankCharacter());
const FIELD_SET = new Set(FIELDS);
const FIELD_TO_TAB = Object.fromEntries(Object.entries(TAB_FIELDS).flatMap(([tab, fields]) => fields.map((f) => [f, tab])));
const BUDGET_FIELDS = new Set([
  'desc', 'personality', 'scenario', 'additionalText', 'replaceGlobalNote', 'postHistoryInstructions',
  'systemPrompt', 'exampleMessage', 'depth_prompt', 'globalLore', 'loreSettings',
  'firstMessage', 'alternateGreetings', 'customscript', 'backgroundHTML', 'triggerscript',
]);
export const AUTOSAVE_KEYS = ['autosave', 'autosave-1', 'autosave-2'];
const SLOT_NAMES = { autosave: '자동 저장 · 최근', 'autosave-1': '자동 저장 · 1회 전', 'autosave-2': '자동 저장 · 2회 전', manual: '수동 임시 저장' };
const fieldNames = {
  name: '이름', image: '봇 아이콘', desc: '캐릭터 설명', globalLore: '로어북', customscript: '정규식',
  triggerscript: 'Lua·트리거', defaultVariables: '초기 변수', firstMessage: '첫 메시지',
  additionalAssets: '에셋 목록', emotionImages: '감정 이미지', viewScreen: '화면 표시 모드', ccAssets: '카드 에셋 참조', nickname: '닉네임',
  additionalText: '추가 디스크립션', backgroundHTML: '백그라운드 임베딩', depth_prompt: '깊이 프롬프트',
  customModuleToggle: '커스텀 토글', translatorNote: '번역가의 노트', loreSettings: '로어북 전역 설정', bias: '로짓 바이어스',
};
const TASK_SCOPE = {
  workshop: '방향을 의논합니다. 제작·수정을 요청할 때만 작업별 수정안을 묶어 제안합니다.',
  description: '캐릭터 설명 본문을 작성·수정합니다.',
  lorebook: '로어북 항목을 추가·수정·삭제합니다.',
  regex: '정규식 규칙과 HTML/CSS 원문을 작성·수정합니다.',
  lua: 'Lua 코드와 초기 변수를 작성·수정합니다.',
  greeting: '첫 메시지를 작성·수정합니다.',
  choiceGreeting: '첫 메시지·상황 목록·변수·Lua·정규식을 한 묶음으로 작성합니다.',
};
const VALID_MODELS = ['submodel', 'model', 'otherAx'];
const VALID_RESPONSE_FORMATS = ['hybrid', 'json'];
const SETTINGS = {
  model: 'submodel', timeout: 900, maxInputChars: DEFAULT_INPUT_CHARS, inputLimitVersion: INPUT_LIMIT_VERSION,
  theme: 'system', responseFormat: 'hybrid', chunking: true, chunkTokens: 5000, chunkMax: 8, historyTurns: 12,
  autoCompact: DEFAULT_AUTO_COMPACT, compactThresholdChars: DEFAULT_COMPACT_THRESHOLD_CHARS,
  notifyOnComplete: false, notifySound: true,
  listNavWidth: null, collapsedLists: {},
};
const LIST_NAV_MIN = 120, LIST_NAV_DEFAULT = 170;

export class Workshop {
  fitRequestInput() {
    const input = this.requestInput;
    if (!input || !this.doc.defaultView?.matchMedia('(max-width: 840px)').matches) return;
    input.style.height = '52px';
    input.style.height = Math.min(122, Math.max(52, input.scrollHeight + 2)) + 'px';
  }
  async copyText(text, triggerBtn = null) {
    const value = String(text ?? '');
    let ok = false;
    try {
      const clip = this.doc.defaultView?.navigator?.clipboard ?? globalThis.navigator?.clipboard;
      if (clip?.writeText) { await clip.writeText(value); ok = true; }
    } catch {}
    if (!ok) {
      try {
        const area = this.h('textarea', { value, readonly: '', style: 'position:fixed;opacity:0;pointer-events:none' });
        this.doc.body.append(area); area.select();
        ok = Boolean(this.doc.execCommand?.('copy'));
        area.remove();
      } catch {}
    }
    if (triggerBtn && ok) {
      const prev = triggerBtn.textContent;
      triggerBtn.textContent = '복사됨';
      setTimeout(() => { if (triggerBtn.isConnected) triggerBtn.textContent = prev; }, 1400);
    } else if (ok) {
      this.toast('클립보드에 복사했습니다.');
    } else {
      this.toast('복사에 실패했습니다. 텍스트를 직접 선택해 복사하세요.', true);
    }
  }
  openLightbox(image) {
    const h = this.h.bind(this), previousFocus = this.doc.activeElement;
    const overlay = h('div', { class: 'lightbox-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': image.name || '이미지 확대' });
    const close = () => { overlay.remove(); previousFocus?.focus?.(); };
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
    const meta = image.width && image.height ? `${image.width}×${image.height}` : '';
    const box = h('div', { class: 'lightbox' },
      h('div', { class: 'lightbox-bar' },
        h('span', { class: 'document-name' }, `${image.name || '이미지'}${meta ? ' · ' + meta : ''}`),
        h('button', { type: 'button', class: 'small', onclick: close }, '닫기')),
      h('div', { class: 'lightbox-body' }, h('img', { class: 'lightbox-img', src: image.data, alt: image.name || '이미지' })));
    overlay.append(box);
    this.doc.body.append(overlay);
    box.querySelector('button')?.focus?.();
  }
  async showMobileMenu(header, tools) {
    const buttons = [...tools.querySelectorAll('.toolbar-files button, .toolbar-saves button'), ...header.querySelectorAll('.header-actions button')];
    const chosen = await this.dialog('작업 메뉴', (body) => {
      body.append(this.h('p', { class: 'muted' }, this.statusEl.textContent));
      const list = this.h('div', { class: 'mobile-menu-list' });
      for (const button of buttons) list.append(this.b(button.textContent, () => this.activeModal.close(button), '', { disabled: button.disabled }));
      body.append(list, this.h('details', {}, this.h('summary', {}, '첨부 도움말'), this.h('p', { class: 'muted' }, '이미지(PNG·JPG·WEBP 최대 4장)와 텍스트·코드 파일(.lua·.json·.md·.css·.html·.svg 등 최대 6개)을 첨부하거나 대화 패널에 끌어다 놓으세요.')));
    });
    if (chosen && !this.job) chosen.click();
  }
  async addRequestImages(files) {
    assert(!this.job && !this.imageLoading, '요청 또는 이미지 처리가 진행 중입니다. 잠시 기다려 주세요.');
    const session = this.s, task = this.task;
    const previous = requestImages(session, task);
    assert(previous.length + files.length <= REQUEST_IMAGE_MAX, '이미지는 요청당 최대 4장까지 첨부할 수 있습니다.');
    if (!files.length) return;
    this.imageLoading = true;
    this.renderChatOnly({ preserveScroll: true });
    try {
      const added = [];
      for (const file of files) added.push(await readRequestImage(file, this.doc));
      const next = validateRequestImages([...previous, ...added]);
      assert(this.s === session && !this.job, '작업이 변경되어 이미지 첨부를 중단했습니다.');
      session.requestImages ??= {};
      session.requestImages[task] = next;
      this.touch(false);
    } finally {
      this.imageLoading = false;
      this.renderChatOnly({ preserveScroll: true });
    }
  }
  async addRequestFiles(files) {
    assert(!this.job && !this.imageLoading, '요청 또는 파일 처리가 진행 중입니다. 잠시 기다려 주세요.');
    const session = this.s, task = this.task;
    const previous = requestFiles(session, task);
    assert(previous.length + files.length <= MAX_REQUEST_FILES, `텍스트·코드 파일은 요청당 최대 ${MAX_REQUEST_FILES}개까지 첨부할 수 있습니다.`);
    if (!files.length) return;
    this.imageLoading = true;
    this.renderChatOnly({ preserveScroll: true });
    try {
      const added = [];
      for (const file of files) added.push(await readRequestFile(file));
      const next = validateRequestFiles([...previous, ...added]);
      assert(this.s === session && !this.job, '작업이 변경되어 파일 첨부를 중단했습니다.');
      session.requestFiles ??= {};
      session.requestFiles[task] = next;
      this.touch(false);
    } finally {
      this.imageLoading = false;
      this.renderChatOnly({ preserveScroll: true });
    }
  }
  async handleDroppedFiles(fileList) {
    const raw = [...fileList ?? []];
    if (!raw.length) return;
    const imgs = [], texts = [], skipped = [];
    for (const file of raw) {
      const kind = classifyDropFile(file);
      if (kind === 'image') imgs.push(file);
      else if (kind === 'text') texts.push(file);
      else skipped.push(file.name || '알 수 없는 파일');
    }
    if (imgs.length) await this.addRequestImages(imgs);
    if (texts.length) await this.addRequestFiles(texts);
    if (skipped.length) this.toast('지원하지 않는 파일 형식 제외: ' + skipped.join(', '), true);
  }
  pasteRequestImages(event) {
    const clipboard = event.clipboardData;
    const items = [...clipboard?.items ?? []];
    const files = items.filter((item) => item.kind === 'file' && item.type.startsWith('image/')).map((item) => item.getAsFile()).filter(Boolean);
    if (!files.length) files.push(...[...clipboard?.files ?? []].filter((file) => file.type.startsWith('image/')));
    if (!files.length) return;
    event.preventDefault();
    if (this.job || this.imageLoading) {
      this.toast('이미지 또는 요청 처리 중입니다. 잠시 후 다시 붙여넣으세요.', true);
      return;
    }
    const text = clipboard.getData('text/plain');
    if (text) {
      this.requestInput.setRangeText(text, this.requestInput.selectionStart, this.requestInput.selectionEnd, 'end');
      this.s.requests[this.task] = this.requestInput.value;
      this.touch(false);
    }
    this.addRequestImages(files).catch((error) => this.toast(error.message, true));
  }
  requestImageComposer() {
    const h = this.h.bind(this), session = this.s, task = this.task;
    const host = h('div', { class: 'stack request-images', style: 'gap:8px' });
    const imgInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: '', style: 'display:none', 'aria-label': '요청에 이미지 첨부' });
    imgInput.addEventListener('change', () => {
      const files = [...imgInput.files];
      imgInput.value = '';
      this.addRequestImages(files).catch((error) => this.toast(error.message, true));
    });
    const fileInput = h('input', { type: 'file', accept: FILE_ACCEPT_ATTR, multiple: '', style: 'display:none', 'aria-label': '요청에 텍스트 파일 첨부' });
    fileInput.addEventListener('change', () => {
      const files = [...fileInput.files];
      fileInput.value = '';
      this.addRequestFiles(files).catch((error) => this.toast(error.message, true));
    });
    const isMobile = this.doc.defaultView?.matchMedia('(max-width: 840px)').matches;
    const btns = h('div', { class: 'row attach-btns', style: 'gap:6px' },
      this.b(this.imageLoading ? '읽는 중…' : isMobile ? '＋ 이미지' : '＋ 이미지 첨부', () => imgInput.click(), 'small', { 'data-action': 'attach-image', disabled: !!this.job || !!this.imageLoading, title: 'PNG·JPG·WEBP, 최대 4장 / 장당 5MiB / 합계 12MiB. 입력창에 붙여넣기 또는 드래그 가능.' }),
      this.b(isMobile ? '＋ 파일' : '＋ 파일 첨부', () => fileInput.click(), 'small', { 'data-action': 'attach-file', disabled: !!this.job || !!this.imageLoading, title: '.lua/.json/.md/.css/.html/.txt/.svg 등 텍스트·코드 파일 최대 6개 (장당 2MiB).' }));
    host.append(imgInput, fileInput, btns);
    const previews = h('div', { class: 'request-previews', style: 'display:flex;gap:8px;flex-wrap:wrap;min-width:0' });
    for (const image of requestImages(session, task)) previews.append(h('div', { class: 'card stack', style: 'width:150px;max-width:100%;gap:6px' },
      h('img', { src: image.data, alt: image.name, class: 'msg-thumb', style: 'width:100%;height:110px;object-fit:contain', onclick: () => this.openLightbox(image) }),
      h('span', { style: 'overflow-wrap:anywhere' }, image.name),
      this.b('첨부 삭제', () => {
        if (this.job || this.imageLoading) return;
        session.requestImages[task] = requestImages(session, task).filter((item) => item.id !== image.id);
        this.touch(false);
        this.renderChatOnly({ preserveScroll: true });
      }, 'small', { disabled: !!this.imageLoading })));
    host.append(previews);
    return host;
  }
  requestFilesTray() {
    const h = this.h.bind(this), session = this.s, task = this.task;
    const tray = h('div', { class: 'attach-tray' });
    for (const file of requestFiles(session, task)) {
      tray.append(h('span', { class: 'file-chip', title: `${file.name} · ${file.lines}줄 · ${formatFileSize(file.size)}` },
        h('span', { class: 'file-chip-name' }, `📄 ${file.name}`),
        h('span', { class: 'muted' }, `${file.chars.toLocaleString('ko-KR')}자`),
        h('button', {
          type: 'button', class: 'small ghost', style: 'min-height:20px;padding:0 4px',
          'aria-label': `${file.name} 첨부 해제`,
          onclick: () => {
            if (this.job || this.imageLoading) return;
            session.requestFiles[task] = requestFiles(session, task).filter((item) => item.id !== file.id);
            this.touch(false);
            this.renderChatOnly({ preserveScroll: true });
          },
        }, '×')));
    }
    return tray;
  }
  async reviewSaveConflicts(session, result) {
    const h = this.h.bind(this), fields = conflictFields(result), choices = {};
    return this.dialog('저장할 내용 비교', (body) => {
      body.append(h('p', { class: 'warn' }, '항목을 자동으로 구분할 수 없거나 리스의 현재 내용과 충돌합니다. 각 영역에서 저장할 쪽을 선택하세요. 로어북에서 봇빌더 원고를 선택하면 해당 로어북 목록 전체를 원고 내용으로 교체합니다. 리스에만 있던 변경은 포함되지 않을 수 있습니다.'), h('p', { class: 'muted' }, '선택하지 않은 상태에서는 저장하지 않습니다. 충돌하지 않는 수정은 기존 방식으로 반영하며, 채팅 기록은 유지합니다.'));
      const display = (value) => value === void 0 ? '(없음)' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
      for (const field of fields) {
        const label = fieldNames[field] ?? field;
        const count = (value) => Array.isArray(value) ? ' · ' + value.length + '개' : '';
        body.append(h(
          'section',
          { class: 'card stack' },
          h('h3', {}, label),
          h('details', {}, h('summary', {}, '처음 불러왔던 내용' + count(session.base[field])), h('pre', { class: 'diff' }, display(session.base[field]))),
          h('details', { open: '' }, h('summary', {}, '리스의 현재 내용' + count(result.current[field])), h('pre', { class: 'diff' }, display(result.current[field]))),
          h('details', { open: '' }, h('summary', {}, '봇빌더 원고' + count(session.draft[field])), h('pre', { class: 'diff' }, display(session.draft[field]))),
          this.select('', [['', '저장할 쪽을 선택하세요'], ['draft', '봇빌더 원고로 이 영역 전체 교체'], ['current', '리스의 현재 내용 유지']], (value) => {
            choices[field] = value;
          }, label + ' 저장 방식')
        ));
      }
      body.append(this.b('선택한 내용으로 저장', () => {
        if (!fields.length || !fields.every((field) => ['draft', 'current'].includes(choices[field]))) {
          this.toast('모든 충돌 영역에서 저장할 쪽을 선택하세요.', true);
          return;
        }
        this.activeModal.close({ ...choices });
      }, 'primary'));
    }, [{ label: '취소 · 원고 유지', value: null }]);
  }
  constructor(api, doc) {
    this.api = api; this.doc = doc; this.s = newSession(); this.prompts = {}; this.settings = { ...SETTINGS };
    this.loreFolderClosed = new Set(); this.moduleFolded = new Set();
    this.s.preset = newPresetState(); this.savedPreset = null;
    this.started = false; this.serial = 0; this.autoSerial = 0; this.slots = {}; this.slotRaw = {};
    this.ioBusy = false; this.job = null; this.hostInfo = null; this.notifier = null;
    this.view = 'editor'; this.task = 'workshop'; this.scopeOnly = false; this.storageQueue = Promise.resolve();
    this.editingLastUser = false; this.editingLastUserText = ''; this.editingLastUserImages = []; this.editingLastUserFiles = [];
    this.mentionState = null; this.mdCache = new WeakMap();
    this._dirtyCache = null; this._mentionCatalogCache = null;
    this.budgetCardEl = null; this.budgetTimer = null;
    this.chatEl = null; this.sidebarEl = null; this._renderedThreadLen = 0;
    this.mobileTitleEl = null; this._pendingChatLayout = null; this._savedChatScroll = null;
  }
  h(tag, props = {}, ...children) {
    const e = this.doc.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') e.className = value;
      else if (key.startsWith('on')) e.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === 'text') e.textContent = value;
      else if (key === 'value' || key === 'checked' || key === 'disabled' || key === 'selected') e[key] = value;
      else if (value !== null && value !== undefined) e.setAttribute(key, String(value));
    }
    for (const child of children.flat(Infinity)) if (child !== null && child !== undefined && child !== false) e.append(child?.nodeType ? child : this.doc.createTextNode(String(child)));
    return e;
  }
  b(label, action, kind = '', props = {}) {
    const e = this.h('button', { type: 'button', class: kind, ...props }, label);
    e.addEventListener('click', () => this.runButton(e, action)); return e;
  }
  runButton(button, action) {
    if (button.disabled) return;
    let result;
    try {
      result = action();
    } catch (error) {
      this.toast(error.message, true);
      return;
    }
    if (!result || typeof result.then !== 'function') return;
    const previous = [...button.childNodes];
    let swapped = false;
    button.disabled = true;
    const timer = setTimeout(() => {
      if (!button.isConnected) return;
      swapped = true;
      button.replaceChildren(this.h('span', { class: 'spinner', 'aria-hidden': 'true' }), this.doc.createTextNode('작업 중'));
    }, 60);
    return Promise.resolve(result)
      .catch((error) => { this.toast(error.message, true); })
      .finally(() => {
        clearTimeout(timer);
        if (swapped) button.replaceChildren(...previous);
        button.disabled = false;
      });
  }
  field(label, value, onInput, options = {}) {
    const tag = options.tag ?? 'textarea', { tag: _, ...extra } = options;
    const input = this.h(tag, { value: value ?? '', 'aria-label': label, ...extra });
    input.addEventListener('input', () => onInput(input.value));
    return this.h('label', { class: 'field' }, this.h('span', {}, label), input);
  }
  select(value, options, change, label) {
    const e = this.h('select', { 'aria-label': label }, options.map(([v, text]) => this.h('option', { value: v, selected: value === v }, text)));
    e.addEventListener('change', () => change(e.value)); return e;
  }
  check(label, checked, change) {
    const e = this.h('input', { type: 'checkbox', checked }); e.addEventListener('change', () => change(e.checked));
    return this.h('label', { class: 'row muted' }, e, label);
  }
  syncDirtyCache(fieldHint = null) {
    const base = this.s.base ?? BLANK_EDITABLE;
    const draft = this.s.draft;
    const gen = this.s.draftGen ?? 0;
    const cache = this._dirtyCache;
    if (cache && cache.sessionId === this.s.sessionId && cache.baseRef === base && cache.draftRef === draft) {
      if (cache.draftGen === gen) return cache;
      if (fieldHint && FIELD_SET.has(fieldHint) && cache.draftGen === gen - 1) {
        const nextDirty = !equal(base[fieldHint], draft[fieldHint]);
        cache.fieldDirty.set(fieldHint, nextDirty);
        const tab = FIELD_TO_TAB[fieldHint];
        if (tab) {
          const tabDirty = TAB_FIELDS[tab].some((f) => cache.fieldDirty.get(f));
          if (tabDirty) cache.changedTabs.add(tab);
          else cache.changedTabs.delete(tab);
        }
        if (nextDirty) cache.anyDirty = true;
        else {
          cache.anyDirty = false;
          for (const v of cache.fieldDirty.values()) if (v) { cache.anyDirty = true; break; }
        }
        cache.draftGen = gen;
        return cache;
      }
    }
    const fieldDirty = new Map();
    let anyDirty = false;
    for (const f of FIELDS) {
      const d = !equal(base[f], draft[f]);
      fieldDirty.set(f, d);
      if (d) anyDirty = true;
    }
    const changedTabs = new Set();
    for (const [tab, fields] of Object.entries(TAB_FIELDS)) {
      if (fields.some((f) => fieldDirty.get(f))) changedTabs.add(tab);
    }
    const next = { sessionId: this.s.sessionId, baseRef: base, draftRef: draft, draftGen: gen, fieldDirty, changedTabs, anyDirty };
    this._dirtyCache = next;
    return next;
  }
  touch(draft = true, fieldHint = null, options = {}) {
    this.started = true; this.serial++;
    if (draft) {
      this.s.revision++;
      this.s.draftGen = (this.s.draftGen ?? 0) + 1;
      if (this.budgetCardEl?.isConnected && (!fieldHint || BUDGET_FIELDS.has(fieldHint))) {
        clearTimeout(this.budgetTimer);
        if (options.debounceBudget) {
          this.budgetTimer = setTimeout(() => { this.budgetTimer = null; this.refreshBudgetCards(); }, 120);
        } else {
          this.budgetTimer = null;
          this.refreshBudgetCards();
        }
      }
    }
    this.status(draft ? fieldHint : null);
  }
  navigate() { if (this.started) this.serial++; this.status(); }
  setField(key, value) { this.s.draft[key] = value; this.touch(true, key); }
  presetChanged() { this.s.promptRevision++; this.touch(false); }
  dirty() {
    if (!this.s.targetId) return this.started;
    const base = this.s.base, draft = this.s.draft;
    return FIELDS.some((f) => !equal(base[f], draft[f]));
  }
  presetDirty() {
    const strip = (p) => {
      const base = p && typeof p === 'object' ? p : newPresetState();
      const { pane, selected, ...rest } = base;
      return rest;
    };
    return !equal(strip(this.s.preset), strip(this.savedPreset));
  }
  hasWorkspaceChanges() {
    return this.dirty()
      || this.s.thread.length > 0
      || this.s.candidates.some((c) => !c.status)
      || Boolean(String(this.s.brief ?? '').trim())
      || Boolean(this.s.externalRefs?.length)
      || this.presetDirty();
  }
  toast(message, bad = false) {
    this.toastEl?.remove(); clearTimeout(this.toastTimer);
    const toast = this.h('div', { class: 'toast' + (bad ? ' bad' : ''), role: bad ? 'alert' : 'status' }, this.h('span', { class: 'toast-text' }, message));
    if (bad) toast.append(this.b('닫기', () => toast.remove(), 'small toast-close', { 'aria-label': '오류 안내 닫기' }));
    else this.toastTimer = setTimeout(() => toast.remove(), 7000);
    this.toastEl = toast; this.doc.body.append(toast);
  }
  async init() {
    const style = this.h('style', {}, CSS);
    this.doc.head.append(style);
    this.doc.documentElement.lang = 'ko';
    this.root = this.h('main', { id: 'story-workshop' });
    for (const type of ['click', 'beforeinput', 'input', 'change', 'keydown', 'drop']) this.root.addEventListener(type, (event) => {
      if (!this.job || event.target.closest?.('[data-action="cancel-request"]')) return;
      if (type === 'keydown' && !['Enter', ' ', 'Backspace', 'Delete'].includes(event.key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    this.doc.body.append(this.root);
    const viewport = this.doc.defaultView?.visualViewport;
    this.updateViewport = () => {
      if (!viewport) return;
      this.root.style.setProperty('--workshop-vheight', viewport.height + 'px');
      this.root.style.setProperty('--workshop-vtop', viewport.offsetTop + 'px');
    };
    viewport?.addEventListener('resize', this.updateViewport);
    viewport?.addEventListener('scroll', this.updateViewport);
    this.updateViewport();
    this.hostInfo = await detectHost(this.api, this.doc);
    this.notifier = new CompletionNotifier({ win: this.doc.defaultView });
    const setting = await this.api.pluginStorage.getItem(PREFIX + 'settings');
    try {
      if (setting) {
        const saved = JSON.parse(setting);
        this.settings = { ...SETTINGS, ...saved, ...migrateInputSettings(saved) };
        if (!Number.isFinite(this.settings.listNavWidth) || this.settings.listNavWidth < LIST_NAV_MIN) this.settings.listNavWidth = null;
        if (!this.settings.collapsedLists || typeof this.settings.collapsedLists !== 'object') this.settings.collapsedLists = {};
        if (saved.inputLimitVersion !== INPUT_LIMIT_VERSION && saved.timeout === 300) this.settings.timeout = 900;
      }
    } catch {}
    if (!VALID_MODELS.includes(this.settings.model)) this.settings.model = 'submodel';
    if (!VALID_RESPONSE_FORMATS.includes(this.settings.responseFormat)) this.settings.responseFormat = 'hybrid';
    if (!Number.isFinite(this.settings.timeout) || this.settings.timeout < 10 || this.settings.timeout > 3600) this.settings.timeout = 900;
    Object.assign(this.settings, migrateInputSettings(this.settings));
    if (!['system', 'light', 'dark'].includes(this.settings.theme)) this.settings.theme = 'system';
    this.settings.autoCompact = this.settings.autoCompact === true;
    if (!COMPACT_THRESHOLD_OPTIONS.includes(this.settings.compactThresholdChars)) this.settings.compactThresholdChars = DEFAULT_COMPACT_THRESHOLD_CHARS;
    this.settings.notifyOnComplete = this.settings.notifyOnComplete === true;
    this.settings.notifySound = this.settings.notifySound !== false;
    Object.assign(this.settings, chunkOptions(this.settings), historyOptions(this.settings));
    this.themeMedia = this.doc.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');
    this.themeListener = () => this.applyTheme();
    this.themeMedia?.addEventListener('change', this.themeListener);
    this.layoutMedia = this.doc.defaultView?.matchMedia?.('(max-width: 840px)');
    this.layoutListener = () => { if (!this.job && this.renderedMobile !== !!this.layoutMedia?.matches) this.render(); };
    this.layoutMedia?.addEventListener?.('change', this.layoutListener);
    this.applyTheme();
    await Promise.all(Object.keys(TASKS).map(async (task) => {
      const raw = await this.api.pluginStorage.getItem(PREFIX + 'prompt:' + task);
      try {
        if (raw) {
          const p = JSON.parse(raw);
          if (typeof p.system === 'string' && typeof p.user === 'string') {
            if (p.user === LEGACY_USER_TEMPLATE) { p.user = USER_TEMPLATE; await this.store('prompt:' + task, p); }
            this.prompts[task] = p;
          }
        }
      } catch {}
    }));
    const savedPreset = await this.api.pluginStorage.getItem(PREFIX + 'preset-workspace');
    if (savedPreset) {
      try {
        this.savedPreset = validatePresetState(typeof savedPreset === 'string' ? JSON.parse(savedPreset) : savedPreset);
        this.s.preset = clone(this.savedPreset);
      } catch (error) {
        this.toast('프리셋 설정을 불러오지 못했습니다. 저장된 원본은 유지했습니다: ' + error.message, true);
      }
    }
    await this.readSlots();
    this.render();
    const open = async () => {
      await this.api.showContainer('fullscreen');
      this.render();
      if (!this.opened) {
        this.opened = true;
        if (Object.values(this.slots).some(Boolean)) await this.showRecovery(true);
      }
    };
    await this.api.registerSetting('봇빌더', open, 'BB', 'html');
    await this.api.registerButton({ name: '봇빌더', icon: 'BB', iconType: 'html', location: 'hamburger' }, open);
    // Dusk Atelier integration (DA Interop v1 + optional RisuNest IPC). Read-only toward 봇빌더.
    this.interopReady = registerInterop(this.api.pluginStorage, {
      id: 'risu-story-workshop', name: '봇빌더', version: VERSION, pluginName: 'risu_story_workshop',
      description: 'Dusk Atelier에서 봇빌더 화면을 열고, 작업 중인 원고를 넘겨받아요.',
      actions: [
        { key: 'open', label: '봇빌더 열기', run: async () => { await open(); return { opened: true }; } },
        { key: 'draft', label: '작업 중인 원고 보내기', run: async () => this.draftForInterop() },
      ],
    }, { api: this.api, runtime: this.hostInfo?.runtime }).then((handle) => { this.interop = handle; if (this.destroyed) handle?.stop(); return handle; }).catch((error) => { console.warn('[봇빌더] DA Interop 등록 실패 ' + DA_WORKSHOP_INTEROP_MARK, error); return null; });
    this.autoTimer = setInterval(() => this.autosave().catch((error) => this.toast('자동 저장 실패: ' + error.message, true)), 18e4);
    this.elapsedTimer = setInterval(() => this.jobStatus(), 1e3);
    await this.api.onUnload(() => this.destroy());
  }
  // Explicit whitelist handed to Dusk Atelier (excludes private notes/brief/chats/host id).
  draftForInterop() {
    if (!this.s?.draft) return null;
    const draft = {};
    for (const key of INTEROP_DRAFT_FIELDS) if (Object.hasOwn(this.s.draft, key)) draft[key] = clone(this.s.draft[key]);
    return { name: String(this.s.draft.name ?? ''), targetId: this.s.targetId ?? null, started: !!this.started, dirty: !!this.dirty(), savedAt: this.slots.autosave?.savedAt ?? null, draft };
  }
  destroy() {
    this.destroyed = true;
    this.interop?.stop();
    this.notifier?.dispose();
    this.doc.defaultView?.visualViewport?.removeEventListener('resize', this.updateViewport);
    this.doc.defaultView?.visualViewport?.removeEventListener('scroll', this.updateViewport);
    clearInterval(this.autoTimer);
    clearInterval(this.elapsedTimer);
    clearTimeout(this.toastTimer);
    clearTimeout(this.budgetTimer);
    this.budgetTimer = null;
    this._pendingChatLayout = null;
    this._savedChatScroll = null;
    this.mdCache = new WeakMap();
    this._dirtyCache = null;
    this._mentionCatalogCache = null;
    this.themeMedia?.removeEventListener('change', this.themeListener);
    this.layoutMedia?.removeEventListener?.('change', this.layoutListener);
    this.cancelRequest('플러그인이 종료되어 요청을 중단했습니다.');
    this.activeModal?.close(null);
    this.pendingFileCancel?.();
  }
  applyTheme() { this.doc.documentElement.dataset.theme = this.settings.theme === 'system' ? this.themeMedia?.matches ? 'dark' : 'light' : this.settings.theme; }
  async readSlots() {
    for (const name of [...AUTOSAVE_KEYS, 'manual']) {
      const raw = await this.api.pluginStorage.getItem(PREFIX + name);
      this.slotRaw[name] = raw ? (typeof raw === 'string' ? raw : JSON.stringify(raw)) : null;
      if (!raw) { this.slots[name] = null; continue; }
      try { const s = restoreSnapshot(raw); if (s.preset) s.preset = validatePresetState(s.preset); const v = typeof raw === 'string' ? JSON.parse(raw) : raw; this.slots[name] = { ...v, session: s }; }
      catch (error) { this.slots[name] = { error: error.message, name: '읽을 수 없는 저장본' }; }
    }
  }
  async store(key, data) { return this.storeRaw(key, JSON.stringify(data)); }
  async storeRaw(key, text) {
    const work = this.storageQueue.catch(() => {}).then(() => text === null ? this.api.pluginStorage.removeItem(PREFIX + key) : this.api.pluginStorage.setItem(PREFIX + key, text));
    this.storageQueue = work; await work;
  }
  async rotateAutosaves() {
    for (let i = AUTOSAVE_KEYS.length - 1; i > 0; i--) {
      const from = AUTOSAVE_KEYS[i - 1], to = AUTOSAVE_KEYS[i], raw = this.slotRaw[from] ?? null;
      if (raw === (this.slotRaw[to] ?? null)) continue;
      await this.storeRaw(to, raw); this.slotRaw[to] = raw; this.slots[to] = raw ? this.slots[from] : null;
    }
  }
  async saveSlot(name) {
    assert(this.started, '새 작업을 시작하거나 원고를 불러온 뒤 저장해 주세요.');
    this.s.requestSettings = { ...this.settings, task: this.task, scopeOnly: this.scopeOnly };
    const serial = this.serial, value = snapshot(this.s), text = JSON.stringify(value);
    if (name === 'autosave') await this.rotateAutosaves();
    await this.storeRaw(name, text); this.slots[name] = value; this.slotRaw[name] = text;
    if (name === 'autosave') this.autoSerial = serial;
    this.status();
  }
  async autosave() { if (this.started && this.serial !== this.autoSerial) await this.saveSlot('autosave'); }
  status(fieldHint = null) {
    if (!this.statusEl) return;
    const date = key => this.slots[key]?.savedAt ? new Date(this.slots[key].savedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '없음';
    const state = this.syncDirtyCache(fieldHint);
    const isDirty = this.s.targetId ? state.anyDirty : this.started;
    this.statusEl.textContent = `${isDirty ? '원고 편집 중' : '변경 없음'} · 자동 저장 ${date('autosave')} · 임시 저장 ${date('manual')}`;
    if (this.mobileStatusEl) this.mobileStatusEl.textContent = `${isDirty ? '편집 중' : '변경 없음'} · 자동 ${date('autosave')} · 임시 ${date('manual')}`;
    if (this.titleEl) { this.titleEl.textContent = this.s.draft.name || '이름 없는 이야기'; this.titleEl.title = this.s.draft.name || ''; }
    if (this.mobileTitleEl) { this.mobileTitleEl.textContent = this.s.draft.name || '봇빌더'; this.mobileTitleEl.title = this.s.draft.name || ''; }
    const undoBar = this.root?.querySelector('.undo-bar');
    if (undoBar) undoBar.hidden = !this.undoAvailable();
    this.refreshCandidateCards();
    const changed = state.changedTabs;
    for (const item of this.root?.querySelectorAll('.navitem[data-tab]') ?? []) {
      const tab = item.dataset.tab, count = item.querySelector('.navcount');
      if (count) count.textContent = tab === 'lorebook' ? this.s.draft.globalLore?.length ?? 0 : tab === 'regex' ? this.s.draft.customscript?.length ?? 0 : '';
      item.dataset.changed = String(changed.has(tab));
    }
  }
  changedTabs() {
    const base = this.s.base ?? BLANK_EDITABLE, draft = this.s.draft;
    return new Set(Object.entries(TAB_FIELDS).filter(([, fields]) => fields.some(f => !equal(base[f], draft[f]))).map(([tab]) => tab));
  }
  jobStatus() {
    if (this.regexStatusEl?.isConnected) this.regexStatusEl.textContent = this.regexJob ? `텍스트 검사 중 · ${Math.floor((Date.now() - this.regexJob.start) / 1000)}초` : '';
    if (!this.jobEl) return;
    this.jobEl.replaceChildren();
    if (this.job) {
      this.jobEl.append(this.h('span', { class: 'spinner', 'aria-hidden': 'true' }), this.doc.createTextNode(`${this.job.label} · ${Math.floor((Date.now() - this.job.start) / 1000)}초`));
      if (this.doc.defaultView?.matchMedia?.('(max-width: 840px)').matches) this.jobEl.append(this.h('span', { class: 'job-hint' }, ' · 화면을 켜 두세요. 꺼지면 응답이 끊길 수 있습니다.'));
    } else this.jobEl.textContent = '메인·보조 모델은 호스트 설정을 사용합니다.';
  }
  lockRequestEditors() {
    if (!this.root) return;
    this.root.setAttribute('aria-busy', String(!!this.job));
    if (!this.job) return;
    for (const control of this.root.querySelectorAll('input, textarea, select, button')) {
      if (control.getAttribute('data-action') !== 'cancel-request') control.disabled = true;
    }
    for (const el of this.root.querySelectorAll('[contenteditable="true"]')) el.setAttribute('contenteditable', 'false');
  }
  cancelRequest(message = '대기를 중단했습니다. 늦게 도착한 결과는 폐기합니다.') {
    if (!this.job) return;
    if (typeof this.job.stop === 'function') {
      this.job.stop(message, { userCancelled: true });
    } else {
      this.job.userCancelled = true;
      this.job.cancelled = true;
      this.job.onUserCancel?.();
    }
    this.activeModal?.close(null);
  }
  render() {
    const h = this.h.bind(this), s = this.s;
    this.statusEl = h('span', { class: 'status-text', 'aria-live': 'polite' });
    this.titleEl = h('strong', { class: 'document-name', title: s.draft.name }, s.draft.name);
    const header = h(
      'header', { class: 'topbar' },
      h('div', { class: 'brand' }, h('div', { class: 'brandmark', 'aria-hidden': 'true' }, 'BB'), h('div', { class: 'stack', style: 'gap:2px' }, h('span', { class: 'eyebrow' }, 'BOT BUILDER'), h('h1', {}, '봇빌더'))),
      h('div', { class: 'row document-title' }, this.titleEl, h('span', { class: 'pill' }, s.targetId ? '기존 캐릭터' : '새 제작 원고')),
      h('div', { class: 'row header-actions' }, this.statusEl, this.b('설정', () => this.showSettings(), 'ghost small'), this.b('닫기', () => this.api.hideContainer(), 'ghost small'))
    );
    const tools = h('div', { class: 'toolbar' },
      h('div', { class: 'toolbar-files' },
        this.b('＋ 새 작업', () => this.newWork()),
        this.b('캐릭터 불러오기', () => this.loadCharacters()),
        this.b('charx 열기', () => this.chooseCharx()),
        this.b('카드·모듈 열기', () => this.chooseCardOrModule(), 'small', { 'data-action': 'import-card-module' }),
        this.b('다른 봇에서 가져오기', () => this.showPortFromCharacter(), 'small', { 'data-action': 'port-from-char' }),
        this.b('DB 참조·복제', () => this.showDbLibraryModal(), 'small', { 'data-action': 'db-library' }),
        this.b('건강검진', () => this.showHealthCheck(), 'small', { 'data-action': 'health-check' })),
      h('div', { class: 'toolbar-saves' },
        this.b('임시 저장', async () => { await this.saveSlot('manual'); this.toast('수동 임시 저장본을 갱신했습니다.'); }),
        this.b('저장본 불러오기', () => this.showRecovery()),
        this.b('charx 내보내기', () => this.downloadCharx()),
        this.b('다른 형식 내보내기', () => this.showExportDialog(), 'small', { 'data-action': 'export-other' }),
        this.b(s.targetId ? '캐릭터에 저장' : '새 캐릭터로 저장', () => this.saveHost(), 'primary')),
      h('div', { class: 'mobile-switch' },
        this.b('원고', () => this.setView('editor'), 'small', { 'aria-pressed': this.view === 'editor', 'data-view-btn': 'editor' }),
        this.b('대화', () => this.setView('chat'), 'small', { 'aria-pressed': this.view === 'chat', 'data-view-btn': 'chat' })));
    this.editor = h('section', { class: 'editor', 'aria-label': '제작 원고' });
    const sidebar = h('nav', { class: 'sidebar', 'aria-label': '원고 구성' }, h('span', { class: 'eyebrow' }, 'MANUSCRIPT'), TABS.map(([id, name, short], i) => this.b([h('span', { class: 'navnum' }, String(i + 1).padStart(2, '0')), h('span', { class: 'navlabel' }, short ?? name), h('span', { class: 'navmeta' }, h('span', { class: 'navdot', title: '원본과 다른 내용이 있습니다', 'aria-label': '변경됨' }), h('span', { class: 'navcount' }, ''))], () => this.switchTab(id), 'navitem', { 'aria-current': s.tab === id ? 'page' : null, 'data-tab': id })), h('div', { class: 'sidefoot muted' }, '대화로 구상하고,\n원고로 구체화하세요.', h('p', { style: 'margin-top:10px' }, `v${VERSION} · 3분 자동 저장`)));
    this.sidebarEl = sidebar;
    const chat = this.renderChat();
    this.chatEl = chat;
    const trackOverflow = () => { sidebar.dataset.overflow = String(sidebar.scrollLeft + sidebar.clientWidth < sidebar.scrollWidth - 1); };
    sidebar.addEventListener('scroll', trackOverflow, { passive: true });
    this.sidebarOverflow = trackOverflow;
    this.workspace = h('div', { class: 'workspace', 'data-view': this.view }, sidebar, this.editor, chat);
    if (this.job) header.append(h('span', { class: 'warn', role: 'status' }, '응답 처리 중 · 편집 잠금'), this.b('요청 취소', () => this.cancelRequest(), 'danger small', { 'data-action': 'cancel-request' }));
    this.mobileStatusEl = h('span', { class: 'mobile-status', 'aria-live': 'polite' });
    this.mobileTitleEl = h('strong', { class: 'document-name', title: s.draft.name || '' }, s.draft.name || '봇빌더');
    const mobileTop = h('header', { class: 'mobile-top' }, h('div', { class: 'mobile-title' }, this.mobileTitleEl, this.mobileStatusEl), ...['editor', 'chat'].map((view) => this.b(view === 'editor' ? '원고' : '대화', () => this.setView(view), '', { 'aria-pressed': this.view === view, 'data-view-btn': view })), this.job ? this.b('취소', () => this.cancelRequest(), 'danger small', { 'data-action': 'cancel-request', 'aria-label': '요청 취소' }) : this.b('☰', () => this.showMobileMenu(header, tools), '', { 'aria-label': '작업 메뉴' }));
    this.root.replaceChildren(header, tools, mobileTop, this.workspace);
    this.renderEditor();
    this.status();
    this.jobStatus();
    this.lockRequestEditors();
    this.sidebarOverflow();
    this.doc.defaultView?.requestAnimationFrame?.(() => this.sidebarOverflow?.());
    this.renderedMobile = !!this.doc.defaultView?.matchMedia?.('(max-width: 840px)').matches;
  }
  setView(view) {
    if (this.view === 'chat' && view !== 'chat' && this.messagesEl?.isConnected) {
      this._savedChatScroll = {
        scrollTop: this.messagesEl.scrollTop,
        wasAtBottom: this.messagesEl.scrollHeight - this.messagesEl.scrollTop - this.messagesEl.clientHeight <= 24,
      };
    }
    this.view = view;
    if (!this.workspace?.isConnected) { this.render(); return; }
    this.workspace.dataset.view = view;
    for (const btn of this.root?.querySelectorAll('[data-view-btn]') ?? []) {
      btn.setAttribute('aria-pressed', String(btn.dataset.viewBtn === view));
    }
    if (view === 'chat') {
      queueMicrotask(() => {
        if (this.view !== 'chat') return;
        this.fitRequestInput();
        const pending = this._pendingChatLayout;
        this._pendingChatLayout = null;
        this._savedChatScroll = null;
        if (pending && this.messagesEl?.isConnected) {
          if (pending.autoScroll) this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
          else if (Number.isFinite(pending.restoreScrollTop)) this.messagesEl.scrollTop = pending.restoreScrollTop;
        }
      });
    }
  }
  refreshCandidateCards() {
    if (!this.chatEl?.isConnected) return;
    for (const card of this.chatEl.querySelectorAll('.candidate')) {
      if (!card._candidate || !card._refs) continue;
      const stale = !this.candidateValid(card._candidate);
      card._refs.pill.textContent = stale ? '원고가 변경됨' : '검토 대기';
      card._refs.applyBtn.disabled = stale || !!this.job;
      card._refs.staleWarn.hidden = !stale;
    }
  }
  switchTab(id) {
    const s = this.s;
    const prevTask = this.task;
    s.tab = id;
    if (id === 'overview') this.task = 'workshop';
    else if (Object.hasOwn(TASKS, id)) this.task = id;
    if (!this.workspace?.isConnected) {
      this.view = 'editor';
      this.navigate();
      this.render();
      return;
    }
    for (const item of this.sidebarEl?.querySelectorAll('.navitem[data-tab]') ?? []) {
      if (item.dataset.tab === id) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    this.setView('editor');
    this.navigate();
    this.renderEditor();
    if (this.task !== prevTask) this.renderChatOnly({ preserveScroll: true });
    this.sidebarOverflow?.();
  }
  renderChatOnly({ preserveScroll = false } = {}) {
    if (!this.chatEl?.isConnected) { this.render(); return; }
    const hiddenMobileChat = !!this.doc.defaultView?.matchMedia?.('(max-width: 840px)')?.matches && this.view !== 'chat';
    const prevMsgs = this.messagesEl;
    const prevScrollTop = hiddenMobileChat && this._savedChatScroll ? this._savedChatScroll.scrollTop : (prevMsgs?.scrollTop ?? 0);
    const prevLen = this._renderedThreadLen ?? 0;
    const wasAtBottom = hiddenMobileChat && this._savedChatScroll
      ? this._savedChatScroll.wasAtBottom
      : (prevMsgs ? (prevMsgs.scrollHeight - prevMsgs.scrollTop - prevMsgs.clientHeight <= 24) : true);
    const autoScroll = !preserveScroll || this.s.thread.length > prevLen || wasAtBottom;
    const nextChat = this.renderChat({ autoScroll, restoreScrollTop: autoScroll ? null : prevScrollTop });
    this.chatEl.replaceWith(nextChat);
    this.chatEl = nextChat;
    this.jobStatus();
    this.lockRequestEditors();
  }
  renderBudgetCard(container) {
    const h = this.h.bind(this);
    const card = h('section', { class: 'budget-card', 'aria-label': '영구 토큰 및 용량 추정' });
    this.budgetCardEl = card;
    this.fillBudgetCard(card);
    container.append(card);
  }
  fillBudgetCard(card) {
    if (!card || !this.s?.draft) return;
    const h = this.h.bind(this);
    if (!card._refs) {
      const permVal = h('strong', {});
      const condLabel = h('span', { class: 'muted' });
      const condVal = h('strong', {});
      const budgetLabel = h('span', { class: 'muted' });
      const budgetVal = h('strong', {});
      const greetLabel = h('span', { class: 'muted' });
      const greetVal = h('strong', {});
      const barFill = h('div', { class: 'budget-bar-fill' });
      const barWrap = h('div', { class: 'budget-bar' }, barFill);
      const foot = h('p', { class: 'muted' });
      card.replaceChildren(
        h('div', { class: 'row between' },
          h('strong', {}, '영구 프롬프트 · 로어북 용량 추정 (근사치)'),
          h('span', { class: 'muted' }, '실제 토크나이저 결과와 다를 수 있음')),
        h('div', { class: 'budget-grid' },
          h('div', { class: 'budget-stat' }, h('span', { class: 'muted' }, '영구 프롬프트(항상 활성 포함)'), permVal),
          h('div', { class: 'budget-stat' }, condLabel, condVal),
          h('div', { class: 'budget-stat' }, budgetLabel, budgetVal),
          h('div', { class: 'budget-stat' }, greetLabel, greetVal)),
        barWrap,
        foot);
      card._refs = { permVal, condLabel, condVal, budgetLabel, budgetVal, greetLabel, greetVal, barWrap, barFill, foot };
    }
    const r = card._refs;
    const b = estimateCharacterBudget(this.s.draft);
    const zeroBudget = b.loreBudget === 0;
    const loreUsed = b.alwaysActiveLore.tokens + b.conditionalLore.tokens;
    const pct = b.loreBudgetPct;
    const over = zeroBudget ? loreUsed > 0 : (pct !== null && pct > 100);
    const barW = zeroBudget ? (loreUsed > 0 ? 100 : 0) : (pct !== null ? Math.min(100, pct) : 0);
    const budgetText = zeroBudget ? '0 (예산 없음)' : (pct !== null ? `${pct}%` : '제한 없음');
    const showBar = (zeroBudget && loreUsed > 0) || pct !== null;
    r.permVal.textContent = `~${b.totalPermanentTokens.toLocaleString('ko-KR')}토큰 (${b.totalPermanentChars.toLocaleString('ko-KR')}자)`;
    r.condLabel.textContent = `조건부 로어북 (${b.conditionalLoreCount}개)`;
    r.condVal.textContent = `~${b.conditionalLore.tokens.toLocaleString('ko-KR')}토큰`;
    r.budgetLabel.textContent = `로어북 예산 대비 (${b.loreBudget.toLocaleString('ko-KR')})`;
    r.budgetVal.textContent = budgetText;
    r.greetLabel.textContent = `첫 메시지 / 대체 ${b.greetings.alternateCount}개`;
    r.greetVal.textContent = `~${b.greetings.firstTokens.toLocaleString('ko-KR')} / ~${b.greetings.alternateTokens.toLocaleString('ko-KR')}토큰`;
    r.barWrap.hidden = !showBar;
    r.barWrap.title = `전체 로어북 추정치 / tokenBudget (${budgetText})`;
    r.barFill.classList.toggle('over', over);
    r.barFill.style.width = `${barW}%`;
    r.foot.textContent = `항상 활성 ${b.alwaysActiveLoreCount}개 · 조건부 ${b.conditionalLoreCount}개 · 숨김(enabled:false) ${b.disabledLoreCount}개 · 확률0% ${b.zeroProbLoreCount}개 · 폴더 ${b.folderCount}개 | 비영구(정규식 OUT ${b.scripts.regexOutChars.toLocaleString('ko-KR')}자 · 백그라운드 ${b.scripts.backgroundChars.toLocaleString('ko-KR')}자 · Lua ${b.scripts.luaChars.toLocaleString('ko-KR')}자)`;
  }
  refreshBudgetCards() {
    if (this.budgetCardEl?.isConnected) { this.fillBudgetCard(this.budgetCardEl); return; }
    for (const card of this.doc?.querySelectorAll?.('.budget-card') ?? []) this.fillBudgetCard(card);
  }
  renderExternalRefsCard(container) {
    const h = this.h.bind(this), s = this.s;
    const refs = Array.isArray(s.externalRefs) ? s.externalRefs : [];
    const activeCount = refs.filter((r) => r && r.enabled !== false).length;
    const card = h('section', { class: 'ext-ref-card', 'aria-label': '외부 DB 참고자료' });
    card.append(h('div', { class: 'row between' },
      h('strong', {}, `외부 DB 참고자료 (${activeCount}/${refs.length}개 활성)`),
      h('div', { class: 'row' },
        this.b('＋ DB 참조·복제', () => this.showDbLibraryModal(), 'small', { 'data-action': 'overview-db-library' }),
        refs.length ? this.b('전체 해제', () => {
          s.externalRefs = [];
          s.promptRevision++;
          this.touch(false);
          this.refreshCandidateCards();
          this.renderEditor();
          this.toast('외부 DB 참고자료를 모두 해제했습니다.');
        }, 'small danger', { 'data-action': 'ext-ref-clear' }) : null)));
    if (!refs.length) {
      card.append(h('p', { class: 'muted' }, '모듈 로어북·다른 봇 로어북·페르소나를 호스트 DB에서 읽어 읽기 전용 참고자료로 LLM에 함께 전달하거나 원고로 복제할 수 있습니다. 호스트 DB와 캐릭터 저장본은 변경하지 않습니다.'));
    } else {
      card.append(h('p', { class: 'muted' }, '켜진 항목만 직접·프리셋 요청의 참고자료(REFERENCE_CONTEXT.externalReferences)에 읽기 전용으로 포함되며 @외부참고#N으로 지목할 수 있습니다.'));
      refs.forEach((r, i) => {
        const refNum = externalRefNum(r, i);
        const disabled = r.enabled === false;
        const kindLabel = r.kind === 'moduleLore' ? '모듈로어' : r.kind === 'characterLore' ? '봇로어' : '페르소나';
        const toggle = this.check(`@외부참고#${refNum}`, !disabled, (on) => {
          r.enabled = on;
          s.promptRevision++;
          this.touch(false);
          this.refreshCandidateCards();
          this.renderEditor();
        });
        const previewLines = [];
        if (r.kind !== 'persona' && r.key) previewLines.push(`키워드: ${r.key}`);
        if (r.kind !== 'persona' && r.secondkey) previewLines.push(`보조 키워드: ${r.secondkey}`);
        previewLines.push(r.content || '(본문 없음)');
        if (r.kind === 'persona' && r.note) previewLines.push(`[메모]\n${r.note}`);
        card.append(h('div', { class: 'ext-ref-row' + (disabled ? ' disabled' : ''), 'data-ext-ref': r.id },
          h('div', { class: 'row between' },
            h('div', { class: 'row', style: 'min-width:0' },
              toggle,
              h('span', { class: 'ext-ref-badge' + (disabled ? ' excluded' : '') }, disabled ? '제외됨' : kindLabel),
              h('strong', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, `${r.sourceName} / ${r.label}`)),
            h('div', { class: 'row' },
              this.b('원고로 복제', () => this.cloneSingleExternalRef(r), 'small', { 'data-action': 'ext-ref-clone' }),
              this.b('제거', () => {
                s.externalRefs = refs.filter((_, idx) => idx !== i);
                s.promptRevision++;
                this.touch(false);
                this.refreshCandidateCards();
                this.renderEditor();
              }, 'small danger', { 'data-action': 'ext-ref-remove' }))),
          h('details', {},
            h('summary', {}, `본문 미리보기 (${(r.content ?? '').length.toLocaleString('ko-KR')}자)`),
            h('pre', { class: 'diff', style: 'max-height:160px;overflow:auto;white-space:pre-wrap' }, previewLines.join('\n')))));
      });
    }
    container.append(card);
  }
  cloneSingleExternalRef(ref) {
    assert(!this.job, '요청 처리 중에는 원고로 복제할 수 없습니다.');
    const beforeDraft = clone(this.s.draft), prevLore = loreSelection(this.s), prevRev = this.s.revision;
    let plan;
    if (ref.kind === 'persona') {
      plan = clonePersonasToDraft([ref], this.s.draft, this.s.brief, this.s.preset, 'lorebook');
    } else {
      const entry = {
        comment: Object.hasOwn(ref, 'rawComment') ? ref.rawComment : ref.label,
        key: ref.key ?? '',
        secondkey: ref.secondkey ?? '',
        content: ref.content ?? '',
        insertorder: Number.isFinite(ref.insertorder) ? ref.insertorder : 100,
        mode: ref.mode ?? 'normal',
        alwaysActive: Boolean(ref.alwaysActive),
        selective: Boolean(ref.selective),
        useRegex: Boolean(ref.useRegex),
        ...(Number.isFinite(ref.activationPercent) ? { activationPercent: ref.activationPercent } : {}),
        ...(ref.sourceEnabled === false ? { enabled: false } : {}),
        ...(ref.caseSensitive !== undefined ? { extentions: { risu_case_sensitive: Boolean(ref.caseSensitive) } } : {}),
        ...(ref.folder ? { folder: ref.folder } : {}),
      };
      const bundle = [...(Array.isArray(ref.ancestors) ? clone(ref.ancestors) : []), entry];
      plan = cloneModuleLorebooks(bundle, this.s.draft, [bundle.length - 1]);
    }
    if (!plan.changed) return this.toast('이미 원고에 동일한 항목이 있습니다.');
    this.s.draft = plan.draft;
    this.s.loreIncluded = loreSelection({ draft: plan.draft, loreIncluded: [...prevLore, ...Array(plan.addedLoreCount).fill(true)] });
    this.touch();
    this.s.undo = { candidateId: null, sessionId: this.s.sessionId, revision: this.s.revision, draftGen: this.s.draftGen, promptRevision: this.s.promptRevision, restoreRevision: prevRev, before: beforeDraft, loreIncluded: prevLore, label: '외부 참고 복제 · ' + plan.summary.join(', ') };
    this.render();
    this.toast('복제 완료: ' + plan.summary.join(' · '));
  }
  renderLocalCbsPreview(container, sourceGetter, label) {
    const h = this.h.bind(this);
    const userInput = h('input', { value: '사용자', 'aria-label': `${label} 미리보기 사용자 이름`, placeholder: '사용자 이름' });
    const varInput = h('textarea', { class: 'code', style: 'min-height:54px', 'aria-label': `${label} 임시 변수 덮어쓰기`, placeholder: '임시 변수 덮어쓰기 (한 줄에 key=value)' });
    const out = h('pre', { class: 'diff', style: 'display:none;max-height:220px;overflow:auto;white-space:pre-wrap' });
    const meta = h('p', { class: 'muted', style: 'display:none' });
    const btn = this.b('원고 기준 로컬 CBS 미리보기', () => {
      const res = previewDraftCbs(sourceGetter(), this.s.draft, { userName: userInput.value.trim() || '사용자', varOverrides: varInput.value });
      out.style.display = 'block';
      meta.style.display = 'block';
      if (res.ok) {
        out.textContent = res.output;
        const notes = [...res.issues, ...res.relaxed];
        if (res.nativeLiterals.length) notes.push(`호스트 리터럴 유지: ${res.nativeLiterals.join(', ')}`);
        meta.textContent = notes.length ? `안내: ${notes.join(' | ')}` : '현재 원고 이름·defaultVariables·customModuleToggle 기본값 기준으로 텍스트만 평가했습니다(HTML 미렌더링).';
      } else {
        out.textContent = res.error;
        meta.textContent = '로컬 CBS 평가 실패';
      }
    }, 'small primary', { 'data-action': 'local-cbs-preview' });
    container.append(h('details', { class: 'cbs-local-box' },
      h('summary', {}, `${label} · 원고 기준 로컬 CBS 미리보기`),
      h('div', { class: 'stack', style: 'gap:6px' },
        h('div', { class: 'grid2' }, h('label', { class: 'field' }, h('span', {}, '미리보기 {{user}} 이름'), userInput), h('span', { class: 'muted', style: 'align-self:end' }, '호스트 채팅과 분리된 현재 원고 전용 평가 (HTML 미렌더링)')),
        h('label', { class: 'field' }, h('span', {}, '임시 변수 덮어쓰기 (원고 미저장)'), varInput),
        h('div', { class: 'row' }, btn),
        meta,
        out)));
  }
  renderHostCbsPreview(container, sourceGetter, label) {
    const h = this.h.bind(this);
    const out = h('pre', { class: 'diff', style: 'display:none;max-height:200px;overflow:auto' });
    const btn = this.b('호스트 CBS 텍스트 미리보기 (변수 미변경)', async () => {
      const res = await previewHostCbs(this.api, sourceGetter());
      out.style.display = 'block';
      out.textContent = res.ok
        ? `[호스트 활성 캐릭터/채팅 문맥 기준 · 변수 미변경]\n${res.output}`
        : res.error;
    }, 'small', { title: `${label} · 현재 리스에 열려 있는 캐릭터/채팅 기준으로 parseRisuChat(runVar:false) 결과를 텍스트로만 확인합니다.` });
    container.append(h('div', { class: 'stack', style: 'gap:6px' }, btn, h('p', { class: 'muted' }, '호스트에 현재 열려 있는 캐릭터·채팅 문맥 기준으로 CBS를 텍스트로만 확인합니다(저장하지 않은 원고와 다를 수 있음 · HTML 미렌더링).'), out));
  }
  renderEditor() {
    clearTimeout(this.budgetTimer);
    this.budgetTimer = null;
    this.budgetCardEl = null;
    const h = this.h.bind(this), s = this.s;
    const title = TABS.find(([id]) => id === s.tab)?.[1] ?? '제작 노트';
    const hint = {
      overview: '만들고 싶은 이야기와 작업 방향을 기록합니다.',
      description: '설정과 행동의 기준이 되는 본문과 캐릭터카드 확장 필드입니다.',
      lorebook: '세계관과 인물을 항목별·폴더별로 나눠 관리합니다.',
      regex: '치환 규칙과 HTML/CSS·백그라운드 임베딩을 원문으로 편집합니다.',
      lua: '기존 이벤트와 효과를 유지하며 Lua 코드와 초기 변수를 편집합니다.',
      greeting: '사용자가 이야기 안으로 들어오는 첫 장면입니다.',
      assets: '이미지를 렌더링하지 않고 이름과 에셋 참조를 관리합니다.',
      preset: '가져온 프리셋의 블록·토글을 편집하고 공방 요청을 조립합니다. 본체 프리셋은 변경하지 않습니다.',
    };
    this.editor.replaceChildren(h('div', { class: 'sectionhead' }, h('span', { class: 'eyebrow' }, 'WORKING DRAFT'), h('h2', { style: 'margin-top:6px' }, title), h('p', { class: 'muted' }, hint[s.tab])));
    const body = h('div', { class: 'stack' }); this.editor.append(body);
    if (s.tab === 'overview') {
      body.append(h('div', { class: 'hero' }, h('span', { class: 'eyebrow' }, 'A STORY BEGINS WITH A QUESTION'), h('h2', { style: 'margin-top:8px' }, '어떤 이야기를 만들까요?'), h('p', {}, '오른쪽에서 LLM과 방향을 의논하고, 설명·로어북·시작 장면을 함께 다듬어 보세요. 제안은 검토한 뒤 원고에 적용됩니다.'), h('div', { class: 'steps' }, ['01 구상과 대화', '02 원고와 수정안', '03 건강검진·저장'].map(t => h('span', { class: 'step' }, t)))),
        h('div', { class: 'grid2' }, this.field('작품·캐릭터 이름', s.draft.name, v => this.setField('name', v), { tag: 'input' }), h('label', { class: 'field' }, h('span', {}, '만들고 있는 것'), this.select(s.kind, [['character', '캐릭터'], ['simulation', '시뮬레이션']], v => { s.kind = v; this.touch(); }, '제작 종류'))),
        this.field('제작 노트 · LLM과 공유할 방향', s.brief, v => { s.brief = v; this.touch(); }, { placeholder: '장르, 사용자 역할, 원하는 분위기, 지켜야 할 규칙, 아직 정하지 못한 부분…', style: 'min-height:220px' }),
        h('p', { class: 'muted' }, '제작 노트와 대화 기록은 작업 저장본에 보관됩니다. 캐릭터 본문에는 승인한 원고만 저장됩니다.'));
      this.renderBudgetCard(body);
      this.renderExternalRefsCard(body);
    } else if (s.tab === 'description') {
      const biasWrap = h('div', { class: 'stack', style: 'gap:8px' });
      const drawBias = () => {
        const list = Array.isArray(s.draft.bias) ? s.draft.bias : [];
        biasWrap.replaceChildren(
          ...list.map((pair, i) => h('div', { class: 'bias-row' },
            h('input', { value: pair?.[0] ?? '', placeholder: '단어', 'aria-label': `바이어스 ${i + 1} 단어`, oninput: (e) => { const next = clone(s.draft.bias ?? []); next[i] = [e.target.value, Number(next[i]?.[1] ?? 0)]; s.draft.bias = next; this.touch(); } }),
            h('input', { type: 'number', min: -100, max: 100, value: pair?.[1] ?? 0, 'aria-label': `바이어스 ${i + 1} 가중치`, oninput: (e) => { const next = clone(s.draft.bias ?? []); next[i] = [String(next[i]?.[0] ?? ''), Math.max(-100, Math.min(100, Number(e.target.value) || 0))]; s.draft.bias = next; this.touch(); } }),
            this.b('삭제', () => { const next = clone(s.draft.bias ?? []); next.splice(i, 1); s.draft.bias = next; this.touch(); drawBias(); }, 'small danger'))),
          this.b('＋ 바이어스 추가', () => { s.draft.bias = [...(Array.isArray(s.draft.bias) ? s.draft.bias : []), ['', 0]]; this.touch(); drawBias(); }, 'small'));
      };
      drawBias();
      const setDepth = (key, val) => {
        const cur = s.draft.depth_prompt && typeof s.draft.depth_prompt === 'object' ? { ...s.draft.depth_prompt } : { depth: 0, prompt: '' };
        cur[key] = val;
        s.draft.depth_prompt = cur;
        this.touch();
      };
      body.append(
        this.field('캐릭터 설명', s.draft.desc, v => this.setField('desc', v), { class: 'textarea-large', placeholder: '성격, 배경, 말투, 관계, 행동 원칙…' }),
        h('div', { class: 'grid2' }, this.field('성격 요약', s.draft.personality, v => this.setField('personality', v)), this.field('시나리오', s.draft.scenario, v => this.setField('scenario', v))),
        h('details', {}, h('summary', {}, '추가 프롬프트 · 노트 · 깊이 프롬프트'), h('div', { class: 'stack' },
          this.field('추가 디스크립션 (additionalText)', s.draft.additionalText ?? '', v => this.setField('additionalText', v)),
          this.field('글로벌 노트 덮어쓰기 (replaceGlobalNote)', s.draft.replaceGlobalNote ?? '', v => this.setField('replaceGlobalNote', v)),
          this.field('히스토리 이후 지시 (postHistoryInstructions)', s.draft.postHistoryInstructions ?? '', v => this.setField('postHistoryInstructions', v)),
          h('div', { class: 'grid2' },
            this.field('깊이 프롬프트 깊이 (depth)', s.draft.depth_prompt?.depth ?? 0, v => setDepth('depth', Math.max(0, Math.round(Number(v) || 0))), { tag: 'input', type: 'number', min: 0, max: 100 }),
            h('label', { class: 'field' }, h('span', {}, '깊이 프롬프트 역할 (role)'), this.select(s.draft.depth_prompt?.role ?? 'system', [['system', 'system'], ['user', 'user'], ['assistant', 'assistant']], v => setDepth('role', v), '깊이 프롬프트 역할'))),
          this.field('깊이 프롬프트 본문 (depth_prompt.prompt)', s.draft.depth_prompt?.prompt ?? '', v => setDepth('prompt', v)),
          this.field('시스템 프롬프트', s.draft.systemPrompt, v => this.setField('systemPrompt', v)),
          this.field('예시 대화', s.draft.exampleMessage, v => this.setField('exampleMessage', v)),
          this.field('번역가의 노트 (translatorNote)', s.draft.translatorNote ?? '', v => this.setField('translatorNote', v)))),
        h('details', {}, h('summary', {}, '메타데이터 · 커스텀 토글 · 로짓 바이어스'), h('div', { class: 'stack' },
          h('div', { class: 'grid2' },
            this.field('닉네임 (nickname)', s.draft.nickname ?? '', v => this.setField('nickname', v), { tag: 'input' }),
            this.field('제작자 (creator)', s.draft.creator ?? '', v => this.setField('creator', v), { tag: 'input' })),
          h('div', { class: 'grid2' },
            this.field('캐릭터 버전', s.draft.characterVersion ?? '', v => this.setField('characterVersion', v), { tag: 'input' }),
            this.field('태그 · 쉼표 구분', Array.isArray(s.draft.tags) ? s.draft.tags.join(', ') : '', v => this.setField('tags', v.split(',').map(x => x.trim()).filter(Boolean)), { tag: 'input' })),
          this.field('제작자 노트', s.draft.creatorNotes, v => this.setField('creatorNotes', v)),
          this.field('캐릭터 커스텀 토글 (customModuleToggle)', s.draft.customModuleToggle ?? '', v => this.setField('customModuleToggle', v), { class: 'code' }),
          h('div', { class: 'stack', style: 'gap:6px' }, h('strong', {}, '로짓 바이어스 (bias)'), biasWrap))));
      this.editorAction(body, 'description');
    } else if (s.tab === 'lorebook' || s.tab === 'regex') this.renderList(body, s.tab);
    else if (s.tab === 'lua') this.renderLua(body);
    else if (s.tab === 'greeting') {
      body.append(this.field('퍼스트 메시지', s.draft.firstMessage, v => this.setField('firstMessage', v), { class: 'textarea-large', placeholder: '첫 장면 또는 상황 선택 단추와 연결된 본문…' }));
      this.renderLocalCbsPreview(body, () => s.draft.firstMessage ?? '', '첫 메시지');
      this.renderHostCbsPreview(body, () => s.draft.firstMessage ?? '', '첫 메시지');
      const alts = s.draft.alternateGreetings ?? [];
      const list = h('div', { class: 'stack' });
      const draw = () => list.replaceChildren(...alts.map((a, i) => h('div', { class: 'card stack' }, this.field(`대체 인사말 ${i + 1}`, a, v => { alts[i] = v; s.draft.alternateGreetings = alts; this.touch(); }), this.b('삭제', () => { alts.splice(i, 1); s.draft.alternateGreetings = alts; this.touch(); draw(); }, 'small danger')))); draw();
      body.append(h('details', {}, h('summary', {}, `대체 인사말 ${alts.length}개`), list, this.b('대체 인사말 추가', () => { alts.push(''); s.draft.alternateGreetings = alts; this.touch(); draw(); }, 'small')),
        h('p', { class: 'muted' }, '시작 상황 선택 요청은 첫 메시지·Lua·변수·필요 정규식을 묶어서 제안합니다.'));
      this.editorAction(body, 'greeting'); this.editorAction(body, 'choiceGreeting');
    } else if (s.tab === 'assets') this.renderAssets(body);
    else if (s.tab === 'preset') renderPresetEditor(this, body);
    this.lockRequestEditors();
  }
  editorAction(host, task) {
    host.append(this.h('div', { class: 'row' }, this.b('LLM과 ' + TASKS[task].label + ' 다듬기', () => { this.task = task; this.setView('chat'); this.renderChatOnly({ preserveScroll: true }); this.requestInput?.focus(); }), this.b('프롬프트', () => this.showPrompt(task), 'small')));
  }
  renderList(host, task) {
    const h = this.h.bind(this), s = this.s, lore = task === 'lorebook', field = lore ? 'globalLore' : 'customscript';
    s.draft[field] ??= [];
    const list = s.draft[field];
    const selected = Math.min(Math.max(s.selected[task] ?? 0, 0), Math.max(list.length - 1, 0));
    s.selected[task] = selected;
    if (lore) s.loreIncluded = loreSelection(s);
    const tree = lore ? loreTree(list) : null;
    const descendants = (index) => lore ? loreDescendants(list, index) : [];
    const entries = (index) => descendants(index).filter((i) => !isLoreFolder(list[i]));
    const redrawList = () => {
      const scrollTop = nav.scrollTop;
      const editorScrollTop = this.editor?.scrollTop ?? 0;
      this.renderEditor();
      if (this.editor) this.editor.scrollTop = editorScrollTop;
      const replacement = this.editor?.querySelector(lore ? '.lore-request-list' : '.itemlist');
      if (replacement) replacement.scrollTop = scrollTop;
    };
    const inclusionChanged = () => {
      this.s.promptRevision++;
      this.touch(false);
      redrawList();
    };
    const loreCount = lore ? list.filter((x) => !isLoreFolder(x)).length : list.length;
    if (lore) {
      const setLoreSetting = (key, val) => {
        const base = s.draft.loreSettings && typeof s.draft.loreSettings === 'object'
          ? { ...s.draft.loreSettings }
          : { scanDepth: 5, tokenBudget: 99999, recursiveScanning: false, fullWordMatching: false };
        base[key] = val;
        s.draft.loreSettings = base;
        this.touch(true, 'loreSettings');
      };
      host.append(
        h('div', { class: 'card stack' },
          h('strong', {}, `이번 요청에 포함할 로어북 · ${s.loreIncluded.filter((on, i) => on && !isLoreFolder(list[i])).length}/${loreCount}개`),
          h('p', { class: 'muted' }, '체크한 현재 원고 항목만 직접·프리셋 요청에 포함합니다. 폴더의 체크는 안의 항목 전체를 한 번에 바꿉니다. 원본과 ‘항상 활성화’ 설정은 유지됩니다. 이전 대화에 이미 적힌 내용은 유지되며, 설치 모듈의 로어북은 프리셋 > 모듈에서 별도로 선택합니다.'),
          h('div', { class: 'row' }, this.b('전체 포함', () => { s.loreIncluded = list.map(() => true); inclusionChanged(); }, 'small'), this.b('전체 제외', () => { s.loreIncluded = list.map(() => false); inclusionChanged(); }, 'small'), this.b('DB 로어북 참조·복제', () => this.showDbLibraryModal('modules'), 'small', { 'data-action': 'lore-db-library' }), this.b('활성화 시뮬레이터', () => this.showLoreSimulator(), 'small primary', { 'data-action': 'lore-simulator' }))),
        h('details', {}, h('summary', {}, '로어북 전역 설정 (loreSettings)'), h('div', { class: 'card stack' },
          h('div', { class: 'grid2' },
            this.field('토큰 예산 (tokenBudget)', s.draft.loreSettings?.tokenBudget ?? 99999, v => setLoreSetting('tokenBudget', Math.max(0, Math.round(Number(v) || 0))), { tag: 'input', type: 'number', min: 0, max: 200000 }),
            this.field('스캔 깊이 (scanDepth)', s.draft.loreSettings?.scanDepth ?? 5, v => setLoreSetting('scanDepth', Math.max(0, Math.round(Number(v) || 0))), { tag: 'input', type: 'number', min: 0, max: 200 })),
          h('div', { class: 'row' },
            this.check('재귀 스캔 (recursiveScanning)', !!s.draft.loreSettings?.recursiveScanning, v => setLoreSetting('recursiveScanning', v)),
            this.check('전체 단어 일치 (fullWordMatching)', !!s.draft.loreSettings?.fullWordMatching, v => setLoreSetting('fullWordMatching', v))),
          h('p', { class: 'muted' }, '직접 수정할 때만 원고에 loreSettings 필드가 생성·병합됩니다.'))));
      this.renderBudgetCard(host);
    } else {
      host.append(h('details', {}, h('summary', {}, '백그라운드 임베딩 (backgroundHTML · 원문 전용)'), h('div', { class: 'card stack' },
        this.field('백그라운드 임베딩 HTML/CSS', s.draft.backgroundHTML ?? '', v => this.setField('backgroundHTML', v), { class: 'code', style: 'min-height:140px' }),
        h('p', { class: 'muted' }, '원문 텍스트로만 편집하며 플러그인에서 렌더링하지 않습니다.'))));
    }
    const select = (i) => { s.selected[task] = i; this.navigate(); redrawList(); };
    const itemButton = (x, i, label) => h('button', {
      type: 'button', class: 'listitem' + (i === selected ? ' active' : ''), title: label,
      'aria-current': i === selected ? 'true' : null, onclick: () => select(i),
    }, lore ? `${i + 1}. ${label}` : label);
    const loreRow = (node) => {
      const x = node.entry, i = node.index, title = x.comment || `항목 ${i + 1}`;
      if (!isLoreFolder(x)) {
        const toggle = this.check('이번 요청에 포함', s.loreIncluded[i], (included) => { s.loreIncluded[i] = included; inclusionChanged(); });
        toggle.className = 'row muted lore-request-toggle';
        toggle.setAttribute('title', `${i + 1}. ${title} · 이번 요청에 포함`);
        return h('div', { class: 'lore-request-item' + (i === selected ? ' is-selected' : ''), style: `--depth:${node.depth}`, 'data-index': i }, itemButton(x, i, title), toggle);
      }
      const inside = entries(i), on = inside.filter((k) => s.loreIncluded[k]).length, open = !this.loreFolderClosed.has(x.key);
      const name = x.comment || `폴더 ${i + 1}`;
      const box = this.check(`폴더 전체 포함 · ${on}/${inside.length}`, inside.length > 0 && on === inside.length, (included) => { for (const k of inside) s.loreIncluded[k] = included; inclusionChanged(); });
      box.className = 'row muted lore-request-toggle lore-folder-toggle';
      box.querySelector('input').indeterminate = on > 0 && on < inside.length;
      box.querySelector('input').disabled = !inside.length;
      box.setAttribute('title', `${name} · 안의 항목 ${inside.length}개를 이번 요청에 포함`);
      const disclosure = h('button', { type: 'button', class: 'lore-folder-disclosure', 'aria-expanded': String(open), 'aria-label': (open ? '폴더 접기 · ' : '폴더 펼치기 · ') + name, onclick: () => { open ? this.loreFolderClosed.add(x.key) : this.loreFolderClosed.delete(x.key); redrawList(); } }, open ? '▾' : '▸');
      const head = h('div', { class: 'lore-folder-head' }, disclosure, itemButton(x, i, `📁 ${name}`), h('span', { class: 'lore-folder-count muted' }, `${inside.length}개`));
      const children = open ? h('div', { class: 'lore-folder-children', role: 'group', 'aria-label': name }, node.children.map(loreRow)) : null;
      return h('div', { class: 'lore-folder-item' + (i === selected ? ' is-selected' : '') + (open ? ' is-open' : ''), style: `--depth:${node.depth}`, 'data-index': i, 'data-folder': x.key }, head, box, children);
    };
    const nav = h('div', { class: 'itemlist' + (lore ? ' lore-request-list' : ''), 'aria-label': lore ? '요청 로어북 목록' : '항목 목록' }, lore ? tree.roots.map(loreRow) : list.map((x, i) => itemButton(x, i, x.comment || `항목 ${i + 1}`)));
    const edit = h('div', { class: 'stack' }), item = list[selected];
    const targetFolder = () => { if (!lore || !item) return null; return isLoreFolder(item) ? item.key : tree.nodes[selected].parent >= 0 ? item.folder : null; };
    const addEntry = (entry) => {
      list.push(entry);
      if (lore) s.loreIncluded.push(true);
      s.selected[task] = list.length - 1;
      this.touch();
      this.renderEditor();
    };
    const listPane = h('div', { class: 'list-editor', 'data-list': task }, nav, this.listSplitter(), edit);
    host.append(h('div', { class: 'row' }, this.b('＋ 항목 추가', () => {
      const folder = targetFolder();
      addEntry(lore ? { key: '', secondkey: '', content: '', comment: '새 로어', insertorder: 100, mode: 'normal', alwaysActive: false, selective: false, ...folder ? { folder } : {} } : { comment: '새 규칙', in: '', out: '', type: 'editdisplay', flag: 'g', ableFlag: true });
    }, 'small'), lore ? this.b('＋ 폴더 추가', () => addEntry(newLoreFolder('새 폴더', targetFolder())), 'small') : null, h('span', { class: 'muted' }, lore ? `${loreCount}개 항목 · 폴더 ${list.length - loreCount}개` : `${list.length}개 항목`), this.listCollapseButton(task, listPane)), listPane);
    if (!item) edit.append(h('div', { class: 'empty' }, '항목을 추가하거나 LLM에게 작성을 요청하세요.'));
    else {
      const change = (key2, value) => { item[key2] = value; this.touch(true, field, { debounceBudget: lore && (key2 === 'content' || key2 === 'key' || key2 === 'secondkey' || key2 === 'comment') }); };
      const folderOptions = () => {
        const blocked = new Set(isLoreFolder(item) ? [selected, ...descendants(selected)] : []);
        return [['', '없음 · 최상위'], ...list.flatMap((x, i) => isLoreFolder(x) && !blocked.has(i) && x.key ? [[x.key, x.comment || `폴더 ${i + 1}`]] : [])];
      };
      const folderField = () => h('label', { class: 'field' }, h('span', {}, '폴더'), this.select(typeof item.folder === 'string' && list.some((x) => isLoreFolder(x) && x.key === item.folder) ? item.folder : '', folderOptions(), (v) => { if (v) item.folder = v; else delete item.folder; this.touch(); this.renderEditor(); }, '폴더'));
      edit.append(this.field(isLoreFolder(item) ? '폴더 이름' : '항목 이름', item.comment, (v) => change('comment', v), { tag: 'input' }));
      if (lore && isLoreFolder(item)) {
        const inside = entries(selected), folders = descendants(selected).length - inside.length;
        const bulk = (label, getter, setter, hint) => {
          const on = inside.filter((k) => getter(list[k])).length;
          const box = this.check(`${label} · ${on}/${inside.length}`, inside.length > 0 && on === inside.length, (value) => { for (const k of inside) setter(list[k], value); if (label === '이번 요청에 포함') { inclusionChanged(); return; } this.touch(); this.renderEditor(); });
          box.querySelector('input').indeterminate = on > 0 && on < inside.length;
          box.querySelector('input').disabled = !inside.length;
          return h('div', { class: 'stack', style: 'gap:4px' }, box, h('p', { class: 'muted' }, hint));
        };
        edit.append(folderField(), h('p', { class: 'muted' }, `안의 항목 ${inside.length}개${folders ? ` · 하위 폴더 ${folders}개` : ''}. 폴더는 리스의 로어북 폴더와 같은 구조로 저장되며 LLM 요청에는 보내지 않습니다.`),
          h('div', { class: 'card stack' }, h('strong', {}, '폴더 단위 설정'),
            bulk('이번 요청에 포함', (x) => s.loreIncluded[list.indexOf(x)] !== false, (x, v) => { s.loreIncluded[list.indexOf(x)] = v; }, '봇빌더 요청에 보낼지 여부입니다. 원본은 바꾸지 않습니다.'),
            bulk('리스에서 활성화', (x) => x.enabled !== false, (x, v) => { if (v) delete x.enabled; else x.enabled = false; }, '끄면 리스바드가 이 항목을 숨김(비활성) 상태로 저장해 채팅에서 쓰지 않습니다(리스바드 전용 · 공식 RisuAI는 미지원).'),
            bulk('항상 활성화', (x) => !!x.alwaysActive, (x, v) => { x.alwaysActive = v; }, '리스의 폴더 항상 활성화 토글과 같이 안의 항목 전체에 적용합니다.')));
      } else if (lore) edit.append(
        this.field('키워드 · 쉼표 구분', item.key, (v) => change('key', v), { tag: 'input' }),
        this.field('본문', item.content, (v) => change('content', v), { style: 'min-height:260px' }),
        h('div', { class: 'grid2' }, this.field('보조 키워드', item.secondkey, (v) => change('secondkey', v), { tag: 'input' }), this.field('삽입 순서', item.insertorder, (v) => change('insertorder', Number(v)), { tag: 'input', type: 'number' })),
        h('div', { class: 'grid2' },
          this.field('발동 확률 % (비우면 기본값)', item.activationPercent ?? '', (v) => { const t = String(v ?? '').trim(); if (!t) delete item.activationPercent; else item.activationPercent = Math.max(0, Math.min(100, Number(t) || 0)); this.touch(); }, { tag: 'input', type: 'number', min: 0, max: 100, placeholder: '100' }),
          h('label', { class: 'field' }, h('span', {}, '모드'), this.select(item.mode, ['normal', 'multiple', 'constant', 'child'].map((v) => [v, v]), (v) => change('mode', v), '로어북 모드'))),
        h('div', { class: 'row' }, this.check('항상 활성화', item.alwaysActive, (v) => change('alwaysActive', v)), this.check('보조 키워드 사용', item.selective, (v) => change('selective', v)), this.check('키워드를 정규식으로', item.useRegex, (v) => change('useRegex', v)), this.check('대소문자 구분 (case_sensitive)', Boolean(item.extentions?.risu_case_sensitive), (v) => { item.extentions = { ...(item.extentions && typeof item.extentions === 'object' ? item.extentions : {}), risu_case_sensitive: Boolean(v) }; this.touch(); }), this.check('리스에서 활성화 · 끄면 숨김(리스바드 전용)', item.enabled !== false, (v) => { if (v) delete item.enabled; else item.enabled = false; this.touch(); })),
        folderField());
      else {
        edit.append(
          this.field('IN · 찾을 패턴', item.in, (v) => change('in', v), { class: 'code', style: 'min-height:90px' }),
          this.field('OUT · 치환문 / HTML·CSS 원문', item.out, (v) => change('out', v), { class: 'code', style: 'min-height:230px' }),
          h('div', { class: 'grid2' }, h('label', { class: 'field' }, h('span', {}, '적용 유형'), this.select(item.type, [['editinput', '입력'], ['editoutput', '출력'], ['editprocess', '처리'], ['editdisplay', '표시']], (v) => change('type', v), '정규식 적용 유형')), this.field('플래그', item.flag, (v) => change('flag', v), { tag: 'input' })),
          this.check('지정한 플래그 사용 · 끄면 기본 g', item.ableFlag, (v) => change('ableFlag', v)));
        const result = h('div', { class: 'stack testresult', 'aria-live': 'polite' });
        this.regexStatusEl = h('p', { class: 'muted', role: 'status' });
        edit.append(
          h('hr', { class: 'ruled' }),
          h('h3', {}, '정규식 텍스트 테스트'),
          this.field('테스트 입력', s.regexInput, (v) => { s.regexInput = v; this.touch(false); }, { class: 'code' }),
          h('div', { class: 'row' }, this.b('매칭·치환 테스트', async () => {
            assert(!this.regexJob, '정규식 테스트가 진행 중입니다.');
            const job = { cancelled: false, start: Date.now() };
            this.regexJob = job; this.jobStatus();
            try {
              const r = await regexTest(clone(item), s.regexInput, job);
              result.replaceChildren(h('p', { class: r.limited ? 'warn' : 'muted' }, `${r.matches.length}개 매칭 · ${r.note}`), h('h3', {}, '치환 결과'), h('pre', { class: 'diff' }, r.output), h('details', {}, h('summary', {}, '매칭 위치 · 캡처 그룹'), h('pre', { class: 'diff' }, JSON.stringify(r.matches, null, 2))));
            } finally { this.regexJob = null; this.jobStatus(); }
          }, 'small'), this.b('테스트 중단', () => { if (this.regexJob) this.regexJob.cancelled = true; }, 'small')),
          this.regexStatusEl,
          result);
        this.renderLocalCbsPreview(edit, () => item.out ?? '', '정규식 OUT');
        this.renderHostCbsPreview(edit, () => item.out ?? '', '정규식 OUT');
      }
      const siblings = lore ? (tree.nodes[selected].parent >= 0 ? tree.nodes[tree.nodes[selected].parent].children : tree.roots).map((n) => n.index) : list.map((_, i) => i);
      const swapWith = (delta) => {
        const at = siblings.indexOf(selected), other = siblings[at + delta];
        if (other === undefined) return;
        [list[other], list[selected]] = [list[selected], list[other]];
        if (lore) [s.loreIncluded[other], s.loreIncluded[selected]] = [s.loreIncluded[selected], s.loreIncluded[other]];
        s.selected[task] = other;
        this.touch();
        this.renderEditor();
      };
      edit.append(h('div', { class: 'row' }, this.b('위로', () => swapWith(-1), 'small'), this.b('아래로', () => swapWith(1), 'small'), this.b(lore && isLoreFolder(item) ? '폴더 삭제' : '항목 삭제', async () => {
        const removing = lore && isLoreFolder(item) ? [selected, ...descendants(selected)] : [selected];
        const inside = removing.length - 1;
        if (await this.confirm(inside ? `폴더와 안의 항목 ${inside}개를 함께 삭제할까요?` : lore && isLoreFolder(item) ? '폴더를 삭제할까요?' : '항목을 삭제할까요?', item.comment || '선택 항목')) {
          const drop = new Set(removing);
          s.draft[field] = list.filter((_, i) => !drop.has(i));
          if (lore) s.loreIncluded = s.loreIncluded.filter((_, i) => !drop.has(i));
          s.selected[task] = Math.max(0, Math.min(selected, s.draft[field].length - 1));
          this.touch();
          this.renderEditor();
        }
      }, 'small danger')));
    }
    this.editorAction(host, task);
  }
  listSplitter() {
    const h = this.h.bind(this);
    const handle = h('div', { class: 'list-splitter', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': '목록 너비 조절 · 끌거나 방향키로 조절, 더블클릭으로 초기화', tabindex: '0', title: '목록 너비 조절 · 끌거나 방향키로 조절, 더블클릭으로 초기화' });
    const pane = () => handle.parentElement;
    const apply = (width) => {
      const host = pane(); if (!host) return;
      if (width === null) host.style.removeProperty('--list-nav');
      else host.style.setProperty('--list-nav', `${width}px`);
      handle.setAttribute('aria-valuenow', String(width ?? LIST_NAV_DEFAULT));
    };
    const clamp = (width) => { const max = Math.max(LIST_NAV_MIN, Math.floor((pane()?.clientWidth || 800) * 0.7)); return Math.min(max, Math.max(LIST_NAV_MIN, Math.round(width))); };
    const save = (width) => { this.settings.listNavWidth = width; this.store('settings', this.settings).catch((error) => this.toast(error.message, true)); };
    const current = () => this.settings.listNavWidth ?? LIST_NAV_DEFAULT;
    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      const startX = event.clientX, startWidth = pane()?.querySelector('.itemlist')?.getBoundingClientRect().width || current();
      let width = clamp(startWidth);
      handle.setPointerCapture?.(event.pointerId);
      handle.classList.add('is-dragging');
      const move = (e) => { width = clamp(startWidth + (e.clientX - startX)); apply(width); };
      const up = () => { handle.classList.remove('is-dragging'); handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); save(width); };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
      event.preventDefault();
    });
    handle.addEventListener('dblclick', () => { apply(null); save(null); });
    handle.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 48 : 16;
      let next = null;
      if (event.key === 'ArrowLeft') next = clamp(current() - step);
      else if (event.key === 'ArrowRight') next = clamp(current() + step);
      else if (event.key === 'Home') next = null;
      else return;
      event.preventDefault(); apply(next); save(next);
    });
    queueMicrotask(() => apply(this.settings.listNavWidth ?? null));
    return handle;
  }
  listCollapseButton(key, pane) {
    const collapsed = !!this.settings.collapsedLists?.[key];
    pane.dataset.collapsed = String(collapsed);
    return this.b(collapsed ? '목록 펼치기' : '목록 접기', () => {
      this.settings.collapsedLists = { ...this.settings.collapsedLists, [key]: !collapsed };
      this.store('settings', this.settings).catch((error) => this.toast(error.message, true));
      this.renderEditor();
    }, 'small ghost list-collapse', { 'aria-pressed': String(collapsed), 'data-action': 'toggle-list' });
  }
  renderLua(host) {
    const h = this.h.bind(this), s = this.s;
    host.append(this.field('초기 변수 · 한 줄에 key=value', s.draft.defaultVariables, v => this.setField('defaultVariables', v), { class: 'code', placeholder: 'scene=none\ntrust=0' }));
    const entries = luaEntries(s.draft);
    host.append(h('div', { class: 'row between' },
      h('div', { class: 'row' }, this.b('＋ Lua 추가', () => { s.draft.triggerscript.push({ comment: '새 Lua', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: '-- RisuAI Lua\n' }] }); s.draft.triggerscript = luaFirstTriggers(s.draft.triggerscript); this.touch(); this.renderEditor(); }, 'small'), h('span', { class: 'muted' }, `${entries.length}개 Lua · 전체 트리거 ${(s.draft.triggerscript ?? []).length}개`)),
      h('span', { class: 'badge-lowlevel' + (s.draft.lowLevelAccess === true ? ' on' : ''), 'data-lowlevel': String(s.draft.lowLevelAccess === true) }, s.draft.lowLevelAccess === true ? '권한: 저수준 접근 허용 (호스트 설정)' : '권한: 일반 (lowLevelAccess 꺼짐)')));
    host.append(h('p', { class: 'muted' }, 'CHARX 저장 시 Lua 트리거를 맨 앞으로 배치해 리스에서 Lua 편집기로 인식하도록 합니다. 여러 Lua와 V2 트리거는 모두 보존되지만, 리스 기본 Lua 편집기에는 첫 번째 Lua만 표시됩니다. 전체 스크립트는 이 탭에서 편집하세요.'));
    for (const e of entries) {
      const t = s.draft.triggerscript[e.ti];
      host.append(h('div', { class: 'card stack' }, this.field('Lua 이름', t.comment, v => { t.comment = v; this.touch(); }, { tag: 'input' }), h('label', { class: 'field' }, h('span', {}, '트리거 유형'), this.select(t.type, ['start', 'manual', 'input', 'output', 'display', 'request'].map(v => [v, v]), v => { t.type = v; this.touch(); }, '트리거 유형')), this.field('Lua 코드', e.code, v => { t.effect[e.ei].code = v; this.touch(); }, { class: 'code', style: 'min-height:280px' }), h('details', {}, h('summary', {}, '보존 중인 조건·효과 구조'), h('pre', { class: 'diff' }, JSON.stringify({ conditions: t.conditions, effectTypes: t.effect.map(x => x.type) }, null, 2))), this.b('이 Lua 효과 삭제', async () => { if (await this.confirm('Lua 효과를 삭제할까요?', '다른 효과와 트리거 조건은 유지됩니다.')) { t.effect.splice(e.ei, 1); if (!t.effect.length) s.draft.triggerscript.splice(e.ti, 1); this.touch(); this.renderEditor(); } }, 'small danger')));
    }
    if (!entries.length) host.append(h('div', { class: 'empty' }, 'Lua 코드를 추가하거나 LLM에게 변수·이벤트 작성을 요청하세요.'));
    this.editorAction(host, 'lua');
  }
  renderAssets(host) {
    const h = this.h.bind(this), s = this.s, list = s.draft.additionalAssets ??= [];
    const liveList = () => (s.draft.additionalAssets ??= []);
    const liveEmos = () => (s.draft.emotionImages ??= []);
    host.append(h('section', { class: 'card stack', 'aria-label': '봇 아이콘' },
      h('h3', {}, '봇 아이콘 · 대표 이미지'),
      h('p', { class: 'muted', 'data-icon-status': '' }, s.draft.image ? '봇 아이콘이 등록되어 있습니다.' : '등록된 봇 아이콘이 없습니다.'),
      h('div', { class: 'row' }, this.b(s.draft.image ? '봇 아이콘 교체' : '봇 아이콘 등록', () => this.editIcon(), 'small'),
        this.b('봇 아이콘 해제', () => this.editIcon(true), 'small danger', { disabled: !s.draft.image })),
      h('p', { class: 'muted' }, '이미지 파일 20MiB 이하. 원고 저장·charx 내보내기에 반영하며, 아래 추가 에셋의 전체 삭제와는 별개입니다.')));
    host.append(h('h3', {}, '추가 에셋'));
    this.assetSelection = new Set(list.filter(entry => this.assetSelection?.has(entry)));
    const selection = this.assetSelection, boxes = [], count = h('span', { class: 'muted', role: 'status', 'data-asset-count': '' });
    const remove = this.b('선택 삭제', () => this.deleteAssets([...selection]), 'small danger', { disabled: !selection.size });
    const refresh = () => {
      const cur = liveList();
      count.textContent = `${cur.length}개 중 ${selection.size}개 선택`;
      remove.disabled = !selection.size;
      for (const [box, idx] of boxes) box.checked = Boolean(cur[idx] && selection.has(cur[idx]));
    };
    host.append(h('p', { class: 'muted' }, '등록 해제는 이 원고의 참조만 제거합니다. 공유될 수 있는 실제 파일은 삭제하지 않습니다.'));
    host.append(h('div', { class: 'row' },
      this.b('전체 선택', () => { liveList().forEach(entry => selection.add(entry)); refresh(); }, 'small', { disabled: !list.length }),
      this.b('선택 해제', () => { selection.clear(); refresh(); }, 'small', { disabled: !list.length }), remove,
      this.b('전체 삭제', () => this.deleteAssets([...liveList()]), 'small danger', { disabled: !list.length }), count));
    const names = new Set();
    for (const [i, tuple] of list.entries()) {
      const duplicate = names.has(tuple[0]); names.add(tuple[0]);
      const box = h('input', { type: 'checkbox', checked: selection.has(tuple), 'aria-label': `에셋 ${i + 1} 선택`, onChange: e => { const entry = liveList()[i]; if (!entry) return; if (e.target.checked) selection.add(entry); else selection.delete(entry); refresh(); } });
      boxes.push([box, i]);
      host.append(h('div', { class: 'card stack', 'data-asset-row': '' },
        h('label', { class: 'row muted', style: 'min-height:44px;cursor:pointer' }, box, `${i + 1}. 에셋 선택`),
        h('div', { class: 'assetrow' },
          this.h('input', { value: tuple[0], 'aria-label': `에셋 ${i + 1} 이름`, onInput: e => {
            const prevList = liveList();
            const selectedIndices = prevList.flatMap((entry, idx) => selection.has(entry) ? [idx] : []);
            s.draft = renameAdditionalAsset(s.draft, i, e.target.value);
            const nextList = liveList();
            selection.clear();
            for (const idx of selectedIndices) if (nextList[idx]) selection.add(nextList[idx]);
            this.touch();
          } }),
          this.h('input', { value: tuple[1], 'aria-label': `에셋 ${i + 1} 참조`, onInput: e => { const entry = liveList()[i]; if (!entry) return; entry[1] = e.target.value; this.touch(); } }),
          this.h('input', { value: tuple[2], 'aria-label': `에셋 ${i + 1} 확장자`, onInput: e => { const entry = liveList()[i]; if (!entry) return; entry[2] = e.target.value; this.touch(); } }),
          this.b('해제', () => { const entry = liveList()[i]; if (entry) this.deleteAssets([entry]); }, 'small danger')), duplicate || !tuple[1] ? h('p', { class: 'error muted' }, duplicate ? '중복된 에셋 이름입니다.' : '에셋 참조가 없습니다.') : null));
    }
    refresh();
    if (!list.length) host.append(h('div', { class: 'empty' }, '아직 등록한 이미지 에셋이 없습니다.'));
    host.append(this.b('이미지 파일 등록', async () => {
      const file = await this.file('image/*'); if (!file) return;
      assert(file.size <= 20 * 1024 * 1024, '이미지는 20MiB 이하만 등록할 수 있습니다.');
      const target = this.s.sessionId, data = new Uint8Array(await file.arrayBuffer());
      const path = await this.api.saveAsset(data); assert(this.s.sessionId === target, '작업 대상이 바뀌어 참조를 추가하지 않았습니다.');
      const ext = file.name.split('.').pop().toLowerCase(); this.s.draft.additionalAssets.push([file.name.replace(/\.[^.]+$/, ''), path, ext]); this.touch(); this.renderEditor();
    }));

    // Emotion images & viewScreen management
    const emotions = liveEmos();
    host.append(h('hr', { class: 'ruled' }),
      h('section', { class: 'card stack', 'aria-label': '감정 이미지 및 화면 모드' },
        h('div', { class: 'row between' },
          h('h3', {}, '감정 이미지 (emotionImages)'),
          h('label', { class: 'row', style: 'gap:6px' }, h('span', { class: 'muted' }, '화면 표시 모드'), this.select(s.draft.viewScreen ?? 'none', [['none', '없음 (none)'], ['emotion', '감정 이미지 (emotion)'], ['imggen', '이미지 생성 (imggen)'], ['vn', '비주얼 노벨 (vn)']], (v) => this.setField('viewScreen', v), '화면 표시 모드'))),
        ...(() => {
          const seenEmo = new Set();
          return emotions.map((emo, i) => {
            const dupEmo = seenEmo.has(emo[0]); seenEmo.add(emo[0]);
            return h('div', { class: 'stack', style: 'gap:4px', 'data-emotion-row': '' },
              h('div', { class: 'emotion-row' },
                this.h('input', { value: emo[0], 'aria-label': `감정 ${i + 1} 이름`, onInput: (e) => { s.draft = renameEmotionImage(s.draft, i, e.target.value); this.touch(); } }),
                this.h('input', { value: emo[1], 'aria-label': `감정 ${i + 1} 참조`, onInput: (e) => { const entry = liveEmos()[i]; if (!entry) return; entry[1] = e.target.value; this.touch(); } }),
                this.b('삭제', async () => {
                  const entry = liveEmos()[i];
                  if (!entry) return;
                  if (!await this.confirm('감정 이미지를 해제할까요?', `${entry[0] || '이름 없음'}\n현재 원고의 감정 이미지 참조만 제거합니다.`)) return;
                  const current = liveEmos()[i];
                  if (!current) return;
                  s.draft = removeEmotionImages(s.draft, [current]); this.touch(); this.renderEditor();
                }, 'small danger')),
              dupEmo || !emo[1] ? h('p', { class: 'error muted' }, dupEmo ? '중복된 감정 이름입니다.' : '감정 이미지 참조가 없습니다.') : null);
          });
        })(),
        !emotions.length ? h('p', { class: 'muted' }, '등록된 감정 이미지가 없습니다.') : null,
        h('div', { class: 'row' }, this.b('감정 이미지 등록', async () => {
          const file = await this.file('image/*'); if (!file) return;
          assert(file.size <= 20 * 1024 * 1024, '감정 이미지는 20MiB 이하만 등록할 수 있습니다.');
          const target = this.s.sessionId, data = new Uint8Array(await file.arrayBuffer());
          const path = await this.api.saveAsset(data); assert(this.s.sessionId === target, '작업 대상이 바뀌어 추가하지 않았습니다.');
          const baseName = file.name.replace(/\.[^.]+$/, '') || 'emotion';
          this.s.draft.emotionImages.push([baseName, path]); this.touch(); this.renderEditor();
        }, 'small'))));
  }
  async editIcon(remove = false) {
    assert(!this.job, '요청 처리 중에는 봇 아이콘을 변경할 수 없습니다.');
    const session = this.s, draft = session.draft, revision = session.revision;
    const current = () => assert(this.s === session && session.draft === draft && session.revision === revision && !this.job, '작업 대상이나 원고가 변경되어 봇 아이콘을 반영하지 않았습니다. 다시 시도해 주세요.');
    let path = '';
    if (remove) {
      if (!draft.image || !await this.confirm('봇 아이콘을 해제할까요?', '현재 원고의 대표 이미지 참조를 제거합니다. 공유 파일과 추가 에셋은 유지하며, 본체에는 저장 후 반영됩니다.')) return;
    } else {
      const file = await this.file('image/*'); if (!file) return;
      current();
      assert(file.size > 0 && file.size <= 20 * 1024 * 1024, '봇 아이콘은 비어 있지 않은 20MiB 이하 이미지여야 합니다.');
      assert(!file.type || file.type.startsWith('image/'), '이미지 파일을 선택해 주세요.');
      const data = new Uint8Array(await file.arrayBuffer()); current();
      path = await this.api.saveAsset(data);
      assert(typeof path === 'string' && path.length > 0, '봇 아이콘 파일을 저장하지 못했습니다.');
    }
    current();
    session.draft = withCharacterIcon(draft, path);
    this.touch(); this.renderEditor();
  }
  async deleteAssets(entries) {
    if (!entries.length) return;
    const session = this.s, draft = session.draft, revision = session.revision;
    const names = entries.slice(0, 10).map(entry => entry[0]).join('\n');
    if (!await this.confirm(`에셋 ${entries.length}개를 삭제할까요?`, `${names}${entries.length > 10 ? '\n외 ' + (entries.length - 10) + '개' : ''}\n\n현재 에셋 목록의 참조만 제거합니다. 대표 이미지·감정 이미지·공유 파일은 유지됩니다. 본체에는 저장 후 반영됩니다.`)) return;
    assert(this.s === session && session.draft === draft && session.revision === revision, '원고가 변경되어 삭제하지 않았습니다. 다시 선택해 주세요.');
    session.draft = removeAdditionalAssets(draft, entries);
    this.touch(); this.renderEditor();
  }
  // --- Tail deletion, recovery stash, resend & retry ---
  canDeleteLastMessage() {
    if (this.job || !this.s.thread.length) return false;
    const lastIdx = this.s.thread.length - 1;
    const compacted = normalizeCompaction(this.s.compaction, this.s.thread.length)?.compactedCount ?? 0;
    if (lastIdx < compacted) return false;
    const last = this.s.thread[lastIdx];
    if (last.role === 'assistant' && this.s.candidates.some((c) => c.messageId === last.id && c.status === 'applied')) return false;
    return true;
  }
  deleteLastMessage() {
    if (!this.canDeleteLastMessage()) return this.toast('이 메시지는 삭제할 수 없습니다(요약됨 또는 적용된 수정안 포함).', true);
    const removed = this.s.thread.pop();
    const suspendedIds = [];
    for (const c of this.s.candidates) {
      if (!c.status && !c.suspended && c.messageId === removed.id) { c.suspended = true; suspendedIds.push(c.id); }
    }
    this.s.deletedTailStash ??= [];
    this.s.deletedTailStash.push({ msg: removed, suspendedIds });
    this.editingLastUser = false;
    this.touch(false);
    this.renderChatOnly();
    this.toast(`마지막 대화를 삭제했습니다(확정 전 · 복구 가능 ${this.s.deletedTailStash.length}건).`);
  }
  restoreLastDeleted() {
    const stash = this.s.deletedTailStash ?? [];
    if (this.job || !stash.length) return;
    const entry = stash.pop();
    if (entry?.msg) this.s.thread.push(entry.msg);
    for (const id of entry?.suspendedIds ?? []) {
      const c = this.s.candidates.find((item) => item.id === id);
      if (c) delete c.suspended;
    }
    this.touch(false);
    this.renderChatOnly();
  }
  restoreAllDeleted() {
    const stash = this.s.deletedTailStash ?? [];
    if (this.job || !stash.length) return;
    while (stash.length) {
      const entry = stash.pop();
      if (entry?.msg) this.s.thread.push(entry.msg);
      for (const id of entry?.suspendedIds ?? []) {
        const c = this.s.candidates.find((item) => item.id === id);
        if (c) delete c.suspended;
      }
    }
    this.touch(false);
    this.renderChatOnly();
  }
  async commitDeleted() {
    if (this.job) return;
    const stash = this.s.deletedTailStash ?? [];
    const count = stash.length;
    this.s.deletedTailStash = [];
    this.s.candidates = this.s.candidates.filter((c) => !c.suspended);
    this.touch(false);
    if (this.started) await this.saveSlot('autosave').catch(() => {});
    this.renderChatOnly({ preserveScroll: true });
    if (count) this.toast(`대화 ${count}건 삭제를 확정했습니다.`);
  }
  startEditLastUser() {
    const last = this.s.thread.at(-1);
    const compacted = normalizeCompaction(this.s.compaction, this.s.thread.length)?.compactedCount ?? 0;
    if (this.job || !last || last.role !== 'user' || this.s.thread.length - 1 < compacted) return;
    this.editingLastUser = true;
    this.editingLastUserText = String(last.content ?? '');
    this.editingLastUserImages = clone(last.images ?? []);
    this.editingLastUserFiles = clone(last.files ?? []);
    this.renderChatOnly({ preserveScroll: true });
    this.doc.querySelector('.user-edit-textarea')?.focus?.();
  }
  async submitResend({ popCount, task, text, images, files, scope }) {
    assert(!this.job && !this.imageLoading, '요청 또는 파일 처리 중입니다.');
    const targetTask = TASKS[task] ? task : this.task;
    const rawTrimmed = String(text ?? '').trim() || (files?.length ? '첨부한 파일을 확인하고 현재 요청 작업에 맞게 분석해 주세요.' : images?.length ? '첨부한 화면을 확인하고 현재 요청 작업에 맞게 분석해 주세요.' : '');
    const trimmed = sanitizeExternalMentions(rawTrimmed, this.s);
    assert(trimmed, '재송신할 내용이나 첨부 파일이 필요합니다.');
    const frozenHistory = this.s.thread.slice(0, Math.max(0, this.s.thread.length - popCount));
    const scopeInfo = scope ?? null;
    const requestText = trimmed + (scopeInfo ? '\n[허용 편집 범위] 기존 항목 ' + scopeInfo + '만 수정·삭제할 수 있다. 새 항목 추가와 다른 항목 변경은 금지한다.' : '');
    const hint = resolveMentionHints(trimmed, this.s);
    const fullText = hint ? requestText + '\n\n' + hint : requestText;
    // Preflight and mutate atomically inside sendRequest so failures preserve thread, stash, and composer.
    await this.sendRequest({ task: targetTask, request: trimmed, scope: scopeInfo, text: fullText, images: images ?? [], files: files ?? [], frozenHistory, preserveComposer: true, popCount });
  }
  async resendLastUser() {
    const last = this.s.thread.at(-1);
    if (!last || last.role !== 'user') return;
    await this.submitResend({ popCount: 1, task: last.task ?? this.task, text: last.content, images: last.images ?? [], files: last.files ?? [], scope: last.scope ?? null });
  }
  async submitEditedLastUser() {
    const last = this.s.thread.at(-1);
    if (!last || last.role !== 'user') return;
    const text = this.doc.querySelector('.user-edit-textarea')?.value ?? this.editingLastUserText;
    await this.submitResend({ popCount: 1, task: last.task ?? this.task, text, images: this.editingLastUserImages, files: this.editingLastUserFiles, scope: last.scope ?? null });
  }
  async retryFailedLast() {
    const last = this.s.thread.at(-1), prev = this.s.thread.at(-2);
    if (!last || last.role !== 'assistant' || !last.error || !prev || prev.role !== 'user') return;
    await this.submitResend({ popCount: 2, task: prev.task ?? this.task, text: prev.content, images: prev.images ?? [], files: prev.files ?? [], scope: prev.scope ?? null });
  }
  // --- Design-conversation compaction ---
  async compactChat() {
    assert(!this.job, '다른 요청이 진행 중입니다.');
    const s = this.s, job = { id: uid(), start: Date.now(), label: '설계 대화 요약 중', cancelled: false, userCancelled: false };
    this.job = job;
    this.render();
    try {
      const res = await compactThread({
        api: this.api, callModelFn: callModel, model: this.settings.model, timeout: this.settings.timeout,
        parentJob: job, thread: s.thread, compaction: s.compaction, keepRecent: 4, title: s.draft.name,
        maxInputChars: this.settings.maxInputChars,
      });
      if (res.cancelled) { this.toast('요약을 중단했습니다.'); return; }
      if (!res.ok) { this.toast(res.error || '요약할 대화가 충분하지 않습니다.'); return; }
      s.compaction = res.compaction;
      this.touch(false);
      this.toast(res.usedFallback
        ? `이전 대화 ${res.newlyCompactedCount}건을 로컬 정리로 요약했습니다.`
        : `이전 대화 ${res.newlyCompactedCount}건을 요약했습니다.`);
    } finally {
      if (this.job?.id === job.id) this.job = null;
      try { this.render(); } catch { this.jobStatus(); this.lockRequestEditors(); }
    }
  }
  renderCompactionCard() {
    const h = this.h.bind(this), s = this.s;
    const comp = normalizeCompaction(s.compaction, s.thread.length);
    if (!comp) return null;
    const editor = h('textarea', { class: 'compaction-textarea', 'aria-label': '누적 설계 대화 요약', value: comp.summary });
    return h('details', { class: 'compaction-card' },
      h('summary', {}, `누적 설계 대화 요약 · 앞 ${comp.compactedCount}건 압축됨`),
      h('div', { class: 'compaction-body' },
        editor,
        h('div', { class: 'row' },
          this.b('요약 저장', () => {
            const next = clampSummary(editor.value);
            if (!next) return this.toast('비어 있는 요약은 저장할 수 없습니다. 요약 해제를 사용하세요.', true);
            s.compaction = { ...comp, summary: next, updatedAt: new Date().toISOString() };
            this.touch(false);
            this.renderChatOnly({ preserveScroll: true });
            this.toast('누적 요약을 수정했습니다.');
          }, 'small primary'),
          this.b('추가 요약', () => this.compactChat(), 'small'),
          this.b('요약 해제', async () => {
            if (!await this.confirm('누적 요약을 해제할까요?', '대화 원문은 그대로 유지되며 다음 요청부터 전체 기록 기준으로 보냅니다.')) return;
            s.compaction = null;
            this.touch(false);
            this.renderChatOnly({ preserveScroll: true });
          }, 'small danger'))));
  }
  // --- Mention autocomplete ---
  updateMentionPopup() {
    const popup = this.mentionPopupEl, input = this.requestInput;
    if (!popup || !input) return;
    const trigger = detectMentionTrigger(input.value, input.selectionStart);
    if (!trigger) { this.mentionState = null; popup.hidden = true; popup.replaceChildren(); return; }
    const loreKey = (this.s.loreIncluded ?? []).map((v) => (v ? '1' : '0')).join('');
    const extKey = (this.s.externalRefs ?? []).map((r, i) => `${externalRefNum(r, i)}:${r.id}:${r.enabled === false ? 0 : 1}:${r.label ?? ''}`).join('|');
    const gen = this.s.draftGen ?? 0;
    let cat = this._mentionCatalogCache;
    if (!cat || cat.sessionId !== this.s.sessionId || cat.draftRef !== this.s.draft || cat.draftGen !== gen || cat.loreKey !== loreKey || cat.extKey !== extKey) {
      cat = { sessionId: this.s.sessionId, draftRef: this.s.draft, draftGen: gen, loreKey, extKey, catalog: buildMentionCatalog(this.s) };
      this._mentionCatalogCache = cat;
    }
    const items = filterMentions(cat.catalog, trigger.query, 10);
    if (!items.length) { this.mentionState = null; popup.hidden = true; popup.replaceChildren(); return; }
    const active = Math.min(this.mentionState?.active ?? 0, items.length - 1);
    this.mentionState = { trigger, items, active };
    popup.hidden = false;
    const rect = input.getBoundingClientRect?.();
    if (rect && rect.width > 0 && rect.height > 0) {
      const vw = this.doc.defaultView?.innerWidth || 1024;
      const vh = this.doc.defaultView?.innerHeight || 768;
      const width = Math.max(200, Math.min(rect.width, vw - 16));
      const left = Math.max(8, Math.min(rect.left, vw - width - 8));
      const bottom = Math.max(8, vh - rect.top + 4);
      popup.style.left = `${left}px`;
      popup.style.right = 'auto';
      popup.style.width = `${width}px`;
      popup.style.bottom = `${bottom}px`;
      popup.style.maxHeight = `${Math.max(110, Math.min(220, rect.top - 16))}px`;
    }
    popup.replaceChildren(...items.map((item, idx) => this.h('button', {
      type: 'button',
      class: 'mention-item' + (idx === active ? ' active' : ''),
      onmousedown: (e) => { e.preventDefault(); this.selectMention(idx); },
    },
    this.h('span', { class: 'mention-item-main' },
      this.h('span', { class: 'mention-item-title' }, item.title),
      this.h('span', { class: 'mention-item-sub' }, item.subtitle)),
    this.h('span', { class: 'mention-badge' + (item.excluded ? ' excluded' : '') }, item.badge))));
  }
  selectMention(index) {
    const st = this.mentionState, input = this.requestInput;
    if (!st || !input || !st.items[index]) return;
    const applied = applyMention(input.value, st.trigger, st.items[index].insert);
    input.value = applied.value;
    this.s.requests[this.task] = applied.value;
    input.setSelectionRange?.(applied.cursorPos, applied.cursorPos);
    this.mentionState = null;
    if (this.mentionPopupEl) { this.mentionPopupEl.hidden = true; this.mentionPopupEl.replaceChildren(); }
    this.updateCharCounter();
    this.touch(false);
    input.focus();
  }
  updateCharCounter() {
    if (!this.charCounterEl || !this.requestInput) return;
    const len = this.requestInput.value.length;
    this.charCounterEl.textContent = `${len.toLocaleString('ko-KR')}자`;
    this.charCounterEl.classList.toggle('warn-text', len > this.settings.maxInputChars * 0.8);
  }
  renderChat(options = {}) {
    const h = this.h.bind(this), s = this.s;
    this._renderedThreadLen = s.thread.length;
    const panel = h('aside', { class: 'conversation', 'aria-label': 'LLM 제작 대화' });
    // Drag-and-drop for both images and text/code files.
    panel.addEventListener('dragover', (e) => { if (!this.job) { e.preventDefault(); panel.classList.add('drop-active'); } });
    panel.addEventListener('dragleave', (e) => { if (e.target === panel || !panel.contains(e.relatedTarget)) panel.classList.remove('drop-active'); });
    panel.addEventListener('drop', (e) => {
      panel.classList.remove('drop-active');
      if (this.job || !e.dataTransfer?.files?.length) return;
      e.preventDefault();
      this.handleDroppedFiles(e.dataTransfer.files).catch((error) => this.toast(error.message, true));
    });
    panel.append(h('div', { class: 'chathead row between' },
      h('div', {}, h('span', { class: 'eyebrow' }, 'CO-WRITING'), h('h3', { style: 'margin-top:4px' }, '함께 만드는 대화')),
      h('div', { class: 'chathead-actions' },
        this.b('요약', () => this.compactChat(), 'ghost small', { 'data-action': 'compact-chat', disabled: !!this.job || s.thread.length < 2, title: '이전 설계 대화를 누적 요약으로 압축합니다.' }),
        this.b('대화 비우기', async () => {
          if (await this.confirm('제작 대화를 비울까요?', '원고와 수정안은 유지됩니다. 대화 기록과 누적 요약만 삭제됩니다.')) {
            this.s.thread = [];
            this.s.compaction = null;
            this.s.deletedTailStash = [];
            this.s.candidates = this.s.candidates.filter((c) => !c.suspended);
            this.editingLastUser = false;
            this.touch(false);
            this.renderChatOnly();
          }
        }, 'ghost small', { 'data-action': 'clear-chat' }))));
    const messages = h('div', { class: 'messages', role: 'log', 'aria-label': '제작 대화 기록' });
    this.messagesEl = messages;
    const comp = normalizeCompaction(s.compaction, s.thread.length);
    const compactedCount = comp?.compactedCount ?? 0;
    if (!s.thread.length) messages.append(h('div', { class: 'chatempty' }, h('span', { class: 'eyebrow' }, 'LET’S MAKE SOMETHING'), h('h3', {}, '한 가지 아이디어부터 시작하세요.'), h('p', {}, '“이 세계관에 어울리는 인물부터 같이 정해보자.”\n“@설명 의 모순을 찾아줘.”\n“지금 정한 내용을 설명과 로어북으로 제안해줘.”'), h('p', { style: 'margin-top:12px' }, '대화와 수정안은 원고와 구분해 보관합니다.')));
    const lastIdx = s.thread.length - 1;
    const canDel = this.canDeleteLastMessage();
    for (let idx = 0; idx < s.thread.length; idx++) {
      const message = s.thread[idx];
      const isLast = idx === lastIdx;
      const isCompacted = idx < compactedCount;
      const taskBadge = message.task && message.task !== 'workshop' && TASKS[message.task] ? h('span', { class: 'msgtask' }, TASKS[message.task].label) : null;
      // Keep .msglabel text strictly Korean actor (+ optional task badge) to preserve existing UI contracts.
      const labelEl = h('span', { class: 'msglabel' }, message.role === 'user' ? '나' : '작성 파트너', taskBadge);
      const actions = h('div', { class: 'msg-actions' });
      if (isCompacted) actions.append(h('span', { class: 'compacted-tag' }, '요약됨'));
      if (message.role === 'assistant' && !message.error) {
        actions.append(
          this.b(message.rawView ? '서식 보기' : '원문 보기', () => { message.rawView = !message.rawView; this.renderChatOnly({ preserveScroll: true }); }, 'msg-act'),
          h('button', { type: 'button', class: 'msg-act', onclick: (e) => this.copyText(message.content, e.currentTarget) }, '복사'));
      }
      if (isLast && message.role === 'user' && !isCompacted && !this.editingLastUser) {
        actions.append(
          this.b('✏️ 수정 후 재송신', () => this.startEditLastUser(), 'msg-act'),
          this.b('↻ 재송신', () => this.resendLastUser(), 'msg-act'));
      }
      if (isLast && canDel) {
        actions.append(this.b('삭제', () => this.deleteLastMessage(), 'msg-act danger', { title: '마지막 대화 삭제 (확정 전 복구 가능)' }));
      }
      const row = h('article', { class: 'message ' + message.role }, h('div', { class: 'msghead' }, labelEl, actions));
      if (isLast && message.role === 'user' && this.editingLastUser) {
        const editArea = h('textarea', { class: 'user-edit-textarea', 'aria-label': '마지막 요청 수정', value: this.editingLastUserText });
        editArea.addEventListener('input', () => { this.editingLastUserText = editArea.value; });
        editArea.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); this.submitEditedLastUser().catch((err) => this.toast(err.message, true)); }
          else if (e.key === 'Escape') { this.editingLastUser = false; this.renderChatOnly({ preserveScroll: true }); }
        });
        const chips = h('div', { class: 'user-edit-chips' },
          ...this.editingLastUserImages.map((img) => h('span', { class: 'edit-chip' }, `🖼️ ${img.name}`, h('button', { type: 'button', onclick: () => { this.editingLastUserImages = this.editingLastUserImages.filter((x) => x.id !== img.id); this.renderChatOnly({ preserveScroll: true }); } }, '×'))),
          ...this.editingLastUserFiles.map((f) => h('span', { class: 'edit-chip' }, `📄 ${f.name}`, h('button', { type: 'button', onclick: () => { this.editingLastUserFiles = this.editingLastUserFiles.filter((x) => x.id !== f.id); this.renderChatOnly({ preserveScroll: true }); } }, '×'))));
        row.append(h('div', { class: 'bubble editing' }, h('div', { class: 'user-edit-box' },
          editArea, chips.childNodes.length ? chips : null,
          h('div', { class: 'row', style: 'justify-content:flex-end' },
            this.b('취소', () => { this.editingLastUser = false; this.renderChatOnly({ preserveScroll: true }); }, 'small ghost'),
            this.b('수정 후 재송신', () => this.submitEditedLastUser(), 'small primary')))));
      } else if (message.role === 'assistant' && !message.error && !message.rawView) {
        const cached = this.mdCache.get(message);
        if (cached && cached.content === message.content && cached.doc === this.doc) {
          row.append(cached.node);
        } else {
          const bubble = h('div', { class: 'bubble' });
          try {
            renderMarkdown(this.doc, bubble, message.content, { onCopy: (code, btn) => this.copyText(code, btn) });
          } catch {
            bubble.classList.add('plain');
            bubble.textContent = message.content;
          }
          this.mdCache.set(message, { content: message.content, doc: this.doc, node: bubble });
          row.append(bubble);
        }
      } else {
        row.append(h('div', { class: 'bubble' + (message.error ? ' error' : ' plain') }, message.content));
      }
      if (message.role === 'assistant' && message.error) {
        const canRetry = isLast && idx >= 1 && s.thread[idx - 1]?.role === 'user';
        const canAcceptPlain = !isCompacted && Boolean(message.raw?.trim()) && (message.noJson === true || (message.noJson === undefined && /완성된 JSON 응답 객체를 찾지 못했습니다/.test(message.content)));
        if (canAcceptPlain || isLast) {
          row.append(h('div', { class: 'error-actions' },
            canAcceptPlain ? this.b('💬 원문을 대화 답변으로 받기', () => this.acceptPlainErrorMessage(message), 'small', { 'data-action': 'accept-plain-reply' }) : null,
            canRetry ? this.b('↻ 바로 재시도', () => this.retryFailedLast(), 'small primary') : null,
            isLast && canDel ? this.b('🗑️ 마지막 삭제', () => this.deleteLastMessage(), 'small danger') : null));
        }
      }
      if (message.images?.length) {
        const gallery = h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' });
        for (const image of message.images) gallery.append(h('img', { src: image.data, alt: image.name, loading: 'lazy', class: 'msg-thumb', style: 'width:140px;max-width:100%;height:110px;object-fit:contain', onclick: () => this.openLightbox(image) }));
        row.append(gallery, h('span', { class: 'muted' }, '이 요청에 첨부한 이미지 · 이후 요청에는 자동 재전송하지 않습니다.'), this.b('이미지 다시 첨부', () => {
          if (this.job || this.imageLoading) return;
          const combined = validateRequestImages([...requestImages(this.s, this.task), ...clone(message.images).map((image) => ({ ...image, id: uid() }))]);
          this.s.requestImages ??= {};
          this.s.requestImages[this.task] = combined;
          this.touch(false);
          this.renderChatOnly({ preserveScroll: true });
        }, 'small'));
      }
      if (message.files?.length) {
        const fileList = h('div', { class: 'stack', style: 'gap:6px;width:100%;max-width:94%' });
        for (const f of message.files) {
          fileList.append(h('details', { class: 'msg-file-details' },
            h('summary', {}, `📄 ${f.name} · ${f.chars.toLocaleString('ko-KR')}자${f.truncated ? ' (일부 보관)' : ''}`),
            h('pre', { class: 'diff', style: 'max-height:180px' }, f.content)));
        }
        row.append(fileList, this.b('파일 다시 첨부', () => {
          if (this.job || this.imageLoading) return;
          const combined = validateRequestFiles([...requestFiles(this.s, this.task), ...clone(message.files).map((f) => ({ ...f, id: uid() }))]);
          this.s.requestFiles ??= {};
          this.s.requestFiles[this.task] = combined;
          this.touch(false);
          this.renderChatOnly({ preserveScroll: true });
        }, 'small'));
      }
      if (message.raw) row.append(h('details', {}, h('summary', {}, '응답 원문'), h('pre', { class: 'diff' }, message.raw)));
      messages.append(row);
      if (comp && idx === compactedCount - 1) {
        const card = this.renderCompactionCard();
        if (card) messages.append(card);
      }
    }
    for (const candidate of s.candidates.filter((c) => !c.status && !c.suspended)) {
      const stale = !this.candidateValid(candidate);
      const pill = h('span', { class: 'pill' }, stale ? '원고가 변경됨' : '검토 대기');
      const applyBtn = this.b('원고에 적용', () => this.applyCandidate(candidate), 'primary small', { disabled: stale, 'data-action': 'apply-candidate' });
      const staleWarn = h('p', { class: 'warn' }, '요청 이후 원고·프롬프트가 바뀌었습니다. 이 제안은 적용할 수 없습니다. 현재 원고로 다시 요청하세요.');
      staleWarn.hidden = !stale;
      const card = h('article', { class: 'candidate' },
        h('div', { class: 'row between' }, h('strong', {}, '원고 수정안'), pill),
        h('p', { class: 'muted' }, candidate.label),
        candidate.missing?.length ? h('p', { class: 'warn' }, `빠진 항목 ${candidate.missing.length}개 · 본문 블록이 오지 않아 이 수정안에 없습니다: ` + candidate.missing.join(', ')) : null,
        this.diffView(candidate),
        h('div', { class: 'row' }, applyBtn, this.b('폐기', () => {
          candidate.status = 'discarded';
          delete candidate.before;
          this.touch(false);
          this.renderChatOnly({ preserveScroll: true });
        }, 'small')),
        staleWarn);
      card._candidate = candidate;
      card._refs = { pill, applyBtn, staleWarn };
      messages.append(card);
    }
    if (this.undoAvailable()) messages.append(h('div', { class: 'undo-bar row between' }, h('span', { class: 'muted' }, '적용함 · ' + s.undo.label), this.b('적용 되돌리기', () => this.undoApplied(), 'small', { 'data-action': 'undo-candidate', title: '방금 적용한 수정안을 적용 전 원고로 되돌립니다. 이후 원고를 편집하면 되돌릴 수 없습니다.' })));
    const stash = s.deletedTailStash ?? [];
    const recoveryBar = stash.length ? h('div', { class: 'recovery-bar' },
      h('span', { class: 'recovery-title' }, `삭제 대기 ${stash.length}건 · 확정 전 복구 가능`),
      h('div', { class: 'recovery-actions' },
        canDel ? this.b('이전 대화 더 삭제', () => this.deleteLastMessage(), 'small danger') : null,
        this.b('↩ 1건 복구', () => this.restoreLastDeleted(), 'small'),
        this.b('전체 복구', () => this.restoreAllDeleted(), 'small'),
        this.b('✓ 삭제 확정', () => this.commitDeleted(), 'small primary'))) : null;

    this.jobEl = h('div', { class: 'jobbar', role: 'status', 'aria-live': 'polite' });
    this.requestInput = h('textarea', {
      'aria-label': 'LLM에게 보낼 요청',
      placeholder: this.task === 'workshop' ? '아이디어를 이야기하거나, @로 원고 대상을 지목하세요.' : TASKS[this.task].label + ' 작성·수정 요청을 적으세요. (@ 대상 지목)',
      value: s.requests[this.task] ?? '',
    });
    this.mentionPopupEl = h('div', { class: 'mention-popup', hidden: '' });
    this.charCounterEl = h('span', { class: 'char-counter', 'aria-live': 'polite' });
    this.requestInput.addEventListener('paste', (event) => this.pasteRequestImages(event));
    this.requestInput.addEventListener('input', () => {
      s.requests[this.task] = this.requestInput.value;
      this.fitRequestInput();
      this.updateMentionPopup();
      this.updateCharCounter();
      this.touch(false);
    });
    this.requestInput.addEventListener('keyup', (e) => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) this.updateMentionPopup();
    });
    this.requestInput.addEventListener('blur', () => { setTimeout(() => { if (this.mentionPopupEl) this.mentionPopupEl.hidden = true; }, 120); });
    this.requestInput.addEventListener('keydown', (event) => {
      if (this.mentionState && this.mentionPopupEl && !this.mentionPopupEl.hidden) {
        if (event.key === 'ArrowDown') { event.preventDefault(); this.mentionState.active = (this.mentionState.active + 1) % this.mentionState.items.length; this.updateMentionPopup(); return; }
        if (event.key === 'ArrowUp') { event.preventDefault(); this.mentionState.active = (this.mentionState.active - 1 + this.mentionState.items.length) % this.mentionState.items.length; this.updateMentionPopup(); return; }
        if ((event.key === 'Enter' && !event.ctrlKey && !event.metaKey) || event.key === 'Tab') { if (!event.isComposing) { event.preventDefault(); this.selectMention(this.mentionState.active); return; } }
        if (event.key === 'Escape') { event.preventDefault(); this.mentionState = null; this.mentionPopupEl.hidden = true; return; }
      }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
        event.preventDefault();
        if (!this.job) { if (this.settings.notifyOnComplete && this.settings.notifySound) this.notifier?.unlockAudio(); this.sendButton.click(); }
      }
    });
    const taskSelect = this.select(this.task, Object.entries(TASKS).map(([k, v]) => [k, v.label]), (v) => { this.task = v; this.renderChatOnly({ preserveScroll: true }); }, 'LLM 요청 종류');
    const model = this.select(this.settings.model, [['submodel', '보조 모델'], ['model', '메인 모델'], ['otherAx', '기타 모델 (otherAx)']], async (v) => {
      this.settings.model = v;
      this.navigate();
      await this.store('settings', this.settings).catch((error) => this.toast(error.message, true));
    }, 'LLM 모델');
    const mobile = this.doc.defaultView?.matchMedia('(max-width: 840px)').matches;
    const sendLabel = mobile ? this.job ? '대기 중' : '전송 ↑' : this.job ? [h('span', { class: 'spinner', 'aria-hidden': 'true' }), '작업 중'] : this.task === 'workshop' ? '함께 구상하기 ↗' : '수정안 요청 ↗';
    const send = this.b(sendLabel, () => this.sendRequest(), 'primary fill', { disabled: !!this.job || !!this.imageLoading, 'data-action': 'send-request', title: 'Ctrl + Enter 전송 · 생성 결과는 검토 후 원고에 적용됩니다.' });
    send.addEventListener('pointerdown', () => { if (this.settings.notifyOnComplete && this.settings.notifySound) this.notifier?.unlockAudio(); });
    this.sendButton = send;
    const scope = ['lorebook', 'regex'].includes(this.task) && (s.draft[this.task === 'lorebook' ? 'globalLore' : 'customscript'] ?? []).length ? this.check('현재 선택한 항목만 수정', this.scopeOnly, (v) => { this.scopeOnly = v; }) : null;
    const composition = this.select(s.preset.mode, [['direct', '직접 요청'], ['preset', '프리셋 요청']], (v) => {
      s.preset.mode = v;
      this.presetChanged();
      if (v === 'preset' && !s.preset.preset) {
        this.switchTab('preset');
        this.renderChatOnly({ preserveScroll: true });
      } else {
        this.renderChatOnly({ preserveScroll: true });
      }
    }, '요청 구성');
    const summaryOnly = this.task === 'workshop'
      ? this.check('원고 전체 대신 요약만 보내기 · 설계 논의용, 기존 본문의 부분편집은 불가', s.workshopSummary === true, (v) => { s.workshopSummary = v; this.touch(false); this.renderChatOnly({ preserveScroll: true }); })
      : this.check('다른 영역 참고자료는 요약만 보내기 · 현재 작업 원고는 전체 유지, 입력 토큰 절감', s.referenceSummary === true, (v) => { s.referenceSummary = v; this.touch(false); this.renderChatOnly({ preserveScroll: true }); });
    const requestSettings = h('div', { class: 'request-settings', 'data-open': 'false' });
    const toggleLabel = TASKS[this.task].label + ' ▾';
    const settingsToggle = this.b(toggleLabel, () => {
      const open = requestSettings.dataset.open !== 'true';
      requestSettings.dataset.open = String(open);
      settingsToggle.setAttribute('aria-expanded', String(open));
      settingsToggle.textContent = open ? '설정 닫기 ▴' : toggleLabel;
    }, 'request-settings-toggle', { 'aria-expanded': 'false', title: '요청 설정 · 종류·모델·구성을 바꿉니다.' });
    const scopeOn = this.scopeOnly && ['lorebook', 'regex'].includes(this.task) && (s.draft[this.task === 'lorebook' ? 'globalLore' : 'customscript'] ?? []).length;
    const summaryOn = this.task === 'workshop' && s.workshopSummary === true;
    const refSummaryOn = this.task !== 'workshop' && s.referenceSummary === true;
    const modeStrip = h('div', { class: 'mode-strip', role: 'status', 'data-task': this.task }, h('span', { class: 'mode-pill' }, TASKS[this.task].label), h('span', { class: 'mode-scope' }, TASK_SCOPE[this.task] + (scopeOn ? ' 현재 선택한 항목만 수정합니다.' : '') + (summaryOn ? ' · 요약 모드(기존 본문 편집 불가)' : '') + (refSummaryOn ? ' · 참고자료 요약' : '')));
    requestSettings.append(settingsToggle, h('div', { class: 'request-settings-body' }, h('div', { class: 'request-options' }, taskSelect, model, composition), scope, summaryOnly, this.b('프롬프트 편집', () => this.showPrompt(this.task), 'small mobile-prompt')));
    panel.append(messages);
    if (recoveryBar) panel.append(recoveryBar);
    panel.append(h('div', { class: 'composer' },
      requestSettings,
      modeStrip,
      h('div', { class: 'mention-wrap' }, this.requestInput, this.charCounterEl),
      this.requestFilesTray(),
      this.requestImageComposer(),
      h('div', { class: 'row composer-actions' }, send, this.b('프롬프트', () => this.showPrompt(this.task), '', { 'data-action': 'prompt' }), this.job ? this.b('대기 중단', () => this.cancelRequest(), 'danger small', { 'data-action': 'cancel-request' }) : null),
      this.b('요약', () => panel.querySelector('[data-action="compact-chat"]').click(), 'ghost small mobile-compact-chat', { 'aria-label': '대화 요약', disabled: !!this.job || s.thread.length < 2 }),
      this.b('대화 비우기', () => panel.querySelector('[data-action="clear-chat"]').click(), 'ghost small mobile-clear-chat', { 'aria-label': '대화 비우기' }),
      this.jobEl), this.mentionPopupEl);
    queueMicrotask(() => {
      this.updateCharCounter();
      const hiddenMobileChat = !!this.doc.defaultView?.matchMedia?.('(max-width: 840px)')?.matches && this.view !== 'chat';
      if (hiddenMobileChat) {
        this._pendingChatLayout = { autoScroll: options.autoScroll !== false, restoreScrollTop: options.restoreScrollTop ?? null };
        return;
      }
      this._pendingChatLayout = null;
      this.fitRequestInput();
      if (options.autoScroll !== false) messages.scrollTop = messages.scrollHeight;
      else if (Number.isFinite(options.restoreScrollTop)) messages.scrollTop = options.restoreScrollTop;
    });
    return panel;
  }
  candidateValid(c) {
    return !c.invalidated && !c.suspended
      && c.sessionId === this.s.sessionId
      && c.targetId === this.s.targetId
      && c.revision === this.s.revision
      && c.promptRevision === this.s.promptRevision
      && (c.draftGen === undefined || c.draftGen === (this.s.draftGen ?? 0))
      && (!c.before || equal(editable(c.before), editable(this.s.draft)));
  }
  diffView(candidate) {
    const h = this.h.bind(this);
    let rows, sections = [];
    try {
      let draft = candidate.before;
      const packets = candidatePackets(candidate);
      packets.forEach((packet, i) => { const part = proposalDiff(draft, packet).map((row) => ({ ...row, part: packets.length > 1 ? candidate.partLabels?.[i] ?? `구간 ${i + 1}` : null })); sections.push(part); draft = applyPacket(draft, packet); });
      rows = sections.flat();
    } catch (error) {
      return h('p', { class: 'warn' }, '수정안을 해석할 수 없습니다: ' + error.message);
    }
    const display = value => value === undefined ? '(없음)' : value === '' ? '(빈 문자열)' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    const numbered = (value, start) => value === '' ? '(구간 삭제)' : value.split(/\r\n|\r|\n/).map((line, i) => `${start + i} | ${line}`).join('\n');
    const lines = (start, end) => start === end ? `${start}행` : `${start}–${end}행`;
    const mobile = this.doc.defaultView?.matchMedia?.('(max-width: 840px)').matches;
    const cbs = rows.map((row) => typeof row.after === 'string' ? cbsIssues(row.after) : []);
    const cbsCount = cbs.reduce((n, list) => n + list.length, 0);
    return h('details', mobile ? { open: '' } : {}, h('summary', {}, `변경 내용 ${rows.length}개 구간·필드 확인` + (cbsCount ? ` · CBS 경고 ${cbsCount}건` : '')),
      cbsCount ? h('p', { class: 'warn cbs-summary' }, `CBS 검사 경고 ${cbsCount}건이 있습니다. 적용하면 리스 화면에서 조건 분기가 깨질 수 있으니 아래 구간별 안내를 확인하고, 필요하면 "{{else}}를 {{:else}}로 바꿔 줘"처럼 부분편집을 다시 요청하세요.`) : null,
      h('p', { class: 'muted' }, '부분편집의 줄 번호는 검토용입니다. 실제 적용은 요청 당시 원문과 정확히 일치하는 구간을 사용합니다. 코드 실행 결과를 검증한 것은 아닙니다.'),
      rows.map((row, i) => h('section', { class: 'card stack', style: 'margin:12px 0' }, row.part ? h('span', { class: 'pill' }, row.part) : null, h('strong', {}, row.label),
        cbs[i].length ? h('p', { class: 'warn cbs-warn' }, 'CBS 검사: ' + cbs[i].join(' ')) : null,
        h('span', { class: 'muted' }, row.mode === 'patch' ? `부분편집 · 기존 ${lines(row.startLine, row.endLine)} → ${row.after === '' ? '삭제' : '수정 ' + lines(row.afterStartLine, row.afterEndLine)}` : row.mode === 'add' ? '추가' : row.mode === 'remove' ? '삭제' : typeof row.after === 'string' ? '전체 문자열 교체' : '설정값 변경'),
        h('div', { class: 'diff' }, h('pre', { class: 'before' }, row.mode === 'patch' ? numbered(row.before, row.startLine) : display(row.before)), h('pre', { class: 'after' }, row.mode === 'patch' ? numbered(row.after, row.afterStartLine) : display(row.after))))));
  }
  async applyCandidate(candidate) {
    assert(this.candidateValid(candidate), '현재 원고와 다른 시점의 수정안입니다. 다시 요청하세요.');
    const loreBefore = loreSelection(this.s);
    let next = this.s.draft, lore = loreBefore;
    for (const packet of candidatePackets(candidate)) {
      const session = { ...this.s, draft: next, loreIncluded: lore };
      validateLoreSelection(packet, session);
      const applied = applyPacket(next, packet);
      lore = loreSelectionAfterPacket(session, packet);
      next = applied;
    }
    assert(this.candidateValid(candidate), '원고가 바뀌었습니다.');
    const beforeSnapshot = candidate.before;
    this.s.loreIncluded = lore;
    this.s.draft = next;
    candidate.status = 'applied';
    delete candidate.before;
    this.touch();
    this.s.undo = { candidateId: candidate.id, sessionId: this.s.sessionId, revision: this.s.revision, draftGen: this.s.draftGen, restoreRevision: candidate.revision, before: beforeSnapshot, loreIncluded: loreBefore, label: candidate.label };
    this.render();
    this.toast('수정안을 원고에 적용했습니다. 실제 캐릭터 저장은 별도입니다.');
  }
  undoAvailable() {
    const undo = this.s.undo;
    return !!undo && undo.sessionId === this.s.sessionId && undo.revision === this.s.revision && (undo.draftGen === undefined || undo.draftGen === (this.s.draftGen ?? 0)) && (undo.promptRevision === undefined || undo.promptRevision === this.s.promptRevision) && !this.job;
  }
  undoApplied() {
    assert(this.undoAvailable(), '적용 이후 원고가 바뀌어 되돌릴 수 없습니다.');
    const undo = this.s.undo, candidate = undo.candidateId ? this.s.candidates.find((c) => c.id === undo.candidateId) : null;
    this.s.draft = clone(undo.before);
    if (Object.hasOwn(undo, 'beforeBrief')) this.s.brief = undo.beforeBrief;
    if (Object.hasOwn(undo, 'beforePreset')) { this.s.preset = clone(undo.beforePreset); this.s.promptRevision++; }
    this.s.loreIncluded = loreSelection({ draft: this.s.draft, loreIncluded: undo.loreIncluded });
    this.s.revision = undo.restoreRevision;
    this.s.draftGen = (this.s.draftGen ?? 0) + 1;
    // Invalidate other unapplied proposals so revision reuse can never reactivate stale candidates.
    for (const c of this.s.candidates) {
      if (!c.status && c !== candidate) c.invalidated = true;
    }
    if (candidate) {
      candidate.before = clone(undo.before);
      candidate.revision = this.s.revision;
      candidate.draftGen = this.s.draftGen;
      delete candidate.status;
      delete candidate.invalidated;
    }
    delete this.s.undo;
    this.touch(false);
    this.render();
    this.toast(candidate ? '수정안 적용을 되돌렸습니다. 수정안은 다시 검토 대기 상태입니다.' : '가져오기 적용을 되돌렸습니다.');
  }
  requestWithScope(task) {
    const s = this.s;
    const files = requestFiles(s, task), images = requestImages(s, task);
    const rawRequest = (s.requests[task] ?? '').trim() || (files.length ? '첨부한 파일을 확인하고 현재 요청 작업에 맞게 분석해 주세요.' : images.length ? '첨부한 화면을 확인하고 현재 요청 작업에 맞게 분석해 주세요.' : '');
    const request = sanitizeExternalMentions(rawRequest, s);
    const selectedIndex = s.selected[task] ?? 0;
    const scope = this.scopeOnly && ['lorebook', 'regex'].includes(task) && (s.draft[task === 'lorebook' ? 'globalLore' : 'customscript'] ?? []).length ? (task === 'lorebook' ? 'l' : 'r') + selectedIndex : null;
    if (task === 'lorebook' && scope) {
      assert(!isLoreFolder(s.draft.globalLore?.[selectedIndex]), '현재 선택한 항목은 로어북 폴더입니다. 개별 항목을 선택하거나 ‘현재 선택한 항목만 수정’을 해제하세요.');
      assert(loreSelection(s)[selectedIndex], '현재 편집 항목이 요청에서 제외되어 있습니다. 로어북 탭에서 ‘이번 요청에 포함’을 체크하거나 ‘현재 선택한 항목만 수정’을 해제하세요.');
    }
    const hint = resolveMentionHints(request, s);
    const baseText = request + (scope ? '\n[허용 편집 범위] 기존 항목 ' + scope + '만 수정·삭제할 수 있다. 새 항목 추가와 다른 항목 변경은 금지한다.' : '');
    return { request, scope, text: hint ? baseText + '\n\n' + hint : baseText };
  }
  // Appends text files and images AFTER composeMessages/assemblePreset so untrusted file contents
  // never pass through `{{lastusermessage}}` or preset `chatML` splitting.
  previewRequest(task = this.task, forcePreset = false, override = {}) {
    const usePreset = forcePreset || this.s.preset.mode === 'preset';
    const session = override.session ?? this.s;
    const comp = session.compaction;
    const rf = VALID_RESPONSE_FORMATS.includes(this.settings.responseFormat) ? this.settings.responseFormat : 'hybrid';
    const direct = composeMessages(
      usePreset ? { ...session, thread: [] } : session,
      task,
      override.text ?? this.requestWithScope(task).text,
      this.prompts[task] ?? defaultPrompt(task, { responseFormat: rf }),
      { ...chunkOptions(this.settings), ...historyOptions(this.settings), responseFormat: rf, cacheSplit: !usePreset && !override.focus, draftSummary: task === 'workshop' && session.workshopSummary === true, referenceSummary: task !== 'workshop' && session.referenceSummary === true, focus: override.focus, compaction: comp },
    );
    const report = usePreset ? assemblePreset(session.preset, session, task, direct, { ...historyOptions(this.settings), compaction: comp }) : { messages: direct, trace: [], issues: [], notes: [], globals: {} };
    if (!override.focus && this.settings.autoCompact === true && shouldAutoCompact({ thread: session.thread, compaction: comp, enabled: true, thresholdChars: this.settings.compactThresholdChars }).shouldCompact) {
      report.notes = [...(report.notes ?? []), '자동 요약 활성: 전송 전 이전 대화를 별도 요약 요청으로 압축합니다(전체 전송 문자 한도 적용).'];
    }
    const withFiles = withRequestFiles(report.messages, override.files ?? requestFiles(this.s, task));
    return { ...report, messages: withRequestImages(withFiles, override.images ?? requestImages(this.s, task)) };
  }
  async sendRequest(override = null) {
    assert(!this.imageLoading, '이미지 또는 파일을 읽는 중입니다. 완료 후 전송해 주세요.');
    assert(!this.job, '다른 LLM 요청이 진행 중입니다.');
    const s = this.s;
    const task = override?.task ?? this.task;
    const info = override ? { request: override.request, scope: override.scope ?? null, text: override.text } : this.requestWithScope(task);
    const { request, scope, text: requestText } = info;
    assert(request && typeof requestText === 'string' && requestText.trim(), 'LLM에게 전달할 요청을 적어 주세요.');
    const images = override?.images ?? requestImages(s, task);
    const files = override?.files ?? requestFiles(s, task);
    const frozenHistory = override?.frozenHistory ?? s.thread.slice();
    // Validate preflight before mutating thread or acquiring irreversible state.
    const initialReport = this.previewRequest(task, false, { session: { ...s, thread: frozenHistory }, text: requestText, images, files });
    assert(!initialReport.issues.length, '프리셋 조립 오류:\n' + initialReport.issues.join('\n'));
    inputSize(initialReport.messages, this.settings.maxInputChars);
    const meta = { sessionId: s.sessionId, targetId: s.targetId, revision: s.revision, draftGen: s.draftGen ?? 0, promptRevision: s.promptRevision };
    const before = clone(s.draft);
    const job = { ...meta, id: uid(), start: Date.now(), label: TASKS[task].label + ' · 응답 대기', cancelled: false, userCancelled: false };
    this.job = job;
    let activeMessages = initialReport.messages;
    try {
      // Optional auto-compaction (opt-in, default off) using an isolated child lifecycle bounded by maxInputChars.
      if (!override && this.settings.autoCompact === true && shouldAutoCompact({ thread: frozenHistory, compaction: s.compaction, enabled: true, thresholdChars: this.settings.compactThresholdChars }).shouldCompact) {
        job.label = TASKS[task].label + ' · 이전 대화 요약 중';
        this.render();
        const compacted = await compactThread({
          api: this.api, callModelFn: callModel, model: this.settings.model, timeout: this.settings.timeout,
          parentJob: job, thread: frozenHistory, compaction: s.compaction, keepRecent: 4, title: s.draft.name,
          maxInputChars: this.settings.maxInputChars,
        });
        assert(!compacted.cancelled && !job.cancelled && !job.userCancelled && !this.destroyed && this.job?.id === job.id, '대기를 중단했습니다.');
        if (compacted.ok && compacted.compaction) {
          s.compaction = compacted.compaction;
          const rebuilt = this.previewRequest(task, false, { session: { ...s, thread: frozenHistory }, text: requestText, images, files });
          if (!rebuilt.issues.length) { inputSize(rebuilt.messages, this.settings.maxInputChars); activeMessages = rebuilt.messages; }
        }
        job.label = TASKS[task].label + ' · 응답 대기';
      }
      assert(!job.cancelled && !job.userCancelled && !this.destroyed && this.job?.id === job.id, '대기를 중단했습니다.');
      if (override?.popCount) {
        for (let i = 0; i < override.popCount; i++) s.thread.pop();
        this.editingLastUser = false;
      }
      this.s.deletedTailStash = [];
      this.s.candidates = this.s.candidates.filter((c) => !c.suspended);
      const storedFiles = serializeFilesForSnapshot(files);
      s.thread.push({
        id: uid(), role: 'user', content: request, task, ...scope ? { scope } : {},
        ...images.length ? { images: clone(images) } : {},
        ...storedFiles?.length ? { files: storedFiles } : {},
      });
      if (!override?.preserveComposer) {
        s.requests[task] = '';
        if (s.requestImages) s.requestImages[task] = [];
        if (s.requestFiles) s.requestFiles[task] = [];
      }
      this.touch(false);
      this.render();
    } catch (error) {
      if (this.job?.id === job.id) this.job = null;
      try { this.render(); } catch { this.jobStatus(); this.lockRequestEditors(); }
      throw error;
    }
    const options = chunkOptions(this.settings), parts = [], replies = [], notes = [];
    let raw, staged = clone(before), stagedLore = loreSelection(s), scopeRemoved = false;
    const stagedSession = () => ({ ...s, thread: frozenHistory, draft: staged, loreIncluded: stagedLore });
    const focusOf = (extraText = '', extraMissing = []) => {
      const fields = new Set(Object.entries({ desc: 'description', personality: 'personality', scenario: 'scenario', firstMessage: 'firstMessage', backgroundHTML: 'backgroundHTML' }).filter(([key]) => !equal(before[key] ?? '', staged[key] ?? '')).map(([, name]) => name));
      const changedIndices = (key) => {
        const prev = before[key] ?? [], curr = staged[key] ?? [];
        const counts = new Map();
        for (const item of prev) { const sig = stable(item); counts.set(sig, (counts.get(sig) ?? 0) + 1); }
        const out = new Set();
        curr.forEach((item, i) => {
          const sig = stable(item), left = counts.get(sig) ?? 0;
          if (left > 0) counts.set(sig, left - 1);
          else out.add(i);
        });
        return out;
      };
      const lore = changedIndices('globalLore'), regex = changedIndices('customscript');
      const was = luaEntries(before);
      const scripts = new Set(luaEntries(staged).filter((item) => !was.some((old) => old.ref === item.ref && old.code === item.code && old.comment === item.comment)).map((item) => item.ref));
      const hintText = [extraText, ...extraMissing.map((m) => m.label + ' ' + m.block)].join('\n');
      for (const m of hintText.matchAll(/\bl(0|[1-9][0-9]*)\b/g)) lore.add(Number(m[1]));
      for (const m of hintText.matchAll(/\br(0|[1-9][0-9]*)\b/g)) regex.add(Number(m[1]));
      for (const m of hintText.matchAll(/\b(s(?:0|[1-9][0-9]*)_(?:0|[1-9][0-9]*))\b/g)) scripts.add(m[1]);
      if (/캐릭터\s*설명|\bdescription\b/i.test(hintText)) fields.add('description');
      if (/성격|\bpersonality\b/i.test(hintText)) fields.add('personality');
      if (/시나리오|\bscenario\b/i.test(hintText)) fields.add('scenario');
      if (/첫\s*메시지|퍼스트\s*메시지|인사말|시작\s*상황|\bfirstMessage\b|\bgreeting\b|\bchoiceGreeting\b/i.test(hintText)) fields.add('firstMessage');
      if (/백그라운드|\bbackgroundHTML\b/i.test(hintText)) fields.add('backgroundHTML');
      let allLore = false, allRegex = false, allScripts = false;
      const mentionsEdit = /기존|수정|편집|다듬|교체|보완|삭제|edits/i.test(hintText);
      if (mentionsEdit) {
        if ((task === 'lorebook' || /로어북|\blorebook\b/i.test(hintText)) && !/\bl(?:0|[1-9][0-9]*)\b/.test(hintText)) allLore = true;
        if ((task === 'regex' || /정규식|\bregex\b/i.test(hintText)) && !/\br(?:0|[1-9][0-9]*)\b/.test(hintText)) allRegex = true;
        if ((task === 'lua' || task === 'choiceGreeting' || /\blua\b|스크립트|\bscript/i.test(hintText)) && !/\bs(?:0|[1-9][0-9]*)_(?:0|[1-9][0-9]*)\b/.test(hintText)) allScripts = true;
      }
      return { fields: [...fields], lore: [...lore], regex: [...regex], scripts: [...scripts], allLore, allRegex, allScripts };
    };
    const guard = (message) => assert(!job.cancelled && this.job?.id === job.id && this.candidateValid(meta), message);
    let missing = [];
    const receive = async (text, draft) => {
      const parsed = parseResponse(text, task, draft, true, { salvage: true });
      const stepNotes = [];
      const stepMissing = [];
      let stepProse = null;
      if (parsed.repairs?.length) { stepNotes.push('응답 JSON의 ' + parsed.repairs.join(', ') + '. 구조 검증을 통과해 그대로 읽었습니다.'); delete parsed.repairs; }
      if (parsed.blockErrors?.length) { stepNotes.push(`일부 제안 블록 ${parsed.blockErrors.length}개를 건너뛰었습니다: ` + parsed.blockErrors.join(' / ')); delete parsed.blockErrors; }
      if (parsed.missing?.length) { stepMissing.push(...parsed.missing); delete parsed.missing; }
      if (parsed.prose) { if (task !== 'workshop') stepProse = parsed.prose; delete parsed.prose; }
      const reviewed = parsed.data === null
        ? parsed
        : await reviewPacket(parsed, draft, (item) => { assert(!job.cancelled, '요청을 취소했습니다.'); return this.chooseTextRange(item); });
      const commit = () => {
        if (stepNotes.length) notes.push(...stepNotes);
        if (stepMissing.length) missing.push(...stepMissing);
        if (stepProse) replies.push(stepProse);
      };
      return { packet: reviewed, commit };
    };
    const ask = async (stepMessages, stepText, stepAttachments = { images: [], files: [] }, stepFocus = null) => {
      const rf = VALID_RESPONSE_FORMATS.includes(this.settings.responseFormat) ? this.settings.responseFormat : 'hybrid';
      const acceptIfHybridWorkshopPlain = (err) => (
        rf === 'hybrid' && task === 'workshop' && err?.noJson && typeof raw === 'string' && raw.trim()
          ? { packet: { schemaVersion: 2, task, plainReply: stripLeadingOocHeading(raw), data: null }, commit: () => {}, continuePlan: true }
          : null
      );
      raw = await callModel(this.api, stepMessages, this.settings.model, this.settings.timeout, job);
      guard('요청 이후 작업 대상·원고·프롬프트가 바뀌어 응답을 폐기했습니다.');
      try { return await receive(raw, staged); } catch (error) {
        const directPlain = acceptIfHybridWorkshopPlain(error);
        if (directPlain) return directPlain;
        if (error.noJson && typeof raw === 'string' && raw.trim() && !parts.length) {
          const action = await this.confirmPlainReply(raw.trim(), task);
          guard('요청 이후 작업 대상·원고·프롬프트가 바뀌어 응답을 폐기했습니다.');
          if (action === 'reply') {
            const cleaned = stripLeadingOocHeading(raw);
            notes.push(task === 'workshop' ? 'JSON 형식 없이 받은 응답을 사용자 확인 후 대화 답변(원고 변경 없음)으로 반영했습니다.' : 'JSON 형식 없이 받은 응답을 사용자 확인 후 대화 답변(원고 변경 없음)으로 반영했습니다. 자유로운 검토·의논에는 요청 종류를 ‘설계 대화’로 두면 안정적입니다.');
            return { packet: { schemaVersion: 2, task, plainReply: cleaned, data: null }, commit: () => {} };
          }
          if (action !== 'retry') { error.message += ' (재요청하지 않았습니다)'; throw error; }
          const hint = rf === 'hybrid'
            ? `[주의] 직전 응답에 제안 블록이 없었다. 원고 수정안을 제안할 때는 \`\`\`botbuilder-proposal 블록(첫 줄 짧은 JSON 헤더 + <<<CONTENT>>>/<<<BEFORE>>>/<<<AFTER>>>/<<<END>>> 원문 섹션)으로 작성하라.`
            : task === 'workshop'
              ? '[주의] 직전 응답에 JSON 객체가 없었다. OOC 제목이나 일반 설명문 없이, 응답 전체를 {"schemaVersion":2,"task":"workshop","data":{"reply":"…","changes":[]}} 형식의 JSON 객체 하나로만 작성하라.'
              : `[주의] 직전 응답에 JSON 객체가 없었다. OOC 제목이나 일반 해설 없이, 응답 전체를 {"schemaVersion":2,"task":"${task}","data":...} 형식의 JSON 객체 하나로만 작성하라.`;
          notes.push(rf === 'hybrid' ? '제안 블록이 없어 한 번 다시 요청했습니다.' : 'JSON 형식이 없어 한 번 다시 요청했습니다.');
          const retry = this.previewRequest(task, false, { session: stagedSession(), text: stepText + '\n\n' + hint, images: stepAttachments.images, files: stepAttachments.files, focus: stepFocus });
          assert(!retry.issues.length, '프리셋 조립 오류:\n' + retry.issues.join('\n'));
          inputSize(retry.messages, this.settings.maxInputChars);
          raw = await callModel(this.api, retry.messages, this.settings.model, this.settings.timeout, job);
          guard('요청 이후 작업 대상·원고·프롬프트가 바뀌어 응답을 폐기했습니다.');
          return receive(raw, staged);
        }
        let hint, purpose, note;
        if (error.truncated && options.chunking) { purpose = '응답이 중간에 끊겼습니다'; note = '응답이 끊겨 더 작은 구간으로 다시 요청했습니다.'; hint = rf === 'hybrid' ? '[주의] 직전 응답이 중간에 끊겼다. 이번에는 더 작은 자립 수정안 하나만 ```botbuilder-proposal 블록에 완성하고 나머지는 ```botbuilder-plan 블록으로 넘겨라.' : '[주의] 직전 응답이 중간에 끊겼다. 이번에는 훨씬 작은 자립 구간 하나만 data에 완성하고 나머지는 모두 plan으로 넘겨라.'; }
        else if (error.syntax) { purpose = '응답의 JSON 문법이 깨졌습니다'; note = '응답의 JSON 문법이 깨져 한 번 다시 요청했습니다.'; hint = rf === 'hybrid' ? `[주의] 직전 응답의 문법이 깨졌다(${error.detail}). 긴 본문·코드·따옴표가 많은 내용은 JSON 문자열 대신 \`\`\`botbuilder-proposal 블록과 <<<CONTENT>>>/<<<BEFORE>>>/<<<AFTER>>>/<<<END>>> 원문 섹션으로 보내라.` : `[주의] 직전 응답의 JSON 문법이 깨졌다(${error.detail}). 문자열 안의 큰따옴표는 \\", 줄바꿈은 \\n, 역슬래시는 \\\\로 이스케이프하고, 코드·긴 본문은 JSON 뒤의 <<<이름>>> 블록으로 보내라.`; }
        else if (error.blocks) { purpose = '응답의 블록 참조 형식이 잘못됐습니다'; note = '블록 참조 형식이 잘못돼 한 번 다시 요청했습니다.'; hint = rf === 'hybrid' ? `[주의] 직전 응답의 블록 참조가 잘못됐다(${error.message}). 기존 JSON 방식에서는 {"block":"이름"} 객체를 쓰고 모든 블록 참조·정의를 일치시켜야 하며, \`\`\`botbuilder-proposal 블록의 <<<CONTENT>>>/<<<BEFORE>>>/<<<AFTER>>>/<<<END>>> 원문 섹션을 쓰면 참조 오류를 피할 수 있다.` : `[주의] 직전 응답의 블록 참조가 잘못됐다(${error.message}). 블록을 쓸 자리에는 반드시 {"block":"이름"} 객체를 넣고, 블록 이름만 쓰거나 "<<<이름>>>" 문자열로 쓰지 마라. 보낸 블록은 모두 JSON에서 참조해야 하며, JSON이 참조한 블록은 모두 보내야 한다.`; }
        else if (error.schemaValidation) { purpose = '응답 구조가 작업 규칙과 맞지 않습니다'; note = '응답 구조 검증에 실패해 한 번 다시 요청했습니다.'; hint = rf === 'hybrid' ? `[주의] 직전 응답이 구조 검증에 실패했다(${error.message}). 허용된 필드·유효한 ref·올바른 자료형만 사용해 \`\`\`botbuilder-proposal 블록으로 다시 작성하라.` : `[주의] 직전 응답이 스키마 검증에 실패했다(${error.message}). schemaVersion:2, task:"${task}", 허용된 필드·유효한 ref·올바른 자료형만 사용해 JSON 객체 하나로 다시 작성하라.`; }
        else throw error;
        if (!await this.confirmRetry(purpose, error, hint)) { error.message += ' (재요청하지 않았습니다)'; throw error; }
        guard('요청 이후 작업 대상·원고·프롬프트가 바뀌어 응답을 폐기했습니다.');
        notes.push(note);
        const retry = this.previewRequest(task, false, { session: stagedSession(), text: stepText + '\n\n' + hint, images: stepAttachments.images, files: stepAttachments.files, focus: stepFocus });
        assert(!retry.issues.length, '프리셋 조립 오류:\n' + retry.issues.join('\n'));
        inputSize(retry.messages, this.settings.maxInputChars);
        raw = await callModel(this.api, retry.messages, this.settings.model, this.settings.timeout, job);
        guard('요청 이후 작업 대상·원고·프롬프트가 바뀌어 응답을 폐기했습니다.');
        try { return await receive(raw, staged); } catch (retryErr) {
          const retryPlain = acceptIfHybridWorkshopPlain(retryErr);
          if (retryPlain) return retryPlain;
          throw retryErr;
        }
      }
    };
    const absorb = (result, label) => {
      const { packet, commit } = result;
      guard('검토 중 원고가 변경되었습니다. 최신 원고로 다시 요청하세요.');
      if (typeof packet.plainReply === 'string') { commit(); replies.push(packet.plainReply); return; }
      if (packet.data === null) { commit(); return; }
      const session = stagedSession();
      validateLoreSelection(packet, session);
      if (scope) {
        assert(!scopeRemoved, '선택한 항목이 이미 삭제되어 후속 변경을 중단했습니다.');
        assert(task !== 'regex' || !Object.hasOwn(packet.data, 'backgroundHTML'), '선택한 항목만 수정할 때는 백그라운드 임베딩(backgroundHTML)을 변경할 수 없습니다.');
        assert(packet.data.upsert.every((x) => x.ref === scope) && packet.data.remove.every((x) => x === scope), '선택한 항목 밖의 변경이 포함되어 제안을 거부했습니다.');
        if (packet.data.remove.includes(scope)) scopeRemoved = true;
      }
      commit();
      if (task === 'workshop' && packet.data.reply) replies.push(packet.data.reply);
      if (!proposalDiff(staged, packet).length) return;
      const { plan, ...stored } = packet;
      parts.push({ packet: stored, label });
      stagedLore = loreSelectionAfterPacket(session, packet);
      staged = applyPacket(staged, packet);
    };
    const finish = (partial) => {
      const time = new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
      const summary = replies.length ? replies.join('\n\n') : parts.length ? TASKS[task].label + ' 수정안을 작성했습니다. 아래에서 변경 내용을 검토하세요.' : '원고에 적용할 변경 사항이 없습니다.';
      const chain = parts.length > 1 || partial ? `\n\n${partial ? '일부만 완성했습니다 · ' : ''}${parts.length}개 구간${partial ? ' 보관' : '으로 나눠 작성'}` : '';
      if (missing.length) notes.push(`빠진 항목 ${missing.length}개(본문 블록이 오지 않음): ` + missing.map((m) => m.label).join(', ') + '. 받은 항목만 수정안에 담았습니다.');
      const msgId = uid();
      s.thread.push({ id: msgId, role: 'assistant', task, content: summary + chain + (notes.length ? '\n\n' + notes.join('\n') : '') });
      if (parts.length) s.candidates.push({ ...meta, id: uid(), messageId: msgId, label: TASKS[task].label + ' · ' + time + (parts.length > 1 || partial ? ` · ${parts.length}구간${partial ? ' (일부)' : ''}` : ''), before, ...missing.length ? { missing: missing.map((m) => m.label) } : {}, ...parts.length === 1 && !partial ? { packet: parts[0].packet } : { packets: parts.map((p) => p.packet), partLabels: parts.map((p) => p.label) } });
      this.touch(false);
    };
    let succeeded = false;
    try {
      let chunkAttempts = 1;
      let consecutiveEmptyPlans = 0;
      let res = await ask(activeMessages, requestText, { images, files });
      let packet = res.packet;
      let remaining = packet.plan ?? [];
      absorb(res, '구간 1');
      if (parts.length === 0 && remaining.length > 0) consecutiveEmptyPlans = 1;
      if (scopeRemoved) {
        if (remaining.length) notes.push('선택한 항목이 삭제되어 후속 분할 요청을 즉시 종료했습니다.');
        remaining = [];
      }
      if (remaining.length && !options.chunking) { notes.push(`모델이 ${remaining.length}개 구간을 더 제안했습니다. 설정에서 '긴 응답 나눠 받기'를 켜면 자동으로 이어 받습니다.`); remaining = []; }
      while (remaining.length) {
        if (chunkAttempts >= options.chunkMax || parts.length >= options.chunkMax) {
          notes.push(`최대 구간 수(${options.chunkMax})에 도달해 남은 ${remaining.length}개 구간은 요청하지 않았습니다. 적용 후 이어서 요청하세요.`);
          break;
        }
        const next = remaining[0], index = parts.length + 1, total = Math.min(parts.length + remaining.length, options.chunkMax);
        job.label = `${TASKS[task].label} · 구간 ${index}/${total}`; this.jobStatus();
        assert(!job.cancelled, '요청을 취소했습니다.');
        const stepText = `${requestText}\n\n[분할 작업 ${index}/${total}] 이번 구간: ${next.title}\n${next.instruction}\n이전 구간의 결과는 이미 현재안에 반영되어 있다. 이번 구간만 작성하고, 아직 남은 구간이 있으면 plan에 남은 것만 다시 적어라(이번 구간은 제외). 남은 구간이 없으면 plan을 생략하라.`;
        const stepFocus = parts.length ? focusOf(next.title + '\n' + next.instruction) : null;
        const step = this.previewRequest(task, false, { session: stagedSession(), text: stepText, images: [], files: [], focus: stepFocus });
        assert(!step.issues.length, '프리셋 조립 오류:\n' + step.issues.join('\n'));
        inputSize(step.messages, this.settings.maxInputChars);
        chunkAttempts++;
        res = await ask(step.messages, stepText, undefined, stepFocus);
        packet = res.packet;
        const planned = packet.plan ?? remaining.slice(1);
        const prevParts = parts.length;
        absorb(res, `구간 ${index} · ${next.title}`);
        if (scopeRemoved) {
          if (planned.length) notes.push('선택한 항목이 삭제되어 후속 분할 요청을 즉시 종료했습니다.');
          remaining = [];
          break;
        }
        const planAdvanced = !packet.plan
          || (packet.plan.length < remaining.length && !packet.plan.some((p) => stable(p) === stable(next)));
        if (parts.length > prevParts || planAdvanced) {
          consecutiveEmptyPlans = 0;
        } else if (packet.plan?.length) {
          consecutiveEmptyPlans++;
          if (consecutiveEmptyPlans >= 2) { notes.push('진행 없는 plan 전용 응답이 반복되어 분할 요청을 중단했습니다.'); remaining = []; break; }
        }
        remaining = packet.data === null && !packet.plan && !res.continuePlan ? [] : planned;
      }
      if (missing.length) {
        const lost = missing.slice();
        const listing = lost.map((m) => m.label + ' (블록 ' + m.block + ')').join('\n');
        if (parts.length >= options.chunkMax) notes.push(`빠진 항목 ${lost.length}개는 최대 구간 수(${options.chunkMax})에 도달해 다시 요청하지 않았습니다: ` + lost.map((m) => m.label).join(', '));
        else {
          const hint = `[결손 보충] 직전 응답에서 아래 항목의 본문 블록이 오지 않아 그 항목만 비어 있다. 이미 받은 항목은 현재안에 반영되어 있으니 반복하지 말고, 아래 항목만 작성하라. 기존 항목은 현재안 기준 edits로, 새 항목은 완성 본문으로 보내라.\n` + listing;
          const cause = new Error(`본문 블록이 오지 않은 항목 ${lost.length}개:\n` + listing);
          if (await this.confirmRetry(`응답에서 블록 ${lost.length}개가 오지 않았습니다`, cause, hint, { keepPartial: true })) {
            guard('요청 이후 작업 대상·원고·프롬프트가 바뀌어 응답을 폐기했습니다.');
            const beforeParts = parts.length;
            missing.length = 0;
            job.label = TASKS[task].label + ' · 결손 보충'; this.jobStatus();
            const stepText = requestText + '\n\n' + hint;
            const supFocus = focusOf('', lost);
            const step = this.previewRequest(task, false, { session: stagedSession(), text: stepText, images: [], files: [], focus: supFocus });
            assert(!step.issues.length, '프리셋 조립 오류:\n' + step.issues.join('\n'));
            inputSize(step.messages, this.settings.maxInputChars);
            res = await ask(step.messages, stepText, undefined, supFocus);
            absorb(res, '결손 보충');
            if (missing.length) notes.push(`보충 요청에서도 일부 항목(${missing.length}개)의 블록이 오지 않았습니다.`);
            else if (parts.length > beforeParts) notes.push(`빠진 항목 ${lost.length}개를 다시 요청해 받았습니다.`);
            else notes.push(`빠진 항목 ${lost.length}개를 다시 요청했으나 추가로 반영할 변경이 없었습니다.`);
          } else notes.push(`빠진 항목 ${lost.length}개는 다시 요청하지 않았습니다: ` + lost.map((m) => m.label).join(', '));
        }
      }
      finish(false);
      succeeded = true;
    } catch (error) {
      if (this.s.sessionId === s.sessionId) {
        if (parts.length) { notes.push(error.message); finish(true); }
        else { s.thread.push({ id: uid(), role: 'assistant', task, content: error.message, error: true, noJson: Boolean(error.noJson), ...raw ? { raw } : {} }); this.touch(false); }
      }
    } finally {
      if (this.job?.id === job.id) this.job = null;
      try { this.render(); } catch (error) { this.jobStatus(); this.lockRequestEditors(); this.toast('화면 갱신 실패: ' + error.message, true); }
    }
    if (succeeded && this.settings.notifyOnComplete && !this.destroyed) {
      const notice = buildCompletionNoticeText({ taskLabel: TASKS[task].label, proposalCount: parts.length });
      if (this.settings.notifySound) this.notifier?.playChime?.().catch(() => {});
      const shown = this.notifier?.showBrowserNotification?.({ title: notice.title, body: notice.body, onClick: () => this.api.showContainer?.('fullscreen') });
      if (!shown?.shown) this.toast(notice.toastText);
    }
  }
  async confirmRetry(purpose, error, hint, options = {}) {
    const h = this.h.bind(this), keepPartial = options.keepPartial === true;
    return this.dialog('LLM에 다시 요청할까요?', (body) => {
      body.append(
        h('p', { class: 'warn' }, keepPartial ? `${purpose}. 중단하면 이미 받은 항목만 수정안으로 남습니다.` : `${purpose}. 이대로 두면 이번 응답은 폐기됩니다.`),
        h('h4', {}, '실패 원인'), h('pre', { class: 'diff', style: 'white-space:pre-wrap;max-height:200px;overflow:auto' }, error.message),
        h('h4', {}, '재요청 목적'), h('p', {}, '같은 요청에 아래 지시를 덧붙여 한 번 더 보냅니다. 현재안과 참고자료를 다시 보내므로 입력 토큰이 한 번 더 들고, 재요청은 이 자리에서 한 번만 합니다.'),
        h('pre', { class: 'diff', style: 'white-space:pre-wrap;max-height:160px;overflow:auto' }, hint),
        h('p', { class: 'muted' }, keepPartial ? '중단하면 이미 받은 항목만 수정안으로 보관하며 빠진 항목은 원고에 반영하지 않습니다.' : '중단하면 실패 원인이 대화에 남고 원고는 바뀌지 않습니다. 요청을 나누거나 부분편집으로 직접 다시 요청할 수 있습니다.'));
    }, [{ label: keepPartial ? '받은 항목만 남기기' : '중단', value: false }, { label: '다시 요청', value: true, kind: 'primary' }]).then((value) => value === true);
  }
  acceptPlainErrorMessage(message) {
    if (this.job || !message || !message.error || !message.raw?.trim()) return;
    const cleaned = stripLeadingOocHeading(message.raw);
    const note = message.task && message.task !== 'workshop'
      ? 'JSON 형식 없이 받은 응답을 사용자 확인 후 대화 답변(원고 변경 없음)으로 반영했습니다. 자유로운 검토·의논에는 요청 종류를 ‘설계 대화’로 두면 안정적입니다.'
      : 'JSON 형식 없이 받은 응답을 사용자 확인 후 대화 답변(원고 변경 없음)으로 반영했습니다.';
    message.content = cleaned + '\n\n' + note;
    delete message.error;
    delete message.raw;
    delete message.noJson;
    this.mdCache.delete(message);
    this.touch(false);
    this.renderChatOnly({ preserveScroll: true });
    this.toast('원문을 대화 답변으로 반영했습니다(원고 변경 없음).');
  }
  async confirmPlainReply(text, task = 'workshop') {
    const h = this.h.bind(this);
    const rf = VALID_RESPONSE_FORMATS.includes(this.settings.responseFormat) ? this.settings.responseFormat : 'hybrid';
    const isWorkshop = task === 'workshop';
    const taskLabel = TASKS[task]?.label ?? task;
    const isHybrid = rf === 'hybrid';
    const title = isHybrid ? '제안 블록 없이 일반 문장으로 응답했습니다' : 'JSON 형식 없이 일반 문장으로 응답했습니다';
    const retryLabel = isHybrid ? '제안 블록으로 다시 요청' : 'JSON으로 다시 요청';
    const lead = isHybrid
      ? (isWorkshop
        ? '모델이 제안 블록 없이 일반 대화문으로만 답했습니다. 원고 변경 없이 대화 답변으로 그대로 받거나, 제안 블록(`botbuilder-proposal`) 형식으로 한 번 다시 요청할 수 있습니다.'
        : `현재 요청 종류는 ‘${taskLabel}’이지만 모델이 제안 블록(\`botbuilder-proposal\`) 없이 일반 문장으로만 답했습니다. 대화 답변으로 받아도 원고는 바뀌지 않으며, 설정 검토·의논은 ‘설계 대화’에서 요청하는 편이 안정적입니다.`)
      : (isWorkshop
        ? '모델이 JSON 규약 없이 일반 대화문으로만 답했습니다. 원고 변경 없이 대화 답변으로 그대로 받거나, JSON 형식으로 한 번 다시 요청할 수 있습니다.'
        : `현재 요청 종류는 ‘${taskLabel}’이지만 모델이 JSON 규약 없이 일반 문장으로만 답했습니다. 대화 답변으로 받아도 원고는 바뀌지 않으며, 설정 검토·의논은 ‘설계 대화’에서 요청하는 편이 안정적입니다.`);
    const foot = isHybrid
      ? '대화 답변으로 받아도 원고는 바뀌지 않습니다. 제안 블록으로 다시 요청하면 입력 토큰이 한 번 더 듭니다.'
      : '대화 답변으로 받아도 원고는 바뀌지 않습니다. JSON으로 다시 요청하면 입력 토큰이 한 번 더 듭니다.';
    return this.dialog(title, (body) => {
      body.append(
        h('p', { class: 'warn' }, lead),
        h('h4', {}, '받은 응답'),
        h('pre', { class: 'diff', style: 'white-space:pre-wrap;max-height:240px;overflow:auto' }, text.length > 4000 ? text.slice(0, 4000) + '\n… (이하 생략)' : text),
        h('p', { class: 'muted' }, foot));
    }, [{ label: '중단', value: 'stop' }, { label: retryLabel, value: 'retry' }, { label: '대화 답변으로 받기', value: 'reply', kind: 'primary' }]).then((value) => value ?? 'stop');
  }
  async chooseTextRange({ source, edit, label, candidates }) {
    const h = this.h.bind(this);
    return this.dialog('수정 구간 확인 · ' + label, (body) => {
      let selected = null;
      const actual = h('pre', { class: 'diff', style: 'white-space:pre-wrap;max-height:220px;overflow:auto' }, '후보를 선택하거나 아래 원문에서 구간을 직접 선택하세요.');
      const replacement = h('textarea', { class: 'code', style: 'width:100%;min-height:120px', 'aria-label': '교체할 내용', value: edit.after });
      const preview = h('pre', { class: 'diff', style: 'white-space:pre-wrap;max-height:240px;overflow:auto' });
      const accept = this.b('선택 구간으로 수정안 준비', () => { if (selected) this.activeModal.close({ ...selected, after: replacement.value }); }, 'primary', { disabled: true });
      const refresh = () => { preview.textContent = selected ? source.slice(0, selected.start) + replacement.value + source.slice(selected.end) : ''; };
      const select = (range) => { selected = range; actual.textContent = source.slice(range.start, range.end); accept.disabled = false; refresh(); };
      replacement.addEventListener('input', refresh);
      body.append(h('p', { class: 'warn' }, '원문을 확정할 수 없어 자동 적용하지 않았습니다. 실제 구간과 적용 후 내용을 비교하세요. 여기서는 수정안만 준비하며, 최종 반영은 검토 화면에서 합니다.'), h('h4', {}, 'LLM이 지목한 원문'), h('pre', { class: 'diff', style: 'white-space:pre-wrap;max-height:180px;overflow:auto' }, edit.before));
      for (const range of candidates) {
        const line = source.slice(0, range.start).split(/\r\n|\r|\n/).length;
        body.append(h('div', { class: 'card stack' }, this.b(range.kind + ' · ' + line + '행 · 이 구간 선택', () => select(range), 'small'), h('pre', { style: 'white-space:pre-wrap;max-height:160px;overflow:auto' }, source.slice(range.start, range.end))));
      }
      if (!candidates.length) body.append(h('p', { class: 'muted' }, '추천 후보가 없습니다. 원문에서 직접 구간을 선택하거나 이 수정을 건너뛰세요.'));
      const original = h('textarea', { readonly: true, value: source, style: 'width:100%;min-height:200px', 'aria-label': '실제 원문에서 교체 구간 선택' });
      body.append(h('details', {}, h('summary', {}, '원문에서 직접 선택'), original, this.b('선택한 원문 구간 사용', () => { if (original.selectionEnd > original.selectionStart) select({ start: original.selectionStart, end: original.selectionEnd }); }, 'small')), h('h4', {}, '선택한 실제 원문'), actual, h('h4', {}, '교체할 내용 · 직접 수정 가능'), replacement, h('h4', {}, '적용 후 전체 내용'), preview, accept);
    }, [{ label: '이 수정 건너뛰기', value: null }]);
  }
  // --- Bot-card static health check ---
  async showHealthCheck() {
    const h = this.h.bind(this);
    const report = auditDraft(this.s.draft, loreSelection(this.s));
    const textReport = report.findings.map((f) => `[${f.severity === 'error' ? '오류' : '경고'}] ${f.location}: ${f.message}`).join('\n') || '이상 없음 (오류 0건 · 경고 0건)';
    let action = null;
    await this.dialog('봇 원고 건강검진', (body) => {
      body.append(h('div', { class: 'audit-summary' },
        h('span', { class: 'pill' }, `오류 ${report.errorCount}건`),
        h('span', { class: 'pill' }, `경고 ${report.warnCount}건`),
        report.healthy ? h('span', { class: 'muted' }, '구조적 이상이 발견되지 않았습니다.') : null));
      if (report.orphanLoreIndices.length) {
        body.append(h('div', { class: 'card stack' },
          h('p', { class: 'warn' }, `존재하지 않는 폴더를 가리키거나 순환하는 로어북 ${report.orphanLoreIndices.length}개가 있습니다. 최상위로 안전 복구할 수 있습니다(하위 폴더 구조 보존).`),
          this.b('고아 로어북 최상위 복구', () => { action = 'repair'; this.activeModal.close(null); }, 'primary small')));
      }
      for (const f of report.findings) {
        body.append(h('div', { class: 'audit-item ' + f.severity },
          h('span', { class: 'audit-sev' }, f.severity === 'error' ? '오류' : '경고'),
          h('div', { class: 'stack', style: 'gap:2px' }, h('strong', {}, f.location), h('span', { class: 'muted', style: 'color:inherit' }, f.message))));
      }
      body.append(h('div', { class: 'row' },
        this.b('결과 복사', () => this.copyText(textReport), 'small'),
        report.findings.length ? this.b('설계 대화에 수정 요청 보내기', () => { action = 'ask'; this.activeModal.close(null); }, 'primary small') : null));
    });
    if (action === 'repair') {
      const prevBefore = clone(this.s.draft), prevLore = loreSelection(this.s), prevRev = this.s.revision;
      const repaired = repairOrphanLorebooks(this.s.draft);
      if (repaired.repairedCount > 0) {
        this.s.draft = repaired.draft;
        this.touch();
        this.s.undo = { candidateId: null, sessionId: this.s.sessionId, revision: this.s.revision, draftGen: this.s.draftGen, restoreRevision: prevRev, before: prevBefore, loreIncluded: prevLore, label: `고아 로어북 ${repaired.repairedCount}개 복구` };
        this.render();
        this.toast(`고아 로어북 ${repaired.repairedCount}개를 최상위로 복구했습니다.`);
      }
    } else if (action === 'ask') {
      this.task = 'workshop';
      this.view = 'chat';
      const auditPrompt = formatAuditPrompt(report, this.s);
      const existing = String(this.s.requests.workshop ?? '').trim();
      this.s.requests.workshop = existing ? `${existing}\n\n${auditPrompt}` : auditPrompt;
      this.touch(false);
      this.render();
      this.requestInput?.focus();
    }
  }
  // --- Cross-character porting ---
  async showPortFromCharacter() {
    const db = await this.api.getDatabase(['characters']);
    assert(db?.characters, '캐릭터 접근 권한이 필요합니다.');
    const chars = listCharacters(db).filter((c) => c && (!c.type || c.type === 'character') && c.chaId !== this.s.targetId);
    assert(chars.length > 0, '가져올 수 있는 다른 캐릭터가 없습니다.');
    let selectedId = null;
    await this.dialog('가져올 원본 캐릭터 선택', (body) => {
      const results = this.h('div', { class: 'stack' });
      const draw = (q) => results.replaceChildren(...chars.filter((c) => (c.name || '').toLowerCase().includes(q.toLowerCase())).map((c) => this.b(c.name || '(이름 없음)', () => { selectedId = c.chaId; this.activeModal.close(true); })));
      body.append(this.field('이름으로 찾기', '', draw, { tag: 'input', placeholder: '캐릭터 검색' }), results);
      draw('');
    });
    if (!selectedId) return;
    const latest = await this.api.getDatabase(['characters']);
    const sourceChar = listCharacters(latest).find((c) => c?.chaId === selectedId);
    assert(sourceChar, '원본 캐릭터를 찾지 못했습니다.');
    const loreSet = new Set(), regexSet = new Set();
    let includeLua = false, luaMode = 'append', includeVariables = false, variableMode = 'missing';
    const srcLore = (sourceChar.globalLore ?? []).map((e, i) => ({ e, i })).filter(({ e }) => e && !isLoreFolder(e));
    const srcRegex = (sourceChar.customscript ?? []).map((r, i) => ({ r, i })).filter(({ r }) => !!r);
    const srcLua = luaEntries(sourceChar);
    const confirmed = await this.dialog(`다른 봇에서 가져오기 · ${sourceChar.name || '(이름 없음)'}`, (body) => {
      const h = this.h.bind(this);
      body.append(h('p', { class: 'muted' }, '로어북은 상위 폴더를 함께 가져오며 중복 항목은 자동 건너뜁니다. 적용 후 한 단계 되돌리기를 지원합니다.'));
      if (srcLore.length) {
        const boxes = [];
        body.append(h('div', { class: 'port-section' },
          h('div', { class: 'row between' }, h('strong', {}, `로어북 (${srcLore.length}개)`),
            h('div', { class: 'row' },
              this.b('전체 선택', () => { srcLore.forEach(({ i }) => loreSet.add(i)); boxes.forEach((b) => { b.checked = true; }); }, 'small'),
              this.b('해제', () => { loreSet.clear(); boxes.forEach((b) => { b.checked = false; }); }, 'small'))),
          h('div', { class: 'port-list' }, srcLore.map(({ e, i }) => {
            const label = this.check(`${i + 1}. ${e.comment || e.key || '로어북'}`, false, (on) => { if (on) loreSet.add(i); else loreSet.delete(i); });
            boxes.push(label.querySelector('input'));
            return label;
          }))));
      }
      if (srcRegex.length) {
        const boxes = [];
        body.append(h('div', { class: 'port-section' },
          h('div', { class: 'row between' }, h('strong', {}, `정규식 (${srcRegex.length}개)`),
            h('div', { class: 'row' },
              this.b('전체 선택', () => { srcRegex.forEach(({ i }) => regexSet.add(i)); boxes.forEach((b) => { b.checked = true; }); }, 'small'),
              this.b('해제', () => { regexSet.clear(); boxes.forEach((b) => { b.checked = false; }); }, 'small'))),
          h('div', { class: 'port-list' }, srcRegex.map(({ r, i }) => {
            const label = this.check(`${i + 1}. ${r.comment || '정규식'} (${r.type || 'editdisplay'})`, false, (on) => { if (on) regexSet.add(i); else regexSet.delete(i); });
            boxes.push(label.querySelector('input'));
            return label;
          }))));
      }
      if (srcLua.length) {
        body.append(h('div', { class: 'port-section' },
          this.check(`Lua 스크립트 가져오기 (${srcLua.length}개)`, false, (on) => { includeLua = on; }),
          this.select('append', [['append', '기존 Lua 뒤에 추가 (V2 트리거 보존)'], ['replace', '기존 Lua 효과 교체 (V2 트리거 보존)']], (v) => { luaMode = v; }, 'Lua 가져오기 방식')));
      }
      if (String(sourceChar.defaultVariables ?? '').trim()) {
        body.append(h('div', { class: 'port-section' },
          this.check('초기 변수 가져오기', false, (on) => { includeVariables = on; }),
          this.select('missing', [['missing', '없는 변수만 추가'], ['overwrite', '같은 변수명 덮어쓰기']], (v) => { variableMode = v; }, '변수 가져오기 방식')));
      }
    }, [{ label: '취소', value: false }, { label: '선택 항목 가져오기', value: true, kind: 'primary' }]);
    if (!confirmed) return;
    const plan = planDraftPort(sourceChar, this.s.draft, {
      loreIndices: [...loreSet], regexIndices: [...regexSet],
      includeLua, luaMode, includeVariables, variableMode,
    });
    if (!plan.changed) return this.toast('새로 가져올 항목이 없습니다(선택 없음 또는 모두 중복).');
    if (plan.needsLowLevelWarning && !await this.confirm('저수준 접근 허용 캐릭터에 Lua 가져오기', '현재 원고의 lowLevelAccess가 켜져 있습니다. 외부 Lua 코드를 정말 가져올까요? (권한 설정 자체는 유지됩니다.)')) return;
    const beforeDraft = clone(this.s.draft), prevLore = loreSelection(this.s), prevRev = this.s.revision;
    this.s.draft = plan.draft;
    this.s.loreIncluded = [...prevLore, ...Array(plan.addedLoreCount).fill(true)];
    this.touch();
    this.s.undo = { candidateId: null, sessionId: this.s.sessionId, revision: this.s.revision, draftGen: this.s.draftGen, restoreRevision: prevRev, before: beforeDraft, loreIncluded: prevLore, label: '다른 봇에서 가져오기 · ' + plan.summary.join(', ') };
    this.render();
    this.toast('가져오기 완료: ' + plan.summary.join(' · '));
  }
  // --- Host DB reference & clone library (strictly read-only toward host DB) ---
  async showDbLibraryModal(initialTab = 'modules') {
    assert(!this.job, '요청 처리 중에는 DB 참조·복제 라이브러리를 열 수 없습니다.');
    const snapSessionId = this.s.sessionId;
    const sources = await readDbSources(this.api, this.s.targetId);
    assert(this.s.sessionId === snapSessionId && !this.job, '작업 상태가 바뀌어 DB 라이브러리를 열지 않았습니다.');
    const validTab = ['modules', 'characters', 'personas'].includes(initialTab) ? initialTab : 'modules';
    let tab = validTab;
    let query = '';
    let selectedModuleId = sources.modules[0]?.id ?? null;
    let selectedCharId = sources.characters[0]?.chaId ?? null;
    const hasPreset = Boolean(this.s.preset?.preset);
    let personaMode = validTab === 'personas' && this.s.tab === 'preset' && hasPreset ? 'preset' : 'lorebook';
    const moduleSel = new Map();
    const charSel = new Map();
    const personaSel = new Set();
    const getSet = (map, key) => { let set = map.get(key); if (!set) { set = new Set(); map.set(key, set); } return set; };
    const totalCounts = () => {
      let m = 0, c = 0;
      for (const set of moduleSel.values()) m += set.size;
      for (const set of charSel.values()) c += set.size;
      return { m, c, p: personaSel.size, total: m + c + personaSel.size };
    };
    const matchText = (q, ...parts) => !q || parts.some((x) => String(x ?? '').toLowerCase().includes(q));
    const entryMatches = (e, q) => matchText(q, e.comment, e.key, e.secondkey, e.content);

    const collectSelectedRefs = () => {
      const incoming = [];
      for (const mod of sources.modules) {
        const set = moduleSel.get(mod.id);
        if (!set?.size) continue;
        for (const idx of [...set].sort((a, b) => a - b)) {
          const entry = mod.lorebook[idx];
          if (entry && !isLoreFolder(entry)) incoming.push(makeModuleLoreRef(mod, entry, idx));
        }
      }
      for (const ch of sources.characters) {
        const set = charSel.get(ch.chaId);
        if (!set?.size) continue;
        for (const idx of [...set].sort((a, b) => a - b)) {
          const entry = ch.globalLore[idx];
          if (entry && !isLoreFolder(entry)) incoming.push(makeCharacterLoreRef(ch, entry, idx));
        }
      }
      for (const p of sources.personas) {
        if (personaSel.has(p.index)) incoming.push(makePersonaRef(p, p.index));
      }
      return incoming;
    };

    const action = await this.dialog('DB 참조 · 복제 라이브러리', (body) => {
      const h = this.h.bind(this);
      const tabBar = h('div', { class: 'db-ref-tabs', role: 'tablist' });
      const content = h('div', { class: 'stack', style: 'gap:8px' });
      const countEl = h('span', { class: 'muted', role: 'status' });
      const addRefBtn = this.b('선택 항목 참조에 추가', () => {
        if (!totalCounts().total) { this.toast('먼저 항목을 선택해 주세요.', true); return; }
        let preview;
        try {
          const incoming = collectSelectedRefs();
          preview = addExternalRefs(this.s.externalRefs ?? [], incoming, this.s.externalRefSeq ?? 1);
        } catch (err) {
          this.toast(err.message, true);
          return;
        }
        if (!preview.addedCount) {
          this.toast('이미 같은 항목이 외부 참고자료에 있습니다.');
          return;
        }
        this.activeModal.close({ type: 'ref', preview });
      }, '', { 'data-action': 'db-add-ref' });
      const cloneBtn = this.b('선택 항목 원고로 복제', () => {
        if (!totalCounts().total) { this.toast('먼저 항목을 선택해 주세요.', true); return; }
        this.activeModal.close({ type: 'clone' });
      }, 'primary', { 'data-action': 'db-clone-to-draft' });

      const updateFooter = () => {
        const c = totalCounts();
        const remainingSlots = Math.max(0, MAX_EXTERNAL_REFS - (this.s.externalRefs?.length ?? 0));
        countEl.textContent = c.total
          ? `선택됨: 모듈 로어 ${c.m}개 · 봇 로어 ${c.c}개 · 페르소나 ${c.p}개 (참조 잔여 ${remainingSlots}개)`
          : `선택한 항목이 없습니다. (참조 잔여 ${remainingSlots}개)`;
        addRefBtn.disabled = c.total === 0;
        cloneBtn.disabled = c.total === 0;
      };

      const renderTabs = () => {
        tabBar.replaceChildren(...[
          ['modules', `모듈 로어북 (${sources.modules.length})`],
          ['characters', `다른 봇 로어북 (${sources.characters.length})`],
          ['personas', `페르소나 (${sources.personas.length})`],
        ].map(([id, label]) => this.b(label, () => { tab = id; renderTabs(); renderContent(); }, 'db-ref-tab' + (tab === id ? ' active' : ''), { 'data-db-tab': id, role: 'tab', 'aria-selected': String(tab === id) })));
      };

      const renderLoreTab = (kind) => {
        const isMod = kind === 'modules';
        const err = isMod ? sources.errors.modules : sources.errors.characters;
        if (err) content.append(h('p', { class: 'warn' }, err));
        const list = isMod ? sources.modules : sources.characters;
        const loreOf = (src) => (isMod ? src.lorebook : src.globalLore) ?? [];
        const idOf = (src) => (isMod ? src.id : src.chaId);
        const selMap = isMod ? moduleSel : charSel;
        const q = query.trim().toLowerCase();
        const filteredSources = list.filter((src) => matchText(q, src.name, src.namespace, src.description, src.desc) || loreOf(src).some((e) => !isLoreFolder(e) && entryMatches(e, q)));
        if (!filteredSources.length) {
          if (!err) content.append(h('div', { class: 'empty' }, list.length ? '검색어와 일치하는 항목이 없습니다.' : (isMod ? '설치된 모듈이 없습니다.' : '조회 가능한 다른 캐릭터가 없습니다.')));
          return;
        }
        let activeId = isMod ? selectedModuleId : selectedCharId;
        if (!filteredSources.some((src) => idOf(src) === activeId)) {
          activeId = idOf(filteredSources[0]);
          if (isMod) selectedModuleId = activeId;
          else selectedCharId = activeId;
        }
        const activeSource = filteredSources.find((src) => idOf(src) === activeId);
        const sourceMatched = Boolean(q) && matchText(q, activeSource.name, activeSource.namespace, activeSource.description, activeSource.desc);
        const srcEntries = loreOf(activeSource)
          .map((e, i) => ({ e, i }))
          .filter(({ e }) => e && !isLoreFolder(e) && (sourceMatched || entryMatches(e, q)));
        const activeSet = getSet(selMap, activeId);
        const sourcePane = h('div', { class: 'db-ref-pane', 'aria-label': isMod ? '모듈 목록' : '캐릭터 목록' },
          filteredSources.map((src) => {
            const id = idOf(src);
            const count = loreOf(src).filter((e) => e && !isLoreFolder(e)).length;
            const picked = selMap.get(id)?.size ?? 0;
            return this.b(`${src.name} (${picked ? `${picked}/` : ''}${count})`, () => {
              if (isMod) selectedModuleId = id;
              else selectedCharId = id;
              renderContent();
            }, 'listitem' + (id === activeId ? ' active' : ''));
          }));
        const entryPane = h('div', { class: 'db-ref-pane', 'aria-label': '로어북 항목 목록' },
          h('div', { class: 'row between' },
            h('strong', {}, `${activeSource.name} · ${srcEntries.length}개 항목`),
            h('div', { class: 'row' },
              this.b('전체 선택', () => { srcEntries.forEach(({ i }) => activeSet.add(i)); updateFooter(); renderContent(); }, 'small'),
              this.b('선택 해제', () => { srcEntries.forEach(({ i }) => activeSet.delete(i)); updateFooter(); renderContent(); }, 'small'))),
          ...(srcEntries.length ? srcEntries.map(({ e, i }) => {
            const label = `${i + 1}. ${e.comment || e.key || '로어북'}`;
            const cb = this.check(label, activeSet.has(i), (on) => { if (on) activeSet.add(i); else activeSet.delete(i); updateFooter(); });
            return h('div', { class: 'db-ref-item' },
              cb,
              h('span', { class: 'muted' }, e.key ? `키: ${e.key.slice(0, 60)}` : `본문 ${e.content.length.toLocaleString('ko-KR')}자`),
              h('details', {},
                h('summary', {}, '본문 미리보기'),
                h('pre', { class: 'diff', style: 'max-height:130px;overflow:auto;white-space:pre-wrap' }, e.content || '(빈 본문)')));
          }) : [h('p', { class: 'muted' }, '표시할 로어북 항목이 없습니다.')]));
        content.append(h('div', { class: 'db-ref-grid' }, sourcePane, entryPane));
      };

      const renderPersonaTab = () => {
        if (sources.errors.personas) content.append(h('p', { class: 'warn' }, sources.errors.personas));
        const q = query.trim().toLowerCase();
        const filtered = sources.personas.filter((p) => matchText(q, p.name, p.personaPrompt, p.note));
        const personaOptions = [
          ['lorebook', '로어북 항목으로 복제', false],
          ['desc', '캐릭터 설명 끝에 추가', false],
          ['brief', '제작 노트에 추가', false],
          ['preset', hasPreset ? '프리셋 환경(userName·persona)에 불러오기' : '프리셋 환경에 불러오기 (먼저 프리셋을 가져오세요)', !hasPreset],
        ];
        const modeSelect = h('select', { 'aria-label': '페르소나 복제 위치', onchange: (e) => { personaMode = e.target.value; } },
          personaOptions.map(([v, text, dis]) => h('option', { value: v, selected: personaMode === v, disabled: dis }, text)));
        content.append(h('label', { class: 'field' },
          h('span', {}, '페르소나 복제 위치 (원고로 복제 시)'),
          modeSelect));
        if (!hasPreset) content.append(h('p', { class: 'muted' }, '프리셋 환경으로 복제하려면 먼저 프리셋 탭에서 프리셋 파일을 가져와야 합니다.'));
        if (sources.personaActiveOnly || (this.hostInfo?.flavor === 'HaejeokRisuai' && sources.personas.length === 1)) {
          content.append(h('p', { class: 'muted' }, '현재 호스트는 활성 페르소나 1개만 조회를 제공합니다.'));
        }
        if (!filtered.length) {
          if (!sources.errors.personas) content.append(h('div', { class: 'empty' }, sources.personas.length ? '검색어와 일치하는 페르소나가 없습니다.' : '등록된 페르소나 카드가 없습니다.'));
          return;
        }
        content.append(h('div', { class: 'db-ref-pane', 'aria-label': '페르소나 목록' },
          h('div', { class: 'row between' },
            h('strong', {}, `페르소나 카드 · ${filtered.length}개`),
            h('div', { class: 'row' },
              this.b('전체 선택', () => { filtered.forEach((p) => personaSel.add(p.index)); updateFooter(); renderContent(); }, 'small'),
              this.b('선택 해제', () => { filtered.forEach((p) => personaSel.delete(p.index)); updateFooter(); renderContent(); }, 'small'))),
          ...filtered.map((p) => {
            const isSelected = p.index === sources.selectedPersona;
            const cb = this.check(isSelected ? `${p.name} (현재 선택)` : p.name, personaSel.has(p.index), (on) => { if (on) personaSel.add(p.index); else personaSel.delete(p.index); updateFooter(); });
            const preview = [p.personaPrompt || '(프롬프트 없음)', p.note ? `[메모]\n${p.note}` : ''].filter(Boolean).join('\n');
            return h('div', { class: 'db-ref-item' },
              cb,
              h('span', { class: 'muted' }, `${p.personaPrompt.length.toLocaleString('ko-KR')}자${p.note ? ' · 메모 있음' : ''}`),
              h('details', {},
                h('summary', {}, '내용 미리보기'),
                h('pre', { class: 'diff', style: 'max-height:130px;overflow:auto;white-space:pre-wrap' }, preview)));
          })));
      };

      const renderContent = () => {
        content.replaceChildren();
        if (tab === 'modules') renderLoreTab('modules');
        else if (tab === 'characters') renderLoreTab('characters');
        else renderPersonaTab();
      };

      body.append(
        h('p', { class: 'muted' }, '호스트 DB를 읽기 전용으로 조회합니다. ‘참조에 추가’는 원고를 수정하지 않고 LLM 참고자료에만 올리며, ‘원고로 복제’는 한 단계 되돌리기를 지원합니다.'),
        tabBar,
        this.field('이름 · 키워드 검색', query, (v) => { query = v; renderContent(); }, { tag: 'input', placeholder: '모듈·캐릭터·페르소나·키워드 검색' }),
        content,
        h('div', { class: 'row between', style: 'padding-top:6px;border-top:1px solid var(--line)' },
          countEl,
          h('div', { class: 'row' }, addRefBtn, cloneBtn)));
      renderTabs();
      renderContent();
      updateFooter();
    }, [{ label: '닫기', value: null }]);

    if (!action) return;
    assert(this.s.sessionId === snapSessionId && !this.job, '작업 상태가 바뀌어 반영하지 않았습니다.');

    if (action.type === 'ref') {
      const res = action.preview;
      this.s.externalRefs = res.refs;
      this.s.externalRefSeq = res.nextSeq;
      this.s.promptRevision++;
      this.touch(false);
      this.refreshCandidateCards();
      this.render();
      this.toast(`외부 참고자료 +${res.addedCount}개 추가${res.skippedCount ? ` (중복 ${res.skippedCount}개 건너뜀)` : ''}`);
      return;
    }

    if (action.type === 'clone') {
      const beforeDraft = clone(this.s.draft);
      const prevLore = loreSelection(this.s);
      const prevBrief = this.s.brief;
      const prevPreset = clone(this.s.preset);
      const prevRev = this.s.revision;
      let nextDraft = clone(this.s.draft);
      let nextBrief = this.s.brief;
      let nextPreset = this.s.preset;
      let addedLoreTotal = 0;
      let briefChanged = false;
      let presetChanged = false;
      let anyChanged = false;
      const summaries = [];

      for (const mod of sources.modules) {
        const set = moduleSel.get(mod.id);
        if (!set?.size) continue;
        const plan = cloneModuleLorebooks(mod.lorebook, nextDraft, [...set].sort((a, b) => a - b));
        if (plan.changed) { nextDraft = plan.draft; addedLoreTotal += plan.addedLoreCount; anyChanged = true; }
        if (plan.summary.length) summaries.push(`${mod.name}: ${plan.summary.join(', ')}`);
      }
      for (const ch of sources.characters) {
        const set = charSel.get(ch.chaId);
        if (!set?.size) continue;
        const plan = planDraftPort(ch, nextDraft, { loreIndices: [...set].sort((a, b) => a - b) });
        if (plan.changed) { nextDraft = plan.draft; addedLoreTotal += plan.addedLoreCount; anyChanged = true; }
        if (plan.summary.length) summaries.push(`${ch.name}: ${plan.summary.join(', ')}`);
      }
      const pickedPersonas = sources.personas.filter((p) => personaSel.has(p.index));
      if (pickedPersonas.length && personaMode === 'preset') {
        assert(this.s.preset?.preset, '프리셋을 먼저 가져온 뒤에 프리셋 환경으로 복제할 수 있습니다.');
      }
      if (pickedPersonas.length) {
        const plan = clonePersonasToDraft(pickedPersonas, nextDraft, nextBrief, nextPreset, personaMode);
        if (plan.changed) {
          nextDraft = plan.draft;
          addedLoreTotal += plan.addedLoreCount;
          if (personaMode === 'brief' && plan.brief !== nextBrief) { nextBrief = plan.brief; briefChanged = true; }
          if (personaMode === 'preset' && plan.preset) { nextPreset = plan.preset; presetChanged = true; }
          anyChanged = true;
        }
        if (plan.summary.length) summaries.push(...plan.summary);
      }

      if (!anyChanged) return this.toast('새로 복제할 항목이 없습니다(선택 없음 또는 모두 중복).');
      this.s.draft = nextDraft;
      if (briefChanged) this.s.brief = nextBrief;
      if (presetChanged) { this.s.preset = nextPreset; this.s.promptRevision++; }
      this.s.loreIncluded = loreSelection({ draft: nextDraft, loreIncluded: [...prevLore, ...Array(addedLoreTotal).fill(true)] });
      this.touch();
      this.s.undo = {
        candidateId: null,
        sessionId: this.s.sessionId,
        revision: this.s.revision,
        draftGen: this.s.draftGen,
        promptRevision: this.s.promptRevision,
        restoreRevision: prevRev,
        before: beforeDraft,
        loreIncluded: prevLore,
        ...(briefChanged ? { beforeBrief: prevBrief } : {}),
        ...(presetChanged ? { beforePreset: prevPreset } : {}),
        label: 'DB 복제 · ' + summaries.join(', '),
      };
      this.render();
      this.toast('복제 완료: ' + summaries.join(' · '));
    }
  }
  effectivePrompt(task, rf) {
    const saved = this.prompts[task];
    if (!saved) return defaultPrompt(task, { responseFormat: rf });
    if (isBuiltinDefaultSystem(task, saved.system)) {
      return { ...saved, system: defaultPrompt(task, { responseFormat: rf }).system };
    }
    return saved;
  }
  async showPrompt(task) {
    const rf = VALID_RESPONSE_FORMATS.includes(this.settings.responseFormat) ? this.settings.responseFormat : 'hybrid';
    const base = this.effectivePrompt(task, rf);
    const existingDraft = this.s.promptDrafts[task];
    if (existingDraft && isBuiltinDefaultSystem(task, existingDraft.system)) {
      existingDraft.system = defaultPrompt(task, { responseFormat: rf }).system;
    }
    const h = this.h.bind(this), draft = this.s.promptDrafts[task] ??= clone(base);
    await this.dialog(TASKS[task].label + ' · 프롬프트', body => {
      const saved = h('p', { class: 'muted' }, '저장한 템플릿이 다음 요청에 사용됩니다. 아래 편집 중인 내용은 저장 전까지 전송되지 않습니다.');
      const actual = h('pre', { class: 'diff' });
      const preview = () => { try { const report = this.previewRequest(task); actual.textContent = (report.issues.length ? '전송할 수 없는 항목:\n' + report.issues.join('\n') + '\n\n' : '') + (report.notes?.length ? '참고:\n' + report.notes.join('\n') + '\n\n' : '') + JSON.stringify(report.messages, null, 2); } catch (e) { actual.textContent = e.message; } };
      const system = this.field('시스템 프롬프트 전체', draft.system, v => { draft.system = v; this.touch(false); }, { class: 'code', style: 'min-height:220px' });
      const user = this.field('사용자 프롬프트 템플릿', draft.user, v => { draft.user = v; this.touch(false); }, { class: 'code', style: 'min-height:230px' });
      body.append(saved, system, user, h('details', {}, h('summary', {}, rf === 'hybrid' ? '안정형 제안 블록 형식과 예시' : 'JSON 응답 형식과 예시'), h('pre', { class: 'diff' }, rf === 'hybrid' ? hybridFormatFor(task, this.s) : formatFor(task, this.s))), h('div', { class: 'row' }, this.b('프롬프트 저장', async () => {
        composeMessages(this.s, task, this.s.requests[task] ?? '', draft, { responseFormat: rf });
        await this.store('prompt:' + task, draft); this.prompts[task] = clone(draft); this.s.promptRevision++; this.touch(false); preview(); saved.textContent = '저장했습니다. 다음 요청부터 이 프롬프트를 사용합니다.';
      }, 'primary'), this.b('기본값으로 초기화', async () => {
        await this.api.pluginStorage.removeItem(PREFIX + 'prompt:' + task); delete this.prompts[task];
        const defaults = defaultPrompt(task, { responseFormat: rf }); Object.assign(draft, defaults);
        system.querySelector('textarea').value = draft.system; user.querySelector('textarea').value = draft.user;
        this.s.promptRevision++; this.touch(false); preview(); saved.textContent = '내장 기본 프롬프트로 초기화했습니다.';
      })), h('details', {}, h('summary', {}, '저장된 템플릿으로 구성한 실제 전송 메시지'), actual)); preview();
    });
    this.render();
  }
  async showSettings() {
    const next = clone(this.settings);
    const result = await this.dialog('작업 설정', (body) => {
      const notifyCheck = this.check('LLM 응답 완료 알림 (기본 꺼짐)', next.notifyOnComplete === true, (v) => {
        next.notifyOnComplete = v;
        if (v) { this.notifier?.unlockAudio(); this.notifier?.requestBrowserPermission?.().catch(() => {}); }
      });
      notifyCheck.querySelector('input').addEventListener('change', (e) => { if (e.target.checked) this.notifier?.unlockAudio(); });
      const testNotifyBtn = this.b('알림 · 소리 테스트', async () => {
        const soundRes = next.notifySound ? await this.notifier?.playChime?.() : { played: false };
        const perm = await this.notifier?.requestBrowserPermission?.();
        const browserRes = perm === 'granted' ? this.notifier?.showBrowserNotification?.({ title: '봇빌더 · 알림 테스트', body: '완료 알림이 정상 작동합니다.' }) : { shown: false };
        this.toast(`테스트 완료 · ${browserRes?.shown ? '브라우저 알림 전송' : '화면 배너 알림'}${next.notifySound ? (soundRes?.played ? ' · 알림음 재생됨' : ' · 오디오 재생 불가') : ''}`);
      }, 'small');
      testNotifyBtn.addEventListener('pointerdown', () => this.notifier?.unlockAudio());
      body.append(
        this.h('p', { class: 'muted' }, '30만 입력 토큰 규모용: 기본 3,000,000자, 전체 32MiB까지 전송하며 응답 상한은 4MiB입니다. 사용하는 모델·API의 컨텍스트 여유가 필요합니다. 본체 컨텍스트 설정은 자동 변경하지 않습니다.'),
        this.h('label', { class: 'field' }, this.h('span', {}, '화면 테마'), this.select(next.theme, [['system', '시스템 설정 따르기'], ['light', '라이트 모드'], ['dark', '다크 모드']], (v) => next.theme = v, '화면 테마')),
        this.h('label', { class: 'field' }, this.h('span', {}, 'LLM 응답 형식'), this.select(next.responseFormat, [['hybrid', '안정형 제안 블록 (리스헬퍼 방식 · 권장)'], ['json', '기존 단일 JSON 형식']], (v) => next.responseFormat = v, 'LLM 응답 형식')),
        this.field('LLM 대기 제한 · 초 (10~3,600)', next.timeout, (v) => next.timeout = Number(v), { tag: 'input', type: 'number', min: 10, max: 3600 }),
        this.field('전체 전송 문자 한도 (1,000~10,000,000)', next.maxInputChars, (v) => next.maxInputChars = Number(v), { tag: 'input', type: 'number', min: 1e3, max: MAX_INPUT_CHARS }),
        this.field('대화 기록 전송 턴 수 · 최근 N턴만 보냄 (1~100, 기본 12)', next.historyTurns, (v) => next.historyTurns = Number(v), { tag: 'input', type: 'number', min: HISTORY_TURNS_MIN, max: HISTORY_TURNS_MAX }),
        this.h('h3', {}, '설계 대화 자동 요약'),
        this.check('자동 요약 · 대화가 길어지면 다음 요청 전 이전 대화를 별도 LLM 요청으로 압축합니다 (기본 꺼짐 · 전송 문자 한도 적용)', next.autoCompact === true, (v) => next.autoCompact = v),
        this.h('label', { class: 'field' }, this.h('span', {}, '자동 요약 기준 (미요약 글자 수)'), this.select(String(next.compactThresholdChars), COMPACT_THRESHOLD_OPTIONS.map((n) => [String(n), `${n.toLocaleString('ko-KR')}자`]), (v) => next.compactThresholdChars = Number(v), '자동 요약 기준')),
        this.h('h3', {}, '분할 작업'),
        this.check('긴 응답 나눠 받기 · 결과가 예산을 넘으면 모델이 구간 계획을 세우고 봇빌더가 자동으로 이어 요청합니다', next.chunking !== false, (v) => next.chunking = v),
        this.field('응답당 출력 예산 · 토큰 (사고 토큰 제외, 1,000~30,000)', next.chunkTokens, (v) => next.chunkTokens = Number(v), { tag: 'input', type: 'number', min: CHUNK_MIN_TOKENS, max: CHUNK_MAX_TOKENS }),
        this.field('최대 구간 수 (2~12)', next.chunkMax, (v) => next.chunkMax = Number(v), { tag: 'input', type: 'number', min: 2, max: CHUNK_HARD_MAX }),
        this.h('h3', {}, '응답 완료 알림'),
        notifyCheck,
        this.check('완료 알림음 (부드러운 차임벨)', next.notifySound !== false, (v) => next.notifySound = v),
        testNotifyBtn,
        this.h('p', { class: 'muted' }, `감지된 호스트: ${this.hostInfo?.flavor ?? 'unknown'} · 자동 저장 3분(최근 3개), 수동 임시 저장 1개.`));
    }, [{ label: '취소', value: false }, { label: '저장', value: true, kind: 'primary' }]);
    if (result) {
      assert(Number.isInteger(next.timeout) && next.timeout >= 10 && next.timeout <= 3600 && Number.isInteger(next.maxInputChars) && next.maxInputChars >= 1e3 && next.maxInputChars <= MAX_INPUT_CHARS, '설정 범위를 확인하세요.');
      assert(Number.isInteger(next.chunkTokens) && next.chunkTokens >= CHUNK_MIN_TOKENS && next.chunkTokens <= CHUNK_MAX_TOKENS && Number.isInteger(next.chunkMax) && next.chunkMax >= 2 && next.chunkMax <= CHUNK_HARD_MAX, '분할 작업 설정 범위를 확인하세요.');
      assert(Number.isInteger(next.historyTurns) && next.historyTurns >= HISTORY_TURNS_MIN && next.historyTurns <= HISTORY_TURNS_MAX, '대화 기록 전송 턴 수 범위를 확인하세요.');
      if (!VALID_RESPONSE_FORMATS.includes(next.responseFormat)) next.responseFormat = 'hybrid';
      const rfChanged = next.responseFormat !== this.settings.responseFormat;
      next.chunking = next.chunking !== false;
      next.autoCompact = next.autoCompact === true;
      next.notifyOnComplete = next.notifyOnComplete === true;
      next.notifySound = next.notifySound !== false;
      next.inputLimitVersion = INPUT_LIMIT_VERSION;
      await this.store('settings', next);
      this.settings = next;
      if (rfChanged && this.s.promptDrafts) {
        for (const t of Object.keys(this.s.promptDrafts)) {
          const d = this.s.promptDrafts[t];
          if (d && isBuiltinDefaultSystem(t, d.system)) d.system = defaultPrompt(t, { responseFormat: next.responseFormat }).system;
        }
      }
      this.applyTheme();
      this.render();
      this.toast('설정을 저장했습니다.');
    }
  }
  async guardReplace() {
    assert(!this.ioBusy, '파일·캐릭터 작업이 진행 중입니다.');
    if (this.hasWorkspaceChanges()) return this.confirm('지금 작업을 바꿀까요?', '원고·제작 대화·수정안·외부 참고자료·프리셋 설정을 바꿉니다. 남길 내용이 있으면 먼저 임시 저장하세요.');
    return true;
  }
  async replaceSession(session) {
    const preset = session.preset ? validatePresetState(session.preset) : clone(this.savedPreset ?? newPresetState());
    this.cancelRequest('작업 대상이 바뀌어 요청을 중단했습니다.');
    this.s = session;
    this.s.preset = preset;
    this.editingLastUser = false;
    this._savedChatScroll = null;
    this._pendingChatLayout = null;
    if (session.requestSettings) {
      const p = session.requestSettings;
      if (VALID_MODELS.includes(p.model)) this.settings.model = p.model;
      if (TASKS[p.task]) this.task = p.task;
      this.scopeOnly = !!p.scopeOnly;
    } else {
      this.task = 'workshop';
      this.scopeOnly = false;
    }
    this.started = true;
    this.serial++;
    this.view = 'editor';
    this.render();
  }
  async newWork() { if (await this.guardReplace()) await this.replaceSession(newSession()); }
  async loadCharacters() {
    const db = await this.api.getDatabase(['characters']); assert(db?.characters, '캐릭터 접근 권한이 필요합니다.');
    const chars = listCharacters(db).filter(c => c && (!c.type || c.type === 'character'));
    let selected = null;
    await this.dialog('캐릭터 불러오기', body => {
      const results = this.h('div', { class: 'stack' });
      const draw = query => results.replaceChildren(...chars.filter(c => c.name?.toLowerCase().includes(query.toLowerCase())).map(c => this.b(c.name || '(이름 없음)', async () => { selected = c.chaId; this.activeModal.close(true); })));
      body.append(this.field('이름으로 찾기', '', draw, { tag: 'input', placeholder: '캐릭터 검색' }), this.b('현재 선택된 캐릭터', async () => { const c = await this.api.getCharacter(); assert(c?.chaId && (!c.type || c.type === 'character'), '현재 선택된 일반 캐릭터가 없습니다.'); selected = c.chaId; this.activeModal.close(true); }), results); draw('');
    });
    if (!selected || !await this.guardReplace()) return;
    const latest = await this.api.getDatabase(['characters']), c = listCharacters(latest).find(c => c.chaId === selected);
    assert(c, '대상 캐릭터를 찾지 못했습니다.');
    await this.replaceSession(sessionFromCharacter(c));
  }
  async showRecovery(initial = false) {
    await this.readSlots();
    let choice = null;
    await this.dialog(initial ? '이어서 작업할 저장본이 있습니다' : '작업 저장본 불러오기', body => {
      for (const key of [...AUTOSAVE_KEYS, 'manual']) {
        const v = this.slots[key];
        if (!v && key !== 'autosave' && key !== 'manual') continue;
        body.append(this.h('div', { class: 'card stack' }, this.h('h3', {}, SLOT_NAMES[key]), this.h('p', { class: 'muted' }, v?.error ?? (v ? `${v.name} · ${new Date(v.savedAt).toLocaleString('ko-KR')}` : '아직 저장본이 없습니다.')), this.b('이 저장본 불러오기', () => { choice = key; this.activeModal.close(true); }, '', { disabled: !v || !!v.error })));
      }
      body.append(this.h('p', { class: 'muted' }, '자동 저장은 3분 간격으로 최근 3개, 수동 임시 저장은 최근 1개를 보관합니다. 복원하면 원고·대화·미적용 제안·프롬프트 편집 초안을 불러옵니다. 캐릭터 본체나 저장된 프롬프트 설정에는 자동으로 반영하지 않습니다.'));
    }, [{ label: initial ? '저장본 유지하고 새로 시작' : '닫기', value: false }]);
    if (!choice) return;
    if (!initial && !await this.guardReplace()) return;
    await this.replaceSession(restoreSnapshot(this.slots[choice]));
    this.toast('저장본을 복원했습니다. 진행 중이던 LLM 요청은 다시 전송하지 않습니다.');
  }
  async saveHost() {
    assert(!this.ioBusy, '저장 작업이 진행 중입니다.');
    assert(this.started, '먼저 새 작업을 시작하거나 원고를 작성하세요.');
    assert(this.s.draft.name?.trim(), '캐릭터 이름을 입력하세요.');
    const fields = this.s.base ? FIELDS.filter((f) => !equal(this.s.base[f], this.s.draft[f])) : FIELDS;
    if (this.s.targetId && !fields.length) return this.toast('저장할 원고 변경이 없습니다.');
    if (!await this.confirm(this.s.targetId ? '캐릭터에 저장할까요?' : '새 캐릭터로 등록할까요?', '변경 영역: ' + fields.map((f) => fieldNames[f] ?? f).join(', ') + '\n제작 대화와 미적용 수정안은 캐릭터에 저장되지 않습니다.')) return;
    const captured = clone(this.s), revision = this.s.revision, draftGen = this.s.draftGen ?? 0, priorEditable = editable(this.s.draft);
    this.ioBusy = true;
    try {
      let saved;
      if (captured.targetId) {
        let result = await saveExisting(this.api, captured, null, this.hostInfo);
        if (result.conflicts.length) {
          const choices = await this.reviewSaveConflicts(captured, result);
          if (!choices) return;
          assert(this.s.sessionId === captured.sessionId && this.s.revision === revision && (this.s.draftGen ?? 0) === draftGen, '검토 중 봇빌더 원고가 바뀌었습니다. 다시 저장해 주세요.');
          result = await saveExisting(this.api, captured, { current: result.current, choices }, this.hostInfo);
        }
        saved = result.saved;
      } else saved = await saveNew(this.api, captured, this.hostInfo);
      let rebaseConflicted = false;
      if (this.s.sessionId === captured.sessionId) {
        const hydratedSaved = hydrateMetaFields(saved);
        this.s.targetId = hydratedSaved.chaId;
        this.s.source = clone(hydratedSaved);
        delete this.s.source.chats;
        delete this.s.source.chatFolders;
        delete this.s.source.chatPage;
        const unchanged = this.s.revision === revision && (this.s.draftGen ?? 0) === draftGen;
        if (unchanged) {
          this.s.base = editable(hydratedSaved);
          this.s.loreIncluded = reconcileLoreSelection(this.s, hydratedSaved.globalLore ?? []);
          const nextDraft = { ...this.s.draft, ...editable(hydratedSaved), chaId: hydratedSaved.chaId };
          for (const key of FIELDS) {
            if (!Object.hasOwn(hydratedSaved, key)) delete nextDraft[key];
          }
          this.s.draft = nextDraft;
          if (!equal(editable(hydratedSaved), priorEditable)) {
            // Invalidate pending proposals & undo if host merge rebased the draft.
            this.s.revision++;
            this.s.draftGen = (this.s.draftGen ?? 0) + 1;
            delete this.s.undo;
          } else if (!captured.targetId) {
            // First registration with unchanged editable content: rebind compatible active, suspended, and undo-referenced proposals.
            const undoCandId = this.s.undo?.sessionId === this.s.sessionId ? this.s.undo.candidateId : null;
            for (const c of this.s.candidates) {
              if (c.sessionId !== this.s.sessionId || c.targetId !== null || c.invalidated) continue;
              if (!c.status || (undoCandId && c.id === undoCandId)) c.targetId = hydratedSaved.chaId;
            }
          }
        } else {
          // Concurrent edit happened while awaiting the host: rebase onto hydratedSaved rather than silently advancing base.
          const currentEditable = editable(this.s.draft);
          const rebase = mergeCharacter(priorEditable, currentEditable, hydratedSaved);
          if (!rebase.conflicts.length) {
            this.s.base = editable(hydratedSaved);
            this.s.loreIncluded = reconcileLoreSelection(this.s, rebase.merged.globalLore ?? []);
            const nextDraft = { ...this.s.draft, ...editable(rebase.merged), chaId: hydratedSaved.chaId };
            for (const key of FIELDS) {
              if (!Object.hasOwn(rebase.merged, key)) delete nextDraft[key];
            }
            this.s.draft = nextDraft;
            if (!equal(editable(rebase.merged), currentEditable) || !equal(editable(hydratedSaved), priorEditable)) {
              this.s.revision++;
              this.s.draftGen = (this.s.draftGen ?? 0) + 1;
              delete this.s.undo;
            }
          } else {
            this.s.base = priorEditable;
            rebaseConflicted = true;
            this.toast('저장 중 동시 편집이 겹쳤습니다. 다음 저장 때 충돌 비교를 진행합니다.', true);
          }
        }
        this.touch(false);
        this.render();
      }
      if (!rebaseConflicted) this.toast('캐릭터를 저장했습니다. 기존 대화와 편집하지 않은 필드는 유지했습니다.');
    } finally {
      this.ioBusy = false;
    }
  }
  file(accept, cancelFallbackMs = 3000) {
    this.pendingFileCancel?.();
    return new Promise(resolve => {
      const input = this.h('input', { type: 'file', accept, style: 'display:none' }); this.doc.body.append(input);
      const win = this.doc.defaultView;
      const supportsCancel = 'oncancel' in input;
      let settled = false, timer;
      const onFocus = () => { timer = setTimeout(() => { if (!settled && !input.files?.length) done(null); }, cancelFallbackMs); };
      const done = value => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          win?.removeEventListener('focus', onFocus);
          if (this.pendingFileCancel === cancel) this.pendingFileCancel = null;
          input.remove();
          resolve(value);
        }
      };
      const cancel = () => done(null);
      this.pendingFileCancel = cancel;
      input.addEventListener('change', () => done(input.files[0] ?? null), { once: true });
      input.addEventListener('cancel', cancel, { once: true });
      input.click();
      if (!supportsCancel) win?.addEventListener('focus', onFocus, { once: true });
    });
  }
  async showLoreSimulator() {
    const h = this.h.bind(this), draft = clone(this.s.draft);
    await this.dialog('로어북 활성화 시뮬레이터 (근사치 · RE2JS)', (body) => {
      const sample = h('textarea', { class: 'code', style: 'min-height:90px', 'aria-label': '시뮬레이션 샘플 대화', placeholder: '한 줄에 메시지 하나씩 입력하세요.\n예: 달빛 항구로 향한다.' });
      const turnInput = h('input', { type: 'number', min: 1, max: 9999, value: 1, 'aria-label': '현재 턴 수' });
      const includeFirst = this.check('첫 메시지 포함 스캔', false, () => {});
      const out = h('div', { class: 'stack', style: 'gap:8px' });
      const run = () => {
        const res = simulateLorebook(draft, sample.value, {
          turnCount: Math.max(1, Number(turnInput.value) || 1),
          includeFirstMessage: includeFirst.querySelector('input').checked,
        });
        out.replaceChildren(
          h('p', { class: 'muted' }, `발동 ${res.activated.length}개 · 예산 초과 ${res.excludedByBudget.length}개 · 미발동 ${res.inactive.length}개 · 추정 ~${res.totalTokens.toLocaleString('ko-KR')}/${res.tokenBudget.toLocaleString('ko-KR')}토큰 (${res.steps}단계)`),
          ...res.warnings.map((w) => h('p', { class: 'warn' }, w)),
          h('div', { class: 'sim-trace' },
            ...res.activated.map((r) => h('div', { class: 'sim-row active' }, h('strong', {}, `✓ ${r.ref} · ${r.name} (order ${r.insertorder}, ~${r.tokens}토큰)`), h('span', { class: 'muted' }, r.reason + (r.probabilityNote ? ` · ${r.probabilityNote}` : '')))),
            ...res.excludedByBudget.map((r) => h('div', { class: 'sim-row budget' }, h('strong', {}, `△ ${r.ref} · ${r.name} (~${r.tokens}토큰)`), h('span', {}, r.reason))),
            ...res.inactive.slice(0, 40).map((r) => h('div', { class: 'sim-row inactive' }, h('span', {}, `· ${r.ref} · ${r.name} — ${r.reason}`)))));
      };
      body.append(sample, h('div', { class: 'row' }, h('label', { class: 'row', style: 'gap:6px' }, h('span', { class: 'muted' }, '턴 수'), turnInput), includeFirst, this.b('시뮬레이션 실행', run, 'primary small')), out);
      run();
    });
  }
  async chooseCharx() {
    const file = await this.file('.charx'); if (!file) return;
    assert(file.size <= 100 * 1024 * 1024, 'charx 파일은 100MiB 이하만 지원합니다.');
    if (!await this.guardReplace()) return;
    this.ioBusy = true;
    try {
      const data = new Uint8Array(await file.arrayBuffer()), imported = await importCharx(this.api, data);
      const session = newSession(); session.draft = imported.character; session.cardMeta = imported.cardMeta;
      await this.replaceSession(session); this.toast('charx를 새 제작 원고로 불러왔습니다.');
    } finally { this.ioBusy = false; }
  }
  async chooseCardOrModule() {
    assert(!this.ioBusy, '파일·캐릭터 작업이 진행 중입니다.');
    const file = await this.file('.charx,.png,.json,.risum'); if (!file) return;
    const lower = String(file.name ?? '').toLowerCase();
    assert(file.size <= (lower.endsWith('.charx') ? 100 * 1024 * 1024 : lower.endsWith('.json') ? MAX_CARD_JSON_BYTES : MAX_CARD_FILE_BYTES), '파일 크기 상한을 초과했습니다.');
    if (lower.endsWith('.charx') || lower.endsWith('.png') || lower.endsWith('.json')) {
      if (!await this.guardReplace()) return;
      this.ioBusy = true;
      try {
        const data = new Uint8Array(await file.arrayBuffer());
        if (lower.endsWith('.charx')) {
          const imported = await importCharx(this.api, data);
          const session = newSession(); session.draft = imported.character; session.cardMeta = imported.cardMeta;
          await this.replaceSession(session); this.toast('charx를 새 제작 원고로 불러왔습니다.');
        } else if (lower.endsWith('.png')) {
          const imported = await importPngCard(this.api, data);
          const session = newSession(); session.draft = imported.character; session.cardMeta = imported.cardMeta;
          await this.replaceSession(session); this.toast('PNG 카드를 새 제작 원고로 불러왔습니다(권한 lowLevelAccess 초기화됨).');
        } else {
          const imported = importJsonCard(data);
          const session = newSession(); session.draft = imported.character; session.cardMeta = imported.cardMeta;
          await this.replaceSession(session); this.toast('JSON 카드를 새 제작 원고로 불러왔습니다(권한 lowLevelAccess 초기화됨).');
        }
      } finally { this.ioBusy = false; }
      return;
    }
    if (!lower.endsWith('.risum')) throw new Error('지원하지 않는 파일 형식입니다(.charx, .png, .json, .risum).');
    // Decode and validate module BEFORE asking the user or persisting any assets.
    const data = new Uint8Array(await file.arrayBuffer());
    const parsed = parseRisumModule(data);
    const previewPlan = planModuleMerge(parsed.asCharacter, this.s.draft);
    const mode = await this.dialog(`모듈 가져오기 · ${parsed.asCharacter.name}`, (body) => {
      body.append(this.h('p', {}, `로어북 ${parsed.asCharacter.globalLore.length}개 · 정규식 ${parsed.asCharacter.customscript.length}개 · 트리거 ${parsed.asCharacter.triggerscript.length}개 · 내장 에셋 ${parsed.assetBytes.length}개`));
      if (previewPlan.skippedNotes.length) {
        body.append(this.h('p', { class: 'warn' }, '병합 시 제외 항목: ' + previewPlan.skippedNotes.join(' / ')));
      }
      body.append(this.h('p', { class: 'muted' }, '가져온 모듈은 lowLevelAccess 권한을 부여하지 않습니다. 취소하면 호스트에 에셋을 저장하지 않습니다.'));
    }, [{ label: '취소', value: null }, { label: '현재 원고에 병합', value: 'merge' }, { label: '새 원고로 열기', value: 'new', kind: 'primary' }]);
    if (!mode) return;
    if (mode === 'new') {
      if (!await this.guardReplace()) return;
      this.ioBusy = true;
      try {
        const res = await persistRisumAssets(this.api, parsed);
        const session = newSession(); session.draft = res.asCharacter; session.cardMeta = { card: null, module: res.module };
        await this.replaceSession(session); this.toast('.risum 모듈을 새 원고로 열었습니다.');
      } finally { this.ioBusy = false; }
    } else if (mode === 'merge') {
      const existingNames = new Set((this.s.draft.additionalAssets ?? []).map((a) => a[0]));
      const newAssetCount = parsed.assetBytes.reduce((n, _, i) => {
        const name = String(parsed.module?.assets?.[i]?.[0] || `asset_${i}`);
        return n + (existingNames.has(name) ? 0 : 1);
      }, 0);
      if (!previewPlan.changed && newAssetCount === 0) return this.toast('추가할 새 항목이 없습니다(모두 중복).');
      if (previewPlan.needsLowLevelWarning && !await this.confirm('저수준 접근 허용 캐릭터에 모듈 트리거 가져오기', '현재 원고의 lowLevelAccess가 켜져 있습니다. 외부 모듈 트리거·Lua 코드를 정말 병합할까요?')) return;
      const snapSession = this.s.sessionId, snapRev = this.s.revision;
      this.ioBusy = true;
      try {
        const persisted = await persistRisumAssets(this.api, parsed, { skipNames: existingNames });
        assert(this.s.sessionId === snapSession && this.s.revision === snapRev, '모듈 병합 중 원고가 바뀌었습니다. 다시 시도해 주세요.');
        const plan = planModuleMerge(persisted.asCharacter, this.s.draft);
        const nextDraft = plan.draft;
        let addedAssets = 0;
        if (persisted.asCharacter.additionalAssets.length) {
          const nextAssets = nextDraft.additionalAssets ??= [];
          const existing = new Set(nextAssets.map((a) => a[0]));
          for (const a of persisted.asCharacter.additionalAssets) {
            if (!existing.has(a[0])) { nextAssets.push(a); existing.add(a[0]); addedAssets++; }
          }
        }
        if (!plan.changed && !addedAssets) return this.toast('추가할 새 항목이 없습니다(모두 중복).');
        const beforeDraft = clone(this.s.draft), prevLore = loreSelection(this.s), prevRev = this.s.revision;
        this.s.draft = nextDraft;
        this.s.loreIncluded = [...prevLore, ...Array(plan.addedLoreCount).fill(true)];
        this.touch();
        this.s.undo = { candidateId: null, sessionId: this.s.sessionId, revision: this.s.revision, draftGen: this.s.draftGen, restoreRevision: prevRev, before: beforeDraft, loreIncluded: prevLore, label: '모듈 병합 · ' + (plan.summary.join(', ') || '에셋 추가') };
        this.render();
        const noteSuffix = plan.skippedNotes.length ? ' · ' + plan.skippedNotes.join(', ') : '';
        this.toast('.risum 모듈 항목을 현재 원고에 병합했습니다.' + noteSuffix);
      } finally { this.ioBusy = false; }
    }
  }
  triggerBlobDownload(bytes, filename, mime) {
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    const a = this.h('a', { href: url, download: filename });
    this.doc.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 6e4);
  }
  async confirmPreExport(char, meta, format) {
    const check = preExportCheck(char, meta, format);
    if (!check.ok) {
      await this.dialog(`${format.toUpperCase()} 내보내기 차단 — 오류 수정 필요`, (body) => {
        body.append(this.h('p', { class: 'warn' }, '아래 필수 오류를 먼저 해결해야 내보낼 수 있습니다.'), this.h('ul', { class: 'preexport-list' }, check.blockers.map((b) => this.h('li', { class: 'blocker' }, b))));
      });
      return false;
    }
    if (check.warnings.length) {
      return await this.dialog(`${format.toUpperCase()} 내보내기 전 사전 점검`, (body) => {
        body.append(this.h('p', { class: 'muted' }, '내보내기 전에 아래 항목을 확인하세요. 그대로 진행할까요?'), this.h('ul', { class: 'preexport-list' }, check.warnings.map((w) => this.h('li', {}, w))));
      }, [{ label: '취소', value: false }, { label: '그대로 내보내기', value: true, kind: 'primary' }]) === true;
    }
    return true;
  }
  async showExportDialog() {
    const choice = await this.dialog('다른 형식으로 내보내기', (body) => {
      body.append(this.h('p', { class: 'muted' }, 'PNG/JSON 단독 카드는 스크립트(정규식·Lua)를 내부에 포함하지만 추가 에셋·감정 이미지 바이너리는 포함하지 않습니다. 전체 에셋을 묶으려면 CHARX를 사용하세요.'));
    }, [
      { label: '취소', value: null },
      { label: 'JSON (.json)', value: 'json' },
      { label: '모듈 (.risum)', value: 'risum' },
      { label: 'PNG 카드 (.png)', value: 'png', kind: 'primary' },
    ]);
    if (!choice) return;
    assert(!this.ioBusy, '다른 파일·저장 작업이 진행 중입니다.');
    this.ioBusy = true;
    const char = clone(this.s.draft), meta = clone(this.s.cardMeta);
    const safeName = (char.name || 'character').replace(/[<>:"/\\|?*]/g, '_');
    try {
      if (!await this.confirmPreExport(char, meta, choice)) return;
      if (choice === 'png') {
        const res = await exportPngCard(this.api, char, meta, this.doc);
        this.triggerBlobDownload(res.bytes, safeName + '.png', 'image/png');
        this.toast(res.usedFallbackImage ? 'PNG 카드를 내보냈습니다(대표 이미지 없음/변환 불가로 1x1 기본 PNG 사용).' : 'PNG 카드 다운로드를 요청했습니다.');
      } else if (choice === 'json') {
        this.triggerBlobDownload(exportJsonCard(char, meta), safeName + '.json', 'application/json');
        this.toast('JSON 카드 다운로드를 요청했습니다.');
      } else if (choice === 'risum') {
        this.triggerBlobDownload(await exportRisumModule(this.api, char, meta), safeName + '.risum', 'application/octet-stream');
        this.toast('.risum 모듈 다운로드를 요청했습니다.');
      }
    } finally { this.ioBusy = false; }
  }
  async downloadCharx() {
    assert(!this.ioBusy, '다른 파일·저장 작업이 진행 중입니다.');
    this.ioBusy = true;
    const char = clone(this.s.draft), meta = clone(this.s.cardMeta);
    try {
      if (!await this.confirmPreExport(char, meta, 'charx')) return;
      const notices = [];
      const data = await exportCharx(this.api, char, meta, notices);
      this.triggerBlobDownload(data, (char.name || 'character').replace(/[<>:"/\\|?*]/g, '_') + '.charx', 'application/zip');
      if (notices.length) {
        await this.dialog('CHARX 다운로드 · 에셋 참조 안내', (body) => body.append(this.h(
          'p', { style: 'white-space:pre-wrap;line-height:1.8' },
          `리스 본체와 같은 방식으로 ${notices.length}개 에셋의 URI를 그대로 보존했습니다. 이 항목의 파일을 새로 포함하거나 외부에서 다운로드하지 않았습니다.\n\n` +
          notices.map((n) => `${n.name} (${n.type}): ${n.kind === 'unresolved-embedded' ? '원본 내장 파일을 확보하지 못함 · 이미지 표시 보장 불가' : '원래 참조 유지'}`).join('\n'))));
      }
      this.toast('charx 다운로드를 요청했습니다.');
    } finally {
      this.ioBusy = false;
    }
  }
  confirm(title, text) { return this.dialog(title, body => body.append(this.h('p', { style: 'white-space:pre-wrap;line-height:1.8' }, text)), [{ label: '취소', value: false }, { label: '확인', value: true, kind: 'primary' }]); }
  dialog(title, populate, actions = [{ label: '닫기', value: null }]) {
    assert(!this.activeModal, '먼저 열려 있는 창을 닫아 주세요.');
    const h = this.h.bind(this), previousFocus = this.doc.activeElement;
    const overlay = h('div', { class: 'modal-overlay' }), headingId = 'dialog-' + uid();
    const modal = h('section', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': headingId });
    const body = h('div', { class: 'modalbody' }), footer = h('div', { class: 'modalfoot' });
    return new Promise((resolve, reject) => {
      let settled = false;
      const close = value => { if (settled) return; settled = true; overlay.remove(); this.activeModal = null; this.root.inert = false; previousFocus?.focus(); resolve(value); };
      this.activeModal = { close, body };
      const onKey = event => {
        if (event.key === 'Escape') { event.preventDefault(); close(null); }
        if (event.key === 'Tab') {
          const nodes = [...modal.querySelectorAll('button:not(:disabled), input, textarea, select, summary, [tabindex="0"]')];
          const first = nodes[0], last = nodes.at(-1);
          if (event.shiftKey && this.doc.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && this.doc.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
      };
      overlay.addEventListener('keydown', onKey);
      try {
        populate(body);
        for (const action of actions) footer.append(this.b(action.label, () => close(action.value), action.kind ?? ''));
        modal.append(h('div', { class: 'modalhead row between' }, h('h3', { id: headingId }, title), this.b('×', () => close(null), 'ghost small', { 'aria-label': '창 닫기' })), body, footer);
        overlay.append(modal); this.doc.body.append(overlay); this.root.inert = true;
        queueMicrotask(() => modal.querySelector('input, textarea, button')?.focus());
      } catch (error) { close(null); reject(error); }
    });
  }
}
