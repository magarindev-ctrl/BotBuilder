// SPDX-License-Identifier: GPL-3.0-only
// Zero-dependency LLM completion notification & Web Audio chime synthesizer for BotBuilder.
// Defaults OFF in settings; privacy-safe generic notification text; unlocks AudioContext
// synchronously inside trusted user gestures and disposes cleanly on plugin unload.

export function buildCompletionNoticeText({ taskLabel = '요청', proposalCount = 0 } = {}) {
  const title = `봇빌더 · ${taskLabel} 완료`;
  const body = proposalCount > 0
    ? `검토 대기 원고 수정안이 준비되었습니다.`
    : `LLM 응답이 도착했습니다.`;
  return { title, body, toastText: `🔔 ${taskLabel} 완료 — ${body}` };
}

export class CompletionNotifier {
  constructor({ win = null } = {}) {
    this._win = win;
    this._audioCtx = null;
    this._notifTimers = new Set();
    this._disposed = false;
  }

  _getWin() {
    return this._win || (typeof window !== 'undefined' ? window : null);
  }

  _getAudioContextCtor() {
    const win = this._getWin();
    return win?.AudioContext || win?.webkitAudioContext || globalThis.AudioContext || globalThis.webkitAudioContext || null;
  }

  _getNotificationCtor() {
    const win = this._getWin();
    if (win && typeof win.Notification === 'function') return win.Notification;
    if (typeof Notification === 'function') return Notification;
    return null;
  }

  _ensureAudioContext() {
    if (this._disposed) return null;
    if (this._audioCtx && this._audioCtx.state !== 'closed') return this._audioCtx;
    const Ctor = this._getAudioContextCtor();
    if (typeof Ctor !== 'function') return null;
    try { this._audioCtx = new Ctor(); return this._audioCtx; } catch { return null; }
  }

  /** Call synchronously inside a trusted click/keydown handler before awaiting async work. */
  unlockAudio() {
    const ctx = this._ensureAudioContext();
    if (!ctx) return false;
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') Promise.resolve(ctx.resume()).catch(() => {});
      return true;
    } catch { return false; }
  }

  async playChime() {
    if (this._disposed) return { played: false, reason: 'disposed' };
    const ctx = this._ensureAudioContext();
    if (!ctx || typeof ctx.createOscillator !== 'function' || typeof ctx.createGain !== 'function') {
      return { played: false, reason: 'unsupported' };
    }
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') await Promise.resolve(ctx.resume());
      if (ctx.state === 'suspended' || ctx.state === 'closed') return { played: false, reason: ctx.state };
      const now = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
      const playTone = (freq, offset, dur, peak, type = 'sine') => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        if (osc.frequency?.setValueAtTime) osc.frequency.setValueAtTime(freq, now + offset);
        else if (osc.frequency) osc.frequency.value = freq;
        const g = gain.gain;
        if (g?.setValueAtTime) {
          g.setValueAtTime(0.0001, now + offset);
          if (g.linearRampToValueAtTime) g.linearRampToValueAtTime(peak, now + offset + 0.015);
          if (g.exponentialRampToValueAtTime) g.exponentialRampToValueAtTime(0.0001, now + offset + dur);
        }
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + dur + 0.02);
      };
      playTone(1046.5, 0.0, 0.22, 0.14, 'sine');
      playTone(1318.5, 0.11, 0.34, 0.16, 'sine');
      playTone(1568.0, 0.11, 0.26, 0.04, 'triangle');
      return { played: true };
    } catch (error) {
      return { played: false, reason: error?.message || 'audio_error' };
    }
  }

  getBrowserPermissionState() {
    const Notif = this._getNotificationCtor();
    if (!Notif) return 'unsupported';
    const perm = Notif.permission;
    return perm === 'granted' || perm === 'denied' || perm === 'default' ? perm : 'unsupported';
  }

  async requestBrowserPermission() {
    const Notif = this._getNotificationCtor();
    if (!Notif) return 'unsupported';
    const cur = this.getBrowserPermissionState();
    if (cur === 'granted' || cur === 'denied' || typeof Notif.requestPermission !== 'function') return cur;
    try {
      const res = await Notif.requestPermission();
      return res === 'granted' || res === 'denied' || res === 'default' ? res : 'unsupported';
    } catch {
      return 'unsupported';
    }
  }

  showBrowserNotification({ title = '봇빌더 · 응답 완료', body = 'LLM 응답이 도착했습니다.', silent = true, onClick = null, autoCloseMs = 6000 } = {}) {
    if (this._disposed) return { shown: false, reason: 'disposed' };
    const Notif = this._getNotificationCtor();
    if (!Notif) return { shown: false, reason: 'unsupported' };
    if (Notif.permission !== 'granted') return { shown: false, reason: Notif.permission || 'denied' };
    try {
      const n = new Notif(String(title), { body: String(body), tag: 'botbuilder-llm-complete', silent: Boolean(silent) });
      const win = this._getWin();
      n.onclick = () => {
        try { win?.focus?.(); } catch {}
        try { onClick?.(); } catch {}
        try { n.close?.(); } catch {}
      };
      if (autoCloseMs > 0 && typeof n.close === 'function') {
        const timer = setTimeout(() => { this._notifTimers.delete(timer); try { n.close(); } catch {} }, autoCloseMs);
        this._notifTimers.add(timer);
      }
      return { shown: true };
    } catch (error) {
      return { shown: false, reason: error?.message || 'notification_error' };
    }
  }

  dispose() {
    this._disposed = true;
    for (const timer of this._notifTimers) clearTimeout(timer);
    this._notifTimers.clear();
    const ctx = this._audioCtx;
    this._audioCtx = null;
    if (ctx && typeof ctx.close === 'function' && ctx.state !== 'closed') {
      try { Promise.resolve(ctx.close()).catch(() => {}); } catch {}
    }
  }
}
