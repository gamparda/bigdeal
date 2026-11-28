// 빅딜 규칙 엔진. 서버에서만 실행되며 모든 행동을 검증한다.
// 상태(g)는 순수 데이터이고, apply(g, playerIndex, action)으로만 바뀐다.

import {
  COLS, ROWS, TILE_COUNT, COMPANIES, SAFE_SIZE, END_SIZE, SHARES_PER_COMPANY,
  START_CASH, HAND_SIZE, MAX_BUY, tileLabel, sharePrice, bonusAmounts,
} from '../shared/constants.js';

export const EMPTY = null;
export const IND = -1; // 회사에 속하지 않은 건물

export class GameError extends Error {}
const fail = (msg) => { throw new GameError(msg); };

const C = COMPANIES.length;
const cname = (c) => COMPANIES[c].name;

/** 받침에 따라 조사 선택: josa("구글", '이', '가') → "구글이" */
export function josa(word, withFinal, without) {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  const has = code >= 0 && code <= 11171 && code % 28 !== 0;
  return word + (has ? withFinal : without);
}

function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function neighbors(t) {
  const r = Math.floor(t / COLS), c = t % COLS, out = [];
  if (c > 0) out.push(t - 1);
  if (c < COLS - 1) out.push(t + 1);
  if (r > 0) out.push(t - COLS);
  if (r < ROWS - 1) out.push(t + COLS);
  return out;
}

export function chainSize(g, c) {
  let n = 0;
  for (const v of g.board) if (v === c) n++;
  return n;
}

export const isSafe = (g, c) => chainSize(g, c) >= g.rules.safe;

/** 하우스 룰(방장이 고름). 범위를 벗어나면 기본값으로 */
export const DEFAULT_RULES = { safe: SAFE_SIZE, end: END_SIZE, startCash: START_CASH, maxBuy: MAX_BUY };
export const RULE_CHOICES = {
  safe: [9, 11, 13],
  end: [31, 41, 51],
  startCash: [4000, 6000, 8000, 10000],
  maxBuy: [2, 3, 4],
};
export function normalizeRules(r = {}) {
  const out = { ...DEFAULT_RULES };
  for (const k of Object.keys(RULE_CHOICES)) if (RULE_CHOICES[k].includes(r[k])) out[k] = r[k];
  if (out.end <= out.safe) out.end = DEFAULT_RULES.end;
  return out;
}
export const activeChains = (g) => g.chains.map((ch, i) => (ch.active ? i : -1)).filter((i) => i >= 0);

/** 타일을 놓았을 때 일어날 일. legal=false면 지금은 놓을 수 없음. */
export function analyzeTile(g, t) {
  if (g.board[t] !== EMPTY) return { type: 'occupied', legal: false };
  const nb = neighbors(t).filter((n) => g.board[n] !== EMPTY);
  const chains = [...new Set(nb.map((n) => g.board[n]).filter((v) => v >= 0))];
  if (chains.length >= 2) {
    const safe = chains.filter((c) => isSafe(g, c));
    if (safe.length >= 2) return { type: 'dead', legal: false, chains };
    return { type: 'merge', legal: true, chains };
  }
  if (chains.length === 1) return { type: 'grow', legal: true, chains };
  if (nb.length > 0) {
    const avail = g.chains.some((ch) => !ch.active);
    return { type: 'found', legal: avail, blocked: !avail };
  }
  return { type: 'single', legal: true };
}

export function canDeclareEnd(g) {
  const act = activeChains(g);
  if (act.length === 0) return false;
  return act.some((c) => chainSize(g, c) >= g.rules.end) || act.every((c) => isSafe(g, c));
}

// owner/hidden: 비공개 모드에서 다른 사람에게는 hidden 문구만 보인다(매수·처리 내역)
function log(g, text, kind = 'info', owner = null, hidden = null) {
  const e = { n: ++g.logSeq, text, kind };
  if (hidden != null) { e.owner = owner; e.hidden = hidden; }
  g.log.push(e);
  if (g.log.length > 200) g.log.shift();
}

function draw(g) {
  return g.pool.length ? g.pool.pop() : null;
}

