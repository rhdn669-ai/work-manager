// 「전체 입고」 — 지금 보는 BOX·갈래의 줄을 재고 통에 있는 만큼 한 번에 채운다
// (2026-11-30 대표님 「재고 통에 수량이 있는 품목만 적용되는 전체 입고 버튼」 ·
//  답: 모자라면 있는 만큼만 · 지금 보는 탭만 · 사급 당사 몫은 안 씀).
// 같은 품목이 여러 줄에 걸치면 통 하나를 «화면 차례대로» 나눠 준다 — 줄마다 따로 셈하면
// 앞 줄과 뒤 줄이 같은 통 수량을 두 번 가져가는 것으로 보인다.

/**
 * @param rows  화면 차례의 줄 [{ key, itemId, need, got }]
 * @param have  품목별 쓸 수 있는 통 수량 { [itemId]: n }
 * @returns     [{ key, itemId, before, add }] — add > 0 인 줄만
 */
export function planBulkIn(rows, have) {
  const left = { ...(have || {}) };
  const out = [];
  for (const r of rows || []) {
    const need = Math.max(0, Number(r.need) || 0);
    const got = Math.max(0, Number(r.got) || 0);
    const want = need - got;
    if (!r.itemId || want <= 0) continue;
    const can = Math.max(0, Number(left[r.itemId]) || 0);
    const add = Math.min(want, can);
    if (add <= 0) continue;
    left[r.itemId] = can - add;
    out.push({ key: r.key, itemId: r.itemId, before: got, add });
  }
  return out;
}
