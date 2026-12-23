import test from 'node:test';
import assert from 'node:assert/strict';
import { auditDraft, findOrphanLoreIndices, repairOrphanLorebooks, formatAuditPrompt } from '../src/audit.js';
import { blankCharacter, newSession } from '../src/core.js';

test('auditDraft distinguishes structural errors from advisory warnings and respects excluded lore', () => {
  const d = blankCharacter();
  d.globalLore = [
    { key: 'a', content: '{{#if 1}}ok{{else}}bad{{/if}}', comment: '제외될항목', folder: '\uf000folder:missing' },
    { mode: 'folder', key: '\uf000folder:child', comment: '하위폴더', folder: '\uf000folder:missing', content: '' },
    { key: 'b', content: '정상 {{img::missing_art}}', comment: '자식항목', folder: '\uf000folder:child' },
  ];
  d.customscript = [
    { comment: '깨짐', in: '[unclosed', out: '<button risu-btn="go">go</button>', type: 'editdisplay', flag: 'g', ableFlag: true },
    { comment: 'RE2경고', in: '(a)\\1', out: '$1', type: 'editdisplay', flag: 'g', ableFlag: true },
  ];
  const report = auditDraft(d, [false, true, true]);
  assert.ok(report.errorCount >= 2, 'orphan lore + broken regex are errors');
  assert.ok(report.warnCount >= 3, 'RE2 incompat + risu-btn + missing asset are warnings');
  assert.deepEqual(findOrphanLoreIndices(d.globalLore), [0, 1], 'only broken parent links flagged, child preserved');

  const repaired = repairOrphanLorebooks(d);
  assert.equal(repaired.repairedCount, 2);
  assert.equal(repaired.draft.globalLore[0].folder, undefined);
  assert.equal(repaired.draft.globalLore[1].folder, undefined);
  assert.equal(repaired.draft.globalLore[2].folder, '\uf000folder:child', 'valid child subtree preserved');

  const s = newSession();
  s.draft = d;
  s.loreIncluded = [false, true, true];
  const prompt = formatAuditPrompt(report, s);
  assert.doesNotMatch(prompt, /제외될항목/);
});

test('deepened auditDraft checks $N capture overflow (with $$/$12 semantics), 34 @@ decorators, lowLevelAccess APIs, and note divergence', async () => {
  const { preExportCheck } = await import('../src/audit.js');
  const d = blankCharacter();
  d.replaceGlobalNote = '노트 A';
  d.postHistoryInstructions = '노트 B';
  d.globalLore = [
    { comment: '데코', key: 'k', content: '@@depth 2\n@@role user\n@@deptth 2\n@@probability abc\n본문', enabled: false },
  ];
  d.customscript = [
    { comment: '캡처초과', in: '(cat)', out: '$1 $$2 $12 $3', type: 'editdisplay', flag: 'g', ableFlag: true },
  ];
  d.triggerscript = [
    { comment: 'LLM사용', type: 'start', conditions: [], effect: [{ type: 'triggerlua', code: 'LLM(id, "hi")' }] },
  ];
  d.lowLevelAccess = false;
  d.emotionImages = [['happy', ''], ['happy', 'p2']];

  const r = auditDraft(d, [false]);
  assert.ok(r.findings.some((f) => /\$3/.test(f.message)), 'must flag $3 overflow');
  assert.equal(r.findings.some((f) => /\$2/.test(f.message)), false, 'escaped $$2 must not warn');
  assert.equal(r.findings.some((f) => /\$12/.test(f.message)), false, '$12 falls back to group 1 + literal 2');
  assert.ok(r.findings.some((f) => /@@deptth/.test(f.message)), 'typo decorator must warn');
  assert.ok(r.findings.some((f) => /@@probability/.test(f.message)), 'non-numeric decorator arg must warn');
  assert.ok(r.findings.some((f) => /lowLevelAccess/.test(f.message)), 'low-level API without permission must warn');
  assert.ok(r.findings.some((f) => /replaceGlobalNote/.test(f.message)), 'note divergence must warn');

  // preExportCheck audits ALL lorebooks even when excluded from LLM context and blocks duplicate/empty emotion paths.
  const pre = preExportCheck(d, null, 'charx');
  assert.equal(pre.ok, false);
  assert.ok(pre.blockers.some((b) => /감정 이미지/.test(b)));
  assert.ok(pre.warnings.some((w) => /enabled: false/.test(w)));
  assert.ok(pre.warnings.some((w) => /@@deptth/.test(w)));
});