// 연결된 독립 건물을 회사 c로 흡수
function absorb(g, start, c) {
  g.board[start] = c;
  const stack = [start];
  while (stack.length) {
    const t = stack.pop();
    for (const n of neighbors(t)) {
      if (g.board[n] === IND) { g.board[n] = c; stack.push(n); }
    }
  }
}

/**
 * players: [{id, name}] (2~6명), mode: 'classic' | 'tycoon', openInfo: 보유 현황 공개 여부
 */
export function createGame({ players, mode = 'tycoon', openInfo = true, rng = Math.random, deck = null, preset = [], rules = {} }) {
  if (players.length < 2 || players.length > 6) fail('2~6명이 필요합니다.');
  const twoPlayer = players.length === 2;
  const g = {
    mode: twoPlayer ? 'classic' : mode,
    openInfo,
    rules: normalizeRules(rules),
    history: [], // 차례마다 플레이어별 순자산(현금+주식 평가액)
    lastBuy: null, // 가장 최근 매수(비공개 모드에서 한 번만 알려 줌)
    twoPlayer,
    board: Array(TILE_COUNT).fill(EMPTY),
    pool: deck ? [...deck] : shuffle([...Array(TILE_COUNT).keys()], rng), // deck: 튜토리얼용 고정 순서(끝이 맨 위)
    discards: [],
    bank: COMPANIES.map(() => SHARES_PER_COMPANY),
    chains: COMPANIES.map(() => ({ active: false, hq: null })),
    players: [],
    turn: 0,
    phase: 'place',
    pending: null,
    declaredEnd: false,
    lastTile: null,
    lastBonus: [],
    result: null,
    log: [],
    logSeq: 0,
    version: 0,
  };
  Object.defineProperty(g, 'rng', { value: rng, enumerable: false });
  for (const t of preset) g.board[t] = IND; // 튜토리얼용으로 미리 놓아 둔 건물

  // 순서 정하기: 각자 1장씩 뽑아 보드에 놓고 1A에 가까운 순서(행 우선)
  const draws = players.map((p) => ({ p, tile: draw(g) }));
  for (const d of draws) {
    g.board[d.tile] = IND;
    log(g, `${d.p.name}: 순서 정하기로 ${tileLabel(d.tile)} 배치`);
  }
  draws.sort((a, b) => a.tile - b.tile);
  g.players = draws.map(({ p }) => ({
    id: p.id, name: p.name, cash: g.rules.startCash, shares: COMPANIES.map(() => 0), hand: [],
    stats: { bonus: 0, sold: 0, spent: 0, finalSale: 0, other: 0, founded: 0, merges: 0, best: null },
  }));
  snapshot(g);
  for (const p of g.players) for (let i = 0; i < HAND_SIZE; i++) p.hand.push(draw(g));
  log(g, `게임 시작! ${g.players.map((p) => p.name).join(' → ')} 순서로 진행합니다.`, 'big');
  startTurn(g);
  return g;
}

function cur(g) { return g.players[g.turn]; }

function startTurn(g) {
  g.lastBonus = [];
  // 아무도 타일을 놓을 수 없고 더미도 비면 자동 종료
  const anyLegal = g.players.some((p) => p.hand.some((t) => analyzeTile(g, t).legal));
  if (!anyLegal && g.pool.length === 0) {
    log(g, '더 이상 놓을 수 있는 타일이 없어 게임이 끝납니다.', 'big');
    endGame(g);
    return;
  }
  const p = cur(g);
  if (p.hand.some((t) => analyzeTile(g, t).legal)) {
    g.phase = 'place';
  } else {
    log(g, `${p.name}: 놓을 수 있는 타일이 없어 배치를 건너뜁니다.`);
    g.phase = 'buy';
  }
  g.pending = null;
}

// ---------- 행동 ----------

export function apply(g, pi, action) {
  if (g.phase === 'over') fail('게임이 끝났습니다.');
  const handler = HANDLERS[action?.type];
  if (!handler) fail('알 수 없는 행동입니다.');
  const actor = g.phase === 'dispose' ? g.pending.queue[0] : g.turn;
  if (pi !== actor) fail('지금은 당신의 차례가 아닙니다.');
  handler(g, pi, action);
  g.version++;
}

