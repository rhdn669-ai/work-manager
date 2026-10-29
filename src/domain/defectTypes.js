// 불량 유형 — 원본 서식 F03(출하검사 실적)의 유형 컬럼을 옮긴 뒤 현장에서 쓰는 항목을 더한다.
// 생산현장(불량 등록)과 품질보증(부적합·출하검사 실적 집계)이 같은 목록을 써야
// 현장에서 체크한 유형이 그대로 대장에 집계된다. 여기가 유일한 출처.
// color 는 품질보증 「불량 유형 분포」 차트가 쓴다. 유형을 여기에만 더하면
// 등록 화면과 차트가 같이 늘어난다 — 예전에는 차트가 제 목록을 따로 들고 있어
// 새 유형(오배선·아이마킹…)이 저장돼도 그려지지 않았다 (2026-08-22 대표님).
export const DEFECT_TYPES = [
  { key: 'defectCable', label: '케이블', color: '#3b82f6' },
  { key: 'defectWiring', label: '배선정리', color: '#8b5cf6' },
  { key: 'defectMiswiring', label: '오배선', color: '#ef4444' }, // 2026-08-22 대표님
  { key: 'defectAssembly', label: '조립불량', color: '#06b6d4' },
  { key: 'defectCleaning', label: '크리닝', color: '#22c55e' },
  { key: 'defectStickerHole', label: '잔공 누락', color: '#f59e0b' },
  { key: 'defectEyeMarking', label: '아이마킹', color: '#ec4899' }, // 2026-08-22 대표님
  { key: 'defectLabelMissing', label: '라벨 누락', color: '#14b8a6' }, // 2026-08-22 대표님
  { key: 'defectCableTie', label: '케이블타이·후크밴드', color: '#f97316' },
  { key: 'defectDuct', label: 'DUCT 미준수', color: '#6366f1' },
  { key: 'defectTorque', label: 'Torque 체결미흡', color: '#84cc16' },
  { key: 'defectEtc', label: '기타', color: '#94a3b8' },
];

export const DEFECT_TYPE_LABELS = DEFECT_TYPES.map((t) => t.label);

// ── 현장에서 더한 유형 (2026-09-28 대표님 「불량 유형 추가도 검수자가 가능하게 하고 집계랑 자동연동」) ──
// settings/defectTypes 에 { list: [{ key, label, color }] } 로 쌓인다. 앱이 켜지면 한 번 받아 여기 넣고
// (hooks/useDefectTypes), 등록 목록·집계 키·품질 서식 칸·분포 차트가 모두 이 한 목록을 읽는다.
// 기본 12종의 키·이름은 그대로 둔다 — 지난 기록의 집계가 그 키에 묶여 있다.
// 지우기는 없다: 지우면 그 유형으로 적힌 지난 불량이 「유형 미지정」으로 떨어진다.
let custom = [];
const PALETTE = ['#0ea5e9', '#a855f7', '#e11d48', '#10b981', '#d97706', '#7c3aed', '#0891b2', '#be185d', '#65a30d'];

export function allDefectTypes() {
  return [...DEFECT_TYPES, ...custom];
}
export function defectTypeLabels() {
  return allDefectTypes().map((t) => t.label);
}

/** 설정에서 받은 목록을 정리해 넣는다 — 기본 유형과 이름·키가 겹치는 것, 모양이 틀린 것은 버린다 */
export function setCustomDefectTypes(list) {
  const baseKeys = new Set(DEFECT_TYPES.map((t) => t.key));
  const baseLabels = new Set(DEFECT_TYPES.map((t) => t.label));
  const seenK = new Set();
  const seenL = new Set();
  custom = (Array.isArray(list) ? list : [])
    .map((t) => ({ key: String(t?.key || ''), label: String(t?.label || '').trim(), color: t?.color || '#94a3b8' }))
    .filter((t) => {
      if (!/^defectX[a-z0-9]+$/i.test(t.key) || !t.label) return false;
      if (baseKeys.has(t.key) || baseLabels.has(t.label) || seenK.has(t.key) || seenL.has(t.label)) return false;
      seenK.add(t.key);
      seenL.add(t.label);
      return true;
    });
  return custom;
}

