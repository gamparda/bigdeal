import {
  GAME_NAME, COMPANIES, COLS, ROWS, TILE_COUNT, MODES, TYCOON_SECOND, tileLabel, sharePrice, priceRow,
} from '/shared/constants.js';
import { sound, banner, music } from '/fx.js';
import { createChat, floatEmoji } from '/chat.js';
import { tutorial, STEPS } from '/tutorial.js';
import { icon } from '/icons.js';

/* global io */
const socket = io();
const $app = document.getElementById('app');

// ---------- 저장소(실패해도 동작) ----------
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* 무시 */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* 무시 */ } },
};
function makeToken() {
  const a = new Uint8Array(18);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
let token = store.get('bd.token');
if (!token) { token = makeToken(); store.set('bd.token', token); }

// ---------- 상태 ----------
let S = null;                       // 서버가 보낸 { lobby, isHost, game }
const ui = { selected: null, buys: {}, sell: 0, trade: 0, declareEnd: false, key: '', modal: null, menu: false, drawerTab: 'chat', mtab: 'board' };
const isMobile = () => innerWidth < 900;
// 폰↔PC 너비를 넘나들면 화면 구성이 바뀌므로 다시 그린다
let wasMobile = isMobile();
addEventListener('resize', () => { if (isMobile() !== wasMobile) { wasMobile = isMobile(); render(); } });
const urlRoom = new URLSearchParams(location.search).get('room');

// ---------- 3D 설정 ----------
function webglOK() {
  try { const c = document.createElement('canvas'); return !!c.getContext('webgl2'); } catch { return false; }
}
const HAS_WEBGL = webglOK();
const prefs = {
  view: HAS_WEBGL ? (store.get('bd.view') || (innerWidth >= 900 ? '3d' : '2d')) : '2d',
  quality: store.get('bd.quality') || 'auto',
  drawer: store.get('bd.drawer') === '1',
};
let scene3d = null, stageEl = null, sceneLoading = null;
const QUALITY_NAMES = { auto: '자동', high: '높음', medium: '중간', low: '낮음' };

function ensureScene() {
  if (scene3d || sceneLoading) return;
  stageEl = document.createElement('div');
  stageEl.className = 'stage';
  sceneLoading = import('/scene3d.js').then((m) => {
    scene3d = m.createScene(stageEl, {
      onCellClick,
      onCellHover: showTip,
      onEvent: (type) => { if (type === 'land') sound.place(); },
      quality: prefs.quality === 'auto' ? 'medium' : prefs.quality,
    });
    scene3d.intro(prefs.quality === 'auto');
    layoutOffset();
    render();
  }).catch((err) => {
    console.error(err);
    toast('3D 화면을 불러오지 못해 2D로 전환합니다.');
    prefs.view = '2d';
    sceneLoading = null;
    render();
  });
}
let homeScene = null, homeEl = null, homeLoading = null;
function ensureHomeScene() {
  if (homeScene || homeLoading || !HAS_WEBGL || isMobile() || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  homeEl = document.createElement('div');
  homeEl.className = 'home-stage';
  homeLoading = import('/scene3d.js').then((m) => {
    if (S?.game) { homeLoading = null; return; }
    homeScene = m.createScene(homeEl, { quality: 'medium' });
    homeScene.sync(demoState(), { selected: null });
    homeScene.showcase();
    render();
  }).catch(() => { homeLoading = null; });
}
function dropHomeScene() {
  homeScene?.dispose();
  homeScene = null; homeEl = null; homeLoading = null;
}
/** 홈 배경용 가짜 판: 회사 몇 개가 자란 도시 */
function demoState() {
  const board = Array(TILE_COUNT).fill(null);
  const T = (lbl) => { const m = /^(\d+)([A-I])$/.exec(lbl); return 'ABCDEFGHI'.indexOf(m[2]) * COLS + Number(m[1]) - 1; };
  const put = (c, list) => list.split(' ').forEach((l) => { board[T(l)] = c; });
  put(0, '1A 2A 3A 4A 1B 2B 3B 2C');
  put(2, '2E 3E 4E 3F 4F 5F 3G 4G 5D 4D');
  put(5, '8B 9B 10B 11B 8C 9C 10C 11C 9D 10D 11D 10E 11E');
  put(4, '7G 8G 9G 8H 7H 9H');
  put(6, '1H 2H 1I 2I 3I');
  put(3, '11G 12G 12H');
  put(-1, '6C 11I 6A 5I 7E');
  const hq = { 0: T('2B'), 2: T('4F'), 5: T('10C'), 4: T('8H'), 6: T('2I'), 3: T('12G') };
  const chains = COMPANIES.map((_, c) => ({ active: hq[c] != null, hq: hq[c] ?? null, bank: hq[c] != null ? 10 + ((c * 7) % 12) : 25 }));
  return { board, chains, hand: [], you: -1, phase: 'over', actor: null, lastTile: null };
}

function dropScene() {
  scene3d?.dispose();
  scene3d = null; stageEl = null; sceneLoading = null;
}
function layoutOffset() {
  if (!scene3d) return;
  // 오른쪽 플레이어 알약(·서랍)과 아래 받침대를 피해 보드가 빈 곳 가운데 오도록
  if (innerWidth < 900) { scene3d.setViewOffset(0, 0); return; }
  const right = prefs.drawer ? 600 : 250;
  const left = tutOn() && innerWidth >= 1200 ? 360 : 0; // 왼쪽 튜토리얼 카드
  scene3d.setViewOffset(Math.round((right - left) / 2), Math.round(innerHeight * 0.06));
}
addEventListener('resize', layoutOffset);

const tutOn = () => !!S?.lobby?.tutorial && !tutorial.hidden;

function onCellClick(t) {
  const g = S?.game;
  if (!g || g.phase !== 'place' || g.actor !== g.you) return;
  const x = g.hand.find((y) => y.tile === t);
  if (!x) return;
  const req = tutRequire(g);
  if (req != null && req !== t) { toast(`튜토리얼: ${tileLabel(req)} 타일을 놓아 주세요.`, 'info'); return; }
  if (!x.legal) { toast(x.type === 'dead' ? '안정된 회사끼리는 합병할 수 없어 놓을 수 없는 타일이에요.' : '회사가 이미 7개라 지금은 놓을 수 없어요.'); return; }
  if (ui.selected === t) placeSelected();
  else { ui.selected = t; render(); }
}

// ---------- DOM 도우미 ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const money = (n) => (n == null ? '비공개' : '$' + n.toLocaleString());
const swatch = (c) => h('span', { class: 'sw', style: `background:${COMPANIES[c].color}` });
const coName = (c) => h('span', { class: 'chip' }, swatch(c), COMPANIES[c].name);

let toastTimer;
function toast(msg, kind = 'error') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'show ' + (kind === 'info' ? 'info' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, 2600);
}

// ---------- 채팅 ----------
const chat = createChat({
  onSend: async (text) => !!(await emit('chat', { text }))?.ok,
  onReact: (emoji) => emit('react', { emoji }),
});

// ---------- 차례 제한 시간 ----------
let clockOffset = 0; // 내 시계 - 서버 시계
let tickWarned = false;
setInterval(() => {
  for (const el of document.querySelectorAll('[data-deadline]')) {
    const left = Math.max(0, Number(el.dataset.deadline) - Date.now());
    const total = Number(el.dataset.total) || 1;
    const sec = Math.ceil(left / 1000);
    el.querySelector('.tt-sec').textContent = `${sec}초`;
    el.querySelector('.tt-bar i').style.width = `${Math.min(100, (left / total) * 100)}%`;
    el.classList.toggle('urgent', sec <= 10);
    if (el.dataset.mine === '1' && sec <= 5 && sec > 0 && !tickWarned) { tickWarned = true; sound.turn(); }
  }
}, 250);

// ---------- 돈이 오가는 표시 ----------
let floatsQueued = [];
function queueMoneyFloats(prev, g) {
  if (!prev || !g || prev.players.length !== g.players.length) return;
  g.players.forEach((p, i) => {
    const a = prev.players[i].cash, b = p.cash;
    if (a == null || b == null || a === b) return;
    floatsQueued.push({ i, diff: b - a });
  });
}
function flushMoneyFloats() {
  for (const { i, diff } of floatsQueued) {
    for (const el of document.querySelectorAll(`[data-pcash="${i}"]`)) {
      if (!el.offsetParent) continue;
      const r = el.getBoundingClientRect();
      const f = document.createElement('div');
      f.className = 'float-money ' + (diff > 0 ? 'up' : 'down');
      f.textContent = `${diff > 0 ? '+' : '−'}$${Math.abs(diff).toLocaleString()}`;
      f.style.left = `${r.right}px`;
      f.style.top = `${r.top}px`;
      document.body.append(f);
      setTimeout(() => f.remove(), 1700);
    }
  }
  floatsQueued = [];
}

// ---------- 이벤트 배너·효과음 ----------
function detectEvents(prev, g) {
  if (!g) return;
  if (!prev) {
    // 방금 시작한 게임일 때만(새로고침으로 다시 들어온 경우 제외)
    if (g.version === 0) {
      banner('게임 시작', g.players.map((p) => p.name).join(' → '));
      if (g.actor === g.you) { banner('당신 차례', '타일을 하나 놓으세요'); }
      sound.turn();
    }
    return;
  }
  const lastN = prev.log.length ? prev.log[prev.log.length - 1].n : 0;
  for (const l of g.log.filter((x) => x.n > lastN)) {
    if (l.kind !== 'big') continue;
    const i = l.text.indexOf(': ');
    const who = i >= 0 ? l.text.slice(0, i) : '';
    const rest = i >= 0 ? l.text.slice(i + 2) : l.text;
    const co = COMPANIES.find((c) => rest.includes(c.name));
    if (rest.startsWith('합병!')) {
      banner('합병!', rest.replace('합병! ', '').replace(/\.$/, ''), co?.color);
      sound.merge();
    } else if (/ 설립 \(/.test(rest) && co) {
      const n = rest.match(/\((\d+)타일\)/)?.[1];
      banner(`${co.name} 설립`, `${who}님 · ${n}타일로 시작`, co.color);
      sound.found();
    } else if (l.text.startsWith('게임 종료')) {
      banner('게임 종료', l.text.replace('게임 종료! ', ''));
      sound.end();
    } else if (rest.includes('종료를 선언')) {
      banner('종료 선언', `${who}님이 게임을 끝냅니다`);
    }
  }
  if (g.phase !== 'over' && g.actor === g.you) {
    if (prev.actor !== g.you && (g.phase === 'place' || g.phase === 'buy')) {
      banner('당신 차례', g.phase === 'place' ? '타일을 하나 놓으세요' : '놓을 수 있는 타일이 없어요 · 주식을 사세요');
      sound.turn();
    } else if (g.phase === 'dispose' && (prev.phase !== 'dispose' || prev.actor !== g.you || prev.pending?.current !== g.pending.current)) {
      const d = g.pending.current;
      banner('주식 처리', `인수된 ${COMPANIES[d].name} 주식을 정리하세요`, COMPANIES[d].color);
      sound.turn();
    }
  }
  if (g.lastBuy && g.lastBuy.seq !== prev.lastBuy?.seq && g.lastBuy.pi !== g.you) announce(g.lastBuy.text);
  const me = g.you >= 0 ? g.players[g.you] : null;
  const pm = prev.you >= 0 ? prev.players[prev.you] : null;
  if (me && pm && me.cash > pm.cash) sound.coin();
  if (!(prefs.view === '3d' && scene3d)) {
    const cnt = (b) => b.filter((v) => v !== null).length;
    if (cnt(g.board) > cnt(prev.board)) sound.place();
  }
}

// 비공개 모드에서 남이 산 주식을 잠깐만 보여 주는 알림(실제 보드게임에서 말로 알리는 것처럼)
const announceEl = document.createElement('div');
announceEl.id = 'announce';
announceEl.setAttribute('role', 'status');
document.body.append(announceEl);
let announceTimer;
function announce(text) {
  announceEl.replaceChildren(icon('chart', 15), h('span', {}, text), h('small', {}, '기억해 두세요'));
  announceEl.classList.remove('show');
  void announceEl.offsetWidth;
  announceEl.classList.add('show');
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => announceEl.classList.remove('show'), 3800);
}

// ---------- 3D 보드 말풍선 ----------
const tipEl = document.createElement('div');
tipEl.id = 'tip';
document.body.append(tipEl);
function showTip(t, x, y) {
  const g = S?.game;
  if (t == null || !g) { tipEl.classList.remove('show'); return; }
  const v = g.board[t];
  let line1 = tileLabel(t), line2;
  if (v === null) {
    const mine = g.hand.find((z) => z.tile === t);
    line2 = mine ? `내 타일 · ${describe(g, mine)}` : '빈 칸';
  } else if (v === -1) {
    line2 = '독립 건물 · 회사 없음';
  } else {
    const ch = g.chains[v];
    line1 = `${tileLabel(t)} · ${COMPANIES[v].name}`;
    line2 = `${ch.size}타일 · 주가 $${ch.price}${ch.safe ? ' · 안정' : ''}`;
  }
  tipEl.replaceChildren(h('b', {}, line1), h('span', {}, line2));
  tipEl.style.transform = `translate(${Math.min(x + 16, innerWidth - 220)}px, ${y + 18}px)`;
  tipEl.classList.add('show');
}

// ---------- 단축키 ----------
addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
  const g = S?.game;
  if (e.key === 'Escape') {
    if (ui.modal || ui.menu) { ui.modal = null; ui.menu = false; render(); return; }
    if (ui.selected != null) { ui.selected = null; render(); }
    return;
  }
  if (!g) return;
  if (e.key === 'p' || e.key === 'P' || e.key === 'ㅔ') { ui.modal = ui.modal ? null : 'prices'; render(); return; }
  if (e.key === 'm' || e.key === 'M' || e.key === 'ㅡ') { sound.toggle(); render(); return; }
  if ((e.key === 'r' || e.key === 'R' || e.key === 'ㄱ') && scene3d) { scene3d.resetView(); return; }
  if (e.key === 'c' || e.key === 'C' || e.key === 'ㅊ') { toggleDrawer(); return; }
  if (g.phase === 'place' && g.actor === g.you) {
    const n = Number(e.key);
    if (n >= 1 && n <= g.hand.length) {
      const x = g.hand[n - 1];
      if (!x.legal || (tutRequire(g) != null && tutRequire(g) !== x.tile)) { sound.error(); return; }
      if (ui.selected === x.tile) placeSelected(); else { ui.selected = x.tile; sound.click(); render(); }
      e.preventDefault();
    } else if (e.key === 'Enter' && ui.selected != null) {
      placeSelected();
      e.preventDefault();
    }
  }
});

