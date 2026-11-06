// 디에이치 프로젝트 재고 — 사급을 프로젝트 단위로 받아 사급 통에 넣고, 호기 분배는 따로 (domain/projectStock.js).
// 통·호기 기록은 호기 자재 체크와 같은 길(takeStock · setReceived · setRowTallies)로 쓴다 — 분배한 줄을
// 호기 화면에서 빼면 «통에서 온 몫»만큼 통으로 돌아가는 규칙이 그대로 산다.
import { receiveStock, takeStock, returnStock } from './stockService';
import { getPanelMaterials, setReceived, setRowTallies } from './panelMaterialsService';
import { updatePanel } from './productionService';
import { boxKindComplete } from '../domain/panelMaterials';
import { isMade } from '../domain/itemKind';
import { getToday } from '../utils/dateUtils';

/** 프로젝트로 들어옴 — 사급 통에 더하고 기록에 프로젝트를 단다 */
export const receiveProjectStock = (company, group, item, n, by) =>
  receiveStock('free', company, item, n, { by, note: `프로젝트 ${group} 입고`, tag: { group } });

/** 입고 취소 — 그 프로젝트로 받아 아직 안 나눈 몫을 통에서 뺀다. 어디로도 돌려놓지 않는다
 *  (2026-11-06 대표님 「다시 누르면 취소 · 취소된 수량이 사급 재고로 다시 안 들어가도 됨」). dist 가 없어 분배 기록엔 안 뜬다 */
export const cancelProjectStock = (company, group, itemId, n, by) =>
  takeStock('free', company, itemId, n, { by, note: `프로젝트 ${group} 입고 취소`, tag: { group } });

// 호기의 BOX 사급 칸 — 호기 화면을 열 때 맞추는 것과 같은 판정(④ 연동). 분배는 호기 화면을 안 거치므로 여기서 켠다
async function syncFreeFlags(panel, rows) {
  if (!panel || !rows) return;
  const mats = await getPanelMaterials(panel.id);
  const 박스입고 = { ...(panel.박스입고 || {}) };
  const 박스입고일자 = { ...(panel.박스입고일자 || {}) };
  let changed = false;
  for (const b of [...new Set(rows.map((r) => r.box))]) {
    const scoped = rows.filter((r) => r.box === b);
    const rec = mats[b] || {};
    if (Object.keys(rec).length === 0) continue;
    const next = boxKindComplete(scoped, rec, 'free', isMade);
    const cur = 박스입고[b] || {};
    if (!!cur.자재_사급 === next) continue;
    박스입고[b] = { ...cur, 자재_사급: next };
    const d = 박스입고일자[b] || {};
    박스입고일자[b] = { ...d, 자재_사급: d.자재_사급 || (next ? getToday() : '') };
    changed = true;
  }
  if (changed) await updatePanel(panel.id, { 박스입고, 박스입고일자 });
}

/**
 * 분배 — 미리보기에서 정한 moves 를 차례로 쓴다. 통에서 실제로 꺼낸 만큼만 호기에 적는다.
 * @param ctx { panels: { [id]: panel }, rows: { [id]: rows } } — 사급 칸 맞추기용
 * @returns { total, dist }
 */
export async function runDistribution(company, group, moves, by, ctx = {}) {
  const dist = `d${Date.now()}`;
  const mats = {};
  let total = 0;
  for (const m of moves || []) {
    mats[m.panelId] ||= await getPanelMaterials(m.panelId);
    const stored = mats[m.panelId][m.box]?.[m.rowId] || {};
    const cur = Number(stored.qty) || 0;
    const { take } = await takeStock('free', company, m.itemId, m.n, {
      by,
      note: `${m.name} · ${m.box} · 프로젝트 ${group} 분배`,
      tag: { group, dist, panelId: m.panelId, box: m.box, rowId: m.rowId },
    });
    if (!take) continue;
    const fromStock = (Number(stored.fromStock) || 0) + take;
    try {
      await setReceived(m.panelId, m.box, m.rowId, cur + take, by);
      await setRowTallies(m.panelId, m.box, m.rowId, { fromStock, fromOurs: Number(stored.fromOurs) || 0 });
    } catch (err) {
      // 호기에 못 적었으면 꺼낸 것을 통으로 — 한쪽만 움직이면 장부가 어긋난다
      await returnStock('free', company, m.itemId, take, {
        by,
        note: `${m.name} 분배 실패 되돌림`,
        tag: { group, dist, panelId: m.panelId, box: m.box, rowId: m.rowId },
      });
      throw err;
    }
    mats[m.panelId][m.box] = {
      ...(mats[m.panelId][m.box] || {}),
      [m.rowId]: { ...stored, qty: cur + take, fromStock },
    };
    total += take;
  }
  for (const id of Object.keys(mats)) {
    try {
      await syncFreeFlags(ctx.panels?.[id], ctx.rows?.[id]);
    } catch (err) {
      console.error('[프로젝트 재고] 사급 칸 맞추기 실패 — 호기 화면을 열면 다시 맞춘다', err);
    }
  }
  return { total, dist };
}

/**
 * 분배 한 번 되돌리기 — 그때 넣은 줄에서 빼고 통으로 돌려준다.
 * 그 뒤 호기 화면에서 이미 뺀 몫(통으로 돌아간 몫)은 다시 돌려주지 않는다 — 지금 수량·«통에서 온 몫» 중 작은 만큼만.
 */
export async function undoDistribution(company, group, d, by, ctx = {}) {
  const mats = {};
  let total = 0;
  for (const m of d?.moves || []) {
    mats[m.panelId] ||= await getPanelMaterials(m.panelId);
    const stored = mats[m.panelId][m.box]?.[m.rowId] || {};
    const cur = Number(stored.qty) || 0;
    const fs = Number(stored.fromStock) || 0;
    const back = Math.min(m.n, Math.max(0, cur), fs);
    if (back <= 0) continue;
    await setReceived(m.panelId, m.box, m.rowId, cur - back, by);
    await setRowTallies(m.panelId, m.box, m.rowId, { fromStock: fs - back, fromOurs: Number(stored.fromOurs) || 0 });
    await returnStock('free', company, m.itemId, back, {
      by,
      note: `프로젝트 ${group} 분배 되돌림`,
      tag: { group, dist: d.dist, panelId: m.panelId, box: m.box, rowId: m.rowId },
    });
    mats[m.panelId][m.box] = {
      ...(mats[m.panelId][m.box] || {}),
      [m.rowId]: { ...stored, qty: cur - back, fromStock: fs - back },
    };
    total += back;
  }
  for (const id of Object.keys(mats)) {
    try {
      await syncFreeFlags(ctx.panels?.[id], ctx.rows?.[id]);
    } catch (err) {
      console.error('[프로젝트 재고] 사급 칸 맞추기 실패', err);
    }
  }
  return total;
}
