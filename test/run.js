// 규칙 엔진 테스트: 룰북 예시 + 무작위 전체 게임 시뮬레이션
import assert from 'node:assert/strict';
import {
  createGame, apply, computeBonuses, analyzeTile, chainSize, canDeclareEnd, GameError, IND, viewFor,
} from '../game/engine.js';
import {
  COMPANIES, SHARES_PER_COMPANY, sharePrice, bonusAmounts, TILE_COUNT, MAX_BUY,
} from '../shared/constants.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('  ok -', name);
}

// 결정적 난수
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

console.log('주가표');
test('최저 등급 2타일 = $200, 41+ = $1000', () => {
  assert.equal(sharePrice(2, 0), 200);
  assert.equal(sharePrice(41, 0), 1000);
  assert.equal(sharePrice(41, 2), 1200);
  assert.equal(sharePrice(10, 1), 700);
  assert.equal(sharePrice(11, 1), 800);
});
test('룰북 예시: 최고 등급 5타일 = 7000/5000/3500', () => {
  assert.deepEqual(bonusAmounts(5, 2, 'tycoon'), [7000, 5000, 3500]);
  assert.deepEqual(bonusAmounts(5, 2, 'classic'), [7000, 3500]);
});

console.log('주주 보너스 (룰북 예시)');
const A = bonusAmounts(5, 2, 'tycoon');
const pay = (h, mode = 'tycoon', amts = A) =>
  Object.fromEntries(computeBonuses(h.map((count, idx) => ({ idx, count })), amts, mode).map((r) => [r.idx, r.amount]));
test('일반: 3/2/0 → 7000, 5000', () => assert.deepEqual(pay([3, 2, 0]), { 0: 7000, 1: 5000 }));
test('1위 동점: 3/3/1 → 6000, 6000, 3500', () => assert.deepEqual(pay([3, 3, 1]), { 0: 6000, 1: 6000, 2: 3500 }));
test('2위 동점: 3/2/2/1 → 7000, 4300, 4300, 0', () => assert.deepEqual(pay([3, 2, 2, 1]), { 0: 7000, 1: 4300, 2: 4300, 3: 0 }));
test('3위 동점: 4/3/1/1 → 7000, 5000, 1800, 1800', () => assert.deepEqual(pay([4, 3, 1, 1]), { 0: 7000, 1: 5000, 2: 1800, 3: 1800 }));
test('재벌가 단독 주주 → 1위+3위', () => assert.deepEqual(pay([0, 5, 0]), { 1: 10500 }));
test('재벌가 주주 2명 → 3위 보너스 없음', () => assert.deepEqual(pay([5, 2]), { 0: 7000, 1: 5000 }));
const CA = bonusAmounts(5, 2, 'classic');
test('클래식 단독 주주 → 1위+2위', () => assert.deepEqual(pay([4], 'classic', CA), { 0: 10500 }));
test('클래식 1위 동점 → (1위+2위)/2, 2위 없음', () => assert.deepEqual(pay([3, 3, 1], 'classic', CA), { 0: 5300, 1: 5300, 2: 0 }));
test('클래식 2위 동점 → 2위 보너스 나눔(올림)', () => assert.deepEqual(pay([3, 1, 1], 'classic', CA), { 0: 7000, 1: 1800, 2: 1800 }));

// ---- 시나리오: 직접 만든 보드로 합병 ----
console.log('시나리오');
function blank(n = 3, mode = 'tycoon') {
  const players = Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i }));
  const g = createGame({ players, mode, rng: mulberry32(1) });
  g.board.fill(null);
  g.log = [];
  // 차례가 시작될 때 '놓을 수 있는 타일 없음'으로 건너뛰지 않도록 쓰지 않는 자리 타일을 하나씩 준다
  g.players.forEach((p, i) => { p.hand = [T(12, 4 + i)]; });
  g.turn = 0; g.phase = 'place';
  return g;
}
const T = (col, row) => row * 12 + (col - 1); // T(1,0) = 1A

