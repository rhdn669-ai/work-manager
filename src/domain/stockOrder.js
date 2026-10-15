// 재고 통 목록의 줄 차례 — 사람이 정한 차례(ids)를 먼저, 거기 없는 품목은 들어온 차례(기본 도번순)대로 뒤에.
// 차례에 남아 있지만 지금 목록에 없는 id(빠진 품목)는 그냥 건너뛴다 (2026-10-15)
export function orderRows(rows, ids) {
  if (!Array.isArray(ids) || ids.length === 0) return rows;
  const pos = new Map(ids.map((id, i) => [id, i]));
  const placed = rows.filter((r) => pos.has(r.itemId)).sort((a, b) => pos.get(a.itemId) - pos.get(b.itemId));
  const rest = rows.filter((r) => !pos.has(r.itemId));
  return [...placed, ...rest];
}
