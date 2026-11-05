import { PANEL_BOXES, normalizeBoxKeys } from './boxes';
import { isDefect } from './defectRule';
// 판넬 생산현황 도메인 모델 — 기존 index.html의 검증된 로직을 이식.
// 화면/DB와 독립. 상태 파생·상수는 전부 여기 한곳에서 관리.

/* ── 부품/공정 상수 ── */
// 부품(BOX·판넬) 6종 — 명판(P/W BOX·S/D·H/T·ROBOT 등)과 동일 도메인
// BOX 이름은 domain/boxes.js 에서 BOM 과 함께 쓴다 (2026-09-03 대표님 「1대1 매칭」)
export const BUPMOK = PANEL_BOXES;

/**
 * 생산현황 표의 BOX 차례 (2026-09-05 대표님).
 *  · 「준비작업」·「LOCAL」은 실물 BOX 는 아니지만 BOM 에 줄이 있어 맨 앞에 한 칸씩 둔다
 *  · 이 두 곳은 「자재 사급」 한 칸만 — 나머지 체크(하네스·불량·출고사진)는 쓰지 않는다.
 *    MP 는 자재 사급 + 불량(2026-09-28 대표님 「Mp에 불량등록이 안됨」)
 */
export const MATERIAL_ONLY_BOXES = ['준비작업', 'LOCAL'];
// 생산현황 표 BOX 차례 — LOCAL 이 맨 앞, 준비작업은 다른 BOX 와 같은 단계로 이어진다
// (2026-10-30 대표님 「준비작업도 나머지 판넬과 동일한 순서로」 · 「로컬은 왼쪽으로」)
export const MATRIX_BOXES = ['LOCAL', '준비작업', ...PANEL_BOXES];
// 메티스만 LOCAL·MP·ROBOT 을 「현장」 한 머리글로 묶어 맨 앞에 — 셋 다 자재로만 보낸다.
// 디에이치는 묶지 않는다 (2026-10-30 대표님 「디에이치는 원복 하고 메티스는 3가지만 자재로 보낼거임」)
export const FIELD_BOXES = ['LOCAL', 'MP', 'ROBOT'];
export const fieldBoxesOf = (company) => (company === '메티스' ? FIELD_BOXES : []);
// 생산현황 「자재」 탭의 BOX — 메티스는 현장(LOCAL·MP·ROBOT)이 맨 앞. 디에이치는 LOCAL 칸을 두지 않는다
// (2026-10-30 대표님 「디에이치 로컬 삭제」 · 「현장 3개는 자재현황으로 넘기고싶음」)
export const materialBoxesOf = (company) => {
  const field = fieldBoxesOf(company);
  if (company === '디에이치') return MATRIX_BOXES.filter((b) => b !== 'LOCAL');
  return [...field, ...MATRIX_BOXES.filter((b) => !field.includes(b))];
};
// 생산현황 「현황」 표의 BOX — 메티스 현장 세 칸은 자재 탭으로 넘겼다
export const matrixBoxesOf = (company) => materialBoxesOf(company).filter((b) => !fieldBoxesOf(company).includes(b));
// 자재 입고 항목 — 2단 구조: 판금(단일) · 자재{사급·도급}
// 하네스{사급·제작}는 뺐다 — 표에서 칸이 없어졌고 BOX 상태도 하네스를 기다리지 않는다
// (2026-10-20 대표님 「메티스 디에이치 공통 생산현황에서 기구 하네스 항목 삭제」). 옛 기록은 남겨 둔다.
export const JAIP_GROUPS = [
  { key: '판금', label: '판금', leaves: [{ key: '판금', label: '판금' }] },
  {
    key: '자재',
    label: '자재',
    leaves: [
      { key: '자재_사급', label: '사급' },
      { key: '자재_도급', label: '도급' },
    ],
  },
];
// 자재입고 leaf 키 목록 (완료·일자·롤업 등 파생은 전부 이 목록 기반)
export const JAIP = JAIP_GROUPS.flatMap((g) => g.leaves.map((l) => l.key));
// BOX 마다 다 들어와야 하는 자재 — 준비작업은 사급만 있다(판금·도급 줄이 없다). 셋을 다 기다리면
// 검수를 끝내도 「검수중」에 머물렀다 (2026-10-30 대표님 「검수 끝났는데 검수중떠있음」 233호기)
export const matKeysOf = (box) => (box === '준비작업' ? ['자재_사급'] : JAIP);

