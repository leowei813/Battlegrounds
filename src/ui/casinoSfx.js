/**
 * v19.16：小瑪莉音效（Web Audio 合成，不用音檔）。
 * 靜音設定只存在這台瀏覽器。
 */
let ctx = null;
const KEY = 'csMute';
export function csMuted() {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}
export function csSetMuted(v) {
  try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* 無痕模式 */ }
}
function ac() {
  if (csMuted()) return null;
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  } catch { return null; }
}
/** 單音：頻率、長度（秒）、波形、音量、延遲 */
function tone(f, d = 0.06, type = 'square', vol = 0.05, at = 0, slide = 0) {
  const c = ac();
  if (!c) return;
  const t = c.currentTime + at;
  const o = c.createOscillator();
  const gn = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, f + slide), t + d);
  gn.gain.setValueAtTime(vol, t);
  gn.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(gn).connect(c.destination);
  o.start(t);
  o.stop(t + d + 0.02);
}
export const sfx = {
  tick: (slow) => tone(slow ? 660 : 880, 0.035, 'square', slow ? 0.06 : 0.035),
  stop: () => { tone(330, 0.12, 'triangle', 0.12); },
  bet: () => tone(1320, 0.05, 'triangle', 0.06),
  chime: () => { tone(1568, 0.12, 'triangle', 0.08); tone(2093, 0.18, 'triangle', 0.06, 0.06); },
  win: (big) => {
    const notes = big ? [523, 659, 784, 1047, 784, 1047, 1319, 1568] : [659, 784, 1047, 1319];
    notes.forEach((f, i) => tone(f, 0.16, 'square', 0.06, i * (big ? 0.11 : 0.09)));
    if (big) for (let i = 0; i < 10; i += 1) tone(2400 + (i % 3) * 300, 0.05, 'triangle', 0.03, 0.9 + i * 0.07);
  },
  lose: () => { tone(220, 0.25, 'sawtooth', 0.05, 0, -90); tone(160, 0.35, 'sawtooth', 0.05, 0.22, -60); },
  zombie: () => { tone(110, 0.6, 'sawtooth', 0.08, 0, -50); tone(90, 0.6, 'square', 0.05, 0.1, -40); },
  dice: () => tone(500 + Math.random() * 500, 0.03, 'triangle', 0.05),
};
