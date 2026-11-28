// 자리 비움·연결 끊김 자동 진행 테스트 (서버가 켜져 있어야 함, 약 1분 30초 걸림)
//  1) 30초 제한에서 아무것도 안 하면 AI가 대신 두고, 두 번째 시간 초과에 '자리 비움'이 된다
//  2) 'back'을 보내면 자리 비움이 풀린다
//  3) 연결을 끊으면 15초 뒤 자동 진행되고, 다시 접속하면 풀린다
import { io } from 'socket.io-client';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

const SERVER = process.env.SERVER || 'http://localhost:3000';
const token = crypto.randomBytes(18).toString('base64url');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let s = io(SERVER, { transports: ['websocket'] });
let state = null;
const call = (ev, d) => new Promise((r) => s.emit(ev, d, r));
const hook = () => s.on('state', (st) => { state = st; });
hook();
await new Promise((r) => s.on('connect', r));

const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);
const { code } = await call('create', { name: '잠수부', token });
// 접속을 유지하는 두 번째 사람(아무도 없으면 서버가 게임을 멈추므로). 자기 차례에는 AI처럼 바로 둔다.
const friend = io(SERVER, { transports: ['websocket'] });
await new Promise((r) => friend.on('connect', r));
const ftoken = crypto.randomBytes(18).toString('base64url');
await new Promise((r) => friend.emit('join', { code, token: ftoken, name: '친구' }, r));
friend.on('state', (st) => {
  const g = st.game;
  if (g && g.phase !== 'over' && g.actor === g.you) {
    const a = g.phase === 'place' ? { type: 'place', tile: g.hand.find((x) => x.legal).tile }
      : g.phase === 'found' ? { type: 'found', chain: g.chains.findIndex((c) => !c.active) }
      : g.phase === 'dispose' ? { type: 'dispose', sell: g.players[g.you].shares[g.pending.current], trade: 0 }
      : g.phase === 'survivor' || g.phase === 'defunctOrder' ? { type: g.phase, chain: g.pending.options[0] }
      : { type: 'buy', buys: {} };
    setTimeout(() => friend.emit('action', a, () => {}), 100);
  }
});
await call('addAI', {});
await call('settings', { turnTime: 30 });
await call('start', {});
await sleep(300);
const me = () => state.game.you;
const actor = () => state.game.actor;
log(`방 ${code} 시작, 내 순서 ${me()}, 현재 차례 ${actor()}, 마감 ${state.game.clock.deadline ? '있음' : '없음'}`);

// 내 차례가 올 때까지
while (actor() !== me()) await sleep(200);
const v1 = state.game.version;
log('내 차례 — 아무것도 안 함');
await sleep(31_500);
assert.ok(state.game.version > v1, '시간 초과 후 자동으로 진행되어야 함');
assert.equal(state.game.seats[me()].away, false, '첫 시간 초과에는 아직 자리 비움 아님');
log('첫 시간 초과 → AI가 대신 둠 (자리 비움 아님)');
// 다음 내 행동(구매 단계 등)도 방치
while (actor() !== me()) await sleep(200);
await sleep(31_500);
assert.equal(state.game.seats[me()].away, true, '두 번째 시간 초과면 자리 비움');
log('두 번째 시간 초과 → 자리 비움, 이후 계속 자동 진행');
await call('back', {});
await sleep(300);
assert.equal(state.game.seats[me()].away, false);
log("'돌아왔어요' → 자리 비움 해제");

// 연결 끊김
while (actor() !== me()) await sleep(200);
const v2 = state.game.version;
s.disconnect();
log('내 차례에 연결 끊음');
await sleep(16_500);
s = io(SERVER, { transports: ['websocket'] });
hook();
await new Promise((r) => s.on('connect', r));
await call('join', { code, token, name: '잠수부' });
await sleep(400);
assert.ok(state.game.version > v2, '연결이 끊기고 15초 뒤 자동 진행되어야 함');
assert.equal(state.game.seats[me()].away, false, '다시 접속하면 자리 비움 해제');
log('15초 뒤 자동 진행됨, 재접속하니 자리 비움 해제');
await call('leave', {});
friend.emit('leave', {}, () => {});
console.log('통과');
process.exit(0);