test('설립 → 성장 → 합병 → 처리 → 구매', () => {
  const g = blank();
  g.board[T(1, 0)] = IND;
  g.players[0].hand = [T(2, 0), T(5, 0), T(4, 0)];
  apply(g, 0, { type: 'place', tile: T(2, 0) });
  assert.equal(g.phase, 'found');
  apply(g, 0, { type: 'found', chain: 0 });
  assert.equal(chainSize(g, 0), 2);
  assert.equal(g.players[0].shares[0], 1);
  assert.equal(g.bank[0], SHARES_PER_COMPANY - 1);
  apply(g, 0, { type: 'buy', buys: { 0: 2 } });
  assert.equal(g.players[0].shares[0], 3);
  assert.equal(g.players[0].cash, 6000 - 400);
  assert.equal(g.turn, 1);

  // 두 번째 회사: 6A,7A (P1이 세움)
  g.board[T(6, 0)] = IND;
  g.players[1].hand = [T(7, 0)];
  apply(g, 1, { type: 'place', tile: T(7, 0) });
  apply(g, 1, { type: 'found', chain: 5 });
  apply(g, 1, { type: 'buy', buys: { 5: 1 } });
  // P2 턴: 놓기만
  g.players[2].hand = [T(12, 8)];
  apply(g, 2, { type: 'place', tile: T(12, 8) });
  apply(g, 2, { type: 'buy', buys: {} });
  // P0: 3A 놓아 회사0 성장 (1A,2A,3A)
  g.players[0].hand = [T(3, 0), T(5, 0)];
  apply(g, 0, { type: 'place', tile: T(3, 0) });
  assert.equal(chainSize(g, 0), 3);
  apply(g, 0, { type: 'buy', buys: {} });
  g.players[1].hand = [T(1, 8)];
  apply(g, 1, { type: 'place', tile: T(1, 8) });
  apply(g, 1, { type: 'buy', buys: {} });
  g.players[2].hand = [T(1, 7)];
  apply(g, 2, { type: 'place', tile: T(1, 7) });
  assert.equal(g.phase, 'found');
  apply(g, 2, { type: 'found', chain: 1 });
  apply(g, 2, { type: 'buy', buys: {} });
  // P0: 5A → 4A 비어 있으니 5A는 6A(회사5)에 붙어 성장
  // 4A를 놓으면 회사0(3) + 회사5(3)... 먼저 5A로 회사5를 3타일로
  apply(g, 0, { type: 'place', tile: T(5, 0) });
  assert.equal(chainSize(g, 5), 3);
  apply(g, 0, { type: 'buy', buys: {} });
  g.players[1].hand = [T(4, 0)];
  // P1이 4A: 회사0(3) vs 회사5(3) 동점 → 생존 회사 선택
  apply(g, 1, { type: 'place', tile: T(4, 0) });
  assert.equal(g.phase, 'survivor');
  apply(g, 1, { type: 'survivor', chain: 5 });
  // 회사0 인수, 주주 P0(3장) 단독 → 1위+3위 = 3000+1500 (최저 등급 3타일 $300)
  assert.equal(g.phase, 'dispose');
  assert.deepEqual(g.pending.queue, [0]);
  const before = g.players[0].cash;
  assert.equal(g.lastBonus[0].payouts[0].amount, 4500);
  apply(g, 0, { type: 'dispose', sell: 1, trade: 2 });
  assert.equal(g.players[0].cash, before + 300);
  assert.equal(g.players[0].shares[0], 0);
  assert.equal(g.players[0].shares[5], 1);
  assert.equal(g.phase, 'buy');
  assert.equal(chainSize(g, 5), 7);
  assert.equal(g.chains[0].active, false);
});

test('8번째 회사 금지, 안정 회사끼리 잇는 타일은 dead', () => {
  const g = blank();
  for (let c = 0; c < 7; c++) { g.chains[c] = { active: true, hq: T(1 + c, 8) }; g.board[T(1 + c, 8)] = c; }
  g.board[T(12, 0)] = IND;
  assert.equal(analyzeTile(g, T(11, 0)).legal, false);
  assert.equal(analyzeTile(g, T(11, 0)).type, 'found');
  const h = blank();
  h.chains[0] = { active: true, hq: 0 }; h.chains[1] = { active: true, hq: 12 };
  for (let c = 1; c <= 11; c++) { h.board[T(c, 0)] = 0; h.board[T(c, 2)] = 1; }
  assert.equal(analyzeTile(h, T(1, 1)).type, 'dead');
  assert.equal(canDeclareEnd(h), true);
});