function emit(ev, data) {
  return new Promise((resolve) => {
    socket.timeout(8000).emit(ev, data, (err, res) => {
      if (err) { toast('서버 응답이 없습니다.'); return resolve(null); }
      if (res?.error) { toast(res.error); sound.error(); }
      resolve(res);
    });
  });
}
const act = (a) => emit('action', a);

// ---------- 소켓 ----------
socket.on('connect', () => {
  const code = store.get('bd.room');
  if (code) emit('join', { code, token, name: store.get('bd.name') || '' }).then((r) => {
    if (!r?.ok) { store.del('bd.room'); render(); }
  });
});
socket.on('disconnect', () => toast('서버와 연결이 끊겼습니다. 다시 연결하는 중…', 'info'));
socket.on('kicked', (msg) => {
  toast(msg);
  store.del('bd.room');
  S = null;
  render();
});
socket.on('chatHistory', (list) => chat.setHistory(list));
socket.on('chat', (msg) => { chat.add(msg); if (msg.name !== myName()) sound.click(); });
socket.on('react', ({ name, emoji }) => {
  floatEmoji(name, emoji);
  chat.add({ name, text: emoji });
});
const myName = () => (S?.game && S.game.you >= 0 ? S.game.players[S.game.you].name : store.get('bd.name'));

socket.on('state', (s) => {
  const prevGame = S?.game;
  if (s.lobby.tutorial && !S?.lobby?.tutorial) tutorial.reset();
  S = s;
  detectEvents(prevGame, s.game);
  queueMoneyFloats(prevGame, s.game);
  if (s.game?.clock) clockOffset = Date.now() - s.game.clock.now;
  if (s.lobby.tutorial && s.game) tutorial.advance(s.game);
  store.set('bd.room', s.lobby.code);
  const g = s.game;
  // 차례/단계가 바뀌면 입력 초기화
  const key = g ? `${g.phase}|${g.actor}|${g.turn}|${g.pending?.current ?? ''}` : 'lobby';
  if (key !== ui.key) {
    ui.key = key; ui.selected = null; ui.buys = {}; ui.sell = 0; ui.trade = 0; ui.declareEnd = false; tickWarned = false;
    if (g && g.actor === g.you && g.phase !== 'over' && isMobile()) ui.mtab = 'board';
  }
  render();
});

