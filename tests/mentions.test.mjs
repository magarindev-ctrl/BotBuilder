import test from 'node:test';
import assert from 'node:assert/strict';
import { detectMentionTrigger, applyMention, buildMentionCatalog, filterMentions, resolveMentionHints, sanitizeExternalMentions } from '../src/mentions.js';
import { newSession } from '../src/core.js';

test('detectMentionTrigger ignores emails and matches @ tokens at boundaries', () => {
  assert.equal(detectMentionTrigger('user@example.com', 16), null);
  assert.deepEqual(detectMentionTrigger('봐줘 @로어', 6), { start: 3, end: 6, query: '로어' });
  const applied = applyMention('봐줘 @로어', { start: 3, end: 6 }, '@로어북#1(항구)');
  assert.equal(applied.value, '봐줘 @로어북#1(항구) ');
});

test('mention catalog and resolver preserve exact non-contiguous indices and never leak excluded lore', () => {
  const s = newSession();
  s.draft.globalLore = [
    { mode: 'folder', key: '\uf000folder:f1', comment: '폴더', content: '' },
    { comment: '비밀 설정', key: 'secret-key', content: 'SECRET_BODY' },
    { comment: '달빛 항구', key: 'harbor', content: '공개' },
  ];
  s.loreIncluded = [true, false, true];
  const cat = buildMentionCatalog(s);
  const filtered = filterMentions(cat, '로어북');
  assert.equal(filtered.length, 2);
  assert.equal(filtered[0].ref, 'l1');
  assert.equal(filtered[0].excluded, true);
  assert.equal(filtered[1].ref, 'l2');

  const hints = resolveMentionHints('@로어북#2(비밀_설정) @로어북#3(달빛_항구) @설명', s);
  assert.match(hints, /l1: 현재 요청에서 제외됨/);
  assert.doesNotMatch(hints, /SECRET_BODY|secret-key/);
  assert.match(hints, /l2: 로어북 #3/);
  assert.match(hints, /@설명 → 캐릭터 설명/);
});

test('mention catalog and resolver include @외부참고#N badges and never leak disabled external refs', () => {
  const s = newSession();
  s.externalRefs = [
    { id: 'e1', kind: 'moduleLore', sourceId: 'm1', sourceName: '세계관모듈', entryIndex: 0, label: '금기 지역', key: 'forbidden-key', content: 'HIDDEN_EXT_BODY', enabled: false },
    { id: 'e2', kind: 'characterLore', sourceId: 'c1', sourceName: '타봇', entryIndex: 1, label: '길드 규칙', key: 'guild', content: 'PUBLIC_CHAR_LORE', enabled: true },
    { id: 'e3', kind: 'persona', sourceId: 'p1', sourceName: '주인공A', entryIndex: 0, label: '주인공A', content: 'PERSONA_TEXT', note: 'NOTE_TEXT', enabled: true },
  ];
  const cat = buildMentionCatalog(s);
  const extItems = filterMentions(cat, '외부참고');
  assert.equal(extItems.length, 3);
  assert.equal(extItems[0].badge, '제외됨');
  assert.equal(extItems[0].excluded, true);
  assert.equal(extItems[1].badge, '봇로어');
  assert.equal(extItems[2].badge, '페르소나');

  const hints = resolveMentionHints('@외부참고#1(금기_지역) @외부참고#2(길드_규칙) @외부참고#3(주인공A)', s);
  assert.match(hints, /@외부참고#1: 현재 요청에서 제외됨/);
  assert.doesNotMatch(hints, /HIDDEN_EXT_BODY|forbidden-key/);
  assert.match(hints, /@외부참고#2: 다른 봇 로어북/);
  assert.match(hints, /@외부참고#3: 페르소나/);

  // M2: disabled ref with empty comment falling back to keyword must never expose keyword in catalog or sanitized token.
  const s2 = newSession();
  s2.externalRefs = [
    { id: 'd1', refNum: 1, kind: 'moduleLore', sourceId: 'm1', sourceName: 'Atlas', entryIndex: 0, label: 'secret-port', rawComment: '', key: 'secret-port', content: 'SECRET_DOCK', enabled: false },
    { id: 'd2', refNum: 2, kind: 'persona', sourceId: 'p2', sourceName: 'Merchant', entryIndex: 1, label: 'Merchant', content: 'M_BODY', enabled: true },
    { id: 'd3', refNum: 3, kind: 'persona', sourceId: 'p3', sourceName: 'Knight', entryIndex: 2, label: 'Knight', content: 'K_BODY', enabled: true },
  ];
  const ext2 = filterMentions(buildMentionCatalog(s2), '외부참고');
  assert.equal(ext2[0].insert, '@외부참고#1');
  assert.doesNotMatch(`${ext2[0].title} ${ext2[0].subtitle} ${ext2[0].search}`, /secret-port/);
  assert.equal(ext2[1].insert, '@외부참고#2');
  assert.equal(sanitizeExternalMentions('@외부참고#1(secret-port) @외부참고#2(Merchant)', s2), '@외부참고#1 @외부참고#2(Merchant)');

  // M3: after deleting refNum 1, #1 reports deleted and #2 still resolves to Merchant (never redirected to Knight).
  s2.externalRefs = s2.externalRefs.slice(1);
  assert.equal(sanitizeExternalMentions('@외부참고#1(secret-port) @외부참고#2(Merchant)', s2), '@외부참고#1 @외부참고#2(Merchant)');
  const hintsAfterDel = resolveMentionHints('@외부참고#1 @외부참고#2', s2);
  assert.match(hintsAfterDel, /@외부참고#1: 삭제된 외부 참고자료/);
  assert.match(hintsAfterDel, /@외부참고#2: 페르소나 · Merchant/);
  assert.doesNotMatch(hintsAfterDel, /Knight/);
});