// 일정 그룹의 "자재입고" 항목별 입고일 — 2단 구조: 판금(단일)·하네스{사급·도급·제작}·자재{사급·도급}
// 상단에 하네스/자재를 묶음 헤더로 표시. BOX별 체크(JAIP)와 별개. (2026-07-27 대표님)
export const IPGO_GROUPS = [
  { key: '판금', label: '판금', leaves: [{ key: '판금', label: '판금' }] },
  {
    key: '하네스',
    label: '하네스',
    leaves: [
      { key: '하네스_사급', label: '사급' },
      { key: '하네스_도급', label: '도급' },
      { key: '하네스_제작', label: '제작' },
    ],
  },
  {
    key: '자재',
    label: '자재',
    leaves: [
      { key: '자재_사급', label: '사급' },
      { key: '자재_도급', label: '도급' },
    ],
  },
];
// 입고일 leaf 키 목록 (본문 셀 렌더 순서 = 헤더 컬럼 순서)
export const IPGO_ITEMS = IPGO_GROUPS.flatMap((g) => g.leaves.map((l) => ({ key: l.key, label: l.label })));
// MP 판넬 하위 9종 — 표의 칸은 없앴고(2026-10-15 대표님 「판금 하네스 자재 불량 상태만 남겨줘」),
// 불량을 등록할 때 어느 항목의 것인지 고르는 목록으로만 쓴다
export const MP_SUBS = ['PLC', 'I/O', '드라이브', 'INV', 'CN', 'BORAD', 'EMS', 'SWITCH', 'V메타'];
// MP 불량 「항목」 선택지 — MAIN 을 맨 앞에 더한다 (2026-10-15 대표님)
export const MP_DEFECT_ITEMS = ['MAIN', ...MP_SUBS];
// P/W BOX 는 3층 구조라 층마다 검수한다 (2026-10-20 대표님 「1층 2층 3층으로 검수 단계를 나눠야」).
// 불량의 하위 칸(MP 의 MAIN·PLC… 와 같은 자리)에 층을 적는다. 층이 없는 옛 기록은 「층 미지정」
export const PW_FLOORS = ['1층', '2층', '3층'];
// H/T BOX 하도 칸으로 나눠 검수한다 — P/W 층과 같은 방식 (2026-10-30 대표님 「ht하부 전체 smps 드라고 단자대 순서로 분리해서 검수체크」)
export const HT_LOW_PARTS = ['전체', 'SMPS', '드라고', '단자대'];
// S/D BOX 도 H/T 하처럼 「불량」 + CP 칸으로 나눠 검수한다 (2026-11-03 대표님 「S/d box 히터하 박스처럼 cp 불량검수 하나 추가」)
export const SD_PARTS = ['전체', 'CP'];
// 칸으로 나눠 검수하는 BOX — 칸마다 「불량 없음」, 칸이 다 끝나야 BOX 검수완료
const SECTION_BOXES = { 'P/W BOX': PW_FLOORS, 'H/T BOX 하': HT_LOW_PARTS, 'S/D BOX': SD_PARTS };
// 화면 이름 — H/T 하의 「전체」 칸은 「불량」으로 보인다. 저장 값은 「전체」 그대로라 지난 기록이 그대로 맞는다
// (2026-10-30 대표님 「히터하부 전체를 불량으로 명칭 변경」)
const SUB_LABEL = { 'H/T BOX 하': { 전체: '불량' }, 'S/D BOX': { 전체: '불량' } };
export const subLabel = (box, k) => SUB_LABEL[box]?.[k] || k;
/** 「○○ 불량 없음」 — 칸 이름이 「불량」이면 그냥 「불량 없음」 */
export const subNoneLabel = (box, k) => (subLabel(box, k) === '불량' ? '불량 없음' : `${subLabel(box, k)} 불량 없음`);
/** 이 BOX 를 칸으로 나눠 검수하나 — 칸 목록, 아니면 null */
export const sectionsOf = (box) => SECTION_BOXES[box] || null;
const BOX_SUBS = { MP: MP_DEFECT_ITEMS, ...SECTION_BOXES };
/** 이 BOX 의 하위 칸 목록(MP 항목·P/W 층) — 없으면 null */
export const subsOf = (box) => BOX_SUBS[box] || null;
// 진행률에서 MP가 차지하는 고정 비중(12.5%). 하위 9종으로 다시 분할, 나머지 부품은 87.5% 균등.
// 턴온 뒤 마무리 일정 — 표·상세 모달이 같은 정의를 쓴다.
// 현장 흐름 순서 그대로: I/O CHECK → 조정 → 입고검수 → 고객검수 → 출하검수 → 포장 → 출하
//
// key 와 label 을 나눈 이유: Firestore 는 필드 이름에 「/」를 쓸 수 없다
// (Invalid field path. Paths must not contain ~, *, /, [, or ]).
// 화면에는 현장에서 부르는 대로 「I/O CHECK」 라 적고, 저장은 ioCheck 로 한다.
export const AFTER_TURNON = [
  { key: 'ioCheck', label: 'I/O CHECK' },
  { key: '조정', label: '조정' },
  { key: '입고검수', label: '입고검수' },
  { key: '고객검수', label: '고객검수' },
  { key: '출하검수', label: '출하검수' },
  { key: '포장', label: '포장' },
  { key: '출하', label: '전체 출고' }, // 저장은 출하 그대로 (2026-10-30 대표님 「출하 명칭을 전체 출고로 통일」)
];
export const AFTER_TURNON_KEYS = AFTER_TURNON.map((f) => f.key);

export const MP_WEIGHT = 0.125;

/* ── 자재 출고 (2026-10-20 대표님) ──
 * 창고에서 그 BOX 자재를 작업자에게 내준 날. 자재 현황 BOX 화면의 [자재 출고] 또는 생산현황 표의 칸으로 찍는다.
 * p.자재출고 = { 'L/D BOX': { at: '2026-10-20', by: '하수연', short: 3 } } — short = 그때(와 그 뒤 자재 체크 때) 모자란 종류 수.
 * BOX 상태(JAIP) 계산에는 넣지 않는다 — 넣으면 이미 「완료」인 BOX 가 되돌아간다.
 * 모두 체크해야 출고하게 막지 않는다 — 모자란 채로 먼저 내보내는 일이 현장에 흔하다(검토 3종 2026-10-20). */
export const matOut = (p, box) => (p?.자재출고 || {})[box] || null;

/* ── 판금 출고 — 두 묶음 (2026-10-30 대표님 「박스 판금과 로봇엠피로컬 판금으로 2묶음」 ·
 * 「박스눌렀을때 출고랑 판금 눌렀을때 출고 묶음」) ──
 * BOX 의 [자재 출고]는 도급·사급만, 판금은 묶음째 따로 내보낸다.
 * p.판금출고 = { 로컬: { at, by, short }, 박스: { at, by, short } } — short = 그 묶음의 모자란 판금 줄 수 */
export const SHEET_GROUPS = ['로컬', '박스'];
export const SHEET_GROUP_HINT = { 로컬: 'LOCAL·MP 판금', 박스: '준비작업·P/W·H/T·L/D·S/D 판금' };
// ROBOT 판금은 묶음에 넣지 않고 ROBOT 「자재 출고」 때 함께 나간다
// (2026-11-02 대표님 「로봇 자재 출고 처리시 판금 포함」 → 「함께 나감 — 규칙도 바꿈」)
export const SHEET_WITH_BOX = ['ROBOT'];
/** 판금 줄의 묶음 — '로컬' | '박스', BOX 자재 출고와 함께 나가는 BOX(ROBOT)는 null.
 *  메티스 정방향 ROBOT 은 자재 출고가 없으므로(noMatOut) 그 판금은 로컬 묶음으로 센다
 *  (2026-11-02 대표님 「정방향 판금 수량이 사라진게 있네 판금 안에 수량은 원복」) */
