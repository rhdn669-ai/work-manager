// 디에이치 프로젝트 묶음 — 고객사가 자재를 «호기마다»가 아니라 «프로젝트(H1210Z_1 …)마다» 묶어 보낸다.
// 호기마다 묶음 이름 · JET 일정 · 순번을 적어 두고, 사급은 묶음 단위로 받아 호기로 나눈다
// (2026-11-05 대표님 「디에이치는 같은 프로젝트로 묶어서 자재가 들어와서 … 호기 수량을 묶어서 체크」 ·
//  묶음 기준 = 프로젝트 이름만 · 나누는 차례 = JET 일정 → 순번).
//   p.프로젝트묶음 = 'H1210Z_1' · p.JET = '2026-10-21' · p.순번 = 2
import { keyOfName, normDate } from './scheduleSync';

export const GROUP_COMPANY = '디에이치';
export const usesProjectGroups = (company) => company === GROUP_COMPANY;
// 디에이치는 사급 재고에 «당사» 칸이 없다 — 전부 고객사 것 (2026-11-05 대표님 「디에이치사급재고는 당사 삭제」)
export const hasOursSide = (company) => company !== GROUP_COMPANY;
// 디에이치는 도급 줄이 없어 도급 재고 탭을 두지 않는다 (2026-11-05 대표님 「도급재고를 없애고」)
export const hasPaidStock = (company) => company !== GROUP_COMPANY;

const CODE = /^[A-Z]{2,}-[A-Z]*\d{6,}$/i;
const SEQ = /^\d{1,3}$/;

/**
 * 붙여넣은 글 → [{ code, spec, group, jet, seq }]. 기본 꼴은 설비호기 · 사양 · 자재 입고예정(JET) · 프로젝트.
 * 종이 목록(설비코드 · WBS · 모델 · 사양 · JET 일정 · 프로젝트 · 순번)을 그대로 붙여도 읽는다.
 * 설비코드 = 맨 앞, 순번 = 맨 끝 숫자, 프로젝트 = 순번 바로 앞 칸, JET = 날짜로 읽히는 칸.
 */
export function parseGroupText(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const cells = line.split(/\s+/).filter(Boolean); // 칸 안에 띄어쓰기가 없는 목록이라 빈칸으로 가른다
    if (cells.length < 2 || !CODE.test(cells[0])) continue;
    const rest = cells.slice(1);
    const seq = SEQ.test(rest[rest.length - 1]) ? Number(rest.pop()) : null;
    const jetAt = rest.findIndex((c) => normDate(c));
    const jet = jetAt >= 0 ? normDate(rest[jetAt]) : '';
    const groupAt =
      rest
        .map((_, i) => i)
        .filter((i) => i !== jetAt)
        .pop() ?? -1;
    const group = groupAt >= 0 ? rest[groupAt] : '';
    if (!group) continue;
    // 사양 = 날짜 바로 앞 칸 (4칸 꼴이면 2번째 칸, 종이 꼴이면 사양 칸) — 그 칸이 프로젝트면 사양 없음
    const spec = jetAt > 0 && jetAt - 1 !== groupAt ? rest[jetAt - 1] : '';
    // 순번 칸이 없으면 붙여넣은 차례가 순번 — 같은 날 호기는 위에서 아래 차례로 나눈다 (2026-11-05 「순번 빼줘」)
    out.push({ code: keyOfName(cells[0]), spec, group: group.toUpperCase(), jet, seq: seq ?? out.length + 1 });
  }
  return out;
}

/**
 * 읽은 줄을 호기에 맞춘다.
 * @returns { rows: [{ panel, group, jet, seq, changed }], missing: [code],
 *            all: [{ code, spec, group, jet, panel | null, changed }] — 붙여넣은 차례 그대로(표로 보여 줄 것) }
 */
export function groupImportPlan(parsed, panels) {
  const byKey = new Map((panels || []).map((p) => [keyOfName(p.프로젝트), p]));
  const rows = [];
  const missing = [];
  const all = [];
  for (const r of parsed || []) {
    const panel = byKey.get(r.code);
    if (!panel) {
      missing.push(r.code);
      all.push({ ...r, panel: null, changed: false });
      continue;
    }
    const changed =
      (panel.프로젝트묶음 || '') !== r.group ||
      (panel.JET || '') !== (r.jet || '') ||
      (panel.순번 ?? null) !== (r.seq ?? null);
    rows.push({ panel, group: r.group, jet: r.jet, seq: r.seq, changed });
    all.push({ ...r, panel, changed });
  }
  return { rows, missing, all };
}

/** 묶음 안 차례 — JET 일정이 빠른 호기 먼저, 같으면 순번, 그다음 이름 */
export function sortInGroup(list) {
  const jet = (p) => p.JET || '9999-99-99';
  const seq = (p) => (Number.isFinite(Number(p.순번)) && p.순번 !== null && p.순번 !== '' ? Number(p.순번) : 9999);
  return [...(list || [])].sort(
    (a, b) =>
      jet(a).localeCompare(jet(b)) ||
      seq(a) - seq(b) ||
      String(a.프로젝트 || '').localeCompare(String(b.프로젝트 || '')),
  );
}

/** 회사 호기 → [{ group, panels(차례대로) }] — 묶음 이름 순 */
export function projectGroupsOf(panels) {
  const m = new Map();
  for (const p of panels || []) {
    const g = String(p?.프로젝트묶음 || '').trim();
    if (!g) continue;
    if (!m.has(g)) m.set(g, []);
    m.get(g).push(p);
  }
  return [...m.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
    .map(([group, list]) => ({ group, panels: sortInGroup(list) }));
}
