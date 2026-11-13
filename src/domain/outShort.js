// 자재 출고했는데 아직 모자란 품목 — 호기 자재 체크(출고 단추 숫자)와 공용 아이디 「출고 부족 자재」가
// 같은 셈을 쓴다 (2026-11-13 대표님 「출고 한 자재 부족한 호기가 있을때 작업자가 확인 가능하게」).
// 도급·사급만 센다. 판금은 묶음째 따로 나간다 — ROBOT 만 판금도 자재 출고에 넣는다.
import { CHECKABLE_BOXES, bomRowsForBox, hasBomLink, isOutOfScope, rowsForVariant } from './panelBom';
import { isMade } from './itemKind';
import { isSkipped, receivedQty, shortageOf } from './panelMaterials';
import { SHEET_WITH_BOX, matOut, noMatOut, sheetOnlyLocal } from './production';

/** 출고된(끝난) 호기인가 — 이런 호기는 볼 까닭이 없다 */
export const isPanelDone = (p) =>
  p?.overallStatus === '출고완료' || p?.overallStatus === '출고숨김' || !!p?.출고완료 || !!p?.강제종결;

/** 그 BOX 의 자재 출고 셈에 드는 줄 — 셀 줄이 없으면 null(그 BOX 는 자재 출고가 없다).
 *  variantRows 는 이미 호기 타입으로 거른 BOM 줄(bomItemsForVariant 결과). */
function outRowsOf(variantRows, panel, box) {
  const all = bomRowsForBox(variantRows, box);
  const list = all.filter((r) => (!isMade(r) || SHEET_WITH_BOX.includes(box)) && !isOutOfScope(r, panel));
  if (list.length > 0) return list;
  // 메티스 정방향 LOCAL 은 판금뿐이어도 자기 출고 단추를 둔다 — 모자란 줄은 없다
  return panel && sheetOnlyLocal(panel, box) && all.length ? [] : null;
}

/** 그 BOX 에서 모자란 줄 — [{ row, need, got, short }] (셀 줄이 없으면 null) */
export function outShortRows(variantRows, received, panel, box) {
  const list = outRowsOf(variantRows, panel, box);
  if (!list) return null;
  const got = received?.[box] || {};
  return list
    .filter((r) => !isSkipped(got, r.id))
    .map((r) => {
      const need = Number(r.qty) || 0;
      const have = receivedQty(got, r.id);
      return { row: r, need, got: have, short: shortageOf(need, have) };
    })
    .filter((x) => x.short > 0);
}

/** BOX 마다 자재 출고 때 모자란 종류 수 — { [box]: n }. 셀 줄이 없는 BOX 는 빠진다 */
export function outShortByBox(variantRows, received, panel) {
  const out = {};
  for (const b of CHECKABLE_BOXES) {
    const rows = outShortRows(variantRows, received, panel, b);
    if (rows) out[b] = rows.length;
  }
  return out;
}

/* ── 현장 확인 — 사무실 체크(기록)와 현장 실물을 따로 남긴다 (2026-11-13 대표님
 *  「내가 체크해서 보낸게 실물은 없는 문제」 → 품목별 「다름」 · 부족 알림 · BOX 종결).
 *  p.자재출고[box] 에 덧붙인다: 요청 {at,by} · 종결 {at,by} · 다름 { [줄id]: {at,by,qty} }
 *  다름은 «그때 받음 수»(qty)를 함께 적는다 — 사무실이 그 줄 수량을 고치면 다름이 저절로 풀린다.
 *  종결·요청도 저장값을 지우지 않고 지금 상태로 판정한다 — 다시 모자라지면 종결이 풀리고, 다 차면 요청이 꺼진다. */

/** 그 줄이 지금도 「다름」인가 */
export const isDiff = (out, rowId, got) => {
  const d = out?.다름?.[rowId];
  return !!d && Number(d.qty) === Number(got);
};

/** 출고한 BOX 의 지금 상태 — 셀 줄이 없으면 null
 *  → { rows: [{ row, need, got, short, diff }], shortN, diffN, closed, requested } */
export function outBoxState(variantRows, received, panel, box) {
  const out = matOut(panel, box);
  const list = outRowsOf(variantRows, panel, box);
  if (!out || !list) return null;
  const got = received?.[box] || {};
  const rows = list
    .filter((r) => !isSkipped(got, r.id))
    .map((r) => {
      const need = Number(r.qty) || 0;
      const have = receivedQty(got, r.id);
      return { row: r, need, got: have, short: shortageOf(need, have), diff: isDiff(out, r.id, have) };
    });
  const shortN = rows.filter((x) => x.short > 0).length;
  const diffN = rows.filter((x) => x.diff).length;
  // 마지막 출고일 — 「출고」를 누른 날과, 그 뒤 모자란 줄을 채워 보낸 날 중 가장 늦은 날
  // (2026-11-14 대표님 「마지막 출고일 찍어주기」)
  const day = (v) => String(v || '').slice(0, 10);
  const lastAt = rows.reduce((m, x) => {
    const d = x.got > 0 ? day(got[x.row.id]?.at) : '';
    return d > m ? d : m;
  }, day(out.at));
  return { rows, shortN, diffN, lastAt, closed: !!out.종결 && shortN === 0 && diffN === 0 };
}