export const sheetGroupOf = (box, p = null) =>
  SHEET_WITH_BOX.includes(box) && !(p && noMatOut(p, box)) ? null : FIELD_BOXES.includes(box) ? '로컬' : '박스';
export const sheetOut = (p, g) => (p?.판금출고 || {})[g] || null;
// 메티스 정방향 LOCAL 은 도급·사급 줄이 없어 판금뿐 — 판금은 판금 묶음 출고로 따로 나가니,
// LOCAL 은 자기 「자재 출고」 단추로만 찍고 단계는 대기 → 자재출고 둘뿐이다
// (2026-11-05 대표님 「판금이 따로있으니 정방향 로컬 출고버튼 만들고 대기 다음 바로 출고로」 — 11-02 a안 되돌림)
export const sheetOnlyLocal = (p, box) => box === 'LOCAL' && p?.회사 === '메티스' && autoDir(p?.프로젝트) === '정';
/** BOX 자재출고 기록 */
export const boxOutOf = (p, box) => matOut(p, box);

// 메티스는 ROBOT·MP 에 불량·상태·출고사진·MP 하위 칸을 두지 않고, 진행률·종합상태에서도 뺀다
// (2026-10-20 대표님 「메티스 한정 불량 상태 출고사진 mp 하위항목 삭제」). 기록은 지우지 않는다.
export const LITE_BOXES = ['ROBOT', 'MP'];
export const isLiteBox = (company, box) => company === '메티스' && LITE_BOXES.includes(box);
// 메티스 짝수 호기(정)는 ROBOT·MP·LOCAL·준비작업 자재 출고가 없다
// (2026-10-20 대표님 「메티스 짝수는 로봇 mp 자재 출고도 표시 안함」 · 「메티스 짝수 로컬 준비작업도 자재출고 관리 x」)
// 준비작업은 뺀다 — 정방향도 준비작업 LAN 을 받아 자재 출고한다 (2026-10-30 대표님 「정방향도 준비작업 랜이 목록에 있으니 자재출고 버튼 활성화」)
// LOCAL 도 뺀다 — 정방향도 LOCAL 판금을 받는다 (2026-10-30 대표님 「정방향도 판금때문에 로컬 살려야겠네」)
const NO_OUT_EVEN = LITE_BOXES;
export const noMatOut = (p, box) => p?.회사 === '메티스' && NO_OUT_EVEN.includes(box) && autoDir(p?.프로젝트) === '정';
// 메티스 짝수(정)는 ROBOT·MP·LOCAL 자재 체크도 하지 않는다 — 자재 현황 탭·표에서 뺀다.
// 준비작업은 남긴다 — 정방향 LAN 줄을 체크한다 (2026-10-30 대표님 「메티스정방향 로봇 엠피 로컬은 빼도되겠다」)
const NO_CHECK_EVEN = LITE_BOXES; // LOCAL 은 다시 센다 (2026-10-30 「정방향도 판금때문에 로컬 살려야겠네」)
export const noMatCheck = (p, box) =>
  p?.회사 === '메티스' && NO_CHECK_EVEN.includes(box) && autoDir(p?.프로젝트) === '정';

/* ── 부품 작업 상태 4단계 ── */
export const TASK_STATES = ['대기', '진행중', '완료', '문제'];
// UI 입력용 3종 (2026-07-20 대표님: 대기·완료·불량) — 저장값 '문제'의 표시명은 '불량'
export const UI_TASK_STATES = ['대기', '완료', '문제'];
export const TASK_LABEL = { 대기: '대기', 진행중: '진행중', 완료: '완료', 문제: '불량' };
export const TASK_CFG = {
  대기: { dot: '#8b95a1', bg: 'var(--status-wait-bg)', fg: 'var(--status-wait-fg)' },
  진행중: { dot: '#2272eb', bg: 'var(--status-progress-bg)', fg: 'var(--status-progress-fg)' },
  완료: { dot: '#15803d', bg: 'var(--status-done-bg)', fg: 'var(--status-done-fg)' },
  문제: { dot: '#d6303f', bg: 'var(--status-cancel-bg)', fg: 'var(--status-cancel-fg)' },
  불량: { dot: '#d6303f', bg: 'var(--status-cancel-bg)', fg: 'var(--status-cancel-fg)' }, // 구 데이터 방어(불량=문제)
};

/* ── 종합(overall) 상태 ── */
export const OVERALL_CFG = {
  대기중: { fg: '#6b7684', bg: '#f2f4f6' },
  제작중: { fg: '#c05621', bg: '#fff7ed' },
  보류: { fg: '#c53030', bg: '#fdebec' },
  검수대기: { fg: '#7c3aed', bg: '#f3ecff' },
  검수완료: { fg: '#0987a0', bg: '#e6fffa' },
  출고완료: { fg: '#15803d', bg: '#e7f4ec' },
  출고숨김: { fg: '#8b95a1', bg: '#f2f4f6' },
};
export const OVERALL_ORDER = Object.keys(OVERALL_CFG);

/* ── 발주사 (2026-07 대표님 확정: 메티스·디에이치 2개사 체제) ── */
export const COMPANIES = ['메티스', '디에이치'];
// 기구제작 업체 — 회사별 선택지 (2026-07-21 대표님: 메티스=TSW·엘트, 디에이치=건일·두원)
export const GIGU_MAKERS = { 메티스: ['TSW', '엘트'], 디에이치: ['건일', '두원'] };

/* ── 그룹 색상 (legacy 이식) ── */
export const PROJ_COLORS = ['#667eea', '#48bb78', '#ed8936', '#ed64a6', '#4299e1', '#38b2ac'];
export const NAPGI_COLORS = ['#667eea', '#4299e1', '#48bb78', '#ed8936', '#e53e3e', '#9f7aea', '#0bc5ea', '#dd6b20'];

