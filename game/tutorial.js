// 튜토리얼용 고정 판: 사람 1명 + AI 2명.
// 사람이 순서대로 3B(설립) → 7B(두 번째 설립) → 4B(성장) → 5B(합병)를 두게 되어 있고,
// AI 타일은 보드 아래쪽(F~I줄)에만 있어서 연습 구역(B줄)을 건드리지 않는다.
import { COLS, TILE_COUNT } from '../shared/constants.js';

const T = (label) => {
  const m = /^(\d+)([A-I])$/.exec(label);
  return 'ABCDEFGHI'.indexOf(m[2]) * COLS + Number(m[1]) - 1;
};

export const TUTORIAL_TILES = { first: '3B', second: '7B', grow: '4B', merge: '5B' };

export function tutorialSetup(rng = Math.random) {
  const preset = [T('6B')];
  const order = [T('2B'), T('9H'), T('11C')]; // 참가 순서: 사람, AI1, AI2 → 사람이 1A에 가장 가까워 먼저 시작
  const human = ['3B', '7B', '4B', '5B', '10E', '12G'].map(T);
  const used = new Set([...preset, ...order, ...human]);
  const far = [];
  for (let t = 5 * COLS; t < TILE_COUNT; t++) if (!used.has(t)) far.push(t); // F~I줄
  for (let i = far.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [far[i], far[j]] = [far[j], far[i]]; }
  const ai2 = far.slice(0, 6), ai1 = far.slice(6, 12), laterFar = far.slice(12, 30);
  const taken = new Set([...used, ...ai1, ...ai2, ...laterFar]);
  const rest = [];
  for (let t = 0; t < TILE_COUNT; t++) if (!taken.has(t)) rest.push(t);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  // 뽑히는 순서: 순서 정하기 3장 → 손패(사람, AI2, AI1 순; 1A에 가까운 순) → 이후 뽑기(처음엔 먼 타일부터)
  const sequence = [...order, ...human, ...ai2, ...ai1, ...laterFar, ...rest];
  return { deck: sequence.reverse(), preset };
}