const HANDLERS = {
  place(g, pi, { tile }) {
    if (g.phase !== 'place') fail('지금은 타일을 놓을 수 없습니다.');
    const p = g.players[pi];
    if (!p.hand.includes(tile)) fail('가지고 있지 않은 타일입니다.');
    const a = analyzeTile(g, tile);
    if (!a.legal) {
      if (a.type === 'dead') fail('안정된 회사끼리는 합병할 수 없어 놓을 수 없는 타일입니다.');
      if (a.type === 'found') fail('회사가 이미 7개라 새 회사를 세울 수 없습니다.');
      fail('놓을 수 없는 타일입니다.');
    }
    p.hand.splice(p.hand.indexOf(tile), 1);
    g.lastTile = tile;
    log(g, `${p.name}: ${tileLabel(tile)} 배치`);

    if (a.type === 'single') {
      g.board[tile] = IND;
      toBuy(g);
    } else if (a.type === 'grow') {
      absorb(g, tile, a.chains[0]);
      toBuy(g);
    } else if (a.type === 'found') {
      g.board[tile] = IND;
      g.phase = 'found';
      g.pending = { tile };
    } else if (a.type === 'merge') {
      g.board[tile] = IND; // 합병 중에는 크기에 세지 않는다
      const sizes = {};
      for (const c of a.chains) sizes[c] = chainSize(g, c);
      const max = Math.max(...a.chains.map((c) => sizes[c]));
      const top = a.chains.filter((c) => sizes[c] === max);
      g.pending = { tile, chains: a.chains, sizes, survivor: null, remaining: [], current: null, queue: [] };
      if (top.length > 1) {
        g.phase = 'survivor';
        g.pending.options = top;
      } else {
        beginMerge(g, top[0]);
      }
    }
  },

  found(g, pi, { chain }) {
    if (g.phase !== 'found') fail('지금은 회사를 세울 수 없습니다.');
    if (!(chain >= 0 && chain < C) || g.chains[chain].active) fail('세울 수 없는 회사입니다.');
    const p = g.players[pi];
    const { tile } = g.pending;
    absorb(g, tile, chain);
    g.chains[chain] = { active: true, hq: tile };
    const size = chainSize(g, chain);
    let bonus;
    if (g.bank[chain] > 0) {
      g.bank[chain]--;
      p.shares[chain]++;
      bonus = '설립 보너스 주식 1장';
    } else {
      const v = sharePrice(size, COMPANIES[chain].tier);
      p.cash += v;
      p.stats.other += v;
      bonus = `남은 주식이 없어 설립 보너스 $${v.toLocaleString()}`;
    }
    p.stats.founded++;
    log(g, `${p.name}: ${cname(chain)} 설립 (${size}타일), ${bonus}`, 'big');
    toBuy(g);
  },

  survivor(g, pi, { chain }) {
    if (g.phase !== 'survivor') fail('지금은 고를 수 없습니다.');
    if (!g.pending.options.includes(chain)) fail('고를 수 없는 회사입니다.');
    beginMerge(g, chain);
  },

  defunctOrder(g, pi, { chain }) {
    if (g.phase !== 'defunctOrder') fail('지금은 고를 수 없습니다.');
    if (!g.pending.options.includes(chain)) fail('고를 수 없는 회사입니다.');
    processDefunct(g, chain);
  },

  dispose(g, pi, { sell = 0, trade = 0 }) {
    if (g.phase !== 'dispose') fail('지금은 주식을 처리할 수 없습니다.');
    const pd = g.pending;
    const p = g.players[pi];
    const d = pd.current, s = pd.survivor;
    if (!Number.isInteger(sell) || !Number.isInteger(trade) || sell < 0 || trade < 0) fail('잘못된 수량입니다.');
    if (trade % 2) fail('교환은 2장 단위로만 할 수 있습니다.');
    if (sell + trade > p.shares[d]) fail('가진 주식보다 많습니다.');
    if (trade / 2 > g.bank[s]) fail(`${cname(s)} 주식이 ${g.bank[s]}장밖에 남지 않았습니다.`);
    const price = sharePrice(pd.sizes[d], COMPANIES[d].tier);
    p.cash += sell * price;
    p.stats.sold += sell * price;
    p.shares[d] -= sell + trade;
    g.bank[d] += sell + trade;
    p.shares[s] += trade / 2;
    g.bank[s] -= trade / 2;
    const keep = p.shares[d];
    const parts = [];
    if (sell) parts.push(`${sell}장 매각(+$${(sell * price).toLocaleString()})`);
    if (trade) parts.push(`${trade}장을 ${cname(s)} ${trade / 2}장으로 교환`);
    if (keep) parts.push(`${keep}장 보관`);
    log(g, `${p.name}: ${cname(d)} 주식 ${parts.join(', ')}`, 'info', pi, `${p.name}: ${cname(d)} 주식 처리 완료`);
    pd.queue.shift();
    if (pd.queue.length === 0) nextDefunct(g);
  },

  buy(g, pi, { buys = {}, declareEnd = false }) {
    if (g.phase !== 'buy') fail('지금은 주식을 살 수 없습니다.');
    const p = g.players[pi];
    let total = 0, cost = 0;
    const list = [];
    for (const [k, v] of Object.entries(buys)) {
      const c = Number(k), n = v;
      if (!Number.isInteger(c) || c < 0 || c >= C) fail('잘못된 회사입니다.');
      if (!Number.isInteger(n) || n < 0) fail('잘못된 수량입니다.');
      if (n === 0) continue;
      if (!g.chains[c].active) fail(`${josa(cname(c), '은', '는')} 보드에 없는 회사입니다.`);
      if (n > g.bank[c]) fail(`${cname(c)} 주식이 ${g.bank[c]}장밖에 없습니다.`);
      total += n;
      const price = sharePrice(chainSize(g, c), COMPANIES[c].tier);
      cost += n * price;
      list.push([c, n, price]);
    }
    if (total > g.rules.maxBuy) fail(`한 턴에 ${g.rules.maxBuy}장까지만 살 수 있습니다.`);
    if (cost > p.cash) fail('돈이 부족합니다.');
    if (declareEnd && !canDeclareEnd(g)) fail('아직 게임 종료를 선언할 수 없습니다.');
    for (const [c, n] of list) {
      g.bank[c] -= n;
      p.shares[c] += n;
    }
    p.cash -= cost;
    p.stats.spent += cost;
    if (list.length) {
      const what = list.map(([c, n]) => `${cname(c)} ${n}장`).join(', ');
      log(g, `${p.name}: ${what} 매수 (-$${cost.toLocaleString()})`, 'info', pi, `${p.name}: 주식 ${total}장 매수`);
      g.lastBuy = { seq: g.logSeq, pi, text: `${p.name}: ${what} 매수` };
    }
    if (declareEnd) {
      log(g, `${p.name}: 게임 종료를 선언했습니다!`, 'big');
      endGame(g);
      return;
    }
    endTurn(g);
  },
};