// ---------- 화면 ----------
function render() {
  const in3d = !!S?.game && prefs.view === '3d';
  if (!in3d && scene3d) dropScene();
  if (S?.game) dropHomeScene(); else ensureHomeScene();
  document.body.classList.toggle('home-3d', !S?.game && !!homeScene);
  document.body.classList.toggle('mode3d', in3d);
  document.body.classList.toggle('in-game', !!S?.game);
  // 채팅 입력 중이면 다시 그린 뒤에도 포커스와 커서를 유지
  const typing = document.activeElement === chat.input;
  const sel = typing ? [chat.input.selectionStart, chat.input.selectionEnd] : null;
  $app.replaceChildren(...(S?.game ? [GameScreen()] : [homeEl, h('div', { class: 'home-shade' }), !S ? Home() : Lobby()].filter(Boolean)));
  if (typing && chat.input.isConnected) { chat.input.focus(); chat.input.setSelectionRange(...sel); }
  if (in3d && scene3d) scene3d.sync(S.game, ui);
  flushMoneyFloats();
}

function Home() {
  const name = h('input', { type: 'text', maxlength: 12, placeholder: '닉네임', value: store.get('bd.name') || '' });
  const code = h('input', { type: 'text', maxlength: 4, placeholder: '방 코드 (예: K7QZ)', value: urlRoom || '', style: 'text-transform:uppercase' });
  const saveName = () => { const n = name.value.trim(); store.set('bd.name', n); return n; };
  const create = async () => {
    const n = saveName();
    if (!n) return toast('닉네임을 입력하세요.');
    await emit('create', { name: n, token });
  };
  const join = async () => {
    const n = saveName();
    if (!n) return toast('닉네임을 입력하세요.');
    if (!code.value.trim()) return toast('방 코드를 입력하세요.');
    await emit('join', { name: n, code: code.value.trim(), token });
  };
  code.addEventListener('keydown', (e) => e.key === 'Enter' && join());
  return h('div', { class: 'center' },
    h('div', { class: 'logo' }, '빅', h('span', {}, '딜')),
    h('p', { class: 'tagline' }, '건물을 세우고, 회사를 키우고, 인수합병으로 돈을 버는 온라인 보드게임'),
    h('div', { class: 'card stack' },
      h('h3', {}, '내 이름'), name),
    h('div', { class: 'card stack' },
      h('h3', {}, '방 참가'),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, code), h('button', { onclick: join }, '참가')),
      h('div', { class: 'muted', style: 'text-align:center;font-size:13px' }, '또는'),
      h('button', { class: 'primary', style: 'width:100%', onclick: create }, '새 방 만들기')),
    h('div', { class: 'card stack tut-card' },
      h('h3', {}, '처음이라면'),
      h('p', { class: 'muted', style: 'margin:0;font-size:14px' }, 'AI 두 명과 함께 한 판을 두면서 규칙을 단계별로 배워요. 5분이면 충분해요.'),
      h('button', { style: 'width:100%', onclick: async () => { const n = saveName() || '나'; await emit('tutorial', { name: n, token }); } }, '튜토리얼로 배우기')),
  );
}

function Lobby() {
  const { lobby, isHost } = S;
  const st = lobby.settings;
  const n = lobby.members.length;
  const link = `${location.origin}/?room=${lobby.code}`;
  const modeBtn = (m) => h('button', {
    class: st.mode === m ? 'on' : '', disabled: !isHost,
    onclick: () => emit('settings', { mode: m }),
  }, MODES[m].name, h('span', { class: 'muted', style: 'font-size:12px;margin-left:6px' }, MODES[m].desc));
  const infoBtn = (v, label) => h('button', {
    class: st.openInfo === v ? 'on' : '', disabled: !isHost,
    onclick: () => emit('settings', { openInfo: v }),
  }, label);
  return h('div', { class: 'center' },
    h('div', { class: 'logo', style: 'font-size:32px' }, '빅', h('span', {}, '딜')),
    h('div', { class: 'card', style: 'margin-top:20px;text-align:center' },
      h('h3', {}, '방 코드'),
      h('div', { class: 'code-big' }, lobby.code),
      h('div', { class: 'row', style: 'justify-content:center;margin-top:10px' },
        h('button', {
          class: 'small', onclick: async () => {
            try { await navigator.clipboard.writeText(link); toast('초대 링크를 복사했습니다.', 'info'); } catch { toast(link, 'info'); }
          },
        }, '초대 링크 복사'))),
    h('div', { class: 'card' },
      h('h3', {}, `참가자 ${n}/6`),
      h('ul', { class: 'members' }, lobby.members.map((m, i) => h('li', {},
        m.ai ? h('span', { class: 'avatar ai sm', style: '--ac:#94a3b8' }, icon('bot', 13)) : h('span', { class: 'dot' + (m.online ? '' : ' off') }),
        h('span', { class: 'grow' }, m.name),
        m.host && h('span', { class: 'badge gold' }, '방장'),
        m.ai && (isHost
          ? h('button', { class: 'small level', title: '눌러서 난이도 바꾸기', onclick: () => emit('aiLevel', { index: i, level: nextLevel(m.level) }) }, LEVEL_NAMES[m.level] || '보통')
          : h('span', { class: 'badge' }, LEVEL_NAMES[m.level] || 'AI')),
        isHost && !m.host && h('button', { class: 'small ghost', onclick: () => emit('kick', { index: i }) }, m.ai ? '빼기' : '내보내기'),
      ))),
      isHost && n < 6 && h('div', { class: 'row add-ai' }, icon('bot', 15), h('span', { class: 'muted small' }, 'AI 추가'),
        Object.entries(LEVEL_NAMES).map(([lv, name]) => h('button', { class: 'small', onclick: () => emit('addAI', { level: lv }) }, name)))),
    h('div', { class: 'card stack' },
      h('h3', {}, '게임 설정' + (isHost ? '' : ' (방장이 정합니다)')),
      h('div', { class: 'seg' }, modeBtn('tycoon'), modeBtn('classic')),
      h('div', { class: 'seg' }, infoBtn(true, '보유 현황 공개'), infoBtn(false, '비공개(기억력 게임)')),
      h('div', { class: 'row' }, h('span', { class: 'muted', style: 'font-size:13px' }, '차례 제한 시간'),
        h('div', { class: 'seg' }, [0, 30, 60, 90, 120].map((t) => h('button', {
          class: st.turnTime === t ? 'on' : '', disabled: !isHost, onclick: () => emit('settings', { turnTime: t }),
        }, t ? `${t}초` : '없음')))),
      st.turnTime > 0 && h('div', { class: 'muted', style: 'font-size:12px' }, '시간이 지나면 AI가 대신 두고, 두 번 연속이면 자리 비움으로 자동 진행돼요. 연결이 끊긴 사람도 15초 뒤 자동 진행돼요.'),
      h('details', { class: 'house', open: isHouseCustom(st.rules) },
        h('summary', {}, '하우스 룰', isHouseCustom(st.rules) && h('span', { class: 'badge gold' }, '변경됨')),
        ruleRow('안정이 되는 크기', 'safe', [9, 11, 13], (v) => `${v}타일`, st, isHost),
        ruleRow('종료 선언 크기', 'end', [31, 41, 51], (v) => `${v}타일`, st, isHost),
        ruleRow('시작 자금', 'startCash', [4000, 6000, 8000, 10000], (v) => `$${v / 1000}k`, st, isHost),
        ruleRow('한 번에 살 수 있는 주식', 'maxBuy', [2, 3, 4], (v) => `${v}장`, st, isHost),
        isHost && isHouseCustom(st.rules) && h('button', { class: 'small ghost', onclick: () => emit('settings', { rules: { ...DEFAULT_RULES } }) }, '기본값으로')),
      n === 2 && h('div', { class: 'muted', style: 'font-size:13px' }, '2인 게임은 클래식 모드로 진행되고, 합병 때 은행이 가상 주주로 참여합니다.')),
    h('div', { class: 'card' },
      h('h3', {}, '규칙 요약'),
      h('ul', { class: 'rules-mini' },
        h('li', {}, '차례마다: 타일 1개 놓기 → 주식 최대 3장 사기 → 타일 1개 뽑기'),
        h('li', {}, '건물 2개 이상이 이어지면 회사 설립(설립 보너스 주식 1장)'),
        h('li', {}, '회사끼리 이어지면 큰 회사가 작은 회사를 인수, 작은 회사 대주주에게 보너스'),
        h('li', {}, `${st.rules.safe}타일 이상 회사는 안정(인수 불가), ${st.rules.end}타일 이상이거나 모두 안정이면 종료 선언 가능`),
        h('li', {}, '마지막에 현금이 가장 많은 사람이 승리'))),
    h('div', { class: 'row', style: 'margin-top:16px' },
      h('button', { class: 'ghost', onclick: leave }, '나가기'),
      h('span', { class: 'grow' }),
      isHost
        ? h('button', { class: 'primary', disabled: n < 2, onclick: () => emit('start', {}) }, n < 2 ? 'AI를 추가하거나 친구를 기다려요' : '게임 시작')
        : h('span', { class: 'muted' }, '방장이 시작하기를 기다리는 중…')),
  );
}

