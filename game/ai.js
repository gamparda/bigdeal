// 빅딜 AI. 사람과 똑같이 viewFor()로 받은 "자기 화면"만 보고 결정한다(비공개 모드에서 남의 주식을 훔쳐보지 않음).
// 합병 보너스 기대값, 대주주 경쟁, 주가 상승을 따져 점수가 가장 높은 행동을 고른다.
import { COMPANIES, SHARES_PER_COMPANY, END_SIZE, sharePrice, bonusAmounts } from '../shared/constants.js';
import { computeBonuses } from './engine.js';

const tier = (c) => COMPANIES[c].tier;

/** 회사 c의 플레이어별 보유량. 비공개면 남은 주식을 다른 사람들에게 고르게 나눠 추정 */
function holdings(v, c) {
  const n = v.players.length;
  const mine = v.players[v.you].shares[c];
  if (v.players.every((p) => p.shares)) return v.players.map((p) => p.shares[c]);
  const othersTotal = Math.max(0, SHARES_PER_COMPANY - v.chains[c].bank - mine);
  return v.players.map((p, i) => (i === v.you ? mine : othersTotal / (n - 1)));
}

/** 회사 c가 size 크기로 지금 정산되면 내가 받을 보너스 (내 주식을 extra만큼 더 가졌다고 가정 가능) */
function myBonus(v, c, size, extra = 0) {
  const hs = holdings(v, c).map((count, idx) => ({ idx, count: idx === v.you ? count + extra : count }));
  if (v.twoPlayer) hs.push({ idx: -1, count: 4 }); // 2인 게임: 은행의 가상 주주(평균 기대값 근사)
  const res = computeBonuses(hs, bonusAmounts(size, tier(c), v.mode), v.mode);
  return res.find((r) => r.idx === v.you)?.amount || 0;
}

const myShares = (v, c) => v.players[v.you].shares[c];

/** 게임 후반 정도(0~1): 큰 회사가 많고 남은 타일이 적을수록 높다 */
function lateness(v) {
  const maxSize = Math.max(0, ...v.chains.map((c) => (c.active ? c.size : 0)));
  const bySize = Math.min(1, maxSize / (v.rules.end * 0.85));
  const byPool = 1 - Math.min(1, v.poolCount / 80);
  return Math.max(bySize, byPool * 0.9);
}

// ---------------------------------------------------------------- 타일 놓기
function scorePlacement(v, x) {
  const late = lateness(v);
  switch (x.type) {
    case 'single': return 0;
    case 'found': {
      const best = v.chains.map((ch, c) => (ch.active ? -1 : c)).filter((c) => c >= 0)
        .reduce((m, c) => Math.max(m, myShares(v, c) * sharePrice(2, tier(c))), 0);
      return 450 + best - late * 200;
    }
    case 'grow': {
      const c = x.chains[0], ch = v.chains[c];
      const gain = (sharePrice(ch.size + 1, tier(c)) - ch.price) * myShares(v, c);
      // 내가 대주주인 회사가 안정(11타일)에 가까워지는 건 손해일 수 있다(인수 보너스를 못 받음)
      const nearSafe = !ch.safe && ch.size + 1 >= v.rules.safe ? -150 : 0;
      return gain + (myShares(v, c) > 0 ? 40 : -20) + nearSafe * (myBonus(v, c, ch.size) > 0 ? 1 : 0);
    }
    case 'merge': {
      const sizes = x.chains.map((c) => v.chains[c].size);
      const max = Math.max(...sizes);
      // 동점이면 내가 고를 수 있으니 나에게 가장 좋은 생존 회사를 가정
      let best = -Infinity;
      for (const s of x.chains.filter((c) => v.chains[c].size === max)) {
        const defuncts = x.chains.filter((c) => c !== s);
        const total = sizes.reduce((a, b) => a + b, 0) + 1;
        let val = 0;
        for (const d of defuncts) val += myBonus(v, d, v.chains[d].size) + myShares(v, d) * v.chains[d].price * 0.9;
        val += (sharePrice(total, tier(s)) - v.chains[s].price) * myShares(v, s);
        best = Math.max(best, val);
      }
      return 200 + best;
    }
    default: return -1e9;
  }
}

