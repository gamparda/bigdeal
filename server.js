// 빅딜 게임 서버: 방 만들기/참가, 재접속, AI 자리, 차례 제한 시간, 채팅, 튜토리얼을 Socket.IO로 처리한다.
import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import crypto from 'node:crypto';
import { Server } from 'socket.io';
import compression from 'compression';
import { createGame, apply, viewFor, GameError, normalizeRules, RULE_CHOICES } from './game/engine.js';
import { decide, AI_LEVELS } from './game/ai.js';
import { tutorialSetup } from './game/tutorial.js';

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
// 메모리 보호: 방 개수 상한, 이 메모리(MB)를 넘으면 새 방을 받지 않음
const MAX_ROOMS = Number(process.env.MAX_ROOMS) || 500;
const MEMORY_LIMIT_MB = Number(process.env.MEMORY_LIMIT_MB) || 300;
const AI_DELAY = Number(process.env.AI_DELAY_MS) || 900;
const DISCONNECT_GRACE = 15_000; // 연결이 끊기고 이 시간이 지나면 자동 진행
const dir = path.dirname(fileURLToPath(import.meta.url));

const app = express();
app.use(compression()); // gzip: JS·CSS 전송량을 약 1/4로
// 화면 코드는 매번 확인, 텍스처·three.js는 길게 캐시
const shortCache = { maxAge: 0 }; // 매번 ETag로 확인(안 바뀌었으면 304, 배포 직후에도 바로 새 코드)
app.use('/assets', express.static(path.join(dir, 'public/assets'), { maxAge: '30d', immutable: true }));
app.use(express.static(path.join(dir, 'public'), shortCache));
app.use('/shared', express.static(path.join(dir, 'shared'), shortCache));
app.use('/vendor/three/build', express.static(path.join(dir, 'node_modules/three/build'), { maxAge: '30d' }));
app.use('/vendor/three/addons', express.static(path.join(dir, 'node_modules/three/examples/jsm'), { maxAge: '30d' }));
app.get('/healthz', (_req, res) => {
  const mem = process.memoryUsage();
  let games = 0, online = 0;
  for (const r of rooms.values()) { if (r.game) games++; online += r.members.filter((m) => m.online && !m.ai).length; }
  res.json({ ok: true, rooms: rooms.size, games, online, heapMB: +(mem.heapUsed / 2 ** 20).toFixed(1), rssMB: +(mem.rss / 2 ** 20).toFixed(1) });
});

const server = createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e5 });

/**
 * code -> {
 *   code, hostToken, members: [{token, name, socketId, online, ai, away, timeouts, lastChat}],
 *   settings: {mode, openInfo, turnTime}, game, chat: [], chatSeq, timer, deadline, lastActive, tutorial
 * }
 */
const rooms = new Map();
const socketInfo = new Map(); // socket.id -> { code, token }

