import test from 'node:test';
import assert from 'node:assert/strict';
import { detectMentionTrigger, applyMention, buildMentionCatalog, filterMentions, resolveMentionHints } from '../src/mentions.js';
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