function toBuy(g) {
  g.phase = 'buy';
  g.pending = null;
}

function beginMerge(g, survivor) {
  const pd = g.pending;
  pd.survivor = survivor;
  pd.remaining = pd.chains.filter((c) => c !== survivor);
  const p = cur(g);
  p.stats.merges++;
  log(g, `${p.name}: 합병! ${josa(cname(survivor), '이', '가')} ${josa(pd.remaining.map(cname).join(', '), '을', '를')} 인수합니다.`, 'big');
  nextDefunct(g);
}

function nextDefunct(g) {
  const pd = g.pending;
  if (pd.current !== null) {
    pd.remaining = pd.remaining.filter((c) => c !== pd.current);
    pd.current = null;
  }
  if (pd.remaining.length === 0) return finishMerge(g);
  const max = Math.max(...pd.remaining.map((c) => pd.sizes[c]));
  const tied = pd.remaining.filter((c) => pd.sizes[c] === max);
  if (tied.length > 1) {
    g.phase = 'defunctOrder';
    pd.options = tied;
  } else {
    processDefunct(g, tied[0]);
  }
}

function processDefunct(g, d) {
  const pd = g.pending;
  pd.current = d;
  pd.options = null;
  payBonuses(g, d, pd.sizes[d], '합병');
  // 합병한 사람부터 시계방향, 주식을 가진 사람만
  const n = g.players.length;
  pd.queue = [];
  for (let k = 0; k < n; k++) {
    const i = (g.turn + k) % n;
    if (g.players[i].shares[d] > 0) pd.queue.push(i);
  }
  if (pd.queue.length === 0) return nextDefunct(g);
  g.phase = 'dispose';
}