// 전체 목록 기준으로 납기/그룹에 색 배정
export function napgiColorOf(allNapgi, n) {
  const i = allNapgi.indexOf(n);
  return NAPGI_COLORS[i < 0 ? 0 : i % NAPGI_COLORS.length];
}
export function projColorOf(allGroups, g) {
  const i = allGroups.indexOf(g);
  return PROJ_COLORS[i < 0 ? 0 : i % PROJ_COLORS.length];
}

// 1차/2차 검수에서 미해결 불량이 있는 부품 목록 (legacy 이식)
export function unresolvedDefectParts(p, round) {
  const sec = p.검수?.[`차${round}`]?.공정비고;
  if (!sec) return [];
  return BUPMOK.filter((b) => (sec[b]?.항목 || []).some((it) => isDefect(it) && !it.완료));
}

/* ── 출고사진 (2026-08-22 대표님) ──
   박스를 내보내기 전 다섯 면을 찍어 남긴다. 나중에 현장에서 파손 시비가 생기면
   나갈 때 상태를 확인할 근거가 된다. */
export const SHIP_PHOTO_SIDES = ['전면', '후면', '좌측', '우측', '상부'];

// p.출고사진 = { 'P/W BOX': { 전면: url, ... } }
export function boxShipPhotos(p, box) {
  return (p.출고사진 || {})[box] || {};
}
// 성적서 — 박스마다 한 장, 고정 칸. 없으면 출고완료를 못 누른다.
// 나머지 사진은 「+ 추가」로 마음대로 (2026-10-27 대표님 「성적서 하나만 고정, 미등록시 출고처리 불가, 나머지는 +추가」).
// 예전 다섯 면(전면…상부) 사진은 지우지 않고 추가 사진으로 함께 보인다.
export const SHIP_CERT = '성적서';
// 성적서는 여러 장(페이지) — 첫 장은 「성적서」, 이어 붙인 장은 「성적서#…」 (2026-10-28 대표님 「성적서 여러장」)
export const isCertKey = (k) => k === SHIP_CERT || String(k).startsWith(`${SHIP_CERT}#`);
export function shipCertKeys(p, box) {
  const v = boxShipPhotos(p, box);
  return Object.keys(v)
    .filter((k) => isCertKey(k) && !k.endsWith('_정보') && v[k])
    .sort((a, b) => (a === SHIP_CERT ? -1 : b === SHIP_CERT ? 1 : a.localeCompare(b, undefined, { numeric: true })));
}
export const hasShipCert = (p, box) => shipCertKeys(p, box).length > 0;
// 성적서·추가 사진을 뺀 사진 칸 이름들 — 예전 다섯 면이 먼저, 그다음 추가한 순서
export function shipExtraKeys(p, box) {
  const v = boxShipPhotos(p, box);
  const keys = Object.keys(v).filter((k) => !k.endsWith('_정보') && !isCertKey(k) && v[k]);
  const side = (k) => SHIP_PHOTO_SIDES.indexOf(k);
  return keys.sort((a, b) => {
    const sa = side(a);
    const sb = side(b);
    if (sa >= 0 || sb >= 0) return (sa < 0 ? 99 : sa) - (sb < 0 ? 99 : sb);
    return a.localeCompare(b);
  });
}
// 그 박스에 올린 사진 수 (성적서 빼고)
export function shipPhotoCount(p, box) {
  return shipExtraKeys(p, box).length;
}
// 출고사진을 받는 BOX — MP 와 메티스 ROBOT 은 칸이 없다
export const shipBoxesOf = (p) => PANEL_BOXES.filter((b) => b !== 'MP' && !isLiteBox(p?.회사, b));
// 디에이치는 성적서를 출고 전에 올리지 않는다 — 등록 칸·출고 막기·「성적완료」 단계가 없다
// (2026-11-02 대표님 「디에이치는 성적서 출고전 등록 과정 삭제」)
export const needsShipCert = (company) => company !== '디에이치';
// 성적서가 빠진 BOX — 출고완료를 막을 때 이름을 알려 준다
export const missingShipCert = (p) => (needsShipCert(p?.회사) ? shipBoxesOf(p).filter((b) => !hasShipCert(p, b)) : []);

/* ── BOX별 하위(자재입고·불량) → 상태 자동 산출 (2026-07-20) ── */
// 박스입고: p.박스입고 = { 'P/W BOX': {판금,하네스,사급,도급 boolean}, ... }
export function boxMat(p, box) {
  return (p.박스입고 || {})[box] || {};
}
// 판넬 전체 자재입고 요약(모바일 카드용): 각 자재가 실물 BOX(MP 제외) 전부에 입고됐으면 완료
export function jaipRollup(p) {
  const boxes = BUPMOK.filter((b) => b !== 'MP');
  return Object.fromEntries(JAIP.map((k) => [k, boxes.length > 0 && boxes.every((b) => boxMat(p, b)[k])]));
}
// 해당 박스에 미해결 불량이 있나 (검수 1·2차 공정비고 항목 중 내용 있고 미완료)
export function boxHasDefect(insp, box) {
  // 사진만 등록(내용 빈값)한 불량도 인정 — 내용 또는 사진이 있고 미완료면 불량
  return [1, 2].some((r) => (insp?.[`차${r}`]?.공정비고?.[box]?.항목 || []).some((it) => isDefect(it) && !it.완료));
}
// MP 하위 항목(PLC·I/O…)마다 안 끝난 불량이 있나 — { PLC: '2026-09-28'(가장 이른 등록일), … }
// 불량이 있는 동안 표의 그 하위 칸은 자동으로 「문제」, 조치·확인이 끝나면 저장된 상태로 돌아간다
// (2026-09-28 대표님 「Mp는 하위항목 개별로 불량,상태 넣을수있나?」 → A안)
export function mpSubDefects(insp) {
  const out = {};
  [1, 2].forEach((r) => {
    (insp?.[`차${r}`]?.공정비고?.MP?.항목 || []).forEach((it) => {
      if (!it?.하위 || it.완료 || !isDefect(it)) return;
      const d = it.일자 || '';
      if (!(it.하위 in out) || (d && (!out[it.하위] || d < out[it.하위]))) out[it.하위] = d;
    });
  });
  return out;
}

