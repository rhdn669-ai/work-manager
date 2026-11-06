// 생산 일정 맞추기 — 「설비호기 · 판넬납기 · 턴온」 목록을 받아 지금 생산현황과 비교한다
// (2026-09-28 대표님 「사진 가져오기 설비호기,판넬납기,턴온 순서로 넣을건데 자동으로 부족하거나
// 순서 달라진거 리스트 띄워서 적용하기 기능으로 쓰고싶음」).
//
// 결정(대표님 답): 목록에 없는 호기는 «표시만» · 적용하면 표 순서를 목록 순서대로 · 붙여넣기+사진 둘 다.
//
//   새로 추가   목록에 있는데 앱에 없는 호기
//   날짜 바뀜   판넬납기·턴온이 다른 호기
//   순서        목록 순서와 앱 순서가 다른 호기
//   목록에 없음 앱(이 회사·진행 중)에는 있는데 목록에 없는 호기 — 표시만
//   출고됨      목록에 있지만 이미 출고·종결된 호기 — 날짜·순서는 맞추되 알려 준다

// 호기 이름은 하이픈이 있어야 한다(YS-TEPS0926149) — 타입 이름(MT8311·T5391)도 「글자+숫자」라
// 하이픈 없이 보면 타입을 호기로 읽는다 (2026-09-28 자재 타입 칸이 더해지면서)
const NAME = /^[A-Z]+-[A-Z0-9-]*\d{3,}$/i;
// 자재 타입 — 영문·숫자(가운데 공백·/·- 허용), 글자가 하나는 있어야 한다(MT8311 · T5391 · M7HSV · T5391 / MT8311)
const TYPE = /^(?=.*[A-Z])[A-Z0-9][A-Z0-9 /.-]{1,24}$/i;
const DATE = /(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/;

export const keyOfName = (s) =>
  String(s || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');

/** 「2026.7.27」「2026-07-27」「2026년 7월 27일」 → 2026-07-27. 못 읽으면 '' */
export function normDate(s) {
  const m = DATE.exec(String(s || ''));
  if (!m) return '';
  const [, y, mo, d] = m;
  const mm = Number(mo);
  const dd = Number(d);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return '';
  return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

/**
 * 붙여넣은 글자나 사진에서 읽은 글자 → [{ 프로젝트, 납기, 턴온 }] (목록 순서 그대로).
 * 엑셀에서 긁으면 한 줄에 세 칸(탭)이 온다. 사진 글자읽기는 칸이 줄로 흩어지거나 열 단위로 오기도 해서,
 * 글자를 한 줄로 늘어놓고 «호기 이름 → 뒤따르는 날짜 둘»로 묶는다. 날짜가 전부 뒤에 몰려 있으면(열 단위)
 * 호기 수의 두 배일 때 앞 절반을 납기, 뒤 절반을 턴온으로 나눈다.
 */
export function parseScheduleText(text) {
  const tokens = String(text || '')
    .replace(/\r/g, '')
    .split(/[\n\t,]+|\s{2,}|\s(?=\d{4}\s*[-./년])/)
    .map((t) => t.trim())
    .filter(Boolean);
  // 한 칸에 「호기 타입」이 붙어 온 것(공백 한 칸)은 둘로 나눈다
  const flat = [];
  for (const t of tokens) {
    const [first, ...rest] = t.split(/\s+/);
    if (NAME.test(first) && rest.length && !DATE.test(t)) flat.push(first, rest.join(' '));
    else flat.push(t);
  }
  // 먼저 갈래를 나눈다 — 호기 이름 / 날짜 / 타입
  const kinds = flat.map((t) => {
    if (NAME.test(t)) return { name: keyOfName(t) };
    const d = normDate(t);
    if (d) return { date: d };
    if (TYPE.test(t)) return { type: t.replace(/\s+/g, ' ').trim().toUpperCase() };
    return null;
  });
  const names = kinds.filter((k) => k?.name);
  const types = kinds.filter((k) => k?.type);
  const dates = kinds.filter((k) => k?.date);
  const idx = (pred) => kinds.findIndex(pred);
  const lastName = kinds.map((k) => !!k?.name).lastIndexOf(true);
  const firstOther = idx((k) => k?.date || k?.type);
  // 열 단위로 읽힌 사진 — 이름이 모두 먼저 오고, 타입(있으면 이름 수만큼), 날짜(이름 수 또는 두 배)
  if (
    names.length &&
    firstOther > lastName &&
    (types.length === 0 || types.length === names.length) &&
    (dates.length === names.length || dates.length === names.length * 2)
  ) {
    const two = dates.length === names.length * 2;
    return names.map((n, i) => ({
      프로젝트: n.name,
      자재: types[i]?.type || '',
      납기: dates[i].date,
      턴온: two ? dates[names.length + i].date : '',
    }));
  }
  // 줄 단위 — 호기 이름 뒤에 오는 타입 하나, 날짜 둘(판넬납기 · 턴온)
  const rows = [];
  for (const k of kinds) {
    if (!k) continue;
    if (k.name) {
      rows.push({ 프로젝트: k.name, 자재: '', 납기: '', 턴온: '' });
      continue;
    }
    const cur = rows[rows.length - 1];
    if (!cur) continue;
    if (k.type) {
      if (!cur.자재) cur.자재 = k.type;
    } else if (!cur.납기) cur.납기 = k.date;
    else if (!cur.턴온) cur.턴온 = k.date;
  }
  return rows;
}

/** 타입 이름 비교 — 「T5391 / MT8311」처럼 두 이름을 가진 타입은 둘 중 하나만 맞아도 같다 */
const typeParts = (s) =>
  String(s || '')
    .toUpperCase()
    .split('/')
    .map((x) => x.replace(/\s+/g, ''))
    .filter(Boolean);
export function sameType(a, b) {
  const pa = typeParts(a);
  const pb = typeParts(b);
  // 한쪽이 다른 쪽의 앞부분이어도 같다(3글자 이상) — 목록은 전체 모델명(M7HSV), 앱 BOM 은 줄인 이름(M7H).
  // 실데이터로 돌려 보니 이 차이로 467~472 여섯 대가 «타입 바뀜»으로 잘못 잡혔다 (2026-09-28)
  const same = (x, y) => x === y || (Math.min(x.length, y.length) >= 3 && (x.startsWith(y) || y.startsWith(x)));
  return pa.length > 0 && pb.length > 0 && pa.some((x) => pb.some((y) => same(x, y)));
}

/** BOM 타입 목록에서 그 이름의 타입 — 없으면 null */
export function variantForType(type, options) {
  return (options || []).find((o) => sameType(o.label, type)) || null;
}

const isClosed = (p) => p.overallStatus === '출고완료' || p.overallStatus === '출고숨김' || !!p.출고완료;

/**
 * 목록(rows)과 이 회사 호기들(panels — 표 순서 그대로)을 비교한다.
 * 반환 { adds, changes, moves, missing, closed, dupes, orderIds }
 *   orderIds  적용 후 순서 — 목록 순서(있는 호기 + 새 호기 자리 표시 'new:이름') 뒤에 나머지 호기
 * linkTo(panel, type) — BOM 에 맞는 타입 이름(없으면 '').
 *   타입 글자는 같은데 BOM 연결이 빈 호기도 «타입 바뀜»으로 잡아 연결한다 — 「T5391」 → 「T5391 / MT8311」
 *   (2026-11-06 대표님 「자재 추가할때 정해놓은 bom 자동매칭」)
 */
export function diffSchedule(rows, panels, linkTo = null) {
  const byName = new Map();
  for (const p of panels || []) {
    const k = keyOfName(p.프로젝트);
    if (k && !byName.has(k)) byName.set(k, p);
  }
  const seen = new Set();
  const dupes = [];
  const listed = [];
  for (const r of rows || []) {
    const k = keyOfName(r.프로젝트);
    if (!k) continue;
    if (seen.has(k)) {
      dupes.push(k);
      continue;
    }
    seen.add(k);
    listed.push({ ...r, 프로젝트: k });
  }

  const adds = [];
  const changes = [];
  const closed = [];
  for (const r of listed) {
    const p = byName.get(r.프로젝트);
    if (!p) {
      adds.push(r);
      continue;
    }
    if (isClosed(p)) closed.push({ panel: p, row: r });
    const diff = {};
    // 타입 — 호기에 연결된 BOM 타입(없으면 손으로 적은 자재)과 견준다
    const curType = p.bomLink?.variantLabel || p.자재 || '';
    if (r.자재 && !sameType(r.자재, curType)) diff.자재 = { from: curType, to: r.자재 };
    else if (r.자재 && linkTo && !p.bomLink?.variantKey) {
      const label = linkTo(p, r.자재);
      if (label) diff.자재 = { from: curType, to: label };
    }
    if (r.납기 && r.납기 !== (p.납기 || '')) diff.납기 = { from: p.납기 || '', to: r.납기 };
    if (r.턴온 && r.턴온 !== (p.턴온 || '')) diff.턴온 = { from: p.턴온 || '', to: r.턴온 };
    if (Object.keys(diff).length) changes.push({ panel: p, diff });
  }

  // 순서 — 목록에 있는 호기들의 지금 차례와 목록 차례를 견준다
  const listedExisting = listed.map((r) => byName.get(r.프로젝트)).filter(Boolean);
  const nowOrder = (panels || []).filter((p) => seen.has(keyOfName(p.프로젝트)));
  const moves = [];
  listedExisting.forEach((p, i) => {
    const was = nowOrder.findIndex((x) => x.id === p.id);
    if (was !== i) moves.push({ panel: p, from: was + 1, to: i + 1 });
  });

  const missing = (panels || []).filter((p) => !isClosed(p) && !seen.has(keyOfName(p.프로젝트)));
  const orderIds = [
    ...listed.map((r) => (byName.get(r.프로젝트) ? byName.get(r.프로젝트).id : `new:${r.프로젝트}`)),
    ...(panels || []).filter((p) => !seen.has(keyOfName(p.프로젝트))).map((p) => p.id),
  ];
  return { listed, adds, changes, moves, missing, closed, dupes, orderIds };
}
