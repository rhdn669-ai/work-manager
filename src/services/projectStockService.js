// 디에이치 프로젝트 재고 — 사급·판금을 프로젝트 단위로 받아 통에 넣고, 호기 분배는 따로 (domain/projectStock.js).
// 통·호기 기록은 호기 자재 체크와 같은 길(takeStock · setReceived · setRowTallies)로 쓴다 — 분배한 줄을
// 호기 화면에서 빼면 «통에서 온 몫»만큼 통으로 돌아가는 규칙이 그대로 산다.
//
// 판금(kind 'made')은 도급과 같은 통(paidStock)을 쓴다. 그 회사 판금 통이 실값(ledgerOn)이면 사급과 똑같이
// 통 +/− (2026-11-18 대표님 「입고 기록을 확인하고 재고통에 수량이 채워지고 재고통 수량을 호기에 배정」 ·
// 「사급처럼 통에 채움」). 굳히기 전이면 통 수량을 안 움직이고 기록 꼬리표로만 센다 — 수량을 더하면
// 판금 재고 화면에 조정치로 끼어 두 번 빠진다.
import { receiveStock, takeStock, returnStock, noteStockLog } from './stockService';
import { getPanelMaterials, setReceived, setRowTallies } from './panelMaterialsService';
import { updatePanel } from './productionService';
import { boxKindComplete } from '../domain/panelMaterials';
import { isMade } from '../domain/itemKind';
import { getToday } from '../utils/dateUtils';

const FLAG = { free: '자재_사급', made: '판금' };
/** 갈래 → 통 이름. 통을 안 쓰면(굳히기 전 판금) null */
const binOf = (kind, ledger) => (kind !== 'made' ? 'free' : ledger ? 'paid' : null);

/** 프로젝트로 들어옴 — 통에 더하고(굳히기 전 판금은 기록만) 기록에 프로젝트를 단다 */
export async function receiveProjectStock(company, group, item, n, by, kind = 'free', ledger = false) {
  const note = `프로젝트 ${group} 입고`;
  const bin = binOf(kind, ledger);
  if (bin) return receiveStock(bin, company, item, n, { by, note, tag: { group } });
  const add = Math.max(0, Number(n) || 0);
  if (add) await noteStockLog('paid', company, item, { kind: 'in', n: add, note, group }, { by });
  return add;
}

/** 입고 취소 — 그 프로젝트로 받아 아직 안 나눈 몫을 통에서 뺀다. 어디로도 돌려놓지 않는다
 *  (2026-11-06 대표님 「다시 누르면 취소 · 취소된 수량이 사급 재고로 다시 안 들어가도 됨」). dist 가 없어 분배 기록엔 안 뜬다
 *  굳히기 전 판금은 부르는 쪽이 «안 나눈 몫» 안에서만 부른다 — 기록 한 줄 */
export async function cancelProjectStock(company, group, itemId, n, by, kind = 'free', ledger = false) {
  const note = `프로젝트 ${group} 입고 취소`;
  const bin = binOf(kind, ledger);
  if (bin) return takeStock(bin, company, itemId, n, { by, note, tag: { group } });
  const take = Math.max(0, Number(n) || 0);
  if (take) await noteStockLog('paid', company, { itemId }, { kind: 'out', n: take, note, group }, { by });
  return { take };
}

// 호기의 BOX 칸(사급·판금) — 호기 화면을 열 때 맞추는 것과 같은 판정(④ 연동). 분배는 호기 화면을 안 거치므로 여기서 켠다
async function syncFlags(panel, rows, kind) {
  if (!panel || !rows) return;
  const key = FLAG[kind] || FLAG.free;
  const mats = await getPanelMaterials(panel.id);
  const 박스입고 = { ...(panel.박스입고 || {}) };
  const 박스입고일자 = { ...(panel.박스입고일자 || {}) };
  let changed = false;
  for (const b of [...new Set(rows.map((r) => r.box))]) {
    const scoped = rows.filter((r) => r.box === b);
    if (kind === 'made' && !scoped.some(isMade)) continue;
    const rec = mats[b] || {};
    if (Object.keys(rec).length === 0) continue;
    const next = boxKindComplete(scoped, rec, kind === 'made' ? 'made' : 'free', isMade);
    const cur = 박스입고[b] || {};
    if (!!cur[key] === next) continue;
    박스입고[b] = { ...cur, [key]: next };
    const d = 박스입고일자[b] || {};
    박스입고일자[b] = { ...d, [key]: d[key] || (next ? getToday() : '') };
    changed = true;
  }
  if (changed) await updatePanel(panel.id, { 박스입고, 박스입고일자 });
}

async function syncAll(ids, ctx, kind) {
  for (const id of ids) {
    try {
      await syncFlags(ctx.panels?.[id], ctx.rows?.[id], kind);
    } catch (err) {
      console.error('[프로젝트 재고] BOX 칸 맞추기 실패 — 호기 화면을 열면 다시 맞춘다', err);
    }
  }
}

