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

/** 공용 아이디 「출고 부족 자재」 목록 — 출고 전 호기 중 자재 출고를 찍었는데 아직 모자란 BOX 만.
 *  bomByProject: { [projectId]: BOM 줄 } · materials: { [panelId]: { [box]: 기록 } }
 *  → [{ panel, boxes: [{ box, out, rows }] }] (호기 순서는 들어온 그대로) */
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
      const out = matOut(p, b);
      if (!out || noMatOut(p, b)) continue;
      const rows = outShortRows(variantRows, received, p, b);
      if (rows && rows.length) boxes.push({ box: b, out, rows });
    }
    if (boxes.length) res.push({ panel: p, boxes });
  }
  return res;
}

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
