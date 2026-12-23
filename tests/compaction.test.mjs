import test from 'node:test';
import assert from 'node:assert/strict';
import { selectConversationHistory, shouldAutoCompact, compactThread, buildLocalFallbackSummary } from '../src/compaction.js';
import { composeMessages, defaultPrompt, newSession } from '../src/core.js';
import { assemblePreset, newPresetState } from '../src/preset-engine.js';

const msg = (role, content) => ({ id: role + content, role, content });

test('selectConversationHistory keeps exact legacy output without compaction and summarizes prefix once with compaction', () => {
  const thread = [msg('user', 'u0'), msg('assistant', 'a0'), msg('user', 'u1'), msg('assistant', 'a1')];
  const plain = selectConversationHistory(thread, 1, null);
  assert.equal(plain.summary, '');
  assert.equal(plain.omitted, 2);
  assert.deepEqual(plain.messages.map((m) => m.content), ['u1', 'a1']);

  const comp = { summary: '초기 방향 합의됨', compactedCount: 2, updatedAt: '2026-12-23T00:00:00Z' };
  const s = newSession();
  s.thread = thread;
  s.compaction = comp;
  const direct = composeMessages(s, 'workshop', '다음 요청', defaultPrompt('workshop'), { cacheSplit: true });
  assert.equal(direct[1].cachePoint, true);
  assert.doesNotMatch(direct[1].content, /초기 방향 합의됨/, 'summary must stay after cachePoint');
  assert.match(direct[3].content, /초기 방향 합의됨/);

  const ps = newPresetState();
  ps.preset = { name: 'p', promptTemplate: [{ type: 'chat' }] };
  const presetReport = assemblePreset(ps, s, 'workshop', [{ role: 'system', content: 'sys' }, { role: 'user', content: 'req' }]);
  const joined = presetReport.messages.map((m) => m.content).join('\n');
  assert.equal(joined.split('초기 방향 합의됨').length - 1, 1, 'summary appears exactly once in preset mode');
});

test('compactThread timeout falls back deterministically without cancelling parentJob; user cancel stops cleanly', async () => {
  const thread = Array.from({ length: 6 }, (_, i) => msg(i % 2 ? 'assistant' : 'user', '대화 ' + i));
  assert.equal(shouldAutoCompact({ thread, thresholdMessages: 6, keepRecent: 2 }).shouldCompact, true);

  const parent = { cancelled: false, userCancelled: false };
  const fbRes = await compactThread({
    api: {},
    callModelFn: async (_api, _msgs, _mode, _timeout, child) => {
      child.timedOut = true;
      child.cancelled = true;
      throw new Error('요청 대기 시간이 초과되었습니다.');
    },
    parentJob: parent,
    thread,
    keepRecent: 2,
  });
  assert.equal(fbRes.ok, true);
  assert.equal(fbRes.usedFallback, true);
  assert.equal(parent.cancelled, false, 'child timeout must never cancel parentJob');
  assert.equal(fbRes.compaction.compactedCount, 4);

  const cancelledParent = { cancelled: false, userCancelled: true };
  const cRes = await compactThread({
    api: {},
    callModelFn: async () => 'should not run',
    parentJob: cancelledParent,
    thread,
    keepRecent: 2,
  });
  assert.equal(cRes.ok, false);
  assert.equal(cRes.cancelled, true);

  const local = buildLocalFallbackSummary({ existingSummary: '기존', entries: [{ msg: msg('user', '새 얘기') }] });
  assert.match(local.summary, /기존/);
  assert.match(local.summary, /새 얘기/);
});