test('잘못된 행동은 거부', () => {
  const g = blank();
  g.players[0].hand = [T(5, 5)];
  assert.throws(() => apply(g, 1, { type: 'place', tile: T(5, 5) }), GameError);
  assert.throws(() => apply(g, 0, { type: 'place', tile: T(6, 5) }), GameError);
  apply(g, 0, { type: 'place', tile: T(5, 5) });
  assert.throws(() => apply(g, 0, { type: 'buy', buys: { 0: 1 } }), GameError); // 보드에 없는 회사
});

test('하우스 룰: 안정 9타일·시작 자금·매수 한도', () => {
  const g = createGame({ players: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], rules: { safe: 9, end: 31, startCash: 8000, maxBuy: 2 }, rng: mulberry32(3) });
  assert.equal(g.players[0].cash, 8000);
  g.board.fill(null);
  g.chains[0] = { active: true, hq: 0 }; g.chains[1] = { active: true, hq: 24 };
  for (let c = 1; c <= 9; c++) { g.board[T(c, 0)] = 0; g.board[T(c, 2)] = 1; }
  assert.equal(analyzeTile(g, T(1, 1)).type, 'dead', '9타일이면 안정');
  assert.equal(canDeclareEnd(g), true);
  g.phase = 'buy';
  assert.throws(() => apply(g, g.turn, { type: 'buy', buys: { 0: 3 } }), GameError);
  const bad = createGame({ players: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], rules: { safe: 99, end: 5 } });
  assert.deepEqual(bad.rules, { safe: 11, end: 41, startCash: 6000, maxBuy: 3 }, '잘못된 값은 기본값');
});

test('비공개 모드: 남의 매수 내역은 기록에서 숨김', () => {
  const g = createGame({ players: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], openInfo: false, rng: mulberry32(5) });
  g.board.fill(null);
  g.chains[2] = { active: true, hq: T(1, 0) }; g.board[T(1, 0)] = 2; g.board[T(2, 0)] = 2;
  g.phase = 'buy';
  const pi = g.turn;
  apply(g, pi, { type: 'buy', buys: { 2: 2 } });
  const mine = viewFor(g, pi).log.at(-1).text, other = viewFor(g, (pi + 1) % 3).log.at(-1).text;
  assert.ok(mine.includes('네이버 2장'), mine);
  assert.ok(!other.includes('네이버') && other.includes('2장 매수'), other);
  assert.ok(viewFor(g, (pi + 1) % 3).lastBuy.text.includes('네이버 2장'), '방금 산 것은 한 번 알려 줌');
});

// ---- 무작위 시뮬레이션 ----
console.log('무작위 전체 게임');
function checkInvariants(g) {
  for (let c = 0; c < COMPANIES.length; c++) {
    const held = g.players.reduce((s, p) => s + p.shares[c], 0);
    assert.equal(held + g.bank[c], SHARES_PER_COMPANY, '주식 총수 보존');
    assert.equal(g.chains[c].active, chainSize(g, c) > 0 || false, '활성 회사 = 보드에 있음');
    if (g.chains[c].active && g.phase !== 'dispose' && g.phase !== 'defunctOrder' && g.phase !== 'survivor') {
      assert.ok(chainSize(g, c) >= 2);
    }
  }
  for (const p of g.players) assert.ok(p.cash >= 0, '현금은 음수가 될 수 없음');
  const inHands = g.players.reduce((s, p) => s + p.hand.length, 0);
  const onBoard = g.board.filter((v) => v !== null).length;
  const pendingTile = g.pending && g.pending.tile != null && g.board[g.pending.tile] === null ? 1 : 0;
  assert.equal(inHands + onBoard + g.pool.length + g.discards.length + pendingTile, TILE_COUNT, '타일 총수 보존');
  // 회사에 붙은 독립 건물이 없어야 함(합병/설립 진행 중 제외)
  if (g.phase === 'place' || g.phase === 'buy') {
    for (let t = 0; t < TILE_COUNT; t++) {
      if (g.board[t] !== IND) continue;
      const r = Math.floor(t / 12), col = t % 12;
      const nb = [col > 0 && t - 1, col < 11 && t + 1, r > 0 && t - 12, r < 8 && t + 12].filter((x) => x !== false);
      for (const n of nb) assert.ok(!(g.board[n] !== null && g.board[n] >= 0), '회사 옆 독립 건물');
    }
  }
}

