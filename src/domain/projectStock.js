// 디에이치 프로젝트 재고 — 사급을 프로젝트(묶음) 단위로 받고, 호기 분배는 따로 누른다
// (2026-11-05 대표님 「프로젝트단위로 입고된 수량 입력하면 분배되는 방식, 수량은 디에이치 사급재고통으로」 ·
//  답: 통 하나 + 프로젝트 꼬리표 · 분배는 별도 · 미리보기 후 확인 · BOM 없는 호기는 건너뛰고 알림).
//
// 수량은 디에이치 사급 통 하나에 들어간다. 통 기록(log) 한 줄마다 group(프로젝트)을 달아
//   프로젝트 들어옴 = group 이 붙은 in 의 합
//   프로젝트 분배함 = group 이 붙은 out 의 합 − back 의 합
//   프로젝트 남음   = 들어옴 − 분배함
// 분배는 그 프로젝트 남음과 통 실물 중 작은 만큼까지만 — 다른 프로젝트 몫을 끌어 쓰지 않는다.
import { receivedQty, isSkipped } from './panelMaterials';
import { isMade, FREE } from './itemKind';

/** 기록 시각을 ISO 글자로 — 서버 자료층이 ISO 글자를 toDate() 가진 값으로 바꿔 주므로 둘 다 받는다
 *  (2026-11-19 입고일 빈칸 원인: String(값) 이 「[object Object]」였다) */
export const atText = (v) => {
  if (!v) return '';
  if (typeof v.toDate === 'function') {
    const d = v.toDate();
    return Number.isNaN(d?.getTime?.()) ? '' : d.toISOString();
  }
  return String(v);
};

/** 통 기록에서 그 프로젝트 몫 — { in, out, inAt } (out 은 되돌림을 뺀 값 · inAt 은 마지막 입고 시각)
 *  (2026-11-18 대표님 「프로젝트재고도 입고날짜 칸만들고 찍어줘 자재 판금 전부」) */
export function groupTally(log, group) {
  let got = 0;
  let out = 0;
  let inAt = '';
  for (const l of log || []) {
    if (!l || l.group !== group) continue;
    const n = Math.max(0, Number(l.n) || 0);
    if (l.kind === 'in') {
      got += n;
      if (n > 0 && atText(l.at) > inAt) inAt = atText(l.at);
    } else if (l.kind === 'out') out += n;
    else if (l.kind === 'back') out -= n;
  }
  return { in: got, out: Math.max(0, out), inAt };
}

/** 이 프로젝트가 지금 꺼내 쓸 수 있는 수 — 프로젝트 남음과 통 실물 중 작은 쪽 */
export function groupAvail(stockDoc, group) {
  const t = groupTally(stockDoc?.log, group);
  const left = Math.max(0, t.in - t.out);
  return Math.min(left, Math.max(0, Number(stockDoc?.qty) || 0));
}

/** 분배 대상 줄 — 사급이고 품목이 연결된 줄 */
export const isGroupRow = (r) => !!r?.itemId && !isMade(r) && (r.supplyType || '') === FREE;
/** 판금 줄 — 판금도 프로젝트로 받고 분배 (2026-11-18 대표님 「디에이치 판금도 프로젝트단위로 입고체크」 · 「사급처럼 받고 분배」) */
export const isMadeGroupRow = (r) => !!r?.itemId && isMade(r);
/** 갈래 → 고르는 줄 */
export const pickOf = (kind) => (kind === 'made' ? isMadeGroupRow : isGroupRow);

/** 판금 몫 — 판금 통은 수량을 안 쓰고(굳히기 전) 기록 꼬리표로만 세므로 «프로젝트 남음» 그대로 */
export function groupLeft(stockDoc, group) {
  const t = groupTally(stockDoc?.log, group);
  return Math.max(0, t.in - t.out);
}

/**
 * 프로젝트 품목표 — 품목마다 필요(BOM 있는 호기 합계) · 호기에 들어간 수.
 * @param list [{ panel, rows(rowsForPanel 결과) | null, mats({ [box]: items }) }]
 * @param pick 셀 줄 — 기본 사급, 판금은 isMadeGroupRow
 * @returns [{ itemId, name, spec, drawingNo, code, unit, need, got }]
 */
