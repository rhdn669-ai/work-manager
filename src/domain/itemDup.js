// 겹치는 품목 찾기 — 같은 물건이 품목 코드 두 개로 앉으면 BOM 은 한쪽을, 발주서는 다른 쪽을 골라
// 입고가 자재 화면에 안 보이는 통으로 들어간다 (2026-11-13 「G6B-4BND 2차 발주 입고가 자재에 안 들어감」:
// Relay G6B-4BND 가 IOPN-011-2 · IOPN-011-18 두 개였고, 한쪽은 도번이 비어 「겹치는 도번」에도 안 걸렸다).
//
// 두 갈래로 본다.
//   ① 도번이 같은 품목 — 도면 번호는 물건 하나를 가리킨다.
//   ② 품명·규격이 같고, 도번이 비었거나 같은 품목 — 도번까지 다르면 다른 물건이다
//      (케이블 베어 DUCT CABLE 다섯 개는 도번이 모두 달라 정상).

const norm = (v) =>
  String(v || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();

/**
 * @returns [{ key, label, kind: 'drawing' | 'name', list }] — 많이 겹친 것부터
 */
export function findDupItems(items) {
  const out = [];
  const byDn = new Map();
  for (const it of items || []) {
    const dn = String(it?.drawingNo || '').trim();
    if (!dn) continue;
    if (!byDn.has(dn)) byDn.set(dn, []);
    byDn.get(dn).push(it);
  }
  for (const [dn, list] of byDn) if (list.length > 1) out.push({ key: dn, label: dn, kind: 'drawing', list });

  const byName = new Map();
  for (const it of items || []) {
    const name = norm(it?.name);
    if (!name) continue;
    const k = `${name}|${norm(it?.spec)}`;
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(it);
  }
  for (const [k, list] of byName) {
    if (list.length < 2) continue;
    // 도번 빈 품목이 하나라도 있어야 «같은 물건일 수 있다». 도번이 같은 것끼리는 ①에서 이미 잡았다.
    if (!list.some((it) => !String(it?.drawingNo || '').trim())) continue;
    const first = list[0];
    const label = [String(first.name || '').trim(), String(first.spec || '').trim()].filter(Boolean).join(' · ');
    out.push({ key: `품명:${k}`, label, kind: 'name', list });
  }

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return out.sort((a, b) => b.list.length - a.list.length || collator.compare(a.label, b.label));
}

/** 방금 만든 품목과 겹치는 다른 품목 — 없으면 null */
export function dupOf(items, it) {
  const hit = findDupItems(items).find((g) => g.list.some((x) => x.id === it?.id));
  return hit ? hit.list.filter((x) => x.id !== it.id) : null;
}