// MP 항목마다 불량이 있었고 모두 끝났나 — 표의 그 항목 칸에 초록 체크 (2026-10-16 대표님 「항목마다 눌러서 불량등록」)
export function mpSubResolved(insp) {
  const seen = {};
  [1, 2].forEach((r) => {
    (insp?.[`차${r}`]?.공정비고?.MP?.항목 || []).forEach((it) => {
      if (!it?.하위 || !isDefect(it)) return;
      seen[it.하위] = (seen[it.하위] ?? true) && !!it.완료;
    });
  });
  return new Set(Object.keys(seen).filter((k) => seen[k]));
}

/** 화면·대장에 적는 BOX 이름 — MP 하위 항목이 있으면 「MP · PLC」 */
export const boxLabel = (box, item) => (box === 'MP' && item?.하위 ? `MP · ${item.하위}` : box);

// BOX별 자재입고 체크 일자: p.박스입고일자 = { box: { 판금:'YYYY-MM-DD', ... } }
export function boxMatDate(p, box) {
  return (p.박스입고일자 || {})[box] || {};
}
// BOX 완료 일자 = 4종 자재입고일 중 가장 늦은 날 (완료는 4종 전부 입고 시점)
export function boxDoneDate(p, box) {
  const d = boxMatDate(p, box);
  const arr = JAIP.map((k) => d[k]).filter(Boolean);
  return arr.length ? [...arr].sort().slice(-1)[0] : '';
}
// BOX 불량 최초 등록 일자 (미해결 항목 중 가장 이른 일자)
export function boxDefectDate(insp, box) {
  let earliest = '';
  [1, 2].forEach((r) => {
    (insp?.[`차${r}`]?.공정비고?.[box]?.항목 || []).forEach((it) => {
      if (isDefect(it) && !it.완료 && it.일자 && (!earliest || it.일자 < earliest)) earliest = it.일자;
    });
  });
  return earliest;
}
// 해당 박스의 불량이 모두 처리완료됐나 (과거 불량 있었고, 미해결 없음)
export function boxDefectResolved(insp, box) {
  const items = [1, 2].flatMap((r) => insp?.[`차${r}`]?.공정비고?.[box]?.항목 || []);
  const has = isDefect;
  const resolved = items.some((it) => has(it) && it.완료);
  const unresolved = items.some((it) => has(it) && !it.완료);
  return resolved && !unresolved;
}

// 불량 점검을 마쳤다고 표시했나 — 「불량 없음」 체크 (검수 1·2차 중 한 곳이라도)
export function boxNoDefectChecked(insp, box) {
  return [1, 2].some((r) => !!insp?.[`차${r}`]?.공정비고?.[box]?.불량없음);
}

// 불량 확인이 끝났나 —
//   ① 「불량 없음」을 체크했거나 ② 불량이 있었지만 모두 처리됐거나.
// 자재만 들어오고 아직 아무도 들여다보지 않은 박스는 여기에 들지 않는다.
export function boxDefectChecked(insp, box) {
  // P/W BOX 를 층으로 검수하기 시작했으면 세 층이 모두 끝나야 한다 (2026-10-20 대표님 「세 층 모두」).
  // 층 기록이 하나도 없는 옛 BOX 는 예전 기준 그대로 — 이미 검수완료였던 BOX 가 되돌아가지 않게
  if (usesFloors(insp, box)) return sectionsOf(box).every((f) => floorChecked(insp, box, f));
  return boxNoDefectChecked(insp, box) || boxDefectResolved(insp, box);
}

const secsOf = (insp, box) => [1, 2].map((r) => insp?.[`차${r}`]?.공정비고?.[box]).filter(Boolean);
/** 그 층에 「불량 없음」을 체크했나 */
export function floorNoDefect(insp, box, floor) {
  return secsOf(insp, box).some((s) => !!s.층불량없음?.[floor]);
}
/** 층으로 검수하고 있나 — 층을 적은 불량이나 층 「불량 없음」이 하나라도 있으면 */
export function usesFloors(insp, box) {
  const parts = sectionsOf(box);
  if (!parts) return false;
  return secsOf(insp, box).some(
    (s) => Object.values(s.층불량없음 || {}).some(Boolean) || (s.항목 || []).some((it) => parts.includes(it?.하위)),
  );
}
/** 그 층 검수가 끝났나 — 그 층 불량이 모두 처리됐거나, 불량이 없고 「불량 없음」을 체크했거나 */
export function floorChecked(insp, box, floor) {
  const items = secsOf(insp, box)
    .flatMap((s) => s.항목 || [])
    .filter((it) => isDefect(it) && it.하위 === floor);
  if (items.length) return items.every((it) => it.완료);
  return floorNoDefect(insp, box, floor);
}

// 박스 종합상태 (2026-08-22 대표님: 불량 확인까지 되어야 완료)
//   미해결 불량            → 문제
//   자재 4종 + 불량 확인   → 완료
//   자재 4종 · 불량 미확인 → 진행중  (예전에는 여기서 바로 완료가 됐다)
//   그 외                  → 대기
export function deriveBoxStatus(p, box, inspOverride, matOverride) {
  const insp = inspOverride || p.검수;
  if (boxHasDefect(insp, box)) return '문제';
  const mat = matOverride || boxMat(p, box);
  if (!matKeysOf(box).every((k) => mat[k])) return '대기';
  return boxDefectChecked(insp, box) ? '완료' : '진행중';
}