export function groupItems(list, pick = isGroupRow) {
  const m = new Map();
  for (const { rows, mats } of list || []) {
    for (const r of rows || []) {
      if (!pick(r)) continue;
      const rec = mats?.[r.box] || {};
      if (isSkipped(rec, r.id)) continue;
      const cur = m.get(r.itemId) || {
        itemId: r.itemId,
        name: r.name || '',
        spec: r.spec || '',
        drawingNo: r.drawingNo || '',
        code: r.code || '',
        unit: r.unit || '',
        need: 0,
        got: 0,
        at: '',
      };
      cur.need += Math.max(0, Number(r.qty) || 0);
      const q = receivedQty(rec, r.id);
      cur.got += Math.max(0, q);
      // 호기 체크로 들어간 날 — 줄마다 at(YYYY-MM-DD) 이 남는다. 가장 늦은 날 (2026-11-19 「입고일 아직 안찍히고」)
      const at = atText(rec?.[r.id]?.at);
      if (q > 0 && at > cur.at) cur.at = at;
      m.set(r.itemId, cur);
    }
  }
  return [...m.values()];
}

/**
 * 품목표를 BOX 로 나눠 — [{ box, rows: [{ itemId, name, spec, drawingNo, code, need, got }] }] (처음 나온 차례).
 * 한 품목이 여러 BOX 에 쓰이면 BOX 마다 한 줄 — 필요·들어감은 그 BOX 몫이다
 * (2026-11-06 대표님 「여기도 박스별로 자재 구분선」, 사급 재고와 같은 꼴)
 */
export function groupItemsByBox(list, pick = isGroupRow) {
  const boxes = new Map();
  for (const { rows, mats } of list || []) {
    for (const r of rows || []) {
      if (!pick(r)) continue;
      const rec = mats?.[r.box] || {};
      if (isSkipped(rec, r.id)) continue;
      if (!boxes.has(r.box)) boxes.set(r.box, new Map());
      const m = boxes.get(r.box);
      const cur = m.get(r.itemId) || {
        itemId: r.itemId,
        name: r.name || '',
        spec: r.spec || '',
        drawingNo: r.drawingNo || '',
        code: r.code || '',
        need: 0,
        got: 0,
      };
      cur.need += Math.max(0, Number(r.qty) || 0);
      cur.got += Math.max(0, receivedQty(rec, r.id));
      m.set(r.itemId, cur);
    }
  }
  return [...boxes.entries()].map(([box, m]) => ({ box, rows: [...m.values()] }));
}

/**
 * 분배 미리보기 — 차례대로(호기 순서는 부르는 쪽이 정렬해 준다) 모자란 만큼 채운다.
 * @param list   [{ panel, rows | null, mats }]  rows 가 null 이면 BOM 미연결
 * @param avail  { [itemId]: 꺼내 쓸 수 있는 수 }
 * @returns { moves: [{ panelId, name, box, rowId, itemId, before, n }],
 *            panels: [{ panelId, name, n, short }], noBom: [이름], left: { [itemId]: 남는 수 } }
 */
export function distributePlan(list, avail, pick = isGroupRow) {
  const left = { ...(avail || {}) };
  const moves = [];
  const panels = [];
  const noBom = [];
  for (const { panel, rows, mats } of list || []) {
    const name = panel?.프로젝트 || '(이름 없음)';
    if (!rows) {
      noBom.push(name);
      continue;
    }
    let n = 0;
    let short = 0;
    for (const r of rows) {
      if (!pick(r)) continue;
      const rec = mats?.[r.box] || {};
      if (isSkipped(rec, r.id)) continue;
      const before = receivedQty(rec, r.id);
      const want = Math.max(0, (Number(r.qty) || 0) - before);
      if (want <= 0) continue;
      const give = Math.min(want, Math.max(0, left[r.itemId] || 0));
      if (give > 0) {
        moves.push({ panelId: panel.id, name, box: r.box, rowId: r.id, itemId: r.itemId, before, n: give });
        left[r.itemId] -= give;
        n += give;
      }
      short += want - give;
    }
    panels.push({ panelId: panel.id, name, n, short });
  }
  return { moves, panels, noBom, left };
}

/**
 * 지난 분배들 — 통 기록의 out 줄 중 dist 가 붙은 것을 분배 한 번씩으로 묶는다(되돌리기 목록).
 * 되돌린 분배(back 에 같은 dist)는 undone 으로 표시한다.
 * @param stock { [itemId]: { log } }
 * @returns [{ dist, at, by, n, undone, moves: [{ itemId, panelId, box, rowId, n }] }] — 최근 것 먼저
 */