/** 생산현황 자재 칸 표시 — { [box]: 'closed' | 'request' } (출고 안 한 BOX 는 빠진다)
 *  「현장 요청」은 작업자가 「미입고」를 누른 줄이 있을 때만 — 부족은 사무실이 이미 아는 숫자라 따로 알리지 않는다
 *  (2026-11-13 대표님 「부족 알림 단어로 체크하는게 이상한데」 → 알림 단추 없애고 미입고로) */
export function outFlags(variantRows, received, panel) {
  const res = {};
  for (const b of CHECKABLE_BOXES) {
    if (noMatOut(panel, b)) continue;
    const s = outBoxState(variantRows, received, panel, b);
    if (!s) continue;
    if (s.closed) res[b] = 'closed';
    else if (s.diffN > 0) res[b] = 'request';
  }
  return res;
}

/** 사무실 자재 화면 맨 위 「현장 미입고」 목록 — 줄 하나씩 펼친다
 *  list = outShortList 결과 → [{ panel, box, row, got, need, by, at }] */
export function fieldMissing(list) {
  const out = [];
  for (const { panel, boxes } of list || []) {
    for (const b of boxes) {
      for (const x of b.rows) {
        if (!x.diff) continue;
        const d = b.out?.다름?.[x.row.id] || {};
        out.push({ panel, box: b.box, row: x.row, got: x.got, need: x.need, by: d.by || '', at: d.at || '' });
      }
    }
  }
  return out;
}

/** 공용 아이디 「출고 부족 자재」 목록 — 출고 전 호기에서 자재 출고를 찍고 아직 종결 안 한 BOX.
 *  다 들어온 BOX 도 남는다(작업자가 실물을 보고 종결해야 빠진다).
 *  bomByProject: { [projectId]: BOM 줄 } · materials: { [panelId]: { [box]: 기록 } }
 *  → [{ panel, boxes: [{ box, out, ...outBoxState }] }] (호기 순서는 들어온 그대로) */
export function outShortList(panels, materials, bomByProject) {
  const res = [];
  for (const p of panels || []) {
    if (isPanelDone(p) || !hasBomLink(p)) continue;
    const bom = bomByProject?.[p.bomLink.projectId];
    if (!bom) continue;
    const variantRows = rowsForVariant(bom, p.bomLink.variantKey || '');
    const received = materials?.[p.id] || {};
    const boxes = [];
    for (const b of CHECKABLE_BOXES) {
      if (noMatOut(p, b)) continue;
      const s = outBoxState(variantRows, received, p, b);
      if (s && !s.closed) boxes.push({ box: b, out: matOut(p, b), ...s });
    }
    if (boxes.length) res.push({ panel: p, boxes });
  }
  return res;
}

/** 자재출고[box] 를 고친 새 지도 — 다른 BOX 기록은 그대로 둔다 */
export function patchOut(panel, box, fn) {
  const cur = matOut(panel, box);
  if (!cur) return null;
  return { ...(panel.자재출고 || {}), [box]: fn(cur) };
}

/** 줄 하나 「다름」 켜고 끄기 */
export const toggleDiff = (cur, rowId, got, by, at) => {
  const 다름 = { ...(cur.다름 || {}) };
  if (isDiff(cur, rowId, got)) delete 다름[rowId];
  else 다름[rowId] = { at, by, qty: got };
  return { ...cur, 다름 };
};

/** 그 BOX 를 맡은 사람 — 호기 BOX 작업자가 먼저, 비어 있으면 회사별 BOX 고정 담당 */
export const boxOwnerOf = (p, box, owners) => p?.검수?.공정작업자?.[box] || owners?.[p?.회사]?.[box] || '';

/** 이 작업자가 맡은 BOX 만 남긴다 — 담당이 없는 BOX 는 아무에게도 안 보인다
 *  (2026-11-13 대표님 「출고부족 자재는 각 담당자 판넬만」 → 「내가 맡은 BOX만」·「담당 없음은 안 보이기」) */
export function outShortFor(list, worker, owners) {
  const me = String(worker || '').trim();
  if (!me) return [];
  return (list || [])
    .map((u) => ({ ...u, boxes: u.boxes.filter((b) => boxOwnerOf(u.panel, b.box, owners) === me) }))
    .filter((u) => u.boxes.length > 0);
}

/** 출고 부족을 따질 호기 — BOM 을 읽어 와야 할 호기만 추린다 */
export const outShortTargets = (panels) =>
  (panels || []).filter((p) => !isPanelDone(p) && hasBomLink(p) && Object.keys(p.자재출고 || {}).length > 0);
