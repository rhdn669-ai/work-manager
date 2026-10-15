// 프로젝트(사이트) 공통 규칙 — 목록 탭·합계·선택지가 화면마다 다르게 굴던 것을 한 곳에 모았다
// (2026-10-15 「전부ㄱㄱ — 프로젝트 점검」). 화면 컴포넌트 파일에서는 함수를 내보낼 수 없어(react-refresh)
// 테스트할 수 있게 여기 둔다.

export const siteStatus = (s) => s?.status || 'active';
export const siteType = (s) => s?.projectType || 'recurring';

// 선택한 년/월이 프로젝트 시작 월 이전인지
export function isBeforeStart(s, year, month) {
  if (!s.startYear || !s.startMonth) return false;
  return year < s.startYear || (year === s.startYear && month < s.startMonth);
}

// 선택한 년/월이 프로젝트 종료 월 이후인지
export function isAfterEnd(s, year, month) {
  if (!s.endYear || !s.endMonth) return false;
  return year > s.endYear || (year === s.endYear && month > s.endMonth);
}

/**
 * 프로젝트 목록 탭에 보이는가 — 탭 숫자도 같은 함수로 세서 숫자와 목록이 어긋나지 않는다.
 *  - 시작 월 이전: 어느 탭에도 안 보인다
 *  - 진행 중: 종료 월이 지나면 숨김. 「양산」·「단발」은 유형대로만 (단발이 양산 탭에 끼던 버그)
 *  - 완료: 「완료」 탭에는 종료 월과 무관하게 늘 보인다 — 종료 월이 지나 사라져서 재활성을 못 하던 문제.
 *          「전체」 탭에는 그 달에 실적(매출·지출·공수)이 있을 때만 — 늦게 승인된 잔업처럼 종료 월 뒤에
 *          생긴 숫자도 합계에 잡히도록 종료 월로 자르지 않는다. 「양산」·「단발」에는 안 나온다.
 */
export function isSiteInTab(s, tab, { year, month, hasData = false }) {
  if (isBeforeStart(s, year, month)) return false;
  if (siteStatus(s) === 'completed') {
    if (tab === 'completed') return true;
    return tab === 'all' && hasData;
  }
  if (isAfterEnd(s, year, month)) return false;
  if (tab === 'completed') return false;
  if (tab === 'recurring' || tab === 'once') return siteType(s) === tab;
  return true;
}

export const SITE_TABS = ['all', 'recurring', 'once', 'completed'];

export function countSiteTabs(sites, ctx) {
  const out = {};
  for (const tab of SITE_TABS) {
    out[tab] = sites.filter((s) => isSiteInTab(s, tab, { ...ctx, hasData: ctx.hasData?.(s) })).length;
  }
  return out;
}

/**
 * 새 기록(잔업 등록 등)을 걸 수 있는 프로젝트인가 — 진행 중이고, 그 날짜가 프로젝트 기간 안일 때만.
 * 완료 프로젝트는 마감이 끝난 것이라 새 지출이 붙지 않도록 뺀다(소급 등록은 관리자가 재활성 후).
 * 이미 등록된 기록을 거르고 고치는 화면·지난 달 리포트는 완료 프로젝트도 포함한다.
 */
export function isSitePickableOn(s, dateStr) {
  if (siteStatus(s) === 'completed') return false;
  const y = Number(String(dateStr || '').slice(0, 4));
  const m = Number(String(dateStr || '').slice(5, 7));
  if (!y || !m) return true;
  return !isBeforeStart(s, y, m) && !isAfterEnd(s, y, m);
}

// 이름 비교용 — 앞뒤·중간 띄어쓰기와 대소문자를 무시한다 ("본사 업무" = "본사업무")
export const normalizeSiteName = (name) =>
  String(name || '')
    .replace(/\s+/g, '')
    .toLowerCase();