export function distributionsOf(stock, group) {
  const m = new Map();
  for (const [itemId, s] of Object.entries(stock || {})) {
    for (const l of s?.log || []) {
      if (!l?.dist || l.group !== group) continue;
      const at = atText(l.at);
      const d = m.get(l.dist) || { dist: l.dist, at, by: l.by || '', n: 0, undone: false, moves: [] };
      if (l.kind === 'out') {
        d.n += Number(l.n) || 0;
        d.moves.push({ itemId, panelId: l.panelId, box: l.box, rowId: l.rowId, n: Number(l.n) || 0 });
        if (at < d.at) d.at = at;
      } else if (l.kind === 'back') d.undone = true;
      m.set(l.dist, d);
    }
  }
  return [...m.values()].filter((d) => d.moves.length).sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

/** 호기 한 대의 BOX 별 필요 합계 — boxShortOf 와 같은 줄을 센다(빼기 줄 제외). 첫 화면 칸의 «미입고/총수량»
 *  (2026-11-18 대표님 「빨간숫자만 있으니 구분이 힘듬, 총수량 미입고 수량」 · 답: 상태 색 + 미입고/총수량) */
export function boxNeedOf(rows, mats, pick = isGroupRow) {
  if (!rows) return null;
  const out = {};
  for (const r of rows) {
    if (!pick(r)) continue;
    if (isSkipped(mats?.[r.box] || {}, r.id)) continue;
    out[r.box] = (out[r.box] || 0) + Math.max(0, Number(r.qty) || 0);
  }
  return out;
}

/**
 * 호기 한 대의 BOX 별 사급 미입고 수 — { [box]: 모자란 개수 } (첫 화면 표, 2026-11-05 대표님 「각 박스별 미입고 수량」)
 * rows 가 null(BOM 을 모름)이면 null. pick — 셀 줄 (기본 사급, 판금은 isMade — 2026-11-06 「자재,판금을 박스별 구분」)
 */
export function boxShortOf(rows, mats, pick = isGroupRow) {
  if (!rows) return null;
  const out = {};
  for (const r of rows) {
    if (!pick(r)) continue;
    const rec = mats?.[r.box] || {};
    if (isSkipped(rec, r.id)) continue;
    const short = Math.max(0, (Number(r.qty) || 0) - receivedQty(rec, r.id));
    out[r.box] = (out[r.box] || 0) + short;
  }
  return out;
}

/**
 * 기간 입고 — 고른 날짜 범위(dr: { from, to } 'YYYY-MM-DD')에 이 프로젝트로 들어온 수, 품목마다
 * (2026-12-05 대표님 엑셀 점검 「입고일 범위를 좁혀도 입고 칸은 전체」).
 * = 프로젝트로 받은 수(통 기록 in) + 호기 체크로 바로 들어간 수 − 통에서 호기로 나눈 수(분배 out, 이중 셈 방지)
 * 호기 체크는 줄마다 마지막 날짜만 남아 그 날짜로 센다.
 */
export function periodIn(list, stockOf, group, dr, pick = isGroupRow) {
  // 시각이 붙은 기록은 이 기기 시간대 날짜로 (한국 오전 9시 전 기록이 전날로 밀리지 않게)
  const dayOf = (at) => {
    const s = atText(at);
    if (s.length <= 10) return s;
    const t = new Date(s);
    return Number.isNaN(t.getTime()) ? s.slice(0, 10) : t.toLocaleDateString('sv-SE');
  };
  const inR = (at) => {
    const d = dayOf(at);
    return !!d && d >= dr.from && d <= dr.to;
  };
  const out = new Map();
  const add = (id, n) => out.set(id, (out.get(id) || 0) + n);
  for (const { rows, mats } of list || []) {
    for (const r of rows || []) {
      if (!pick(r)) continue;
      const rec = mats?.[r.box] || {};
      if (isSkipped(rec, r.id)) continue;
      const q = Math.max(0, receivedQty(rec, r.id));
      if (q > 0 && inR(rec?.[r.id]?.at)) add(r.itemId, q);
      if (!out.has(r.itemId)) out.set(r.itemId, 0);
    }
  }
  for (const id of out.keys()) {
    for (const l of stockOf?.[id]?.log || []) {
      if (!l || l.group !== group || !inR(l.at)) continue;
      const n = Math.max(0, Number(l.n) || 0);
      if (l.kind === 'in') add(id, n);
      else if (l.kind === 'out') add(id, -n);
      else if (l.kind === 'back') add(id, n);
    }
  }
  for (const [id, n] of out) out.set(id, Math.max(0, n));
  return out;
}
