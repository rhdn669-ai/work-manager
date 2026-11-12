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

/**
 * 발주서 줄의 품목이 BOM 에 없고, BOM 에 «같은 물건»(품명·규격 같고 도번이 비었거나 같음)이 하나 있으면
 * 그 BOM 품목 id 를 돌려준다 — 입고·재고 칸이 BOM 쪽 통을 보게.
 * (2026-11-13 대표님 「이미 bom에 있는 같은 품목은 발주서에서 어떤걸 선택하든 재고통에 수량 걸리게」)
 * 후보가 둘 이상이면 어느 쪽인지 모르니 원래 id 그대로.
 * @param rows  BOM 줄들 { itemId, name, spec, drawingNo }
 * @param info  그 품목의 { name, spec, drawingNo } — 줄이나 품목 마스터에서
 */
export function bomTwinId(rows, itemId, info) {
  if (!itemId || !Array.isArray(rows)) return itemId;
  if (rows.some((r) => r.itemId === itemId)) return itemId;
  const name = norm(info?.name);
  if (!name) return itemId;
  const spec = norm(info?.spec);
  const dn = String(info?.drawingNo || '').trim();
  // ① 품명과 도번이 같으면 같은 물건 — 규격 글자는 나중에 고쳐 적혀 어긋날 수 있다
  //    (FERRITE CORE: BOM 은 「ZCAT3035-1330」, 품목은 「ZCAT3035-1330 대」, 도번은 같음)
  if (dn) {
    const byDn = new Set(
      rows
        .filter((r) => r?.itemId && norm(r.name) === name && String(r.drawingNo || '').trim() === dn)
        .map((r) => r.itemId),
    );
    if (byDn.size === 1) return [...byDn][0];
  }
  // ② 품명·규격이 같고 도번이 비었거나 같으면
  const ids = new Set(
    rows
      .filter((r) => {
        if (!r?.itemId || norm(r.name) !== name || norm(r.spec) !== spec) return false;
        const rdn = String(r.drawingNo || '').trim();
        return !dn || !rdn || rdn === dn;
      })
      .map((r) => r.itemId),
  );
  return ids.size === 1 ? [...ids][0] : itemId;
}

/** 방금 만든 품목과 겹치는 다른 품목 — 없으면 null */
export function dupOf(items, it) {
  const hit = findDupItems(items).find((g) => g.list.some((x) => x.id === it?.id));
  return hit ? hit.list.filter((x) => x.id !== it.id) : null;
}
