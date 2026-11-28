// 테스트용 봇: 서버에 접속해 무작위로 둔다.
//   node test/bots.js                 → 봇 4명이 방을 만들어 한 게임 끝까지 진행(통합 테스트)
//   node test/bots.js ABCD 2          → 방 ABCD에 봇 2명 참가(사람과 함께 테스트)
// 환경 변수: SERVER (기본 http://localhost:3000), DELAY (ms, 기본 0 / 참가 모드 400)
import { io } from 'socket.io-client';
import crypto from 'node:crypto';

const SERVER = process.env.SERVER || 'http://localhost:3000';
const [codeArg, countArg] = process.argv.slice(2);
const joinMode = !!codeArg;
const COUNT = Number(countArg || (joinMode ? 1 : 4));
const DELAY = Number(process.env.DELAY ?? (joinMode ? 400 : 0));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (a) => a[Math.floor(Math.random() * a.length)];

function chooseAction(g) {
  const me = g.players[g.you];
  switch (g.phase) {
    case 'place': return { type: 'place', tile: pick(g.hand.filter((x) => x.legal)).tile };
    case 'found': return { type: 'found', chain: pick(g.chains.map((c, i) => (c.active ? -1 : i)).filter((i) => i >= 0)) };
    case 'survivor':
    case 'defunctOrder': return { type: g.phase, chain: pick(g.pending.options) };
    case 'dispose': {
      const d = g.pending.current, n = me.shares[d];
      const maxTrade = Math.min(Math.floor(n / 2), g.chains[g.pending.survivor].bank) * 2;
      const trade = Math.floor(Math.random() * (maxTrade / 2 + 1)) * 2;
      return { type: 'dispose', sell: Math.floor(Math.random() * (n - trade + 1)), trade };
    }
    case 'buy': {
      const buys = {};
      let cash = me.cash, total = 0;
      const act = g.chains.map((c, i) => i).filter((i) => g.chains[i].active);
      while (total < 3 && act.length && Math.random() < 0.8) {
        const c = pick(act);
        if ((buys[c] || 0) >= g.chains[c].bank || g.chains[c].price > cash) break;
        buys[c] = (buys[c] || 0) + 1; cash -= g.chains[c].price; total++;
      }
      return { type: 'buy', buys, declareEnd: g.canDeclareEnd && Math.random() < 0.5 };
    }
  }
  return null;
}

function makeBot(name, onState) {
  const token = crypto.randomBytes(18).toString('base64url');
  const s = io(SERVER, { transports: ['websocket'] });
  const call = (ev, data) => new Promise((res) => s.emit(ev, data, res));
  let busy = false, lastKey = '', latest = null;
  // 응답을 기다리는 동안 새 상태가 오면 놓치지 않도록, 처리 후 항상 최신 상태를 다시 본다
  async function step() {
    const g = latest?.game;
    if (!g || g.phase === 'over' || g.actor !== g.you || busy) return;
    const key = `${g.version}`;
    if (key === lastKey) return;
    lastKey = key; busy = true;
    await sleep(DELAY);
    const a = chooseAction(g);
    const r = await call('action', a);
    busy = false;
    if (r?.error) { console.error(`[${name}] 거부됨:`, r.error, JSON.stringify(a)); process.exitCode = 1; }
    step();
  }
  s.on('state', (st) => {
    onState?.(st, bot);
    latest = st;
    step();
  });
  const bot = { name, token, s, call };
  return bot;
}

if (joinMode) {
  for (let i = 0; i < COUNT; i++) {
    const b = makeBot(`봇${i + 1}`);
    b.s.on('connect', async () => {
      const r = await b.call('join', { code: codeArg.toUpperCase(), name: b.name, token: b.token });
      console.log(b.name, r?.error || '참가');
    });
  }
} else {
  // 통합 테스트: 방 만들기 → 참가 → 시작 → 끝까지
  const started = Date.now();
  let done = false;
  const bots = [];
  const onState = (st) => {
    const g = st.game;
    if (g?.phase === 'over' && !done) {
      done = true;
      console.log('게임 종료:', g.result.ranking.map((r) => `${r.name} $${r.cash}`).join(', '));
      console.log(`행동 ${g.version}회, ${Date.now() - started}ms`);
      setTimeout(() => process.exit(process.exitCode || 0), 200);
    }
  };
  for (let i = 0; i < COUNT; i++) bots.push(makeBot(`봇${i + 1}`, i === 0 ? onState : null));
  await new Promise((r) => bots[0].s.on('connect', r));
  const { code } = await bots[0].call('create', { name: bots[0].name, token: bots[0].token });
  for (const b of bots.slice(1)) {
    if (!b.s.connected) await new Promise((r) => b.s.on('connect', r));
    const r = await b.call('join', { code, name: b.name, token: b.token });
    if (r?.error) throw new Error(r.error);
  }
  await bots[0].call('settings', { mode: 'tycoon', openInfo: false });
  const r = await bots[0].call('start', {});
  if (r?.error) throw new Error(r.error);
  console.log(`방 ${code}: 봇 ${COUNT}명 게임 시작`);
  setTimeout(() => { console.error('시간 초과'); process.exit(1); }, 60000);
}