/**
 * 분배 — 미리보기에서 정한 moves 를 차례로 쓴다. 통에서 실제로 꺼낸 만큼만 호기에 적는다.
 * 굳히기 전 판금은 통을 안 거치므로 정한 만큼 그대로 적고 기록에 «나감» 한 줄.
 * @param ctx { panels: { [id]: panel }, rows: { [id]: rows } } — BOX 칸 맞추기용
 * @returns { total, dist }
 */
export async function runDistribution(company, group, moves, by, ctx = {}, kind = 'free', ledger = false) {
  const dist = `d${Date.now()}`;
  const bin = binOf(kind, ledger);
  const mats = {};
  let total = 0;
  for (const m of moves || []) {
    mats[m.panelId] ||= await getPanelMaterials(m.panelId);
    const stored = mats[m.panelId][m.box]?.[m.rowId] || {};
    const cur = Number(stored.qty) || 0;
    const note = `${m.name} · ${m.box} · 프로젝트 ${group} 분배`;
    const tag = { group, dist, panelId: m.panelId, box: m.box, rowId: m.rowId };
    if (!bin) {
      await setReceived(m.panelId, m.box, m.rowId, cur + m.n, by);
      await noteStockLog('paid', company, { itemId: m.itemId }, { kind: 'out', n: m.n, note, ...tag }, { by });
      mats[m.panelId][m.box] = { ...(mats[m.panelId][m.box] || {}), [m.rowId]: { ...stored, qty: cur + m.n } };
      total += m.n;
      continue;
    }
    const { take } = await takeStock(bin, company, m.itemId, m.n, { by, note, tag });
    if (!take) continue;
    const fromStock = (Number(stored.fromStock) || 0) + take;
    try {
      await setReceived(m.panelId, m.box, m.rowId, cur + take, by);
      await setRowTallies(m.panelId, m.box, m.rowId, { fromStock, fromOurs: Number(stored.fromOurs) || 0 });
    } catch (err) {
      // 호기에 못 적었으면 꺼낸 것을 통으로 — 한쪽만 움직이면 장부가 어긋난다
      await returnStock(bin, company, m.itemId, take, { by, note: `${m.name} 분배 실패 되돌림`, tag });
      throw err;
    }
    mats[m.panelId][m.box] = {
      ...(mats[m.panelId][m.box] || {}),
      [m.rowId]: { ...stored, qty: cur + take, fromStock },
    };
    total += take;
  }
  await syncAll(Object.keys(mats), ctx, kind);
  return { total, dist };
}

/**
 * 분배 한 번 되돌리기 — 그때 넣은 줄에서 빼고 통으로 돌려준다.
 * 그 뒤 호기 화면에서 이미 뺀 몫(통으로 돌아간 몫)은 다시 돌려주지 않는다 — 지금 수량·«통에서 온 몫» 중 작은 만큼만.
 * 굳히기 전 판금은 «통에서 온 몫»이 없으니 지금 수량 안에서.
 */
export async function undoDistribution(company, group, d, by, ctx = {}, kind = 'free', ledger = false) {
  const bin = binOf(kind, ledger);
  const mats = {};
  let total = 0;
  for (const m of d?.moves || []) {
    mats[m.panelId] ||= await getPanelMaterials(m.panelId);
    const stored = mats[m.panelId][m.box]?.[m.rowId] || {};
    const cur = Number(stored.qty) || 0;
    const fs = Number(stored.fromStock) || 0;
    const back = !bin ? Math.min(m.n, Math.max(0, cur)) : Math.min(m.n, Math.max(0, cur), fs);
    if (back <= 0) continue;
    const note = `프로젝트 ${group} 분배 되돌림`;
    const tag = { group, dist: d.dist, panelId: m.panelId, box: m.box, rowId: m.rowId };
    await setReceived(m.panelId, m.box, m.rowId, cur - back, by);
    if (!bin) {
      await noteStockLog('paid', company, { itemId: m.itemId }, { kind: 'back', n: back, note, ...tag }, { by });
      mats[m.panelId][m.box] = { ...(mats[m.panelId][m.box] || {}), [m.rowId]: { ...stored, qty: cur - back } };
    } else {
      await setRowTallies(m.panelId, m.box, m.rowId, { fromStock: fs - back, fromOurs: Number(stored.fromOurs) || 0 });
      await returnStock(bin, company, m.itemId, back, { by, note, tag });
      mats[m.panelId][m.box] = {
        ...(mats[m.panelId][m.box] || {}),
        [m.rowId]: { ...stored, qty: cur - back, fromStock: fs - back },
      };
    }
    total += back;
  }
  await syncAll(Object.keys(mats), ctx, kind);
  return total;
}
