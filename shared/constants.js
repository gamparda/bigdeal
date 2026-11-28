// 서버와 브라우저가 함께 쓰는 게임 상수.
// 회사 이름·색은 여기서 바꾸면 된다. tier: 0 = 가장 싼 등급, 2 = 가장 비싼 등급.

export const GAME_NAME = '빅딜';

export const COLS = 12;
export const ROWS = 9;
export const ROW_LABELS = 'ABCDEFGHI';
export const TILE_COUNT = COLS * ROWS;

export const COMPANIES = [
  { key: 'kakao',   name: '카카오',   tier: 0, color: '#14b8a6' },
  { key: 'coupang', name: '쿠팡',     tier: 0, color: '#ec4899' },
  { key: 'naver',   name: '네이버',   tier: 1, color: '#f97316' },
  { key: 'tesla',   name: '테슬라',   tier: 1, color: '#3b82f6' },
  { key: 'nvidia',  name: '엔비디아', tier: 1, color: '#a855f7' },
  { key: 'google',  name: '구글',     tier: 2, color: '#eab308' },
  { key: 'samsung', name: '삼성',     tier: 2, color: '#ef4444' },
];

export const SAFE_SIZE = 11;      // 11타일 이상이면 안정(흡수 불가)
export const END_SIZE = 41;       // 41타일 이상 회사가 있으면 종료 선언 가능
export const SHARES_PER_COMPANY = 25;
export const START_CASH = 6000;
export const HAND_SIZE = 6;
export const MAX_BUY = 3;

// 재벌가(타이쿤) 모드 2대 주주 보너스 (주가표 행 0~10)
export const TYCOON_SECOND = [1500, 2200, 3000, 3700, 4200, 5000, 5700, 6200, 7000, 7700, 8200];

export const MODES = {
  classic: { name: '클래식', desc: '2대 주주까지 보너스' },
  tycoon: { name: '재벌가', desc: '3대 주주까지 보너스' },
};

export function tileLabel(t) {
  return `${(t % COLS) + 1}${ROW_LABELS[Math.floor(t / COLS)]}`;
}

/** 주가표 행 번호(0~10). 2타일 미만이면 -1. */
export function priceRow(size, tier) {
  if (size < 2) return -1;
  let i;
  if (size <= 5) i = size - 2;
  else if (size <= 10) i = 4;
  else if (size <= 20) i = 5;
  else if (size <= 30) i = 6;
  else if (size <= 40) i = 7;
  else i = 8;
  return i + tier;
}

/** 주식 1장 가격 */
export function sharePrice(size, tier) {
  const r = priceRow(size, tier);
  return r < 0 ? 0 : 200 + 100 * r;
}

/** 순위별 보너스 금액 배열. classic: [최대, 2대], tycoon: [최대, 2대, 3대] */
export function bonusAmounts(size, tier, mode) {
  const r = priceRow(size, tier);
  if (r < 0) return mode === 'classic' ? [0, 0] : [0, 0, 0];
  const p = sharePrice(size, tier);
  if (mode === 'classic') return [p * 10, p * 5];
  return [p * 10, TYCOON_SECOND[r], p * 5];
}
