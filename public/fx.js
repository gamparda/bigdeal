// 효과음(WebAudio로 즉석 합성, 음원 파일 없음)과 화면 가운데 이벤트 배너.

let ctx = null;
let muted = false;
try { muted = localStorage.getItem('bd.mute') === '1'; } catch { /* 무시 */ }

function ac() {
  if (muted) return null;
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  } catch { return null; }
}
// 브라우저는 사용자가 한 번 클릭해야 소리를 허용한다
addEventListener('pointerdown', () => { if (!muted) ac(); }, { once: true });

function tone(a, { freq, type = 'sine', at = 0, dur = 0.3, vol = 0.2, to = null, attack = 0.005 }) {
  const t = a.currentTime + at;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t); o.stop(t + dur + 0.05);
}

function noise(a, { at = 0, dur = 0.08, vol = 0.3, freq = 1800, q = 1.2 }) {
  const t = a.currentTime + at;
  const len = Math.ceil(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const src = a.createBufferSource(); src.buffer = buf;
  const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = a.createGain(); g.gain.value = vol;
  src.connect(f).connect(g).connect(a.destination);
  src.start(t);
}

export const sound = {
  get muted() { return muted; },
  toggle() {
    muted = !muted;
    try { localStorage.setItem('bd.mute', muted ? '1' : '0'); } catch { /* 무시 */ }
    if (!muted) this.click();
    return muted;
  },
  click() { const a = ac(); if (a) tone(a, { freq: 2200, type: 'triangle', dur: 0.04, vol: 0.05 }); },
  place() { // 나무 위에 타일 놓는 소리
    const a = ac(); if (!a) return;
    noise(a, { dur: 0.07, vol: 0.5, freq: 1600, q: 1.5 });
    tone(a, { freq: 190, to: 120, dur: 0.12, vol: 0.25 });
  },
  coin() {
    const a = ac(); if (!a) return;
    tone(a, { freq: 1318, type: 'triangle', dur: 0.18, vol: 0.12 });
    tone(a, { freq: 1976, type: 'triangle', at: 0.07, dur: 0.35, vol: 0.12 });
  },
  found() {
    const a = ac(); if (!a) return;
    [523, 659, 784, 1046].forEach((f, i) => tone(a, { freq: f, type: 'triangle', at: i * 0.07, dur: 0.5, vol: 0.09 }));
  },
  merge() {
    const a = ac(); if (!a) return;
    noise(a, { dur: 0.6, vol: 0.18, freq: 500, q: 0.6 });
    [220, 277, 330].forEach((f) => tone(a, { freq: f, to: f * 2, type: 'sawtooth', dur: 0.7, vol: 0.035, attack: 0.15 }));
    [440, 554, 659, 880].forEach((f, i) => tone(a, { freq: f, type: 'triangle', at: 0.55 + i * 0.05, dur: 0.8, vol: 0.07 }));
  },
  turn() {
    const a = ac(); if (!a) return;
    tone(a, { freq: 880, dur: 0.5, vol: 0.1 });
    tone(a, { freq: 1320, at: 0.12, dur: 0.7, vol: 0.08 });
  },
  end() {
    const a = ac(); if (!a) return;
    [523, 659, 784, 1046, 784, 1046].forEach((f, i) => tone(a, { freq: f, type: 'triangle', at: i * 0.12, dur: 0.6, vol: 0.1 }));
  },
  error() { const a = ac(); if (a) tone(a, { freq: 220, to: 160, type: 'square', dur: 0.15, vol: 0.04 }); },
};

// ---------- 배너 ----------
const queue = [];
let showing = false;
let el = null;

/** 화면 가운데에 잠깐 큰 글씨로 알림 */
export function banner(title, sub = '', color = '#f5c84c') {
  queue.push({ title, sub, color });
  if (queue.length > 3) queue.splice(0, queue.length - 3);
  if (!showing) next();
}

function next() {
  const item = queue.shift();
  if (!item) { showing = false; return; }
  showing = true;
  if (!el) {
    el = document.createElement('div');
    el.id = 'banner';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.replaceChildren();
  const t = document.createElement('div'); t.className = 'b-title'; t.textContent = item.title;
  const s = document.createElement('div'); s.className = 'b-sub'; s.textContent = item.sub;
  el.append(t, s);
  el.style.setProperty('--bc', item.color);
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  setTimeout(next, 1900);
}

// ---------- 배경 음악(우주 분위기 앰비언트, 즉석 합성) ----------
let musicOn = true;
try { musicOn = localStorage.getItem('bd.music') !== '0'; } catch { /* 무시 */ }
let musicTimer = null, musicBus = null, chordIdx = 0;
const CHORDS = [
  [220.0, 261.63, 329.63, 493.88], // Am9 느낌
  [174.61, 220.0, 261.63, 329.63], // Fmaj7
  [196.0, 246.94, 293.66, 369.99], // Gmaj7(#11 느낌)
  [164.81, 196.0, 246.94, 293.66], // Em7
];

function musicCtx() {
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  } catch { return null; }
}

function playChord() {
  const a = musicCtx();
  if (!a || !musicBus) return;
  const t = a.currentTime;
  const notes = CHORDS[chordIdx++ % CHORDS.length];
  for (const f of notes) {
    for (const det of [-6, 6]) {
      const o = a.createOscillator(), g = a.createGain();
      o.type = 'triangle';
      o.frequency.value = f / 2;
      o.detune.value = det;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 2.5);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 9.5);
      o.connect(g).connect(musicBus);
      o.start(t); o.stop(t + 10);
    }
  }
  // 가끔 반짝이는 종소리
  if (Math.random() < 0.7) {
    const f = notes[Math.floor(Math.random() * notes.length)] * 4;
    const at = t + 1 + Math.random() * 4;
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.06, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 2.5);
    o.connect(g).connect(musicBus);
    o.start(at); o.stop(at + 2.6);
  }
}

export const music = {
  get on() { return musicOn; },
  start() {
    if (!musicOn || musicTimer) return;
    const a = musicCtx();
    if (!a) return;
    const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
    musicBus = a.createGain(); musicBus.gain.value = 0.0001;
    musicBus.connect(lp).connect(a.destination);
    musicBus.gain.exponentialRampToValueAtTime(0.05, a.currentTime + 3);
    playChord();
    musicTimer = setInterval(playChord, 7000);
  },
  stop() {
    clearInterval(musicTimer); musicTimer = null;
    if (musicBus && ctx) {
      const bus = musicBus; musicBus = null;
      bus.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.4);
      setTimeout(() => bus.disconnect(), 2000);
    }
  },
  toggle() {
    musicOn = !musicOn;
    try { localStorage.setItem('bd.music', musicOn ? '1' : '0'); } catch { /* 무시 */ }
    if (musicOn) this.start(); else this.stop();
    return musicOn;
  },
};
// 브라우저는 사용자가 한 번 클릭해야 소리를 허용한다
addEventListener('pointerdown', () => music.start(), { once: true });