function randomAction(g, rng) {
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const pi = g.phase === 'dispose' ? g.pending.queue[0] : g.turn;
  const p = g.players[pi];
  switch (g.phase) {
    case 'place': return [pi, { type: 'place', tile: pick(p.hand.filter((t) => analyzeTile(g, t).legal)) }];
    case 'found': return [pi, { type: 'found', chain: pick(g.chains.map((c, i) => (c.active ? -1 : i)).filter((i) => i >= 0)) }];
    case 'survivor':
    case 'defunctOrder': return [pi, { type: g.phase, chain: pick(g.pending.options) }];
    case 'dispose': {
      const d = g.pending.current, n = p.shares[d];
      const maxTrade = Math.min(Math.floor(n / 2), g.bank[g.pending.survivor]) * 2;
      const trade = Math.floor(rng() * (maxTrade / 2 + 1)) * 2;
      const sell = Math.floor(rng() * (n - trade + 1));
      return [pi, { type: 'dispose', sell, trade }];
    }
    case 'buy': {
      const buys = {};
      let cash = p.cash, left = MAX_BUY;
      for (let k = 0; k < MAX_BUY; k++) {
        const opts = g.chains.map((c, i) => i).filter((i) => g.chains[i].active && g.bank[i] - (buys[i] || 0) > 0);
        if (!opts.length || rng() < 0.2) break;
        const c = pick(opts);
        const price = sharePrice(chainSize(g, c), COMPANIES[c].tier);
        if (price > cash) break;
        buys[c] = (buys[c] || 0) + 1; cash -= price; left--;
      }
      const declareEnd = canDeclareEnd(g) && rng() < 0.3;
      return [pi, { type: 'buy', buys, declareEnd }];
    }
  }
  throw new Error('unknown phase ' + g.phase);
}

const stats = { games: 0, merges: 0, multi: 0, ties: 0, deadSwaps: 0, ends: {}, actions: 0 };
const GAMES = Number(process.env.GAMES || 3000);
for (let s = 0; s < GAMES; s++) {
  const rng = mulberry32(s + 1000);
  const n = 2 + (s % 5);
  const mode = s % 2 ? 'classic' : 'tycoon';
  const g = createGame({ players: Array.from({ length: n }, (_, i) => ({ id: 'x' + i, name: 'B' + i })), mode, openInfo: !!(s % 3), rng });
  let guard = 0;
  while (g.phase !== 'over') {
    const [pi, a] = randomAction(g, rng);
    if (a.type === 'place') {
      const an = analyzeTile(g, a.tile);
      if (an.type === 'merge') { stats.merges++; if (an.chains.length > 2) stats.multi++; }
    }
    if (a.type === 'survivor') stats.ties++;
    const before = g.discards.length;
    apply(g, pi, a);
    if (g.discards.length > before) stats.deadSwaps++;
    stats.actions++;
    checkInvariants(g);
    if (++guard > 5000) throw new Error('게임이 끝나지 않음 seed=' + s);
  }
  const why = g.log.some((l) => l.text.includes('종료를 선언')) ? '선언' : '타일 소진';
  stats.ends[why] = (stats.ends[why] || 0) + 1;
  // 종료 후 모든 주식은 은행으로 (또는 소멸 회사 주식은 0)
  for (const p of g.players) assert.ok(p.shares.every((x) => x === 0));
  // 돈의 흐름이 맞는지: 최종 현금 = 시작 + 보너스 + 매각 + 최종 정산 + 기타 − 매수
  for (const p of g.players) {
    const st = p.stats;
    assert.equal(p.cash, g.rules.startCash + st.bonus + st.sold + st.finalSale + st.other - st.spent, '돈의 흐름');
  }
  assert.equal(g.history.length >= 2, true);
  stats.games++;
}
passed++;
console.log(`  ok - ${stats.games}게임, 행동 ${stats.actions}회, 합병 ${stats.merges}회(3개 이상 ${stats.multi}), 동점 선택 ${stats.ties}, 죽은 타일 교체 ${stats.deadSwaps}, 종료 ${JSON.stringify(stats.ends)}`);
console.log(`\n${passed}개 통과`);