/* ── 생산현황 BOX 단계 (2026-10-20 생산 메뉴 분리 · 명세 4-2) ──
 * 표의 BOX 칸 한 칸에 단계 한 마디만 보인다. 뒤 단계가 앞 단계를 덮고, 안 끝난 불량이 있으면 「불량 N」이 먼저다.
 *   대기 → 자재중 → 자재완료 → 자재출고 → 검수 → 검수완료 → 출하   /  불량 N
 * (2026-10-20 대표님: 「출고」는 「자재출고」로, 판넬을 내보내면 마지막에 「출하」)
 * 「검수완료」(그냥 「완료」라 하면 자재완료와 헷갈렸다 — 2026-10-20 대표님)는 지금 BOX 상태 완료와 같은 기준(자재 + 불량 없음 또는 불량 모두 확인) — 출고를 안 눌러도 된다.
 * 메티스 ROBOT·MP 는 불량·검수가 없다 — 출고가 있는 호기는 출고 = 완료, 출고가 없는 짝수 호기는 자재완료 = 완료. */
export const STAGE_TONE = {
  대기: 'wait',
  자재중: 'mat',
  자재완료: 'mat',
  자재출고: 'mat',
  검수: 'insp',
  불량: 'bad',
  검수완료: 'done',
  // 검수가 끝나고 그 BOX 성적서까지 올렸다 — 출하 바로 앞 (2026-10-29 대표님 「검수완료 출하 사이에 성적서 완료」).
  // 표 칸(66px)에 다섯 글자가 안 들어가 「성적완료」로 쓴다
  성적완료: 'cert',
  // BOX 하나만 먼저 내보냈다 — 호기 전체가 나가면 「전체 출고」(출하) (2026-10-30 대표님 「판넬 출고 처리 개별로」)
  출고: 'ship',
  출하: 'ship',
};
// 단계 이름 — 저장·계산 열쇠는 「출하」 그대로, 화면에는 BOX 출고와 같은 「출고」
// (2026-10-30 대표님 「출하 명칭을 전체 출고로」 → 「출고랑 전체 출고 차이가 없으니 전체출고 삭제」)
// 「검수」는 「검수중」으로 보인다 (2026-10-30 대표님 「검수를 검수중으로」)
const STAGE_NAME = { 출하: '출고', 검수: '검수중' };
/** 단계 색 — 현장 칸(LOCAL · 메티스 ROBOT·MP)은 자재출고가 마지막이라 초록(완료)
 *  (2026-10-30 대표님 「현장은 자재 출고 초록버튼」) */
export const stageTone = (company, box, stage) =>
  stage.key === '자재출고' && (box === 'LOCAL' || isLiteBox(company, box)) ? 'done' : STAGE_TONE[stage.key];
export const stageLabel = (stage) => (stage.key === '불량' ? `불량 ${stage.n}` : STAGE_NAME[stage.key] || stage.key);
function boxItems(insp, box) {
  return [1, 2].flatMap((r) => insp?.[`차${r}`]?.공정비고?.[box]?.항목 || []).filter(isDefect);
}
// matItems — 그 BOX 의 구성품 체크(panelMaterials items). 판금·사급·도급이 하나도 «다 차지» 않았어도
// 구성품을 한 개라도 체크했으면 자재중이다 — 없으면 대기로 보였다 (2026-10-20 대표님 254호기 S/D BOX)
export function boxStage(p, box, matItems = null) {
  const mat = boxMat(p, box);
  const keys = matKeysOf(box);
  const has = keys.filter((k) => mat[k]).length;
  const matsDone = has === keys.length;
  const out = boxOutOf(p, box);
  const started = has > 0 || Object.values(matItems || {}).some((it) => Number(it?.qty) > 0);
  const matStage = matsDone ? '자재완료' : started ? '자재중' : '대기';
  // 판넬을 내보냈으면(출고완료 · 2차 검수 끝) 출하 — 안 끝난 불량은 그래도 빨강으로 남긴다
  const shipped = !!(p?.출고완료 || p?.insp2done);
  // LOCAL · 메티스 ROBOT·MP 는 자재까지만 — 대기 → 자재중 → 자재완료 → 자재출고
  // (2026-10-30 대표님 「메티스는 3가지만 자재로 보낼거임」)
  if (box === 'LOCAL' || isLiteBox(p?.회사, box))
    return out ? { key: '자재출고', short: out.short || 0 } : { key: sheetOnlyLocal(p, box) ? '대기' : matStage };
  const items = boxItems(p?.검수, box);
  const open = items.filter((it) => !it.완료).length;
  if (open > 0) return { key: '불량', n: open };
  if (shipped) return { key: '출하' };
  if (boxOut(p, box)) return { key: '출고' };
  // 준비작업은 성적서가 없다 — 검수완료 다음 바로 전체 출고 (2026-10-30 대표님 「성적완료만 빼고」)
  // 검수완료는 불량 확인만으로 — 자재가 덜 찼어도 막지 않는다. 자재는 칸의 빨간 숫자(모자란 줄 수)로만 보인다
  // (2026-10-30 대표님 「불량 없는데 검수중 뜨는거 자재 건 어느 단계든 그냥 수량으로만 띄우자」 · 252호기 B안)
  if (boxDefectChecked(p?.검수, box))
    return { key: box !== '준비작업' && needsShipCert(p?.회사) && hasShipCert(p, box) ? '성적완료' : '검수완료' };
  // 검수가 시작됐나 — 불량을 하나라도 올렸거나 「불량 없음」·검수자 기록이 있으면. 자재출고를 안 눌렀어도
  // 검수를 했으면 검수다 — 불량을 다 올리고 확인까지 했는데 「대기」로 보여 기록이 없는 줄 알았다
  // (2026-10-20 대표님 디에이치 080·081호기)
  const inspected =
    items.length > 0 || boxNoDefectChecked(p?.검수, box) || usesFloors(p?.검수, box) || !!(p?.부품검수자 || {})[box];
  if (inspected) return { key: '검수' };
  if (out) return { key: '자재출고', short: out.short || 0 };
  // 현황 칸은 자재중·자재완료를 쓰지 않는다 — 자재는 빨간 숫자(모자란 줄 수)와 「자재」 탭으로 본다
  // (2026-10-30 대표님 「자재 건 어느 단계든 그냥 수량으로만」 · 「체크한게 없는데 자재중으로 뜸」)
  return { key: '대기' };
}