const LEVEL_NAMES = { easy: '쉬움', normal: '보통', hard: '어려움' };
const nextLevel = (lv) => ({ easy: 'normal', normal: 'hard', hard: 'easy' })[lv] || 'normal';
const DEFAULT_RULES = { safe: 11, end: 41, startCash: 6000, maxBuy: 3 };
const isHouseCustom = (r) => !!r && Object.keys(DEFAULT_RULES).some((k) => r[k] !== DEFAULT_RULES[k]);
function ruleRow(label, key, choices, fmt, st, isHost) {
  return h('div', { class: 'rule-row' }, h('span', { class: 'grow muted' }, label),
    h('div', { class: 'seg' }, choices.map((v) => h('button', {
      class: st.rules[key] === v ? 'on' : '', disabled: !isHost, onclick: () => emit('settings', { rules: { [key]: v } }),
    }, fmt(v)))));
}

async function leave() {
  await emit('leave', {});
  store.del('bd.room');
  S = null;
  history.replaceState(null, '', '/');
  render();
}

// ---------- 게임 화면(3D·2D 공통 틀) ----------
// 위: 주식 시세판 / 가운데 위: 차례 표시 / 아래 가운데: 타일 받침대 + 필요할 때만 올라오는 행동 시트
// 오른쪽: 플레이어 알약, 채팅·기록 서랍 / 설정은 ⚙ 메뉴 하나로
function GameScreen() {
  const g = S.game;
  const in3d = prefs.view === '3d';
  if (in3d) ensureScene();
  if (prefs.drawer && ui.drawerTab === 'chat') chat.clearUnread();
  const sheet = Sheet(g);
  if (!sheet) entered.sheet = null;
  const mobile = isMobile();
  return h('div', { class: 'gs' + (in3d ? ' gs3d' : ' gs2d') + (prefs.drawer ? ' drawer-open' : '') + (sheet ? ' sheet-open' : '') + (tutOn() ? ' tut-on' : ''), 'data-mtab': ui.mtab },
    in3d ? stageEl : h('div', { class: 'board-wrap' }, Board(g)),
    in3d && !scene3d && h('div', { class: 'loading3d' }, h('div', { class: 'spinner' }), '테이블을 준비하는 중…'),
    in3d && h('div', { class: 'vignette' }),
    Ticker(g),
    TurnBar(g),
    PlayerPills(g),
    Drawer(g),
    mobile && MarketList(g),
    h('div', { class: 'bottom' }, sheet, g.you >= 0 && g.phase !== 'over' && Rack(g)),
    mobile && MobileTabs(g),
    ui.menu ? SettingsMenu(g) : ((entered.menu = null), null),
    Tutorial(g),
    PriceModal(g));
}

// 다시 그릴 때마다 등장 애니메이션이 반복되지 않도록, 내용(key)이 바뀐 순간에만 'enter' 클래스를 붙인다
const entered = {};
function enter(slot, key) {
  const fresh = entered[slot] !== key;
  entered[slot] = key;
  return fresh ? ' enter' : '';
}

const iconBtn = (name, label, onclick, extra = {}) =>
  h('button', { class: 'ibtn' + (extra.on ? ' on' : '') + (extra.cls ? ' ' + extra.cls : ''), title: label, 'aria-label': label, onclick }, icon(name), extra.badge);

// ---------- 주식 시세판 ----------
const lastPrice = {};
const priceFlash = {};
function Ticker(g) {
  const now = Date.now();
  g.chains.forEach((ch, c) => {
    const p = ch.active ? ch.price : 0;
    if (lastPrice[c] != null && p && lastPrice[c] && p !== lastPrice[c]) priceFlash[c] = { t: now, up: p > lastPrice[c] };
    lastPrice[c] = p;
  });
  const mine = g.you >= 0 ? g.players[g.you].shares : null;
  const unread = chat.unread;
  return h('header', { class: 'ticker glass' },
    h('div', { class: 'brand' }, GAME_NAME.slice(0, 1), h('span', {}, GAME_NAME.slice(1))),
    h('div', { class: 'tk-list', role: 'list', 'aria-label': '회사 시세' }, COMPANIES.map((co, c) => {
      const ch = g.chains[c];
      const fl = priceFlash[c] && now - priceFlash[c].t < 2500 ? priceFlash[c] : null;
      return h('button', {
        class: 'tk' + (ch.active ? '' : ' off') + (fl ? (fl.up ? ' up' : ' down') : ''), role: 'listitem', style: `--c:${co.color}`,
        title: `${co.name} · ${ch.active ? `${ch.size}타일 · 주가 $${ch.price}` : '미설립'} · 은행 ${ch.bank}장`,
        onclick: () => { ui.modal = 'prices'; render(); },
      },
      h('span', { class: 'tk-name' }, co.name, ch.safe && icon('lock', 11, 'tk-lock')),
      h('span', { class: 'tk-price mono' }, ch.active ? `$${ch.price}` : '—', fl && h('i', { class: 'tk-arrow' }, fl.up ? '▲' : '▼')),
      h('span', { class: 'tk-meta' }, ch.active ? `${ch.size}타일` : '미설립', mine && mine[c] ? h('b', {}, ` · 내 ${mine[c]}`) : ''));
    })),
    h('div', { class: 'tk-tools' },
      h('span', { class: 'pool', title: '남은 타일' }, h('b', { class: 'mono' }, g.poolCount), ' 타일'),
      iconBtn('chart', '주가표 (P)', () => { ui.modal = 'prices'; render(); }),
      iconBtn('chat', '채팅·기록 (C)', () => toggleDrawer(), {
        on: prefs.drawer, badge: unread && !prefs.drawer ? h('i', { class: 'badge-dot' }, unread > 9 ? '9+' : unread) : null,
      }),
      iconBtn('settings', '설정', (e) => { e.stopPropagation(); ui.menu = !ui.menu; render(); }, { on: ui.menu }),
      iconBtn('exit', '나가기', () => { if (confirm(S.lobby.tutorial ? '튜토리얼을 끝낼까요?' : '게임에서 나갈까요? 같은 브라우저로 다시 들어오면 이어서 할 수 있어요.')) leave(); })));
}

function toggleDrawer(tab) {
  prefs.drawer = tab ? true : !prefs.drawer;
  if (tab) ui.drawerTab = tab;
  store.set('bd.drawer', prefs.drawer ? '1' : '0');
  layoutOffset();
  render();
}

// ---------- 차례 표시 ----------
function phaseLabel(g) {
  switch (g.phase) {
    case 'place': return '타일 놓기';
    case 'found': return '회사 고르기';
    case 'survivor': return '살아남을 회사 고르기';
    case 'defunctOrder': return '인수 순서 고르기';
    case 'dispose': return '인수된 주식 처리';
    case 'buy': return '주식 사기';
    default: return '';
  }
}

function TurnBar(g) {
  if (g.phase === 'over') return h('div', { class: 'turnbar glass mine' }, icon('crown', 18), h('b', {}, '게임 종료'));
  const mine = g.actor === g.you;
  const seat = g.seats?.[g.actor] || {};
  const p = g.players[g.actor];
  const dl = g.clock?.deadline;
  const total = dl ? Math.max(1000, dl - g.clock.now) : 0;
  const flag = seat.ai ? 'AI' : seat.away ? '자동 진행' : !seat.online ? '연결 끊김' : '';
  return h('div', { class: 'turnbar glass' + (mine ? ' mine' : ''), role: 'status' },
    Avatar(p.name, g.actor, seat.online, seat.ai),
    h('div', { class: 'tb-text' },
      h('b', {}, mine ? '당신 차례' : `${p.name}님 차례`),
      h('span', {}, phaseLabel(g), flag && h('em', {}, ` · ${flag}`))),
    dl && h('span', { class: 'turn-timer', 'data-deadline': String(dl + clockOffset), 'data-total': String(total), 'data-mine': mine ? '1' : '0' },
      icon('clock', 14), h('span', { class: 'tt-bar' }, h('i')), h('span', { class: 'tt-sec mono' }, '')));
}