function finishMerge(g) {
  const pd = g.pending;
  const s = pd.survivor;
  for (const d of pd.chains) {
    if (d === s) continue;
    for (let t = 0; t < TILE_COUNT; t++) if (g.board[t] === d) g.board[t] = s;
    g.chains[d] = { active: false, hq: null };
  }
  absorb(g, pd.tile, s);
  log(g, `합병 완료: ${josa(cname(s), '이', '가')} ${chainSize(g, s)}타일이 되었습니다.`);
  toBuy(g);
}

/** 순위별 보너스 계산(순수 함수). holders: [{idx, count}] */
export function computeBonuses(holders, amounts, mode) {
  const hs = holders.filter((h) => h.count > 0).sort((a, b) => b.count - a.count);
  const out = [];
  if (hs.length === 0) return out;
  const roundUp = (x) => Math.ceil(x / 100) * 100;
  if (hs.length === 1) {
    const total = mode === 'classic' ? amounts[0] + amounts[1] : amounts[0] + amounts[2];
    out.push({ idx: hs[0].idx, count: hs[0].count, amount: total });
    return out;
  }
  let pos = 0;
  while (pos < hs.length) {
    const cnt = hs[pos].count;
    const group = hs.filter((h) => h.count === cnt);
    let total = 0;
    for (let k = pos; k < pos + group.length; k++) total += amounts[k] || 0;
    const each = total > 0 ? roundUp(total / group.length) : 0;
    for (const h of group) out.push({ idx: h.idx, count: h.count, amount: each });
    pos += group.length;
  }
  return out;
}

function marketHolding(g) {
  // 2인 게임: 더미에서 타일을 뽑아 숫자만큼 은행이 가진 것으로 본다
  if (g.pool.length === 0) return 1 + Math.floor(g.rng() * COLS);
  const t = g.pool.pop();
  const count = (t % COLS) + 1;
  g.pool.push(t);
  shuffle(g.pool, g.rng);
  return count;
}

function payBonuses(g, c, size, reason) {
  const holders = g.players.map((p, idx) => ({ idx, count: p.shares[c] }));
  if (g.twoPlayer) holders.push({ idx: -1, count: marketHolding(g) });
  const amounts = bonusAmounts(size, COMPANIES[c].tier, g.mode);
  const res = computeBonuses(holders, amounts, g.mode);
  for (const r of res) {
    if (r.idx < 0 || !r.amount) continue;
    const st = g.players[r.idx].stats;
    g.players[r.idx].cash += r.amount;
    st.bonus += r.amount;
    if (!st.best || r.amount > st.best.amount) st.best = { amount: r.amount, chain: c, size, reason };
  }
  g.lastBonus.push({ chain: c, size, reason, payouts: res });
  const txt = res.filter((r) => r.amount > 0)
    .map((r) => `${r.idx < 0 ? '은행' : g.players[r.idx].name} +$${r.amount.toLocaleString()}`);
  log(g, `${cname(c)} 주주 보너스(${size}타일): ${txt.length ? txt.join(', ') : '주주 없음'}`, 'money');
}

function endTurn(g) {
  const p = cur(g);
  const t = draw(g);
  if (t !== null) p.hand.push(t);
  // 안정 회사끼리 잇는 타일은 버리고 새로 뽑는다(새로 뽑은 것은 다음 턴까지 대기)
  const dead = p.hand.filter((x) => analyzeTile(g, x).type === 'dead');
  if (dead.length) {
    p.hand = p.hand.filter((x) => !dead.includes(x));
    g.discards.push(...dead);
    for (let i = 0; i < dead.length; i++) {
      const n = draw(g);
      if (n !== null) p.hand.push(n);
    }
    log(g, `${p.name}: 놓을 수 없는 타일 ${dead.map(tileLabel).join(', ')} 버리고 새로 뽑음`);
  }
  g.turn = (g.turn + 1) % g.players.length;
  snapshot(g);
  startTurn(g);
}

