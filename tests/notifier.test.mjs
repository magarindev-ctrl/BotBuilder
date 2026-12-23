import test from 'node:test';
import assert from 'node:assert/strict';
import { CompletionNotifier, buildCompletionNoticeText } from '../src/notifier.js';

test('CompletionNotifier builds generic privacy-safe text, plays Web Audio chime and disposes cleanly', async () => {
  const text = buildCompletionNoticeText({ taskLabel: '로어북', proposalCount: 2 });
  assert.match(text.title, /로어북 완료/);
  assert.doesNotMatch(text.body, /비밀/);

  let started = 0, closed = false;
  class FakeAudioContext {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    createOscillator() { return { type: 'sine', frequency: { setValueAtTime() {} }, connect() {}, start() { started++; }, stop() {} }; }
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
    async close() { closed = true; this.state = 'closed'; }
  }
  const n = new CompletionNotifier({ win: { AudioContext: FakeAudioContext } });
  assert.equal(n.getBrowserPermissionState(), 'unsupported');
  assert.equal(n.unlockAudio(), true);
  const res = await n.playChime();
  assert.equal(res.played, true);
  assert.equal(started, 3);
  n.dispose();
  assert.equal(closed, true);
  assert.equal((await n.playChime()).played, false);
});