// ---------- 플레이어 알약 ----------
// 색약(CVD) 검사를 통과한 6색 — 결과 그래프 선과 프로필 원이 같은 색을 쓴다
const AVATAR_COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c'];
function Avatar(name, i, online, ai) {
  return h('span', { class: 'avatar' + (online ? '' : ' off') + (ai ? ' ai' : ''), style: `--ac:${AVATAR_COLORS[i % AVATAR_COLORS.length]}`, title: ai ? 'AI' : online ? '접속 중' : '연결 끊김' },
    ai ? icon('bot', 15) : [...name][0] || '?');
}

function PlayerPills(g) {
  return h('aside', { class: 'pills', 'aria-label': '플레이어' }, g.players.map((p, i) => {
    const seat = g.seats?.[i] || {};
    const acting = g.actor === i && g.phase !== 'over';
    return h('div', { class: 'pill glass' + (acting ? ' acting' : '') + (i === g.you ? ' me' : ''), 'data-pname': p.name },
      Avatar(p.name, i, seat.online, seat.ai),
      h('div', { class: 'pill-main' },
        h('div', { class: 'pill-top' },
          h('span', { class: 'pill-name' }, p.name, i === g.you && h('em', {}, ' 나')),
          h('span', { class: 'pill-cash mono', 'data-pcash': String(i) }, money(p.cash))),
        seat.away && !seat.ai ? h('div', { class: 'pill-sub warn' }, icon('zzz', 12), ' 자리 비움 · 자동 진행')
          : p.shares ? h('div', { class: 'pill-shares' }, p.shares.map((n, c) => n > 0 && h('span', { class: 'sq', style: `--c:${COMPANIES[c].color}`, title: `${COMPANIES[c].name} ${n}장` }, n)))
            : h('div', { class: 'pill-sub' }, '보유 현황 비공개')));
  }));
}

// ---------- 채팅·기록 서랍 ----------
function Drawer(g) {
  if (!prefs.drawer && !(isMobile() && ui.mtab === 'chat')) { entered.drawer = null; return null; }
  const tab = ui.drawerTab || 'chat';
  const setTab = (t) => { ui.drawerTab = t; render(); };
  return h('aside', { class: 'drawer glass' + enter('drawer', 'open'), 'aria-label': '채팅과 기록' },
    h('div', { class: 'tabs' },
      h('button', { class: tab === 'chat' ? 'on' : '', onclick: () => setTab('chat') }, icon('chat', 14), '채팅'),
      h('button', { class: tab === 'log' ? 'on' : '', onclick: () => setTab('log') }, icon('list', 14), '기록'),
      h('span', { class: 'grow' }),
      iconBtn('close', '닫기', () => toggleDrawer())),
    tab === 'chat' ? chat.el : h('div', { class: 'log' }, [...g.log].reverse().map((l) => h('div', { class: l.kind }, l.text))));
}

// ---------- 설정 메뉴 ----------
document.addEventListener('click', (e) => {
  if (ui.menu && !e.target.closest('.menu') && !e.target.closest('.ibtn')) { ui.menu = false; render(); }
});
function SettingsMenu(g) {
  const is3d = prefs.view === '3d';
  const seg = (opts, cur, on) => h('div', { class: 'seg' }, opts.map(([v, label]) => h('button', { class: cur === v ? 'on' : '', onclick: () => on(v) }, label)));
  const sw = (label, onState, toggle, ic) => h('button', { class: 'menu-row switch' + (onState ? ' on' : ''), onclick: () => { toggle(); render(); } },
    icon(ic, 16), h('span', { class: 'grow' }, label), h('i', { class: 'sw-track' }, h('i')));
  const link = `${location.origin}/?room=${S.lobby.code}`;
  return h('div', { class: 'menu glass' + enter('menu', 'open'), role: 'dialog', 'aria-label': '설정' },
    h('div', { class: 'menu-title' }, '보기'),
    HAS_WEBGL && seg([['3d', '3D 테이블'], ['2d', '2D 보드']], prefs.view, (v) => { prefs.view = v; store.set('bd.view', v); render(); }),
    is3d && h('div', { class: 'menu-title' }, '그래픽 품질'),
    is3d && seg(Object.entries(QUALITY_NAMES).map(([k, v]) => [k, k === 'auto' && scene3d ? `자동(${QUALITY_NAMES[scene3d.quality]})` : v]), prefs.quality, (v) => {
      prefs.quality = v; store.set('bd.quality', v);
      scene3d?.setQuality(v === 'auto' ? scene3d.quality : v, { auto: v === 'auto' });
      render();
    }),
    is3d && h('button', { class: 'menu-row', onclick: () => scene3d?.resetView() }, icon('reset', 16), h('span', { class: 'grow' }, '시점 초기화'), h('kbd', {}, 'R')),
    h('div', { class: 'menu-sep' }),
    sw('효과음', !sound.muted, () => sound.toggle(), sound.muted ? 'mute' : 'volume'),
    sw('배경 음악', music.on, () => music.toggle(), 'music'),
    !S.lobby.tutorial && h('div', { class: 'menu-sep' }),
    !S.lobby.tutorial && h('button', {
      class: 'menu-row', onclick: async () => {
        try { await navigator.clipboard.writeText(link); toast('초대 링크를 복사했어요.', 'info'); } catch { toast(link, 'info'); }
      },
    }, icon('link', 16), h('span', { class: 'grow' }, '방 ', h('b', { class: 'mono' }, S.lobby.code), ' 초대 링크 복사')),
    h('div', { class: 'menu-sep' }),
    h('div', { class: 'menu-keys' }, h('kbd', {}, '1–6'), ' 타일 ', h('kbd', {}, 'Enter'), ' 놓기 ', h('kbd', {}, 'P'), ' 주가표 ', h('kbd', {}, 'C'), ' 채팅 ', h('kbd', {}, 'M'), ' 효과음'),
    h('div', { class: 'menu-foot' }, `${MODES[g.mode].name} 모드 · ${g.openInfo ? '보유 현황 공개' : '보유 현황 비공개'}`));
}

// ---------- 2D 보드 ----------
function Board(g) {
  const handSet = new Set(g.you >= 0 ? g.hand.map((x) => x.tile) : []);
  const cells = [];
  for (let t = 0; t < TILE_COUNT; t++) {
    const v = g.board[t];
    const attrs = { class: 'cell', title: tileLabel(t) };
    let cls = 'cell';
    if (v === -1) cls += ' ind';
    else if (v !== null) {
      cls += ' chain';
      attrs.style = `--c:${COMPANIES[v].color}`;
      if (g.chains[v].hq === t) { cls += ' hq'; attrs['data-hq'] = COMPANIES[v].name; }
    } else if (ui.selected === t) {
      cls += ' sel';
      attrs.onclick = placeSelected;
    } else if (handSet.has(t)) {
      cls += ' mine';
      attrs.onclick = () => onCellClick(t);
    }
    if (g.pending?.tile === t && g.phase !== 'buy') cls += ' pending';
    if (g.lastTile === t) cls += ' last';
    attrs.class = cls;
    cells.push(h('div', attrs, tileLabel(t)));
  }
  return h('div', { class: 'board', 'aria-label': '게임 보드' }, cells);
}

function describe(g, info) {
  switch (info.type) {
    case 'single': return '건물';
    case 'grow': return `${COMPANIES[info.chains[0]].name} 성장`;
    case 'found': return info.legal ? '회사 설립' : '설립 불가';
    case 'merge': return '합병!';
    case 'dead': return '사용 불가';
    default: return '';
  }
}

// ---------- 타일 받침대 ----------
function Rack(g) {
  const p = g.players[g.you];
  const canPlace = g.phase === 'place' && g.actor === g.you;
  const req = tutRequire(g);
  return h('div', { class: 'rack glass' + (canPlace ? ' active' : '') },
    h('div', { class: 'rack-tiles' }, g.hand.map((x, i) => h('button', {
      class: 'tile' + (ui.selected === x.tile ? ' selected' : '') + (x.legal ? '' : ' illegal') + (req === x.tile ? ' tut-target' : ''),
      disabled: !canPlace || !x.legal || (req != null && req !== x.tile),
      title: x.type === 'dead' ? '안정된 회사끼리 합병할 수 없어 놓을 수 없어요. 차례가 끝나면 교체돼요.'
        : x.type === 'found' && !x.legal ? '회사가 이미 7개라 지금은 놓을 수 없어요.' : `${tileLabel(x.tile)} · ${describe(g, x)}`,
      // 한 번 누르면 선택, 선택된 타일을 한 번 더 누르면 배치
      onclick: () => { if (ui.selected === x.tile) placeSelected(); else { ui.selected = x.tile; sound.click(); render(); } },
      onmouseenter: () => scene3d?.setHover(x.tile),
      onmouseleave: () => scene3d?.setHover(null),
    }, canPlace && h('i', { class: 'key' }, String(i + 1)), h('span', { class: 't-label' }, tileLabel(x.tile)), h('small', {}, describe(g, x))))),
    h('div', { class: 'rack-side' },
      h('div', { class: 'rack-cash mono', 'data-pcash': String(g.you) }, money(p.cash)),
      h('div', { class: 'rack-shares' }, p.shares.some((n) => n > 0)
        ? p.shares.map((n, c) => n > 0 && h('span', { class: 'sq', style: `--c:${COMPANIES[c].color}`, title: COMPANIES[c].name }, h('b', {}, n), COMPANIES[c].name))
        : h('span', { class: 'muted' }, '보유 주식 없음'))),
    canPlace && h('div', { class: 'rack-hint' }, ui.selected != null
      ? h('span', {}, h('b', {}, tileLabel(ui.selected)), ` ${describe(g, g.hand.find((x) => x.tile === ui.selected))} — 한 번 더 누르거나 `, h('kbd', {}, 'Enter'), '로 놓기')
      : '놓을 타일을 고르세요 · 숫자 키 1–6'));
}