/** 새 유형 한 건 — 이름이 이미 있으면(기본·추가 모두) null */
export function makeCustomType(list, label) {
  const name = String(label || '').trim();
  if (!name) return null;
  const all = [...DEFECT_TYPES, ...(Array.isArray(list) ? list : [])];
  if (all.some((t) => String(t?.label || '').trim() === name) || OLD_LABELS[name]) return null;
  const used = new Set(all.map((t) => t.color));
  const color = PALETTE.find((c) => !used.has(c)) || PALETTE[all.length % PALETTE.length];
  return { key: `defectX${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, label: name, color };
}

// 서식 필드 정의(FORM_FIELDS)에 그대로 펼쳐 넣기 위한 헬퍼 — 더한 유형까지
export const defectTypeFields = () =>
  allDefectTypes().map((t) => ({ key: t.key, label: t.label, type: 'num', group: '불량 유형' }));

// 예전 이름 → 키. 불량 항목에는 키가 아니라 「라벨 문자열」이 저장된다.
// 그래서 이름을 바꾸면 예전에 저장된 건이 집계에서 통째로 사라진다.
// 이름을 고칠 때마다 옛 이름을 여기에 남겨 둔다 (2026-08-22).
const OLD_LABELS = {
  '스티커·잔공누락': 'defectStickerHole', // → 잔공 누락
  '아이마킹 누락': 'defectEyeMarking', // → 아이마킹
  식별표시: 'defectLabelMissing', // 「라벨 누락」과 겹쳐 목록에서 뺐다 — 그쪽으로 모은다 (2026-08-22 대표님)
};

// 라벨 → 키. 현장에서 고른 유형 문자열을 집계 키로 되돌린다. 더한 유형까지 — 부를 때마다 새로 만든다
const keyOf = (label) => OLD_LABELS[label] || allDefectTypes().find((t) => t.label === label)?.key || null;
// 밖에서 쓰는 이름 — 불량 모아보기가 분포 차트와 같은 판정(옛 이름 포함)으로 거르게 (2026-10-29)
export const typeKeyOf = keyOf;

// 유형을 고르지 않았거나 목록에 없는 이름으로 저장된 건수.
// 이 수가 0이 아니면 「총 불량 수」와 「유형별 합계」가 어긋난다 — 조용히 사라지지 않게 밖으로 알린다.
export function countUnclassified(defects) {
  return (defects || []).filter((d) => !keyOf(d.유형)).length;
}

// 불량 목록 → { defectCable: 2, defectEtc: 1, ... } (0건인 유형은 넣지 않는다)
export function countByType(defects) {
  const out = {};
  defects.forEach((d) => {
    const k = keyOf(d.유형);
    if (k) out[k] = (out[k] || 0) + 1;
  });
  return out;
}

// 검수 칸에서 유형이 from 인 불량을 to 로 바꾸고 바꾼 건수를 돌려준다(insp 를 그대로 고친다).
// 쓰인 유형을 지울 때 그 불량들을 다른 유형으로 옮긴다 — to 가 비면 세기만 한다
// (2026-10-16 대표님 「기존에 등록되어있는 불량 유형을 삭제하는경우 다른 유형을 선택해야 삭제가 가능하게」)
export function retypeDefects(insp, from, to = null) {
  let n = 0;
  Object.keys(insp || {}).forEach((k) => {
    if (!/^차\d+$/.test(k)) return;
    Object.values(insp[k]?.공정비고 || {}).forEach((sec) => {
      (Array.isArray(sec?.항목) ? sec.항목 : []).forEach((it) => {
        if (!it || it.유형 !== from) return;
        n += 1;
        if (to) it.유형 = to;
      });
    });
  });
  return n;
}

// 「유형 미지정」을 주소로 넘길 때 쓰는 표 — 불량 모아보기 화면 (2026-10-29)
export const NO_TYPE = '__none';