// 같은 이름의 다른 프로젝트가 있으면 그 프로젝트를 돌려준다 (exceptId = 지금 고치는 프로젝트)
export function findDuplicateSiteName(sites, name, exceptId) {
  const key = normalizeSiteName(name);
  if (!key) return null;
  return sites.find((s) => s.id !== exceptId && normalizeSiteName(s.name) === key) || null;
}

// 시작/종료 년월 검사 — 문제가 있으면 안내 문구, 없으면 ''
export function validateSitePeriod({ startYear, startMonth, endYear, endMonth }) {
  if (!!startYear !== !!startMonth) return '시작 년과 월을 함께 고르세요.';
  if (!!endYear !== !!endMonth) return '종료 년과 월을 함께 고르세요.';
  if (endYear && !startYear) return '종료 년/월을 넣으려면 시작 년/월도 고르세요.';
  if (endYear && (endYear < startYear || (endYear === startYear && endMonth < startMonth)))
    return '종료 년/월이 시작보다 앞설 수 없습니다.';
  return '';
}

// 년 선택지 — 2024년부터 «올해+2년»까지, 지금 고른 값이 그보다 뒤면 거기까지 늘린다 (하드코딩 2028 끝 문제)
export function siteYearOptions(selected) {
  const last = Math.max(new Date().getFullYear() + 2, Number(selected) || 0);
  return Array.from({ length: last - 2024 + 1 }, (_, i) => 2024 + i);
}

// 미러(지출 합산) 원본 한 곳이 대상 프로젝트 지출에 보태는 몫.
// 잔업·인건비는 급여 정보라 canViewSalary 가 없으면 «보이는 몫»에서 뺀다 (full 은 흑자/적자 부호용)
export function mirrorShare(src, canViewSalary) {
  const base = src?.expense || 0;
  const salary = (src?.overtime || 0) + (src?.labor || 0);
  return { visible: base + (canViewSalary ? salary : 0), full: base + salary };
}

const ZERO = { revenue: 0, expense: 0, overtime: 0, labor: 0 };

/**
 * 카드별 통계 — 자기 숫자에 미러 원본의 지출을 더한다.
 * expense = 자기 지출 + 미러 «보이는 몫», mirroredHidden = 권한 때문에 숫자로 안 보여 준 몫(부호 계산용)
 */
export function buildSiteStats(list, rawStats, canViewSalary) {
  const stats = {};
  for (const s of list) {
    const own = rawStats[s.id] || ZERO;
    let visible = 0;
    let full = 0;
    for (const srcId of new Set(s.mirrorFromSiteIds || [])) {
      if (srcId === s.id || !rawStats[srcId]) continue;
      const share = mirrorShare(rawStats[srcId], canViewSalary);
      visible += share.visible;
      full += share.full;
    }
    stats[s.id] = { ...own, expense: (own.expense || 0) + visible, mirroredHidden: full - visible };
  }
  return stats;
}

/**
 * 목록 위 합계 바 — 보이는 카드들의 «자기» 숫자를 더하고, 미러 원본은 목록에 없을 때만 한 번 더한다.
 * (원본과 대상이 함께 보이면 원본 지출이 두 번 잡히던 문제 / 두 대상이 같은 원본을 미러해도 한 번)
 */
export function sumSiteTotals(shown, rawStats, canViewSalary) {
  const shownIds = new Set(shown.map((s) => s.id));
  const extraSrc = new Set();
  let revenue = 0;
  let expense = 0;
  for (const s of shown) {
    const own = rawStats[s.id] || ZERO;
    if (!s.hideRevenue) revenue += own.revenue || 0;
    expense += (own.expense || 0) + (canViewSalary ? (own.overtime || 0) + (own.labor || 0) : 0);
    for (const srcId of s.mirrorFromSiteIds || []) if (!shownIds.has(srcId)) extraSrc.add(srcId);
  }
  for (const srcId of extraSrc) if (rawStats[srcId]) expense += mirrorShare(rawStats[srcId], canViewSalary).visible;
  return { revenue, expense, balance: revenue - expense };
}
