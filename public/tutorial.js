// 튜토리얼 안내 단계. 서버가 고정된 판(game/tutorial.js)을 만들어 주므로
// 3B → 7B → 4B → 5B 순서로 두면 설립 → 두 번째 설립 → 성장 → 합병을 차례로 겪는다.
import { tileLabel } from '/shared/constants.js';

const has = (g, label) => g.board.some((v, t) => v !== null && tileLabel(t) === label);
const myTurn = (g) => g.actor === g.you;
const myPlace = (g) => g.phase === 'place' && myTurn(g);
const notMine = (g) => !myTurn(g);
const merged = (g) => g.log.some((l) => l.text.includes('합병!'));

export const STEPS = [
  {
    title: '빅딜에 오신 걸 환영해요',
    text: '건물 타일을 놓아 회사를 세우고, 회사 주식을 사 두었다가, 회사끼리 합쳐질 때 보너스를 받아 돈을 버는 게임이에요. 게임이 끝났을 때 현금이 가장 많은 사람이 이겨요. 함께하는 두 AI와 한 판을 해 보면서 배워 볼게요.',
    next: true,
  },
  {
    title: '보드와 내 타일',
    text: '보드는 1A부터 12I까지 108칸이에요. 아래에 있는 내 타일 6장은 각각 보드의 한 칸에 놓을 수 있어요(보드에서 빛나는 칸). 차례마다 타일 1장 놓기 → 주식 최대 3장 사기 → 타일 1장 뽑기 순서로 진행해요.',
    next: true,
  },
  {
    title: '첫 타일 놓기',
    text: '3B 타일을 눌러 고른 뒤, 한 번 더 누르거나 보드의 빛나는 칸을 눌러 놓아 보세요. 옆의 2B 건물과 이어져요.',
    require: '3B',
    done: (g) => has(g, '3B'),
  },
  {
    title: '회사 설립!',
    text: '건물 2개 이상이 이어지면 회사를 세울 수 있어요. 마음에 드는 회사를 고르세요. 세운 사람은 그 회사 주식 1장을 공짜로 받아요(설립 보너스).',
    done: (g) => g.phase !== 'found' && g.chains.some((c) => c.active),
  },
  {
    title: '주식 사기',
    text: '이제 주식을 최대 3장까지 살 수 있어요. 방금 세운 회사 주식을 2장 사 볼까요? 회사가 다른 회사에 인수될 때, 그 회사 주식을 가장 많이 가진 사람들이 큰 보너스를 받아요.',
    done: notMine,
  },
  { title: '다른 플레이어 차례', text: 'AI들이 차례를 두고 있어요. 잠시만 기다려 주세요.', done: myPlace },
  {
    title: '두 번째 회사',
    text: '이번엔 7B를 놓아 보세요. 미리 놓여 있던 6B 건물과 이어져 회사가 하나 더 생겨요.',
    require: '7B',
    done: (g) => has(g, '7B'),
  },
  { title: '두 번째 회사 고르기', text: '두 번째 회사를 골라 주세요.', done: (g) => g.phase !== 'found' && g.chains.filter((c) => c.active).length >= 2 },
  {
    title: '곧 인수될 회사에 투자하기',
    text: '곧 이 두 번째 회사가 첫 번째 회사에 인수될 거예요. 인수될 회사의 주식을 많이 가지고 있으면 보너스를 받으니, 두 번째 회사 주식을 2~3장 사 두세요.',
    done: notMine,
  },
  { title: '다른 플레이어 차례', text: 'AI들이 차례를 두고 있어요.', done: myPlace },
  {
    title: '회사 키우기',
    text: '4B를 놓아 보세요. 첫 번째 회사에 붙어서 3타일이 돼요. 회사가 클수록 주가와 보너스가 커져요.',
    require: '4B',
    done: (g) => has(g, '4B'),
  },
  { title: '주식 사기', text: '원하는 만큼 사거나, 사지 않고 차례를 넘겨도 돼요.', done: notMine },
  { title: '다른 플레이어 차례', text: '다음이 하이라이트예요. 잠시만요!', done: myPlace },
  {
    title: '합병!',
    text: '5B는 두 회사 사이에 있어요. 놓으면 큰 회사(3타일)가 작은 회사(2타일)를 인수해요. 놓아 보세요!',
    require: '5B',
    done: (g) => has(g, '5B') && merged(g),
  },
  {
    title: '주주 보너스와 주식 처리',
    text: '인수된 회사 주식을 가장 많이 가진 1~3등이 보너스를 받았어요(화면의 초록색 상자). 이제 인수된 회사 주식을 처리해요. 팔아서 현금으로, 2장을 살아남은 회사 1장으로 교환, 또는 보관할 수 있어요.',
    done: (g) => g.phase !== 'dispose' || !myTurn(g),
  },
  {
    title: '이제 혼자서도 할 수 있어요',
    text: '11타일 이상인 회사는 "안정"이 되어 더 이상 인수되지 않아요. 한 회사가 41타일 이상이거나 모든 회사가 안정이 되면 종료를 선언할 수 있고, 그때 남은 회사들도 정산해요. 주가표는 P 키로 언제든 볼 수 있어요. 이대로 끝까지 계속 해 보세요!',
    next: true,
    final: true,
  },
];

export const tutorial = {
  step: 0,
  hidden: false,
  reset() { this.step = 0; this.hidden = false; },
  current() { return STEPS[this.step]; },
  /** 게임 상태를 보고 다 한 단계는 넘긴다 */
  advance(g) {
    let moved = false;
    for (;;) {
      const s = STEPS[this.step];
      if (!s || s.next || !s.done?.(g)) break;
      this.step++;
      moved = true;
    }
    return moved;
  },
  next() { if (this.step < STEPS.length - 1) this.step++; else this.hidden = true; },
};