async function placeSelected() {
  if (ui.selected == null) return;
  const t = ui.selected;
  ui.selected = null;
  await act({ type: 'place', tile: t });
}

// ---------- 행동 시트(필요할 때만) ----------
function Sheet(g) {
  // 게임이 끝나면 결과(시상대·그래프·통계)를 먼저, 최종 정산 보너스 내역은 그 아래
  const parts = (g.phase === 'over' ? [ActionBody(g), Bonus(g)] : [Away(g), Bonus(g), ActionBody(g)]).filter(Boolean);
  if (!parts.length) return null;
  return h('section', { class: 'sheet glass' + enter('sheet', `${g.phase}|${g.actor}|${g.pending?.current ?? ''}|${!!g.lastBonus?.length}`) }, parts);
}

function Bonus(g) {
  if (!g.lastBonus?.length) return null;
  return h('div', { class: 'bonus-list' }, g.lastBonus.map((b) => h('div', { class: 'bonus', style: `--c:${COMPANIES[b.chain].color}` },
    h('div', { class: 'bonus-head' }, h('i', { class: 'dot' }), h('b', {}, COMPANIES[b.chain].name), ` ${b.reason === '최종' ? '최종 정산' : '인수'} · ${b.size}타일 주주 보너스`),
    b.payouts.length === 0 ? h('div', { class: 'muted' }, '주주가 없어 보너스가 없어요.')
      : h('div', { class: 'bonus-pays' }, b.payouts.map((r) => h('span', {},
        `${r.idx < 0 ? '은행' : g.players[r.idx].name} `, h('small', {}, `${r.count}장`), ' ', h('b', { class: r.amount ? 'plus' : '' }, r.amount ? '+$' + r.amount.toLocaleString() : '—')))))));
}

function ActionBody(g) {
  if (g.phase === 'over') return Result(g);
  if (g.actor !== g.you) return null;
  switch (g.phase) {
    case 'found': return FoundAction(g);
    case 'survivor': return ChooseAction(g, '살아남을 회사 고르기', '같은 크기의 회사끼리 합병해요. 남길 회사를 고르세요.', 'survivor');
    case 'defunctOrder': return ChooseAction(g, '인수 순서 고르기', '같은 크기의 회사가 함께 인수돼요. 먼저 처리할 회사를 고르세요.', 'defunctOrder');
    case 'dispose': return DisposeAction(g);
    case 'buy': return BuyAction(g);
    default: return null;
  }
}

const sheetHead = (title, desc) => h('div', { class: 'sheet-head' }, h('h2', {}, title), desc && h('p', {}, desc));

function coCard(c, { onclick, sub, extra, cls = '' } = {}) {
  const co = COMPANIES[c];
  return h(onclick ? 'button' : 'div', { class: 'co-card ' + cls, style: `--c:${co.color}`, onclick },
    h('span', { class: 'co-bar' }), h('span', { class: 'co-name' }, co.name), sub && h('span', { class: 'co-sub' }, sub), extra);
}

function FoundAction(g) {
  const size = countConnected(g, g.pending.tile);
  return h('div', {},
    sheetHead('회사 설립!', `세울 회사를 고르세요. 설립 보너스로 주식 1장을 받아요 · ${size}타일로 시작`),
    h('div', { class: 'co-grid' }, COMPANIES.map((co, c) => !g.chains[c].active && coCard(c, {
      onclick: () => act({ type: 'found', chain: c }),
      sub: h('span', { class: 'mono' }, `$${sharePrice(size, co.tier)}`),
      extra: g.players[g.you].shares[c] ? h('span', { class: 'co-own' }, `보관 ${g.players[g.you].shares[c]}장`) : null,
    }))));
}

function countConnected(g, start) {
  // 설립 직후 크기 미리보기: 놓은 타일 + 이어진 독립 건물
  const seen = new Set([start]);
  const st = [start];
  while (st.length) {
    const t = st.pop();
    const r = Math.floor(t / COLS), c = t % COLS;
    for (const n of [c > 0 ? t - 1 : -1, c < COLS - 1 ? t + 1 : -1, r > 0 ? t - COLS : -1, r < ROWS - 1 ? t + COLS : -1]) {
      if (n >= 0 && g.board[n] === -1 && !seen.has(n)) { seen.add(n); st.push(n); }
    }
  }
  return seen.size;
}

function ChooseAction(g, title, desc, type) {
  return h('div', {},
    sheetHead(title, desc),
    h('div', { class: 'co-grid' }, g.pending.options.map((c) => coCard(c, {
      onclick: () => act({ type, chain: c }), sub: `${g.pending.sizes[c]}타일`,
      extra: g.players[g.you].shares[c] ? h('span', { class: 'co-own' }, `내 ${g.players[g.you].shares[c]}장`) : null,
    }))));
}

function stepper(value, onChange, { min = 0, max, step = 1 }) {
  return h('span', { class: 'stepper' },
    h('button', { disabled: value - step < min, onclick: () => onChange(value - step), 'aria-label': '줄이기' }, icon('minus', 14)),
    h('output', { class: 'mono' }, value),
    h('button', { disabled: value + step > max, onclick: () => onChange(value + step), 'aria-label': '늘리기' }, icon('plus', 14)));
}

function DisposeAction(g) {
  const d = g.pending.current, s = g.pending.survivor;
  const have = g.players[g.you].shares[d];
  const price = sharePrice(g.pending.sizes[d], COMPANIES[d].tier);
  const bankS = g.chains[s].bank;
  const maxTrade = Math.min(Math.floor((have - ui.sell) / 2), bankS) * 2;
  const keep = have - ui.sell - ui.trade;
  const pct = (n) => `${have ? (n / have) * 100 : 0}%`;
  return h('div', {},
    sheetHead('인수된 주식 처리', `${COMPANIES[d].name} 주식 ${have}장을 팔기·교환·보관으로 나눠요.`),
    h('div', { class: 'split', 'aria-hidden': 'true' },
      h('i', { class: 'sell', style: `width:${pct(ui.sell)}` }),
      h('i', { class: 'trade', style: `width:${pct(ui.trade)};--c:${COMPANIES[s].color}` }),
      h('i', { class: 'keep', style: `width:${pct(keep)};--c:${COMPANIES[d].color}` })),
    h('div', { class: 'opt-rows' },
      h('div', { class: 'opt' }, h('i', { class: 'leg sell' }), h('div', { class: 'grow' }, h('b', {}, '팔기'), h('small', {}, `장당 $${price} · 바로 현금`)),
        stepper(ui.sell, (v) => { ui.sell = v; ui.trade = Math.min(ui.trade, Math.floor((have - v) / 2) * 2); render(); }, { max: have - ui.trade })),
      h('div', { class: 'opt' }, h('i', { class: 'leg trade', style: `--c:${COMPANIES[s].color}` }), h('div', { class: 'grow' }, h('b', {}, `교환 → ${COMPANIES[s].name}`), h('small', {}, `2장당 1장 · 은행에 ${bankS}장`)),
        stepper(ui.trade, (v) => { ui.trade = v; render(); }, { max: Math.max(maxTrade, ui.trade), step: 2 })),
      h('div', { class: 'opt' }, h('i', { class: 'leg keep', style: `--c:${COMPANIES[d].color}` }), h('div', { class: 'grow' }, h('b', {}, '보관'), h('small', {}, '같은 회사가 다시 세워지길 기대')),
        h('output', { class: 'mono keep-n' }, keep))),
    h('div', { class: 'sheet-foot' },
      h('span', {}, '받는 돈 ', h('b', { class: 'mono plus' }, `+$${(ui.sell * price).toLocaleString()}`), ui.trade ? ` · ${COMPANIES[s].name} +${ui.trade / 2}장` : ''),
      h('button', { class: 'primary', onclick: () => act({ type: 'dispose', sell: ui.sell, trade: ui.trade }) }, '확정')));
}