/** 순자산 기록(결과 화면 그래프용) */
function snapshot(g) {
  const price = g.chains.map((ch, c) => (ch.active ? sharePrice(chainSize(g, c), COMPANIES[c].tier) : 0));
  g.history.push(g.players.map((p) => p.cash + p.shares.reduce((s, n, c) => s + n * price[c], 0)));
}

function endGame(g) {
  g.lastBonus = [];
  for (const c of activeChains(g)) payBonuses(g, c, chainSize(g, c), '최종');
  for (const p of g.players) {
    for (let c = 0; c < C; c++) {
      const n = p.shares[c];
      if (!n) continue;
      // 보드에 없는 회사 주식은 가치 0
      if (g.chains[c].active) {
        const v = n * sharePrice(chainSize(g, c), COMPANIES[c].tier);
        p.cash += v;
        p.stats.finalSale += v;
      }
      g.bank[c] += n;
      p.shares[c] = 0;
    }
  }
  const ranking = g.players.map((p, idx) => ({ idx, name: p.name, cash: p.cash }))
    .sort((a, b) => b.cash - a.cash);
  const top = ranking[0].cash;
  g.result = { ranking, winners: ranking.filter((r) => r.cash === top).map((r) => r.idx) };
  g.phase = 'over';
  g.pending = null;
  g.history.push(g.players.map((p) => p.cash));
  log(g, `게임 종료! 승리: ${g.result.winners.map((i) => g.players[i].name).join(', ')} ($${top.toLocaleString()})`, 'big');
}

// ---------- 플레이어별 화면 데이터 ----------

export function viewFor(g, pi) {
  const showAll = g.openInfo || g.phase === 'over';
  const chains = g.chains.map((ch, c) => {
    const size = chainSize(g, c);
    return {
      active: ch.active, hq: ch.hq, size, safe: size >= g.rules.safe,
      price: ch.active ? sharePrice(size, COMPANIES[c].tier) : 0,
      bank: g.bank[c],
    };
  });
  const me = pi >= 0 ? g.players[pi] : null;
  let actor = null;
  if (g.phase === 'dispose') actor = g.pending.queue[0];
  else if (g.phase !== 'over') actor = g.turn;
  let pending = null;
  if (g.pending) {
    const pd = g.pending;
    pending = {
      tile: pd.tile, options: pd.options || null, survivor: pd.survivor ?? null,
      current: pd.current ?? null, sizes: pd.sizes || null, chains: pd.chains || null,
      queue: pd.queue || null,
    };
  }
  return {
    you: pi,
    mode: g.mode,
    openInfo: g.openInfo,
    twoPlayer: g.twoPlayer,
    rules: g.rules,
    board: g.board,
    chains,
    players: g.players.map((p, i) => ({
      name: p.name,
      cash: showAll || i === pi ? p.cash : null,
      shares: showAll || i === pi ? p.shares : null,
      handCount: p.hand.length,
    })),
    hand: me ? me.hand.map((t) => ({ tile: t, ...analyzeTile(g, t) })) : [],
    turn: g.turn,
    actor,
    phase: g.phase,
    pending,
    poolCount: g.pool.length,
    canDeclareEnd: g.phase === 'buy' && canDeclareEnd(g),
    lastTile: g.lastTile,
    lastBonus: g.lastBonus,
    result: g.result,
    log: g.log.slice(-60).map((e) => (e.hidden != null && !showAll && e.owner !== pi
      ? { n: e.n, text: e.hidden, kind: e.kind } : { n: e.n, text: e.text, kind: e.kind })),
    // 비공개 모드: 방금 산 주식은 실제 보드게임처럼 한 번만 알려 준다(기록에는 남지 않음)
    lastBuy: !g.openInfo && g.lastBuy ? g.lastBuy : null,
    stats: g.phase === 'over' ? g.players.map((p) => p.stats) : null,
    history: g.phase === 'over' ? g.history : null,
    version: g.version,
  };
}
