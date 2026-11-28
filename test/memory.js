// 방 하나가 메모리를 얼마나 쓰는지 측정: node --expose-gc test/memory.js
import { createGame, apply, viewFor } from '../game/engine.js';
import { decide } from '../game/ai.js';

const N = Number(process.env.ROOMS || 1000);
const gc = globalThis.gc;
if (!gc) { console.error('node --expose-gc test/memory.js 로 실행하세요'); process.exit(1); }

function midGame(seed) {
  const g = createGame({ players: Array.from({ length: 6 }, (_, i) => ({ id: 'p' + i + '_' + seed, name: '플레이어' + i })), mode: 'tycoon' });
  // 게임 중반까지 진행(기록·보드가 가장 큰 상태에 가깝게)
  for (let k = 0; k < 120 && g.phase !== 'over'; k++) {
    const pi = g.phase === 'dispose' ? g.pending.queue[0] : g.turn;
    apply(g, pi, decide(viewFor(g, pi)));
  }
  return g;
}

gc(); gc();
const before = process.memoryUsage().heapUsed;
const rooms = [];
for (let i = 0; i < N; i++) {
  const chat = Array.from({ length: 60 }, (_, k) => ({ n: k, t: Date.now(), name: '플레이어' + (k % 6), text: '채팅 메시지 예시입니다 '.repeat(4) }));
  rooms.push({ code: 'R' + i, members: Array.from({ length: 6 }, (_, k) => ({ token: 't' + k, name: 'n' + k, online: true })), chat, game: midGame(i) });
}
gc(); gc();
const after = process.memoryUsage().heapUsed;
const per = (after - before) / N / 1024;
console.log(`방 ${N}개(6인, 게임 중반, 채팅 60개): 힙 +${((after - before) / 2 ** 20).toFixed(1)}MB → 방당 약 ${per.toFixed(1)}KB`);
if (!rooms.length) console.log('');
