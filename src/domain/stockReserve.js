// 발주서의 「재고 사용」은 통을 깎지 않는다 — «예약»이다 (2026-10-05 대표님).
//
// 전에는 「재고 N 사용」을 누르는 순간 통에서 N개를 뺐다. 그런데 그 줄은 발주를 안 하니 입고 체크가 없고,
// 작업자가 호기체크에서 그 자재를 채울 때 통에서 또 빠져 같은 자재가 두 번 빠졌다
// (「재고수량을 잡아버리면 다시 입고 체크를 안하는데 그럼 있던수량이 증발 하잖아」 — 11개 품목 257개).
// 통이 정확히 깎이는 자리는 호기체크 하나다. 발주서의 「사용」은 "이만큼은 안 산다"는 계획 표시이고,
// 다른 발주서가 같은 재고를 또 잡지 않도록 «열린 발주서들이 잡아 둔 양»을 예약으로 보여 준다.

/** 아직 끝나지 않은 발주서 — 잡아 둔 재고가 살아 있다. 정산·종결되면 예약도 풀린다 */
export const OPEN_STATUSES = new Set(['draft', 'ordered', 'replied', 'partial', 'received']);

/**
 * 다른 열린 발주서들이 잡아 둔 양 — { [itemId]: n }
 * @param purchases 발주서 목록
 * @param myId      지금 보는 발주서(제외)
 * @param sameTong  같은 통을 쓰는 발주서인지 — 회사가 다르면 통도 다르다
 */
export function reservedByOthers(purchases, myId, sameTong = () => true) {
  const out = {};
  for (const p of purchases || []) {
    if (!p || p.id === myId) continue;
    if (!OPEN_STATUSES.has(p.status || 'draft')) continue;
    if (!sameTong(p)) continue;
    for (const ln of p.items || []) {
      const n = Number(ln?.stockUsed) || 0;
      if (n > 0 && ln.itemId) out[ln.itemId] = (out[ln.itemId] || 0) + n;
    }
  }
  return out;
}

/** 지금 쓸 수 있는 재고 = 통 − 다른 발주서 예약 (0 밑으로는 안 내려간다) */
export function availableStock(tongQty, reserved, itemId) {
  const have = Number(tongQty?.[itemId]?.qty) || 0;
  return Math.max(0, have - (Number(reserved?.[itemId]) || 0));
}
