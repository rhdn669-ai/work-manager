// 공수표 매출 — 「1대당 × 댓수」의 댓수와 매출액을 한 곳에서 센다 (2026-10-15 대표님 「전부ㄱㄱ — 프로젝트 점검」).
//
// 전에는 세는 곳마다 달랐다: 매출 카드는 호기 글자를 다시 세고, 저장값(amount·quantity)은 마감 줄의
// count 합으로 셌다. 그래서 호기 칸을 비우고 count 만 남은 옛 줄은 카드 0원·합계 금액이 갈렸고,
// 저장이 일부만 나가면(칸에서 빨리 손을 떼던 결함) 화면 6,680만 / 저장 5,010만처럼 어긋났다.

/** 호기 글자 「283,289 465」 → 3 — 콤마·공백·슬래시로 가른다 */
export function unitsCount(units) {
  return String(units || '')
    .split(/[,\s/]+/)
    .filter((x) => x.trim()).length;
}

/** 마감 줄들의 총 댓수 — 호기가 적혀 있으면 호기 수, 비어 있으면 그 줄의 count(옛 데이터) */
export function revenueQty(closings) {
  return (Array.isArray(closings) ? closings : []).reduce(
    (s, c) => s + (String(c?.units || '').trim() ? unitsCount(c.units) : Number(c?.count) || 0),
    0,
  );
}

/** 매출 한 줄의 매출액 — 단발(once)은 적은 금액 그대로, 양산은 1대당 × 총 댓수.
 *  양산이라도 마감 줄이 하나도 없으면(단발에서 바뀐 프로젝트·옛 줄) 적힌 금액 그대로 — 저장 셈과 같게 */
export function revenueAmount(f, isOnce) {
  const hasClosings = Array.isArray(f?.closings) && f.closings.length > 0;
  if (isOnce || !hasClosings) return Number(f?.amount) || 0;
  return (Number(f?.unitPrice) || 0) * revenueQty(f?.closings);
}
