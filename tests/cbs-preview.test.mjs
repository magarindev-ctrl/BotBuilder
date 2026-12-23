import test from 'node:test';
import assert from 'node:assert/strict';
import { previewDraftCbs } from '../src/cbs-preview.js';
import { blankCharacter } from '../src/core.js';

test('previewDraftCbs evaluates unsaved draft fields, defaultVariables, overrides, and customModuleToggle defaults', () => {
  const d = blankCharacter();
  d.name = '유나';
  d.defaultVariables = 'mood=calm\nscore=7';
  d.customModuleToggle = 'extra=추가=switch';
  const tpl = '{{char}}·{{user}} | {{#if {{equal::{{getvar::mood}}::happy}}}}기쁨{{:else}}차분{{/if}} | {{getvar::score}} | {{getglobalvar::toggle_extra}}';

  const base = previewDraftCbs(tpl, d, { userName: '민수' });
  assert.equal(base.ok, true);
  assert.equal(base.output, '유나·민수 | 차분 | 7 | 0');
  assert.deepEqual(base.issues, []);

  const overridden = previewDraftCbs(tpl, d, { userName: '지연', varOverrides: 'mood=happy', toggleOverrides: { toggle_extra: '1' } });
  assert.equal(overridden.output, '유나·지연 | 기쁨 | 7 | 1');

  const bad = previewDraftCbs('{{#if 1}}a{{else}}b{{/if}} {{unknown_macro}}', d);
  assert.equal(bad.ok, true);
  assert.ok(bad.issues.length >= 1, 'cbsIssues flags {{else}}');
  assert.ok(bad.relaxed.length >= 1, 'unknown macro relaxed note recorded');
});
