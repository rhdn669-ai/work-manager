// 공수표 한 줄 저장 — «내가 고친 칸만» 서버 최신 값에 얹는다 (2026-10-15 대표님 「전부ㄱㄱ — 프로젝트 점검」).
//
// 전에는 줄 전체(일자별 공수 통째)를 덮어썼다. 화면을 오래 열어 둔 사람이 칸 하나를 고치면, 그사이 다른
// 사람이 넣은 공수·연차 동기화·자동채움 결과가 그 사람의 낡은 화면 값으로 지워졌다.
//
// 세 벌을 비교한다:
//   base   이 화면이 마지막으로 서버에서 받은 그 줄
//   edited 지금 화면(편집 버퍼)의 그 줄
//   fresh  저장 직전에 서버에서 다시 읽은 그 줄
// base→edited 로 바뀐 것만 fresh 위에 얹는다. 일자별 공수는 «날짜 칸 하나씩» 따진다.

const SCALARS = ['no', 'vendor', 'detail', 'category', 'itemType', 'unitPrice'];
const MAPS = ['dailyQuantities', 'dailySites'];

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const numOrNull = (v) => (v === undefined || v === null || v === '' ? null : v);

function mergeMap(fresh, base, edited) {
  const out = { ...(fresh || {}) };
  const keys = new Set([...Object.keys(base || {}), ...Object.keys(edited || {})]);
  for (const k of keys) {
    const b = numOrNull(base?.[k]);
    const e = numOrNull(edited?.[k]);
    if (same(b, e)) continue; // 이 사람이 안 건드린 칸 — 서버 값 그대로
    if (e === null) delete out[k];
    else out[k] = edited[k];
  }
  return out;
}

/** 일자별 공수로 수량을 세는 줄인가 — 납기(closings) 줄은 마감 줄로 센다 */
const usesDaily = (row) => !(Array.isArray(row?.closings) && row.closings.length > 0);

/**
 * @returns 저장할 칸들 — no·vendor·…·dailyQuantities·dailySites·closings·quantity·amount
 */
export function mergeClosingRow(fresh, base, edited) {
  const f = fresh || {};
  const b = base || {};
  const e = edited || {};
  const out = {};
  for (const k of SCALARS) out[k] = same(b[k], e[k]) ? f[k] : e[k];
  for (const k of MAPS) out[k] = mergeMap(f[k], b[k], e[k]);
  const closingsChanged = !same(b.closings || [], e.closings || []);
  out.closings = closingsChanged ? e.closings || [] : f.closings || [];
  if (usesDaily(out)) {
    // 합친 일자별 공수로 다시 센다 — 반올림도 한 규칙(Math.round)으로 (같은 날 점검 18번)
    const quantity = Object.values(out.dailyQuantities || {}).reduce((s, v) => s + (Number(v) || 0), 0);
    out.quantity = quantity;
    out.amount = Math.round((Number(out.unitPrice) || 0) * quantity);
  } else {
    // 납기 줄 — 수량·금액은 화면이 마감 줄로 셈한 값(바뀐 경우) 또는 서버 값
    const qtyChanged = !same(b.quantity, e.quantity) || !same(b.amount, e.amount) || closingsChanged;
    out.quantity = Number(qtyChanged ? e.quantity : f.quantity) || 0;
    out.amount = Number(qtyChanged ? e.amount : f.amount) || 0;
  }
  return out;
}

/**
 * 저장이 끝난 뒤 화면 값에 «남이 바꾼 칸»만 흡수한다 — 그사이 사람이 더 친 칸은 그대로 둔다.
 * sent = 이번에 보낸 화면 값, merged = 서버에 실제로 남은 값, cur = 지금 화면 값
 */
export function absorbMerged(cur, sent, merged) {
  if (!cur) return merged;
  if (same(cur, sent)) return { ...cur, ...merged };
  const next = { ...cur };
  for (const k of SCALARS) if (!same(merged[k], sent?.[k]) && same(cur[k], sent?.[k])) next[k] = merged[k];
  for (const k of MAPS) {
    const m = { ...(cur[k] || {}) };
    const keys = new Set([...Object.keys(merged[k] || {}), ...Object.keys(sent?.[k] || {})]);
    for (const d of keys) {
      if (same(numOrNull(merged[k]?.[d]), numOrNull(sent?.[k]?.[d]))) continue; // 남이 안 바꾼 칸
      if (!same(numOrNull(cur[k]?.[d]), numOrNull(sent?.[k]?.[d]))) continue; // 그사이 내가 또 친 칸
      if (numOrNull(merged[k]?.[d]) === null) delete m[d];
      else m[d] = merged[k][d];
    }
    next[k] = m;
  }
  if (usesDaily(next)) {
    next.quantity = Object.values(next.dailyQuantities || {}).reduce((s, v) => s + (Number(v) || 0), 0);
    next.amount = Math.round((Number(next.unitPrice) || 0) * next.quantity);
  }
  return next;
}
