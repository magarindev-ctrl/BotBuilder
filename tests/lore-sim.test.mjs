import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateLorebook } from '../src/lore-sim.js';
import { blankCharacter } from '../src/core.js';

test('simulateLorebook traces keys, case sensitivity, selective secondary, recursion, decorators, probability, and budget cutoff', () => {
  const d = blankCharacter();
  d.loreSettings = { scanDepth: 2, tokenBudget: 200, recursiveScanning: true, fullWordMatching: false };
  d.globalLore = [
    { mode: 'folder', key: '\uf000folder:f', comment: '폴더', content: '' },
    { comment: '항상', key: '', content: '항상 포함되는 규칙', alwaysActive: true, insertorder: 200 },
    { comment: '숨김', key: '항구', content: '숨김', enabled: false },
    { comment: '확률0', key: '항구', content: '확률0', activationPercent: 0 },
    { comment: '차단', key: '항구', content: '@@dont_activate\n비활성' },
    { comment: '대소문자', key: 'Harbor', content: '대문자 전용', extentions: { risu_case_sensitive: true } },
    { comment: '1차항구', key: '항구', secondkey: '야간', selective: true, content: '야간 항구에는 등대지기가 있다.', insertorder: 150, activationPercent: 60 },
    { comment: '재귀등대', key: '등대지기', content: '등대지기는 낡은 열쇠를 지녔다.', insertorder: 100 },
    { comment: '턴제한', key: '항구', content: '@@activate_only_after 5\n5턴 이후' },
    { comment: '미지원정규식', key: '(a)\\1', useRegex: true, content: 'RE2 불가' },
  ];

  const r1 = simulateLorebook(d, '야간 harbor 항구에 도착했다', { turnCount: 1 });
  assert.deepEqual(r1.activated.map((x) => x.name), ['항상', '1차항구', '재귀등대']);
  assert.equal(r1.activated[1].probabilityNote, '조건부 확률 60%');
  assert.equal(r1.activated[2].step, 2, 'triggered by recursion');
  assert.ok(r1.inactive.some((x) => x.name === '대소문자'), 'case-sensitive Harbor must not match harbor');
  assert.ok(r1.inactive.some((x) => x.name === '숨김'));
  assert.ok(r1.inactive.some((x) => x.name === '확률0'));
  assert.ok(r1.inactive.some((x) => x.name === '차단'));
  assert.ok(r1.inactive.some((x) => x.name === '턴제한'));
  assert.ok(r1.warnings.some((w) => /RE2JS/.test(w)));

  // Budget cutoff excludes lower-priority entry.
  const tight = simulateLorebook(d, '야간 항구', { tokenBudget: 15 });
  assert.ok(tight.excludedByBudget.length >= 1);
  assert.equal(tight.activated[0].name, '항상');

  // High turn count satisfies @@activate_only_after 5.
  const later = simulateLorebook(d, '항구', { turnCount: 5 });
  assert.ok(later.activated.some((x) => x.name === '턴제한'));
});

test('simulateLorebook keeps recursive selective entries out of inactive (N3) and preserves regex quantifier commas (N4)', () => {
  const d = blankCharacter();
  d.loreSettings = { scanDepth: 2, tokenBudget: 500, recursiveScanning: true, fullWordMatching: false };
  d.globalLore = [
    { comment: '1차', key: 'city', content: 'harbor' },
    { comment: '2차선택', key: 'city', selective: true, secondkey: 'harbor', content: 'ship' },
    { comment: '정규식양화사', key: '/city.{1,5}bay/i', useRegex: true, content: 'matched' },
    { comment: '추가키정규식', key: '/nomatch/i', useRegex: true, content: '@@additional_keys /city.{1,5}bay/i\nbody' },
    { comment: '제외키정규식', key: '/city/i', useRegex: true, content: '@@exclude_keys /city.{1,5}bay/i\nbody' },
    { comment: '전체제외정규식', key: '/city/i', useRegex: true, content: '@@exclude_keys_all /city.{1,5}bay/i\nbody' },
  ];
  const res = simulateLorebook(d, 'CITY bay');
  assert.ok(res.activated.some((x) => x.name === '2차선택'));
  assert.ok(!res.inactive.some((x) => x.name === '2차선택'), 'triggered entry must not remain in inactive');
  assert.ok(res.activated.some((x) => x.name === '정규식양화사'), 'quantifier comma must not split regex key');
  assert.ok(res.activated.some((x) => x.name === '추가키정규식'), '@@additional_keys regex quantifier must match');
  assert.ok(res.inactive.some((x) => x.name === '제외키정규식'), '@@exclude_keys regex quantifier must exclude');
  assert.ok(res.inactive.some((x) => x.name === '전체제외정규식'), '@@exclude_keys_all regex quantifier must exclude');
});
