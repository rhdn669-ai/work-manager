// 도급 세트 — 우리가 사서 넣는 도급 자재를 「한 호기분 = 1세트」로 세는 셈
// (2026-09-03 대표님 「몇 세트가 입고돼 있고 어디 호기에 배정할지」).
//
// 세트 수는 가장 모자란 품목이 정한다. 발주서 입고 합에서 이미 배정한 세트가 쓴 만큼을
// 빼고, 세트당 수량으로 나눈 몫 가운데 최솟값이다.
import { isFreeIssue } from '../services/bomService';
import { CHECKABLE_BOXES } from './panelBom';
import { sheetGroupOf, SHEET_WITH_BOX } from './production';

/** 호기 이름 끝 숫자 — YS-TEPS0926273 → 926273. 없으면 -1 */
export function panelSeq(name) {
  const m = String(name || '').match(/(\d+)\s*$/);
  return m ? Number(m[1]) : -1;
}

/**
 * BOM 도급 줄을 품목(itemId)별로 묶어 세트당 수량을 낸다 — 같은 품목이 여러 BOX 에 있으면 합친다.
 * itemId 가 없는 손으로 적은 줄은 셀 수 없어 뺀다(따로 알린다).
 */
export function perSetByItem(rows) {
  const out = new Map(); // itemId → { perSet, sample }
  let unlinked = 0;
  for (const r of rows || []) {
    if (isFreeIssue(r)) continue;
    const q = Number(r.qty) || 0;
    if (q <= 0) continue;
    if (!r.itemId) {
      unlinked += 1;
      continue;
    }
    const cur = out.get(r.itemId) || { perSet: 0, sample: r };
    cur.perSet += q;
    out.set(r.itemId, cur);
  }
  return { byItem: out, unlinked };
}

/**
 * 세트 계산.
 *   rows           BOM 줄(타입 걸러진 것)
 *   receivedByItem { itemId: 발주서 입고 합 }
 *   assigned       이미 배정한 세트 수
 *   master         { itemId: 품목 마스터 } (코드·품명·규격 표시용, 없어도 됨)
 *   exclude        세트 셈에서 뺀 품목 id 들 (세트로 안 사는 것 — 통신케이블처럼 따로 사는 품목)
 *   consumedByItem 배정한 호기들이 실제로 가져간 양 { itemId: qty } — 주면 이것을 쓰고,
 *                  없으면 세트당 × 배정 수로 어림한다
 * → { sets, assigned, items:[…], limiter, unlinked }
 */
export function computeSets({
  rows,
  receivedByItem = {},
  assigned = 0,
  master = {},
  exclude = [],
  consumedByItem = null,
}) {
  const { byItem, unlinked } = perSetByItem(rows);
  const skip = new Set(exclude || []);
  const items = [];
  let sets = Infinity;
  let limiter = null;
  for (const [itemId, { perSet, sample }] of byItem) {
    const received = Number(receivedByItem[itemId]) || 0;
    const consumed = consumedByItem ? Number(consumedByItem[itemId]) || 0 : perSet * assigned;
    const spare = received - consumed;
    const setsFrom = Math.max(0, Math.floor(spare / perSet));
    const excluded = skip.has(itemId);
    const m = master[itemId] || {};
    items.push({
      itemId,
      code: m.code || sample.code || '',
      name: m.name || sample.name || '',
      spec: m.spec || sample.spec || '',
      perSet,
      received,
      consumed,
      spare,
      setsFrom,
      excluded,
    });
    if (!excluded && setsFrom < sets) {
      sets = setsFrom;
      limiter = itemId;
    }
  }
  if (!Number.isFinite(sets)) {
    sets = 0;
    limiter = null;
  }
  // 세트를 막는 것부터(제외한 것은 맨 아래) — 같은 세트 수면 코드순
  items.sort(
    (a, b) => Number(a.excluded) - Number(b.excluded) || a.setsFrom - b.setsFrom || a.code.localeCompare(b.code),
  );
  return { sets, assigned, items, limiter, unlinked };
}

/** 배정 대상 호기 — 그 회사, BOM 연결됨, 시작 호기 번호 이상.
 *  차례는 «생산현황 목록 그대로»(손으로 끈 순서 → 납기순) — 번호순으로 다시 세우지 않는다
 *  (2026-09-04 대표님 「번호순 아니고 생산현황 리스트 순」) */
export function eligiblePanels(panels, { company, startProject }) {
  const start = panelSeq(startProject);
  return (panels || [])
    .filter((p) => (!company || !p.회사 || p.회사 === company) && p.bomLink?.projectId)
    .filter((p) => start < 0 || panelSeq(p.프로젝트) >= start);
}