/** 단계별 일자 — BOX 요약 창 (2026-10-30 대표님 「안에 단계별 일자 다 보이게」).
 *  { key, date } 차례대로. 기록이 없으면 date 는 '' — 그 BOX 에 없는 단계는 아예 뺀다 */
export function boxStageDates(p, box) {
  const day = (v) => String(v || '').slice(0, 10);
  const maxOf = (xs) => xs.map(day).filter(Boolean).sort().pop() || '';
  const minOf = (xs) => xs.map(day).filter(Boolean).sort()[0] || '';
  const mat = boxMat(p, box);
  const md = boxMatDate(p, box);
  const keys = matKeysOf(box);
  const matDone = keys.every((k) => mat[k]) ? maxOf(keys.map((k) => md[k])) : '';
  const out = boxOutOf(p, box);
  const rows = [
    ...(sheetOnlyLocal(p, box) ? [] : [{ key: '자재완료', date: matDone }]),
    { key: '자재출고', date: day(out?.at) },
  ];
  if (box === 'LOCAL' || isLiteBox(p?.회사, box)) return rows;
  const secs = [1, 2].map((r) => p?.검수?.[`차${r}`]?.공정비고?.[box]).filter(Boolean);
  const items = boxItems(p?.검수, box);
  const checks = secs.flatMap((s) => [
    s.불량없음 ? s.확인일자 : '',
    ...Object.values(s.층불량없음 || {}).map((x) => x?.확인일자),
  ]);
  const st = boxStage(p, box).key;
  const doneKeys = ['검수완료', '성적완료', '출하'];
  rows.push({ key: '검수', date: minOf([...items.map((it) => it.일자), ...checks]) });
  rows.push({
    key: '검수완료',
    // 불량을 고쳐 끝난 BOX 는 확인일(없으면 조치일) — 저장 이름은 확인일·조치일이다. 예전엔 없는 이름(조치일시·완료일)을
    // 읽어 「불량 없음」으로 끝난 BOX 만 날짜가 찍혔다 (2026-11-02 대표님 「일자 안찍히는건 뭐야」)
    date: doneKeys.includes(st)
      ? maxOf([...checks, ...items.map((it) => it.확인일 || it.조치일 || it.조치일시 || it.완료일 || '')])
      : '',
  });
  if (box !== '준비작업' && !isLiteBox(p?.회사, box)) {
    const v = boxShipPhotos(p, box);
    rows.push({ key: '성적완료', date: minOf(shipCertKeys(p, box).map((k) => v[`${k}_정보`]?.at)) });
  }
  // BOX 를 따로 내보냈으면 그날, 아니면 호기가 나간 날 — 「출고」 한 줄 (2026-10-30 「전체출고 삭제」)
  rows.push({ key: '출고', date: day(boxOut(p, box)?.at || p?.출고완료일 || p?.출하) });
  return rows;
}

/** 지금 단계가 된 날 — 생산현황 BOX 칸 태그 옆 (2026-10-30 대표님 「각 상태 버튼 옆에 현 버튼 찍힌 날짜」) */
export function stageDateOf(p, box) {
  const key = boxStage(p, box).key;
  const k = key === '출하' ? '출고' : key;
  return boxStageDates(p, box).find((r) => r.key === k)?.date || '';
}

/* ── 자재 단계 — 생산현황 「자재」 탭 (2026-10-30 대표님 「자재중, 자재완료, 자재출고」 · 「출하 삭제」) ──
 * { key, date } — 자재 출고했으면 그날, 자재가 다 찼으면 마지막 입고일. 판넬이 나가도 자재 단계 그대로. */
export function boxMatStage(p, box, matItems = null) {
  const out = boxOutOf(p, box);
  if (out) return { key: '자재출고', date: out.at || '', short: out.short || 0 };
  if (sheetOnlyLocal(p, box)) return { key: '대기', date: '' };
  const mat = boxMat(p, box);
  const md = boxMatDate(p, box);
  const keys = matKeysOf(box);
  if (keys.every((k) => mat[k]))
    return {
      key: '자재완료',
      date:
        keys
          .map((k) => md[k])
          .filter(Boolean)
          .sort()
          .pop() || '',
    };
  const started = keys.some((k) => mat[k]) || Object.values(matItems || {}).some((it) => Number(it?.qty) > 0);
  return { key: started ? '자재중' : '대기' };
}

/* ── BOX 출고 (2026-10-30 대표님 「여기서 판넬 출고 처리 개별로 할수있게」) ──
 * p.박스출고 = { 'P/W BOX': { at: '2026-10-30', by: '하수연' } }. 모든 BOX 가 나가면 호기 출고완료를 묻는다. */
export const boxOut = (p, box) => (p?.박스출고 || {})[box] || null;
/** 출고하는 BOX — 성적서 BOX 와 준비작업(메티스 짝수는 준비작업 없음) */
export const shipTargetsOf = (p) => [...(noMatOut(p, '준비작업') ? [] : ['준비작업']), ...shipBoxesOf(p)];
/** 이 BOX 를 지금 출고할 수 있나 — 못 하면 이유 */
export function boxShipBlock(p, box) {
  const st = boxStage(p, box).key;
  if (st === '불량') return '안 끝난 불량이 있습니다';
  if (!['검수완료', '성적완료'].includes(st)) return '검수완료 뒤에 출고할 수 있습니다';
  if (box !== '준비작업' && needsShipCert(p?.회사) && !hasShipCert(p, box)) return '성적서를 먼저 등록해 주세요';
  return '';
}

/* ── 로직 ── */
// 프로젝트 그룹(납기 묶음) — 뒤 _N / -N 제거
export const getProjGroup = (p) => String(p || '').replace(/[_-]\d+$/, '');

// MP 하위 상태들 → MP 종합 상태 파생
export function deriveMpState(mp = {}) {
  const v = MP_SUBS.map((k) => normState(mp[k]));
  if (v.some((s) => s === '문제')) return '문제';
  if (v.some((s) => s === '진행중')) return '진행중';
  if (v.every((s) => s === '완료')) return '완료';
  return '대기';
}

