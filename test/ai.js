// AI 검증: (1) AI끼리 수천 판을 두어 잘못된 행동이 없는지 (2) 무작위 봇보다 확실히 강한지
import assert from 'node:assert/strict';
import { createGame, apply, viewFor, analyzeTile, canDeclareEnd, chainSize } from '../game/engine.js';
import { decide } from '../game/ai.js';
import { COMPANIES, MAX_BUY, sharePrice } from '../shared/constants.js';

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomAction(g, rng) {
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const pi = g.phase === 'dispose' ? g.pending.queue[0] : g.turn;
  const p = g.players[pi];
  switch (g.phase) {
    case 'place': return { type: 'place', tile: pick(p.hand.filter((t) => analyzeTile(g, t).legal)) };
    case 'found': return { type: 'found', chain: pick(g.chains.map((c, i) => (c.active ? -1 : i)).filter((i) => i >= 0)) };
    case 'survivor': case 'defunctOrder': return { type: g.phase, chain: pick(g.pending.options) };
    case 'dispose': {
      const d = g.pending.current, n = p.shares[d];
      const trade = Math.floor(rng() * (Math.min(Math.floor(n / 2), g.bank[g.pending.survivor]) + 1)) * 2;
      return { type: 'dispose', sell: Math.floor(rng() * (n - trade + 1)), trade };
    }
    case 'buy': {
      const buys = {}; let cash = p.cash;
      for (let k = 0; k < MAX_BUY; k++) {
        const opts = g.chains.map((c, i) => i).filter((i) => g.chains[i].active && g.bank[i] - (buys[i] || 0) > 0);
        if (!opts.length || rng() < 0.2) break;
        const c = pick(opts); const price = sharePrice(chainSize(g, c), COMPANIES[c].tier);
        if (price > cash) break;
        buys[c] = (buys[c] || 0) + 1; cash -= price;
      }
      return { type: 'buy', buys, declareEnd: canDeclareEnd(g) && rng() < 0.3 };
    }
  }
}

function play(seed, n, aiSeats, mode, openInfo) {
  const rng = mulberry32(seed);
  const g = createGame({ players: Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i })), mode, openInfo, rng });
  const isAI = (pi) => aiSeats.includes(g.players[pi].id);
  let guard = 0;
  while (g.phase !== 'over') {
    const pi = g.phase === 'dispose' ? g.pending.queue[0] : g.turn;
    const a = isAI(pi) ? decide(viewFor(g, pi), rng) : randomAction(g, rng);
    apply(g, pi, a); // 잘못된 행동이면 GameError로 테스트 실패
    if (++guard > 5000) throw new Error('끝나지 않음 ' + seed);
  }
  return g.result.winners.map((i) => g.players[i].id);
}

// 1) AI만으로 여러 판
let n = 0;
for (let s = 0; s < 600; s++) {
  const players = 2 + (s % 5);
  play(s, players, Array.from({ length: players }, (_, i) => 'p' + i), s % 2 ? 'classic' : 'tycoon', !!(s % 3));
  n++;
}
console.log(`  ok - AI끼리 ${n}판, 잘못된 행동 없음`);

// 2) AI 1명 vs 무작위 봇 3명: 승률
let wins = 0, games = 0;
for (let s = 0; s < 600; s++) {
  const w = play(10000 + s, 4, ['p' + (s % 4)], s % 2 ? 'classic' : 'tycoon', !!(s % 3));
  if (w.includes('p' + (s % 4))) wins++;
  games++;
}
const rate = wins / games;
console.log(`  ok - AI(어려움) 1명 vs 무작위 3명: AI 승률 ${(rate * 100).toFixed(1)}% (무작위라면 25%)`);
assert.ok(rate > 0.6, 'AI 승률이 너무 낮음');

// 3) 난이도: 쉬움·보통·어려움이 한 판에서 맞붙으면 어려움 > 보통 > 쉬움
const levelWins = { easy: 0, normal: 0, hard: 0 };
const N = 900;
for (let s = 0; s < N; s++) {
  const rng = mulberry32(50000 + s);
  const levels = [['easy', 'normal', 'hard'], ['normal', 'hard', 'easy'], ['hard', 'easy', 'normal']][s % 3];
  const g = createGame({ players: levels.map((l, i) => ({ id: l, name: l })), mode: s % 2 ? 'classic' : 'tycoon', openInfo: !!(s % 4), rng });
  while (g.phase !== 'over') {
    const pi = g.phase === 'dispose' ? g.pending.queue[0] : g.turn;
    apply(g, pi, decide(viewFor(g, pi), rng, g.players[pi].id));
  }
  for (const w of g.result.winners) levelWins[g.players[w].id] += 1 / g.result.winners.length;
}
const pct = (k) => `${((levelWins[k] / N) * 100).toFixed(0)}%`;
console.log(`  ok - 난이도 대결 ${N}판 승률: 어려움 ${pct('hard')} · 보통 ${pct('normal')} · 쉬움 ${pct('easy')}`);
assert.ok(levelWins.hard > levelWins.normal && levelWins.normal > levelWins.easy, '난이도 순서가 맞지 않음');