function BuyAction(g) {
  const p = g.players[g.you];
  const active = g.chains.map((c, i) => i).filter((i) => g.chains[i].active);
  const total = Object.values(ui.buys).reduce((a, b) => a + b, 0);
  const cost = Object.entries(ui.buys).reduce((s, [c, n]) => s + n * g.chains[c].price, 0);
  return h('div', {},
    sheetHead('주식 사기', `최대 ${g.rules.maxBuy}장 · 사지 않아도 돼요`),
    active.length === 0 ? h('p', { class: 'muted' }, '아직 보드에 회사가 없어요.')
      : h('div', { class: 'co-grid buy' }, active.map((c) => {
        const ch = g.chains[c];
        const n = ui.buys[c] || 0;
        const canAdd = total < g.rules.maxBuy && n < ch.bank && cost + ch.price <= p.cash;
        return coCard(c, {
          cls: n ? 'picked' : '',
          sub: h('span', { class: 'mono' }, `$${ch.price}`),
          extra: h('span', { class: 'co-foot' },
            h('small', {}, `${ch.size}타일${ch.safe ? ' · 안정' : ''} · 남은 ${ch.bank}`, p.shares[c] ? ` · 내 ${p.shares[c]}` : ''),
            stepper(n, (v) => { ui.buys[c] = v; render(); }, { max: canAdd ? n + 1 : n })),
        });
      })),
    g.canDeclareEnd && h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: ui.declareEnd, onchange: (e) => { ui.declareEnd = e.target.checked; render(); } }),
      '이번 차례가 끝나면 게임 종료를 선언'),
    h('div', { class: 'sheet-foot' },
      h('span', {}, h('b', { class: 'mono' }, `${total}/${g.rules.maxBuy}`), '장 · ', h('b', { class: 'mono minus' }, `−$${cost.toLocaleString()}`), ' · 남는 돈 ', h('b', { class: 'mono' }, money(p.cash - cost))),
      h('button', { class: 'primary', onclick: () => act({ type: 'buy', buys: ui.buys, declareEnd: ui.declareEnd }) },
        ui.declareEnd ? '사고 게임 끝내기' : total ? '사고 차례 넘기기' : '사지 않고 넘기기')));
}

function Result(g) {
  const r = g.result;
  const podium = r.ranking.slice(0, 3);
  return h('div', { class: 'result' },
    sheetHead('최종 결과'),
    h('div', { class: 'podium' }, [1, 0, 2].map((k) => podium[k] && h('div', { class: 'pod p' + (k + 1) + (r.winners.includes(podium[k].idx) ? ' win' : '') },
      Avatar(podium[k].name, podium[k].idx, true, g.seats?.[podium[k].idx]?.ai),
      h('b', {}, podium[k].name), h('span', { class: 'mono' }, money(podium[k].cash)),
      h('i', { class: 'step' }, k === 0 ? icon('crown', 16) : k + 1)))),
    r.ranking.length > 3 && h('ol', { class: 'rest', start: 4 }, r.ranking.slice(3).map((x) => h('li', {}, h('span', {}, x.name), h('span', { class: 'mono' }, money(x.cash))))),
    g.history && WorthChart(g),
    g.stats && StatsTable(g),
    h('div', { class: 'sheet-foot' },
      h('span', { class: 'muted' }, S.lobby.tutorial ? '튜토리얼 완료!' : S.isHost ? '' : '방장이 다시 하기를 누르면 로비로 돌아가요.'),
      S.lobby.tutorial ? h('button', { class: 'primary', onclick: leave }, '처음 화면으로')
        : S.isHost && h('button', { class: 'primary', onclick: () => emit('rematch', {}) }, '같은 방에서 다시 하기')));
}