/** 같은 BOM(프로젝트·타입)을 쓰는 호기끼리 묶는다 — 세트는 타입마다 따로 센다 */
export function groupKey(p) {
  return `${p.bomLink?.projectId || ''}|${p.bomLink?.variantKey || ''}`;
}

/** 배정한 호기들의 도급 줄이 실제로 가져간 양 — materialsList: [{ [box]: { [rowId]: {qty} } }] */
export function consumedByItem(rows, materialsList) {
  const rowItem = new Map((rows || []).filter((r) => r.itemId && !isFreeIssue(r)).map((r) => [r.id, r.itemId]));
  const out = {};
  for (const mats of materialsList || []) {
    for (const items of Object.values(mats || {})) {
      for (const [rowId, v] of Object.entries(items || {})) {
        const itemId = rowItem.get(rowId);
        if (!itemId) continue;
        out[itemId] = (out[itemId] || 0) + (Number(v?.qty) || 0);
      }
    }
  }
  return out;
}

/**
 * 채우기 계획 — 있는 만큼만 (2026-09-03 대표님 「부족한 게 있는데 세트 배정하면」).
 *   rows        BOM 줄(타입 걸러진 것; 사급은 건너뜀)
 *   spareByItem { itemId: 지금 여유 }  제외한 품목은 여유와 무관하게 BOM 수량대로
 *   current     { rowId: 이미 들어온 개수 } (부족분 채우기 때)
 *   skipRows    이 호기에서 일시 제외한 줄 id 들 — 채우지도, 부족으로 세지도 않는다
 * → { lines: [{ id, box, itemId, need, have, add, total, short }], short: 부족 줄 수, boxes: { [box]: full } }
 */
// stockByItem 을 주면 발주 여유(spare)가 다 떨어진 뒤 창고 재고에서 꺼낸다 — 줄마다 fromStock,
// 전체로 stockUsed { itemId: n } 을 돌려준다 (2026-09-04 대표님 「제외 말고 재고에서 가져오기」)
export function fillPlan({ rows, spareByItem = {}, exclude = [], current = {}, skipRows = [], stockByItem = null }) {
  const skip = new Set(exclude || []);
  const skippedRow = new Set(skipRows || []);
  const left = { ...spareByItem };
  const stock = stockByItem ? { ...stockByItem } : null;
  const stockUsed = {};
  const lines = [];
  const boxes = {};
  let shortCount = 0;
  for (const r of rows || []) {
    if (isFreeIssue(r)) continue;
    if (skippedRow.has(r.id)) {
      const box = r.box || '';
      boxes[box] = boxes[box] ?? true;
      continue;
    }
    const need = Number(r.qty) || 0;
    const have = Math.min(need, Number(current[r.id]) || 0);
    const want = Math.max(0, need - have);
    let add = want;
    let fromStock = 0;
    if (!skip.has(r.itemId) && r.itemId) {
      const avail = Math.max(0, Number(left[r.itemId]) || 0);
      add = Math.min(want, avail);
      left[r.itemId] = avail - add;
      // 여유로 못 채운 나머지는 창고 재고에서 (있는 만큼만)
      if (stock && add < want) {
        const inStock = Math.max(0, Number(stock[r.itemId]) || 0);
        fromStock = Math.min(want - add, inStock);
        stock[r.itemId] = inStock - fromStock;
        if (fromStock > 0) stockUsed[r.itemId] = (stockUsed[r.itemId] || 0) + fromStock;
        add += fromStock;
      }
    }
    const total = have + add;
    const short = need - total;
    if (short > 0) shortCount += 1;
    const box = r.box || '';
    boxes[box] = (boxes[box] ?? true) && short <= 0;
    lines.push({ id: r.id, box, itemId: r.itemId || '', need, have, add, fromStock, total, short });
  }
  return { lines, short: shortCount, boxes, stockUsed };
}

/** 배정된 호기 하나의 부족 — { short: 줄 수, lines: 부족 줄 } (materials: { [box]: items }) */
export function panelShortage(rows, materials) {
  const out = [];
  for (const r of rows || []) {
    // 세트가 채우는 줄과 같은 범위 — BOX 가 없거나 MP 인 줄은 체크 대상이 아니다
    if (isFreeIssue(r) || !CHECKABLE_BOXES.includes(String(r.box || '').trim())) continue;
    const rec = materials?.[r.box || '']?.[r.id];
    if (rec?.skip) continue; // 이 호기에서 일시 제외
    const need = Number(r.qty) || 0;
    const got = Number(rec?.qty) || 0;
    if (got < need) out.push({ id: r.id, itemId: r.itemId || '', box: r.box || '', need, got, short: need - got });
  }
  return { short: out.length, lines: out };
}

