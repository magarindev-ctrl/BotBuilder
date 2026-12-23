import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateTokens, estimateCharacterBudget } from '../src/tokens.js';
import { blankCharacter } from '../src/core.js';

test('estimateTokens distinguishes CJK and Latin text and handles empty input', () => {
  assert.equal(estimateTokens(''), 0);
  assert.ok(estimateTokens('안녕하세요 세계') > estimateTokens('hello'));
  assert.equal(estimateTokens('abcd'), 2);
});

test('estimateCharacterBudget separates permanent, conditional, hidden, zero-prob, folder, and scripts', () => {
  const d = blankCharacter();
  d.desc = '캐릭터 설명입니다.';
  d.personality = '온화함';
  d.replaceGlobalNote = '항상 유지';
  d.firstMessage = '첫 인사말';
  d.alternateGreetings = ['대체 인사 1', '대체 인사 2'];
  d.customscript = [{ comment: 'r', in: 'a', out: '<span>1234</span>', type: 'editdisplay', flag: 'g', ableFlag: true }];
  d.backgroundHTML = '<style>.a{}</style>';
  d.loreSettings = { scanDepth: 5, tokenBudget: 100, recursiveScanning: false, fullWordMatching: false };
  d.globalLore = [
    { mode: 'folder', key: '\uf000folder:f1', comment: '폴더', content: '' },
    { comment: '항상', key: 'a', content: '고정 설정입니다.', alwaysActive: true },
    { comment: '조건', key: 'b', content: '조건부 설정입니다.', alwaysActive: false },
    { comment: '숨김', key: 'c', content: '무시됨', enabled: false },
    { comment: '확률0', key: 'd', content: '무시됨', activationPercent: 0 },
  ];

  const b = estimateCharacterBudget(d);
  assert.equal(b.approximate, true);
  assert.equal(b.folderCount, 1);
  assert.equal(b.alwaysActiveLoreCount, 1);
  assert.equal(b.conditionalLoreCount, 1);
  assert.equal(b.disabledLoreCount, 1);
  assert.equal(b.zeroProbLoreCount, 1);
  assert.equal(b.greetings.alternateCount, 2);
  assert.ok(b.totalPermanentTokens > b.alwaysActiveLore.tokens);
  assert.ok(b.loreBudgetPct !== null && b.loreBudgetPct > 0);
  assert.ok(b.scripts.regexOutChars > 0 && b.scripts.backgroundChars > 0);
});