// 진행률 + 종합상태 산출 (기존 recompute 이식)
// 저장값 정규화 — 표시라벨 '불량'이 잘못 저장된 경우 '문제'로
export const normState = (s) => (s === '불량' ? '문제' : s || '대기');

// 부품별 완성 분율(0~1): 완료=1. MP 도 다른 BOX 와 같다 — 하위 9칸을 표에서 뺐다 (2026-10-15 대표님)
export function boxFraction(p, box) {
  return normState((p.부품상태 || {})[box]) === '완료' ? 1 : 0;
}

export function recompute(raw) {
  const p0 = normalizeBoxKeys(raw); // 옛 BOX 키(H/T상 …)를 새 이름으로 읽는다
  // 저장된 BOX 상태가 「대기」면 지금 규칙으로 다시 센다 — 하네스를 뺀 뒤(2026-10-20) 하네스만 비어
  // 「대기」로 남은 BOX 가 진행률에 안 잡혔다. 올리기만 하고 내리지는 않는다(예전에 손으로 정한 값 보존)
  const 부품상태 = { ...(p0.부품상태 || {}) };
  for (const b of BUPMOK) if (normState(부품상태[b]) === '대기') 부품상태[b] = deriveBoxStatus(p0, b);
  const p = { ...p0, 부품상태 };
  const mpS = deriveMpState(p.mp하위상태 || {});
  // 메티스는 ROBOT·MP 를 세지 않는다 — 상태 칸이 없어 영영 「완료」가 못 돼 진행률이 100% 에 못 닿았다
  const boxes = p.회사 === '메티스' ? BUPMOK.filter((b) => !LITE_BOXES.includes(b)) : BUPMOK;
  const all = boxes.map((b) => normState((p.부품상태 || {})[b]));
  const done = all.filter((s) => s === '완료').length;
  const hasIssue = all.some((s) => s === '문제');
  const mpW = boxes.includes('MP') ? MP_WEIGHT : 0;
  const hasProgress = all.some((s) => s === '진행중' || s === '완료') || (mpW > 0 && boxFraction(p, 'MP') > 0);
  // 진행률: MP는 전체의 12.5% 고정(하위 9종으로 분할), 나머지 부품이 87.5%를 균등 분할
  const others = boxes.filter((b) => b !== 'MP');
  const otherW = others.length ? (1 - mpW) / others.length : 0;
  const frac = others.reduce((a, b) => a + boxFraction(p, b) * otherW, 0) + boxFraction(p, 'MP') * mpW;
  const progress = Math.round(frac * 100);
  let os;
  if (p.insp2done) os = '출고숨김';
  else if (p.출고완료) os = '출고완료';
  else if (p.검수완료) os = '검수완료';
  else if (hasIssue) os = '보류';
  // BOX 가 모두 검수완료면 호기도 검수완료 — 「검수대기」로 한 번 더 누르게 하지 않는다 (2026-10-20 대표님)
  else if (done === all.length) os = '검수완료';
  else if (hasProgress) os = '제작중';
  else os = '대기중';
  // 정역은 호기 번호 홀짝이 정한다 — 저장된 값이 달라도(예전에 손으로 바꾼 것) 번호를 따른다
  // (2026-10-19 대표님 「정 역은 호기수 홀짝에 맞게 자동 저장 되고나면 버튼 눌러도 안바뀌게해」)
  const dir = autoDir(p.프로젝트) || p.정역 || '';
  return { ...p, 정역: dir, mpState: mpS, progress, overallStatus: os };
}

// D-day 계산 (오늘 기준 남은 일수). today는 주입(테스트/결정성).
export function getDday(date, today = new Date()) {
  if (!date) return 9999;
  const t = new Date(today);
  t.setHours(0, 0, 0, 0);
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return Math.ceil((d - t) / 86400000);
}

// 정역 자동 — 호기 이름 맨 뒷자리 숫자가 짝수면 「정」, 홀수면 「역」 (2026-09-04 대표님).
// 숫자로 끝나지 않으면 '' (모르면 비워 둔다)
export function autoDir(name) {
  const m = String(name || '')
    .trim()
    .match(/(\d)\D*$/);
  if (!m) return '';
  return Number(m[1]) % 2 === 0 ? '정' : '역';
}

// 프로젝트(호기) 이름이 들어오는 저장이면 정역을 번호 홀짝으로 채운다 — 손으로 고른 값·사진 판독보다 번호가 먼저다.
// 번호로 끝나지 않는 이름만 손으로 고른 정역이 남는다 (2026-10-19 대표님 「버튼 눌러도 안바뀌게」)
export function withAutoDir(patch) {
  if (!patch || patch.프로젝트 === undefined) return patch;
  const dir = autoDir(patch.프로젝트);
  return dir ? { ...patch, 정역: dir } : patch;
}

/** 정역을 손으로 못 바꾸는 호기인가 — 이름이 번호로 끝나면 번호가 정한다 */
export const dirLocked = (p) => !!autoDir(p?.프로젝트);

// 새 판넬 레코드 기본 골격
export function emptyPanel(overrides = {}) {
  return recompute({
    회사: '',
    프로젝트: '',
    호기: '',
    정역: '',
    자재: '',
    CHUCK: '',
    기구제작: '',
    납기: '',
    턴온: '',
    // 턴온 뒤 마무리 일정 — 현장에서 이 순서대로 흐른다 (2026-08-12 대표님)
    ioCheck: '',
    조정: '',
    입고검수: '',
    고객검수: '',
    출하검수: '',
    포장: '',
    출하: '',
    자재입고: '',
    자재입고일: {}, // 일정 항목별 입고일 { 판금:'YYYY-MM-DD', 하네스_사급:'', ... }
    비고: '',
    현장메모: '',
    부품상태: Object.fromEntries(BUPMOK.map((b) => [b, '대기'])),
    mp하위상태: Object.fromEntries(MP_SUBS.map((k) => [k, '대기'])),
    검수완료: false,
    출고완료: false,
    insp2done: false,
    ...overrides,
  });
}