function decidePlace(v, rng, noise) {
  const legal = v.hand.filter((x) => x.legal);
  let best = null, bestScore = -Infinity;
  for (const x of legal) {
    const s = scorePlacement(v, x) + rng() * noise;
    if (s > bestScore) { bestScore = s; best = x; }
  }
  return { type: 'place', tile: best.tile };
}

// ---------------------------------------------------------------- 회사 고르기
function decideFound(v) {
  const free = v.chains.map((ch, c) => (ch.active ? -1 : c)).filter((c) => c >= 0);
  // 예전에 보관해 둔 주식이 있으면 그 회사를 다시 세운다
  const kept = free.filter((c) => myShares(v, c) > 0).sort((a, b) => myShares(v, b) - myShares(v, a));
  if (kept.length) return { type: 'found', chain: kept[0] };
  // 아니면 가장 비싼 등급(보너스가 크다)
  free.sort((a, b) => tier(b) - tier(a) || a - b);
  return { type: 'found', chain: free[0] };
}

function decideSurvivor(v) {
  const pd = v.pending;
  let best = pd.options[0], bestVal = -Infinity;
  for (const s of pd.options) {
    let val = myShares(v, s) * 100;
    for (const d of pd.chains) if (d !== s) val += myBonus(v, d, pd.sizes[d]);
    if (val > bestVal) { bestVal = val; best = s; }
  }
  return { type: v.phase, chain: best };
}

// ---------------------------------------------------------------- 인수된 주식 처리
function decideDispose(v) {
  const pd = v.pending, d = pd.current, s = pd.survivor;
  const have = myShares(v, d);
  const pD = sharePrice(pd.sizes[d], tier(d));
  const survSize = pd.chains.reduce((a, c) => a + pd.sizes[c], 1);
  const pS = sharePrice(survSize, tier(s));
  let trade = 0;
  if (pS >= pD * 1.5 || v.chains[s].bank > 0 && myShares(v, s) > 0) {
    trade = Math.min(Math.floor(have / 2), v.chains[s].bank) * 2;
  }
  let sell = have - trade;
  // 나중에 같은 회사가 다시 세워질 가능성이 있고 돈이 넉넉하면 조금 보관
  const freeSlots = v.chains.filter((c) => !c.active).length;
  if (sell >= 3 && freeSlots >= 2 && v.players[v.you].cash > 4000 && lateness(v) < 0.5) sell -= 2;
  return { type: 'dispose', sell, trade };
}

// ---------------------------------------------------------------- 주식 사기
function shareValue(v, c, extra) {
  const ch = v.chains[c];
  const late = lateness(v);
  // 인수될 가능성: 작고 안정되지 않은 회사일수록 높음
  const pMerge = ch.safe ? 0 : Math.max(0.15, 0.75 - ch.size / 20) * (1 - late * 0.5);
  // 끝까지 살아남아 최종 정산될 가능성
  const pEnd = ch.safe ? 0.9 : Math.min(0.8, ch.size / 25) * late + 0.05;
  const futureSize = ch.safe ? ch.size + 6 : ch.size + 3;
  const bonusDelta = myBonus(v, c, futureSize, extra + 1) - myBonus(v, c, futureSize, extra);
  const appreciation = (sharePrice(futureSize, tier(c)) - ch.price) * 0.6;
  return bonusDelta * (pMerge + pEnd) + appreciation;
}