const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += ROOM_CHARS[crypto.randomInt(ROOM_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
}

const cleanName = (s) => String(s ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 12);
const validToken = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(t);
const TURN_TIMES = [0, 30, 60, 90, 120];
const AI_NAMES = ['AI 알파', 'AI 베타', 'AI 감마', 'AI 델타', 'AI 엡실론'];
const REACTIONS = ['👍', '😂', '😱', '😭', '🔥', '👏', '🤔', '💸'];
const rng = () => crypto.randomInt(2 ** 31) / 2 ** 31;

function serverBusy() {
  if (rooms.size >= MAX_ROOMS) return true;
  return process.memoryUsage().heapUsed / 2 ** 20 > MEMORY_LIMIT_MB * 0.9;
}

function newRoom(hostToken, extra = {}) {
  const room = {
    code: newCode(), hostToken, members: [], game: null, chat: [], chatSeq: 0, timer: null, deadline: null,
    lastActive: Date.now(), settings: { mode: 'tycoon', openInfo: true, turnTime: 60, rules: normalizeRules() }, ...extra,
  };
  rooms.set(room.code, room);
  return room;
}

function deleteRoom(room) {
  clearTimeout(room.timer);
  rooms.delete(room.code);
}

function addAI(room, level = 'normal') {
  const used = new Set(room.members.map((m) => m.name));
  const name = AI_NAMES.find((n) => !used.has(n)) || `AI ${room.members.length + 1}`;
  room.members.push({ token: 'ai_' + crypto.randomBytes(9).toString('base64url'), name, socketId: null, online: true, ai: true, level: AI_LEVELS[level] ? level : 'normal' });
}

const memberOf = (room, token) => room.members.find((m) => m.token === token);
const actorIndex = (g) => (g.phase === 'dispose' ? g.pending.queue[0] : g.turn);

function lobbyInfo(room) {
  return {
    code: room.code,
    started: !!room.game,
    tutorial: !!room.tutorial,
    settings: room.settings,
    members: room.members.map((m) => ({ name: m.name, online: m.ai || m.online, host: m.token === room.hostToken, ai: !!m.ai, level: m.level || null })),
  };
}

function broadcast(room) {
  room.lastActive = Date.now();
  const g = room.game;
  const seats = g ? g.players.map((p) => {
    const m = memberOf(room, p.id);
    return { ai: !!m?.ai, level: m?.level || null, away: !!m?.away, online: !!(m?.ai || m?.online) };
  }) : null;
  for (const m of room.members) {
    if (!m.socketId) continue;
    let game = null;
    if (g) {
      game = viewFor(g, g.players.findIndex((p) => p.id === m.token));
      game.seats = seats;
      game.clock = { deadline: room.deadline, now: Date.now() };
    }
    io.to(m.socketId).emit('state', { lobby: lobbyInfo(room), isHost: m.token === room.hostToken, game });
  }
}

// ---------------------------------------------------------------- 자동 진행(AI·자리 비움·연결 끊김·시간 초과)
function fallbackAction(v) {
  switch (v.phase) {
    case 'place': return { type: 'place', tile: v.hand.find((x) => x.legal).tile };
    case 'found': return { type: 'found', chain: v.chains.findIndex((c) => !c.active) };
    case 'survivor': case 'defunctOrder': return { type: v.phase, chain: v.pending.options[0] };
    case 'dispose': return { type: 'dispose', sell: v.players[v.you].shares[v.pending.current], trade: 0 };
    default: return { type: 'buy', buys: {} };
  }
}

function autoAct(room, idx, version) {
  const g = room.game;
  if (!g || g.phase === 'over' || g.version !== version || actorIndex(g) !== idx) return;
  const v = viewFor(g, idx);
  const m = memberOf(room, g.players[idx].id);
  try {
    // AI 자리는 정해진 난이도, 자리 비운 사람 대신 둘 때는 '보통'
    apply(g, idx, decide(v, rng, m?.ai ? m.level : 'normal'));
  } catch (e) {
    console.error('AI 행동 오류, 기본 행동으로 대체:', e.message);
    try { apply(g, idx, fallbackAction(v)); } catch (e2) { console.error('기본 행동도 실패:', e2); return; }
  }
  update(room);
}

function schedule(room) {
  clearTimeout(room.timer);
  room.timer = null;
  room.deadline = null;
  const g = room.game;
  if (!g || g.phase === 'over') return;
  // 사람이 아무도 없으면 멈춰 둔다(아무도 안 보는 게임을 AI끼리 끝내지 않음)
  if (!room.members.some((m) => !m.ai && m.online)) return;
  const idx = actorIndex(g);
  const m = memberOf(room, g.players[idx].id);
  if (!m) return;
  const version = g.version;
  if (m.ai || m.away) {
    room.timer = setTimeout(() => autoAct(room, idx, version), m.ai ? AI_DELAY : 1200);
  } else if (!m.online) {
    room.deadline = Date.now() + DISCONNECT_GRACE;
    room.timer = setTimeout(() => { m.away = true; autoAct(room, idx, version); }, DISCONNECT_GRACE);
  } else if (room.settings.turnTime > 0) {
    const ms = room.settings.turnTime * 1000;
    room.deadline = Date.now() + ms;
    room.timer = setTimeout(() => {
      m.timeouts = (m.timeouts || 0) + 1;
      if (m.timeouts >= 2) m.away = true; // 두 번 연속 시간 초과면 자리 비움으로 보고 계속 자동 진행
      autoAct(room, idx, version);
    }, ms);
  }
}

function update(room) {
  schedule(room);
  broadcast(room);
}

// ---------------------------------------------------------------- 소켓
function attach(socket, room, member) {
  // 같은 사람이 다른 탭에서 접속하면 이전 소켓은 끊긴 것으로 본다
  if (member.socketId && member.socketId !== socket.id) {
    const old = io.sockets.sockets.get(member.socketId);
    if (old) { old.emit('kicked', '다른 창에서 접속했습니다.'); old.leave(room.code); socketInfo.delete(old.id); }
  }
  member.socketId = socket.id;
  member.online = true;
  member.away = false;
  member.timeouts = 0;
  socketInfo.set(socket.id, { code: room.code, token: member.token });
  socket.join(room.code);
  socket.emit('chatHistory', room.chat);
}

function ctx(socket) {
  const info = socketInfo.get(socket.id);
  if (!info) return null;
  const room = rooms.get(info.code);
  if (!room) return null;
  const member = memberOf(room, info.token);
  return member ? { room, member } : null;
}

function startGame(room, extra = {}) {
  room.game = createGame({
    players: room.members.map((m) => ({ id: m.token, name: m.name })),
    mode: room.settings.mode,
    openInfo: room.settings.openInfo,
    rules: room.settings.rules,
    rng,
    ...extra,
  });
  for (const m of room.members) { m.away = false; m.timeouts = 0; }
}

function pushChat(room, msg) {
  msg.n = ++room.chatSeq;
  msg.t = Date.now();
  room.chat.push(msg);
  if (room.chat.length > 60) room.chat.shift();
  io.to(room.code).emit('chat', msg);
}

io.on('connection', (socket) => {
  const reply = (cb, data) => typeof cb === 'function' && cb(data);
  const hostCtx = (cb) => {
    const c = ctx(socket);
    if (!c) { reply(cb, { error: '방에 없습니다.' }); return null; }
    if (c.member.token !== c.room.hostToken) { reply(cb, { error: '방장만 할 수 있습니다.' }); return null; }
    return c;
  };

  socket.on('create', ({ name, token } = {}, cb) => {
    name = cleanName(name);
    if (!name) return reply(cb, { error: '이름을 입력하세요.' });
    if (!validToken(token)) return reply(cb, { error: '잘못된 요청입니다.' });
    if (serverBusy()) return reply(cb, { error: '지금은 서버가 붐벼서 새 방을 만들 수 없어요. 잠시 후 다시 시도하세요.' });
    const room = newRoom(token);
    const member = { token, name, socketId: null, online: true };
    room.members.push(member);
    attach(socket, room, member);
    reply(cb, { ok: true, code: room.code });
    update(room);
  });

  socket.on('tutorial', ({ name, token } = {}, cb) => {
    name = cleanName(name) || '나';
    if (!validToken(token)) return reply(cb, { error: '잘못된 요청입니다.' });
    if (serverBusy()) return reply(cb, { error: '지금은 서버가 붐벼서 튜토리얼을 열 수 없어요. 잠시 후 다시 시도하세요.' });
    const room = newRoom(token, { tutorial: true });
    room.settings = { mode: 'tycoon', openInfo: true, turnTime: 0, rules: normalizeRules() };
    const member = { token, name, socketId: null, online: true };
    room.members.push(member);
    addAI(room, 'normal'); addAI(room, 'normal');
    attach(socket, room, member);
    startGame(room, tutorialSetup(rng));
    reply(cb, { ok: true, code: room.code });
    update(room);
  });

  socket.on('join', ({ code, name, token } = {}, cb) => {
    code = String(code ?? '').toUpperCase().trim();
    name = cleanName(name);
    if (!validToken(token)) return reply(cb, { error: '잘못된 요청입니다.' });
    const room = rooms.get(code);
    if (!room) return reply(cb, { error: '방을 찾을 수 없습니다.' });
    let member = memberOf(room, token);
    if (!member) {
      if (room.tutorial) return reply(cb, { error: '튜토리얼 방에는 참가할 수 없습니다.' });
      if (room.game) return reply(cb, { error: '이미 시작된 게임입니다.' });
      if (room.members.length >= 6) return reply(cb, { error: '방이 가득 찼습니다(최대 6명).' });
      if (!name) return reply(cb, { error: '이름을 입력하세요.' });
      if (room.members.some((m) => m.name === name)) return reply(cb, { error: '같은 이름이 이미 있습니다.' });
      member = { token, name, socketId: null, online: true };
      room.members.push(member);
    }
    attach(socket, room, member);
    reply(cb, { ok: true, code });
    update(room);
  });

  socket.on('settings', (s = {}, cb) => {
    const c = hostCtx(cb);
    if (!c) return;
    const { room } = c;
    if (room.game) return reply(cb, { error: '이미 시작했습니다.' });
    if (s.mode === 'classic' || s.mode === 'tycoon') room.settings.mode = s.mode;
    if (typeof s.openInfo === 'boolean') room.settings.openInfo = s.openInfo;
    if (TURN_TIMES.includes(s.turnTime)) room.settings.turnTime = s.turnTime;
    if (s.rules && typeof s.rules === 'object') {
      const next = { ...room.settings.rules };
      for (const k of Object.keys(RULE_CHOICES)) if (s.rules[k] !== undefined) next[k] = s.rules[k];
      room.settings.rules = normalizeRules(next);
    }
    reply(cb, { ok: true });
    update(room);
  });

  socket.on('aiLevel', ({ index, level } = {}, cb) => {
    const c = hostCtx(cb);
    if (!c) return;
    const m = c.room.members[index];
    if (c.room.game || !m?.ai || !AI_LEVELS[level]) return reply(cb, { error: '바꿀 수 없습니다.' });
    m.level = level;
    reply(cb, { ok: true });
    update(c.room);
  });

  socket.on('addAI', ({ level } = {}, cb) => {
    const c = hostCtx(cb);
    if (!c) return;
    const { room } = c;
    if (room.game) return reply(cb, { error: '이미 시작했습니다.' });
    if (room.members.length >= 6) return reply(cb, { error: '최대 6명입니다.' });
    addAI(room, level);
    reply(cb, { ok: true });
    update(room);
  });

  socket.on('kick', ({ index } = {}, cb) => {
    const c = hostCtx(cb);
    if (!c) return;
    const { room } = c;
    if (room.game) return reply(cb, { error: '게임 중에는 내보낼 수 없습니다.' });
    const target = room.members[index];
    if (!target || target.token === room.hostToken) return reply(cb, { error: '내보낼 수 없습니다.' });
    room.members.splice(index, 1);
    if (target.socketId) {
      io.to(target.socketId).emit('kicked', '방장이 내보냈습니다.');
      io.sockets.sockets.get(target.socketId)?.leave(room.code);
      socketInfo.delete(target.socketId);
    }
    reply(cb, { ok: true });
    update(room);
  });

  socket.on('start', (_ = {}, cb) => {
    const c = hostCtx(cb);
    if (!c) return;
    const { room } = c;
    if (room.game) return reply(cb, { error: '이미 시작했습니다.' });
    if (room.members.length < 2) return reply(cb, { error: '2명 이상 필요합니다. AI를 추가해 보세요.' });
    startGame(room);
    reply(cb, { ok: true });
    update(room);
  });

  socket.on('action', (action = {}, cb) => {
    const c = ctx(socket);
    if (!c || !c.room.game) return reply(cb, { error: '진행 중인 게임이 없습니다.' });
    const g = c.room.game;
    const pi = g.players.findIndex((p) => p.id === c.member.token);
    if (pi < 0) return reply(cb, { error: '플레이어가 아닙니다.' });
    try {
      apply(g, pi, action);
    } catch (e) {
      if (e instanceof GameError) return reply(cb, { error: e.message });
      console.error(e);
      return reply(cb, { error: '서버 오류가 발생했습니다.' });
    }
    c.member.timeouts = 0;
    c.member.away = false;
    reply(cb, { ok: true });
    update(c.room);
  });

  // 자리 비움(자동 진행) 해제
  socket.on('back', (_ = {}, cb) => {
    const c = ctx(socket);
    if (!c) return reply(cb, { error: '방에 없습니다.' });
    c.member.away = false;
    c.member.timeouts = 0;
    reply(cb, { ok: true });
    update(c.room);
  });

  socket.on('chat', ({ text } = {}, cb) => {
    const c = ctx(socket);
    if (!c) return reply(cb, { error: '방에 없습니다.' });
    text = String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
    if (!text) return reply(cb, { error: '내용을 입력하세요.' });
    const now = Date.now();
    if (now - (c.member.lastChat || 0) < 700) return reply(cb, { error: '조금 천천히 보내 주세요.' });
    c.member.lastChat = now;
    pushChat(c.room, { name: c.member.name, text });
    reply(cb, { ok: true });
  });

  socket.on('react', ({ emoji } = {}, cb) => {
    const c = ctx(socket);
    if (!c || !REACTIONS.includes(emoji)) return reply(cb, { error: '보낼 수 없습니다.' });
    const now = Date.now();
    if (now - (c.member.lastReact || 0) < 400) return reply(cb, { ok: false });
    c.member.lastReact = now;
    io.to(c.room.code).emit('react', { name: c.member.name, emoji });
    reply(cb, { ok: true });
  });

  socket.on('rematch', (_ = {}, cb) => {
    const c = hostCtx(cb);
    if (!c) return;
    const { room } = c;
    if (!room.game || room.game.phase !== 'over') return reply(cb, { error: '게임이 끝난 뒤에 할 수 있습니다.' });
    room.game = null;
    reply(cb, { ok: true });
    update(room);
  });

  socket.on('leave', (_ = {}, cb) => {
    const c = ctx(socket);
    socketInfo.delete(socket.id);
    if (!c) return reply(cb, { ok: true });
    const { room, member } = c;
    socket.leave(room.code);
    member.online = false;
    member.socketId = null;
    if (room.game) member.away = true; // 스스로 나가면 바로 자동 진행
    const humansLeft = room.members.some((m) => !m.ai && m.online);
    if (room.tutorial || (!room.game && !humansLeft)) { deleteRoom(room); return reply(cb, { ok: true }); }
    if (!room.game) {
      room.members = room.members.filter((m) => m !== member);
      if (member.token === room.hostToken) room.hostToken = room.members.find((m) => !m.ai)?.token ?? room.hostToken;
    }
    reply(cb, { ok: true });
    update(room);
  });

  socket.on('disconnect', () => {
    const c = ctx(socket);
    socketInfo.delete(socket.id);
    if (!c || c.member.socketId !== socket.id) return;
    c.member.online = false;
    c.member.socketId = null;
    update(c.room);
  });
});

// ---------------------------------------------------------------- 방 정리(메모리 보호)
// 사람이 아무도 접속해 있지 않은 방은: 로비·끝난 게임 10분, 진행 중 게임 30분, 튜토리얼 2분 뒤 삭제
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.members.some((m) => !m.ai && m.online)) continue;
    const idle = now - room.lastActive;
    const limit = room.tutorial ? 2 : room.game && room.game.phase !== 'over' ? 30 : 10;
    if (idle > limit * 60_000) deleteRoom(room);
  }
}, 60_000).unref();

server.listen(PORT, HOST, () => {
  console.log(`빅딜 서버 실행 중: http://localhost:${PORT}`);
});