/**
 * 발주서 세트 내역을 묶음(타입)별로 센다 — 한 발주서에 프로버 5 + M7H 6 을 담아도 프로버 묶음은 5 만.
 * lotsByName: { [세트 이름]: 세트 수 } (이름 '' 은 옛 발주서의 「타입 미표기」 세트)
 * 묶음: variantKey 가 있으면 variantLabel, 없으면 projectName 으로 발주서에 적힌다 (발주 상세 BOM 가져오기와 같은 규칙)
 * (2026-09-05 대표님 안 B 1단계)
 */
export function setsForGroup(lotsByName, { variantKey, variantLabel, projectName }) {
  const name = String((variantKey ? variantLabel : projectName) || '').trim();
  const named = name ? Number(lotsByName?.[name]) || 0 : 0;
  const unnamed = Number(lotsByName?.['']) || 0;
  return { named, unnamed, total: named + unnamed };
}

/**
 * 한 호기의 도급·사급 부족 줄 수를 따로 센다 (2026-09-05 대표님 「사급 도급 각자 상태」).
 * → { paid: { short, total }, free: { short, total } } — total 은 체크 대상 줄 수
 */
// 갈래는 셋 — 도급·사급·판금. entered 는 「그 갈래에 수량을 하나라도 적었나」로,
// 아직 아무것도 안 적은 갈래는 「대기」로 보여 준다 (2026-09-14 대표님 「도급도 수량 하나도
// 안넣은거 대기로」). 예전에는 도급만, 그것도 옛 배정 기록으로 「대기」를 판정했다.
/** BOX 마다 모자란 줄 수 — 생산현황 「자재」 탭의 빨간 숫자 (2026-10-30 대표님 「비는것 수량만」).
 *  도급은 배정한 호기만 센다(배정 전은 부족이 아니라 미배정) — panelShortageBySupply 와 같은 잣대.
 *  판금은 세지 않는다 — 판금은 「판금」 두 묶음 칸에서 따로 센다(sheetShortByGroup) */
export function shortByBox(rows, materials, paidAssigned = true) {
  const out = {};
  for (const r of rows || []) {
    const box = String(r.box || '').trim();
    if (!CHECKABLE_BOXES.includes(box)) continue;
    const t = r?.supplyType || '';
    if (t === 'made' && !SHEET_WITH_BOX.includes(box)) continue; // ROBOT 은 판금도 BOX 에서 센다
    if (t !== 'made' && t !== 'free' && !paidAssigned) continue;
    const rec = materials?.[r.box || '']?.[r.id];
    if (rec?.skip) continue;
    if ((Number(rec?.qty) || 0) < (Number(r.qty) || 0)) out[box] = (out[box] || 0) + 1;
  }
  return out;
}

/** 판금 묶음(로컬·박스)마다 { total, got, short } — total 판금 줄 수, got 하나라도 받은 줄 수, short 모자란 줄 수.
 *  체크 안 하는 BOX(메티스 정방향 ROBOT·MP)의 판금도 센다 — BOX 는 빠져도 판금은 받는다
 *  (2026-11-02 대표님 「정방향 판금 수량이 사라진게 있네 판금 안에 수량은 원복」) */
export function sheetShortByGroup(rows, materials, panel = null) {
  const out = {};
  for (const r of rows || []) {
    const box = String(r.box || '').trim();
    if ((r?.supplyType || '') !== 'made' || !CHECKABLE_BOXES.includes(box)) continue;
    const gk = sheetGroupOf(box, panel);
    if (!gk) continue; // ROBOT 판금은 ROBOT 자재 출고로
    const rec = materials?.[r.box || '']?.[r.id];
    if (rec?.skip) continue;
    const g = (out[gk] ||= { total: 0, got: 0, short: 0 });
    const got = Number(rec?.qty) || 0;
    g.total += 1;
    if (got > 0) g.got += 1;
    if (got < (Number(r.qty) || 0)) g.short += 1;
  }
  return out;
}

export function panelShortageBySupply(rows, materials) {
  const out = {
    paid: { short: 0, total: 0, entered: 0 },
    free: { short: 0, total: 0, entered: 0 },
    made: { short: 0, total: 0, entered: 0 },
  };
  for (const r of rows || []) {
    if (!CHECKABLE_BOXES.includes(String(r.box || '').trim())) continue;
    const t = r?.supplyType || '';
    const k = t === 'made' ? 'made' : t === 'free' ? 'free' : 'paid';
    const rec = materials?.[r.box || '']?.[r.id];
    if (rec?.skip) continue; // 이 호기에서 일시 제외
    out[k].total += 1;
    const got = Number(rec?.qty) || 0;
    if (got > 0) out[k].entered += 1;
    if (got < (Number(r.qty) || 0)) out[k].short += 1;
  }
  return out;
}
