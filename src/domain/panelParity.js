// 호기 홀짝 — 호기 체크의 「홀수만 / 짝수만」 필터 (2026-09-28 대표님 「호기체크에서 짝수,홀수 호기만
// 표시하기 필터」). 호기 번호 끝자리로 가른다.

// '' 전체 · 'odd' 홀수 · 'even' 짝수 — 누를 때마다 이 순서로 돈다
export const PARITY = ['', 'odd', 'even'];
export const PARITY_LABEL = { '': '홀짝 전체', odd: '홀수만', even: '짝수만' };

/** YS-TEPS0926467 → 467 → 'odd'. 프로젝트에 번호가 없으면 호기 칸, 그래도 없으면 null(홀·짝 어디에도 안 넣는다) */
export function parityOf(p) {
  const m = /(\d+)\s*$/.exec(String(p?.프로젝트 || '')) || /(\d+)\s*$/.exec(String(p?.호기 || ''));
  if (!m) return null;
  return Number(m[1].slice(-1)) % 2 === 1 ? 'odd' : 'even';
}