function decideBuy(v, rng, level) {
  const me = v.players[v.you];
  const late = lateness(v);
  const reserve = late > 0.7 ? 0 : 400 + 600 * (1 - late);
  let budget = me.cash - reserve;
  const buys = {};
  const fuzz = level === 'normal' ? 1.4 : 0; // 보통: 판단에 흔들림을 줘서 가끔 덜 좋은 주식을 산다
  for (let k = 0; k < v.rules.maxBuy; k++) {
    let best = -1, bestEff = 0.15;
    for (let c = 0; c < COMPANIES.length; c++) {
      const ch = v.chains[c];
      const already = buys[c] || 0;
      if (!ch.active || ch.bank - already <= 0 || ch.price > budget) continue;
      const eff = shareValue(v, c, already) / ch.price * (1 + (rng() - 0.5) * fuzz);
      if (eff > bestEff) { bestEff = eff; best = c; }
    }
    if (best < 0) break;
    buys[best] = (buys[best] || 0) + 1;
    budget -= v.chains[best].price;
  }
  return { type: 'buy', buys, declareEnd: shouldEnd(v) };
}

// ---------------------------------------------------------------- 쉬움: 규칙만 아는 초보
function decideEasy(v, rng) {
  const pick = (a) => a[Math.floor(rng() * a.length)];
  const me = v.players[v.you];
  switch (v.phase) {
    case 'place': return rng() < 0.6 ? { type: 'place', tile: pick(v.hand.filter((x) => x.legal)).tile } : decidePlace(v, rng, 30);
    case 'found': return { type: 'found', chain: pick(v.chains.map((c, i) => (c.active ? -1 : i)).filter((i) => i >= 0)) };
    case 'survivor': case 'defunctOrder': return { type: v.phase, chain: pick(v.pending.options) };
    case 'dispose': return { type: 'dispose', sell: me.shares[v.pending.current], trade: 0 };
    case 'buy': {
      const buys = {};
      let cash = me.cash;
      const n = Math.floor(rng() * (v.rules.maxBuy + 1));
      for (let k = 0; k < n; k++) {
        const opts = v.chains.map((c, i) => i).filter((i) => v.chains[i].active && v.chains[i].bank - (buys[i] || 0) > 0 && v.chains[i].price <= cash);
        if (!opts.length) break;
        const c = pick(opts);
        buys[c] = (buys[c] || 0) + 1;
        cash -= v.chains[c].price;
      }
      return { type: 'buy', buys, declareEnd: v.canDeclareEnd && rng() < 0.4 };
    }
    default: return null;
  }
}

export const AI_LEVELS = { easy: '쉬움', normal: '보통', hard: '어려움' };

/** 지금 끝내면 내가 1등일 것 같으면 종료 선언 */
function shouldEnd(v) {
  if (!v.canDeclareEnd) return false;
  const worth = (i) => {
    const p = v.players[i];
    if (p.cash == null || !p.shares) return null;
    let w = p.cash;
    v.chains.forEach((ch, c) => {
      if (!ch.active) return;
      w += p.shares[c] * ch.price;
      const hs = holdings(v, c).map((count, idx) => ({ idx, count }));
      w += computeBonuses(hs, bonusAmounts(ch.size, tier(c), v.mode), v.mode).find((r) => r.idx === i)?.amount || 0;
    });
    return w;
  };
  const mine = worth(v.you);
  const others = v.players.map((_, i) => (i === v.you ? null : worth(i))).filter((x) => x != null);
  if (!others.length) return true; // 비공개라 알 수 없으면 조건이 되는 대로 끝낸다
  return mine >= Math.max(...others);
}

/** v = viewFor(game, playerIndex), level: 'easy' | 'normal' | 'hard'. 엔진에 넘길 행동을 돌려준다. */
export function decide(v, rng = Math.random, level = 'hard') {
  if (level === 'easy') return decideEasy(v, rng);
  switch (v.phase) {
    case 'place': return decidePlace(v, rng, level === 'normal' ? 1200 : 30);
    case 'found': return decideFound(v);
    case 'survivor':
    case 'defunctOrder': return decideSurvivor(v);
    case 'dispose': return decideDispose(v);
    case 'buy': return decideBuy(v, rng, level);
    default: return null;
  }
}

export { END_SIZE };
