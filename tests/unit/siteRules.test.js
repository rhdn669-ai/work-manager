import { describe, it, expect } from 'vitest';
import {
  isSiteInTab,
  countSiteTabs,
  isSitePickableOn,
  findDuplicateSiteName,
  validateSitePeriod,
  siteYearOptions,
  buildSiteStats,
  sumSiteTotals,
} from '../../src/utils/siteRules';

// 2026-10-15 「전부ㄱㄱ — 프로젝트 점검」
const 양산 = { id: 'r', name: '양산', projectType: 'recurring', status: 'active' };
const 단발 = { id: 'o', name: '단발', projectType: 'once', status: 'active' };
const 완료 = { id: 'c', name: '완료', status: 'completed', startYear: 2026, startMonth: 1, endYear: 2026, endMonth: 3 };
const 지난진행 = { id: 'p', name: '지난', status: 'active', endYear: 2026, endMonth: 3 };
const ctx = { year: 2026, month: 10 };

describe('프로젝트 목록 탭', () => {
  it('★ 단발은 「양산」 탭에 안 나온다', () => {
    expect(isSiteInTab(단발, 'recurring', ctx)).toBe(false);
    expect(isSiteInTab(단발, 'once', ctx)).toBe(true);
    expect(isSiteInTab(양산, 'recurring', ctx)).toBe(true);
  });

  it('★ 종료 월 지난 완료 프로젝트도 「완료」 탭에는 남는다', () => {
    expect(isSiteInTab(완료, 'completed', ctx)).toBe(true);
    expect(isSiteInTab(완료, 'all', ctx)).toBe(false);
    expect(isSiteInTab(완료, 'all', { ...ctx, hasData: true })).toBe(true);
    expect(isSiteInTab(완료, 'recurring', { ...ctx, hasData: true })).toBe(false);
  });

  it('종료 월 지난 진행 중 프로젝트는 숨는다', () => {
    expect(isSiteInTab(지난진행, 'all', ctx)).toBe(false);
  });

  it('탭 숫자와 목록 개수가 같다', () => {
    const sites = [양산, 단발, 완료, 지난진행];
    const hasData = (s) => s.id === 'c';
    const counts = countSiteTabs(sites, { ...ctx, hasData });
    for (const tab of ['all', 'recurring', 'once', 'completed']) {
      const list = sites.filter((s) => isSiteInTab(s, tab, { ...ctx, hasData: hasData(s) }));
      expect(counts[tab]).toBe(list.length);
    }
    expect(counts).toEqual({ all: 3, recurring: 1, once: 1, completed: 1 });
  });
});

describe('잔업 등록 프로젝트 선택지', () => {
  it('완료 프로젝트와 기간 밖 프로젝트는 고를 수 없다', () => {
    expect(isSitePickableOn(완료, '2026-02-10')).toBe(false);
    expect(isSitePickableOn(지난진행, '2026-10-01')).toBe(false);
    expect(isSitePickableOn(지난진행, '2026-03-31')).toBe(true);
    expect(isSitePickableOn(양산, '2026-10-15')).toBe(true);
  });
});

describe('프로젝트 이름·기간 검사', () => {
  it('띄어쓰기·대소문자만 다른 이름도 중복', () => {
    const sites = [
      { id: 'a', name: '본사업무' },
      { id: 'b', name: 'Metis' },
    ];
    expect(findDuplicateSiteName(sites, ' 본사 업무 ', undefined)?.id).toBe('a');
    expect(findDuplicateSiteName(sites, 'metis', 'x')?.id).toBe('b');
    expect(findDuplicateSiteName(sites, 'metis', 'b')).toBe(null); // 자기 자신은 제외
  });

  it('종료가 시작보다 앞서거나 시작 없이 종료만 있으면 막는다', () => {
    expect(validateSitePeriod({ startYear: 2026, startMonth: 5, endYear: 2026, endMonth: 4 })).not.toBe('');
    expect(validateSitePeriod({ startYear: null, startMonth: null, endYear: 2025, endMonth: 1 })).not.toBe('');
    expect(validateSitePeriod({ startYear: 2026, startMonth: 5, endYear: 2026, endMonth: 5 })).toBe('');
    expect(validateSitePeriod({})).toBe('');
  });

  it('년 선택지는 고른 값까지 늘어난다', () => {
    expect(siteYearOptions(2035).at(-1)).toBe(2035);
    expect(siteYearOptions(2024)[0]).toBe(2024);
  });
});

describe('미러(지출 합산) 숫자', () => {
  const A = { id: 'A', name: 'A' };
  const B = { id: 'B', name: 'B', mirrorFromSiteIds: ['A'] };
  const raw = {
    A: { revenue: 0, expense: 100, overtime: 10, labor: 1000 },
    B: { revenue: 500, expense: 50, overtime: 0, labor: 0 },
  };

  it('★ 급여 권한이 없으면 원본의 잔업·인건비가 지출 숫자에 안 들어간다', () => {
    expect(buildSiteStats([B], raw, false).B.expense).toBe(150);
    expect(buildSiteStats([B], raw, false).B.mirroredHidden).toBe(1010);
    expect(buildSiteStats([B], raw, true).B.expense).toBe(1160);
  });

  it('★ 원본과 대상이 함께 보이면 합계에서 원본을 한 번만 센다', () => {
    expect(sumSiteTotals([A, B], raw, true).expense).toBe(1110 + 50);
    expect(sumSiteTotals([B], raw, true).expense).toBe(50 + 1110);
    expect(sumSiteTotals([B], raw, false).expense).toBe(50 + 100);
  });

  it('두 대상이 같은 원본을 미러해도 원본은 한 번', () => {
    const C = { id: 'C', name: 'C', mirrorFromSiteIds: ['A'] };
    expect(sumSiteTotals([B, { ...C }], { ...raw, C: { revenue: 0, expense: 0 } }, false).expense).toBe(50 + 100);
  });
});