// ---------- 결과: 순자산 변화 그래프(선 하나 = 플레이어 하나) ----------
const SVGNS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}
function WorthChart(g) {
  const hist = g.history;
  const n = g.players.length;
  const W = 600, H = 210, L = 52, R = n <= 4 ? 70 : 14, T = 12, B = 26;
  const max = Math.max(...hist.flat()) * 1.05 || 1;
  const x = (i) => L + (i / Math.max(1, hist.length - 1)) * (W - L - R);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': '플레이어별 순자산 변화' });
  // 눈금(옅게)
  const step = niceStep(max / 4);
  for (let v = 0; v <= max; v += step) {
    root.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }));
    const t = svg('text', { x: L - 8, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' });
    t.textContent = v >= 1000 ? `$${Math.round(v / 1000)}k` : `$${v}`;
    root.append(t);
  }
  const xl = svg('text', { x: W - R, y: H - 6, class: 'axis', 'text-anchor': 'end' });
  xl.textContent = `차례 ${hist.length - 1}`;
  root.append(xl);
  const x0 = svg('text', { x: L, y: H - 6, class: 'axis' });
  x0.textContent = '시작';
  root.append(x0);
  // 선 + 끝 점 + (4명 이하) 끝에 이름 — 이름이 겹치지 않게 최소 14px 간격으로 밀어낸다
  const labelY = g.players.map((p, i) => ({ i, y: y(hist[hist.length - 1][i]) + 4 })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < labelY.length; k++) labelY[k].y = Math.max(labelY[k].y, labelY[k - 1].y + 14);
  const labelAt = Object.fromEntries(labelY.map((l) => [l.i, l.y]));
  g.players.forEach((p, i) => {
    const color = AVATAR_COLORS[i % AVATAR_COLORS.length];
    const d = hist.map((row, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)},${y(row[i]).toFixed(1)}`).join('');
    root.append(svg('path', { d, class: 'line', stroke: color }));
    const last = hist[hist.length - 1][i];
    root.append(svg('circle', { cx: x(hist.length - 1), cy: y(last), r: 4, fill: color, class: 'end' }));
    if (n <= 4) {
      const t = svg('text', { x: x(hist.length - 1) + 8, y: labelAt[i], class: 'lbl' });
      t.textContent = p.name;
      root.append(t);
    }
  });
  // 마우스를 올리면 그 차례의 값
  const cross = svg('line', { y1: T, y2: H - B, class: 'cross', visibility: 'hidden' });
  root.append(cross);
  const tip = h('div', { class: 'chart-tip' });
  const hit = svg('rect', { x: L, y: T, width: W - L - R, height: H - T - B, fill: 'transparent' });
  hit.addEventListener('pointermove', (e) => {
    const r = root.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const k = Math.max(0, Math.min(hist.length - 1, Math.round(((px - L) / (W - L - R)) * (hist.length - 1))));
    cross.setAttribute('x1', x(k)); cross.setAttribute('x2', x(k)); cross.setAttribute('visibility', 'visible');
    const rows = g.players.map((p, i) => ({ p, i, v: hist[k][i] })).sort((a, b) => b.v - a.v);
    tip.replaceChildren(h('b', {}, k === 0 ? '시작' : k === hist.length - 1 ? '최종' : `${k}번째 차례 뒤`),
      ...rows.map(({ p, i, v }) => h('div', {}, h('i', { class: 'sw', style: `background:${AVATAR_COLORS[i % 6]}` }), h('span', { class: 'grow' }, p.name), h('span', { class: 'mono' }, money(Math.round(v))))));
    tip.style.left = `${Math.min(r.width - 170, Math.max(0, (x(k) / W) * r.width + 12))}px`;
    tip.classList.add('show');
  });
  hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); tip.classList.remove('show'); });
  root.append(hit);
  return h('div', { class: 'chart-box' },
    h('div', { class: 'chart-head' }, h('h3', {}, '순자산 변화'), h('span', { class: 'muted small' }, '현금 + 그때 주가로 계산한 주식 가치')),
    h('div', { class: 'legend' }, g.players.map((p, i) => h('span', {}, h('i', { class: 'sw', style: `background:${AVATAR_COLORS[i % 6]}` }), p.name))),
    h('div', { class: 'chart-wrap' }, root, tip));
}
function niceStep(x) {
  const p = 10 ** Math.floor(Math.log10(x));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= x) || 10 * p;
}

function StatsTable(g) {
  const fm = (v) => (v ? `$${v.toLocaleString()}` : '—');
  const order = g.result.ranking.map((r) => r.idx);
  const best = g.stats.map((st, i) => ({ i, st })).filter((x) => x.st.best).sort((a, b) => b.st.best.amount - a.st.best.amount)[0];
  return h('div', { class: 'stats' },
    best && h('div', { class: 'highlight' }, icon('crown', 15),
      h('span', {}, '최고의 한 방: ', h('b', {}, g.players[best.i].name), ` — ${COMPANIES[best.st.best.chain].name} ${best.st.best.reason === '최종' ? '최종 정산' : '인수'} 보너스 `, h('b', { class: 'mono plus' }, `+$${best.st.best.amount.toLocaleString()}`))),
    h('table', { class: 'stats-table' },
      h('tr', {}, h('th', {}, ''), h('th', { class: 'num' }, '보너스'), h('th', { class: 'num' }, '주식 매각'), h('th', { class: 'num' }, '최종 정산'), h('th', { class: 'num' }, '주식 매수'), h('th', { class: 'num' }, '설립·합병')),
      order.map((i) => {
        const st = g.stats[i];
        return h('tr', {},
          h('td', {}, h('i', { class: 'sw', style: `background:${AVATAR_COLORS[i % 6]}` }), ' ', g.players[i].name),
          h('td', { class: 'num plus' }, fm(st.bonus)),
          h('td', { class: 'num' }, fm(st.sold + st.other)),
          h('td', { class: 'num' }, fm(st.finalSale)),
          h('td', { class: 'num minus' }, st.spent ? `−$${st.spent.toLocaleString()}` : '—'),
          h('td', { class: 'num' }, `${st.founded} · ${st.merges}`));
      })));
}

// ---------- 폰: 회사 목록 탭 ----------
function MarketList(g) {
  const mine = g.you >= 0 ? g.players[g.you].shares : null;
  return h('section', { class: 'market glass' },
    h('div', { class: 'row' }, h('h2', { class: 'grow' }, '회사'), h('button', { class: 'small with-ic', onclick: () => { ui.modal = 'prices'; render(); } }, icon('chart', 14), '주가표')),
    COMPANIES.map((co, c) => {
      const ch = g.chains[c];
      return h('div', { class: 'mk' + (ch.active ? '' : ' off'), style: `--c:${co.color}` },
        h('div', { class: 'mk-top' }, h('b', {}, co.name), ch.safe && h('span', { class: 'tag' }, '안정'),
          h('span', { class: 'grow' }), h('b', { class: 'mono' }, ch.active ? `$${ch.price}` : '미설립')),
        ch.active && h('div', { class: 'sizebar' }, h('i', { style: `width:${Math.min(100, (ch.size / g.rules.end) * 100)}%` }), h('b', { style: `left:${(g.rules.safe / g.rules.end) * 100}%` })),
        h('div', { class: 'mk-meta' }, ch.active ? `${ch.size}타일` : '', ` · 은행 ${ch.bank}장`, mine && mine[c] ? h('b', {}, ` · 내 ${mine[c]}장`) : ''));
    }));
}

// ---------- 폰: 아래 탭 ----------
function MobileTabs(g) {
  const t = ui.mtab;
  const tab = (id, ic, label, badge) => h('button', { class: t === id ? 'on' : '', onclick: () => { ui.mtab = id; if (id === 'chat') chat.clearUnread(); render(); scrollTo(0, 0); } },
    icon(ic, 20), h('span', {}, label), badge);
  const mine = g.actor === g.you && g.phase !== 'over';
  return h('nav', { class: 'mtabs glass', 'aria-label': '화면 전환' },
    tab('board', 'grid', '보드', mine && t !== 'board' ? h('i', { class: 'badge-dot' }, '!') : null),
    tab('market', 'chart', '회사'),
    tab('players', 'bot', '플레이어'),
    tab('chat', 'chat', '채팅', chat.unread && t !== 'chat' ? h('i', { class: 'badge-dot' }, chat.unread > 9 ? '9+' : chat.unread) : null));
}

function Away(g) {
  if (g.you < 0 || !g.seats?.[g.you]?.away || g.phase === 'over') return null;
  return h('div', { class: 'away-box' },
    icon('zzz', 20),
    h('div', { class: 'grow' }, h('b', {}, '자리 비움 · 자동 진행 중'), h('small', {}, '시간 안에 두지 않아 AI가 대신 두고 있어요.')),
    h('button', { class: 'primary', onclick: () => emit('back', {}) }, '돌아왔어요'));
}

/** 튜토리얼에서 지금 꼭 놓아야 하는 타일 번호(없으면 null) */
function tutRequire(g) {
  if (!S?.lobby?.tutorial || tutorial.hidden) return null;
  const st = tutorial.current();
  if (!st?.require || !(g.phase === 'place' && g.actor === g.you)) return null;
  const x = g.hand.find((y) => tileLabel(y.tile) === st.require);
  return x ? x.tile : null;
}

function Tutorial(g) {
  if (!S?.lobby?.tutorial || tutorial.hidden) return null;
  const st = tutorial.current();
  if (!st) return null;
  const i = tutorial.step;
  return h('div', { class: 'tut glass' + enter('tut', i), },
    h('div', { class: 'tut-head' },
      h('span', { class: 'tut-step mono' }, `${i + 1} / ${STEPS.length}`),
      h('span', { class: 'tut-prog' }, h('i', { style: `width:${((i + 1) / STEPS.length) * 100}%` })),
      h('button', { class: 'link', onclick: () => { if (confirm('튜토리얼을 끝내고 처음 화면으로 갈까요?')) leave(); } }, '그만하기')),
    h('h2', {}, st.title),
    h('p', {}, st.text),
    st.require && g.phase === 'place' && g.actor === g.you && h('p', { class: 'tut-do' }, '아래 받침대에서 ', h('b', {}, st.require), ' 타일을 놓아 보세요'),
    st.next && h('div', { class: 'tut-foot' },
      st.final && h('button', { class: 'ghost', onclick: leave }, '처음 화면으로'),
      h('button', { class: 'primary', onclick: () => { tutorial.next(); if (S.game) tutorial.advance(S.game); layoutOffset(); render(); } }, st.final ? '계속 플레이' : '다음')));
}

function PriceModal(g) {
  if (ui.modal !== 'prices') return null;
  const close = () => { ui.modal = null; render(); };
  const SIZES = ['2', '3', '4', '5', '6–10', '11–20', '21–30', '31–40', '41+'];
  const tycoon = g.mode === 'tycoon';
  const rowsActive = {};
  g.chains.forEach((ch, c) => { if (ch.active) (rowsActive[priceRow(ch.size, COMPANIES[c].tier)] ||= []).push(c); });
  const tiers = [0, 1, 2].map((t) => COMPANIES.map((co, c) => (co.tier === t ? c : -1)).filter((c) => c >= 0));
  const rows = [];
  for (let r = 0; r <= 10; r++) {
    const price = 200 + 100 * r;
    const here = rowsActive[r] || [];
    rows.push(h('tr', { class: here.length ? 'hot' : '' },
      [0, 1, 2].map((t) => h('td', { class: 'num' }, SIZES[r - t] ?? '–')),
      h('td', { class: 'num price' }, `$${price.toLocaleString()}`),
      h('td', { class: 'num' }, `$${(price * 10).toLocaleString()}`),
      h('td', { class: 'num' }, `$${(tycoon ? TYCOON_SECOND[r] : price * 5).toLocaleString()}`),
      tycoon && h('td', { class: 'num' }, `$${(price * 5).toLocaleString()}`),
      h('td', {}, here.map((c) => h('span', { class: 'sq wide', style: `--c:${COMPANIES[c].color}` }, COMPANIES[c].name)))));
  }
  return h('div', { class: 'modal', onclick: (e) => { if (e.target.classList.contains('modal')) close(); } },
    h('div', { class: 'modal-card glass', role: 'dialog', 'aria-label': '주가표' },
      h('div', { class: 'modal-head' },
        h('h2', {}, '주가표'), h('span', { class: 'badge' }, `${MODES[g.mode].name} 모드`), h('span', { class: 'grow' }),
        iconBtn('close', '닫기 (Esc)', close)),
      h('table', { class: 'price-table' },
        h('tr', {},
          tiers.map((cs) => h('th', { class: 'num' }, h('div', { class: 'tier-head' }, cs.map((c) => swatch(c))), cs.map((c) => COMPANIES[c].name).join('·'))),
          h('th', { class: 'num' }, '주가'), h('th', { class: 'num' }, '최대 주주'), h('th', { class: 'num' }, '2대 주주'),
          tycoon && h('th', { class: 'num' }, '3대 주주'), h('th', {}, '지금 이 줄')),
        rows),
      h('p', { class: 'muted small' },
        `회사 크기(타일 수)를 해당 등급 열에서 찾아 같은 줄의 값을 읽어요. ${g.rules.safe}타일부터 안정, ${g.rules.end}타일부터 종료 선언 가능.`)));
}

render();
