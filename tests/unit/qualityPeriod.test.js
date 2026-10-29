import { describe, it, expect } from 'vitest';
import { periodWindow, inWindow, trendBuckets } from '../../src/domain/qualityPeriod';

// 품질보증 첫 화면·불량 모아보기가 같은 기간 셈 (2026-10-29)
describe('품질 통계 기간', () => {
  const today = new Date(2026, 9, 29); // 10.29 (목)
  it('최근 6개월 = 5월 1일 ~ 10월 끝, 추이 묶음과 같은 범위', () => {
    expect(periodWindow('month', today)).toEqual({ from: '2026-05-01', to: '2026-10-31' });
    const b = trendBuckets('month', today);
    expect(b[0].from).toBe('2026-05-01');
  });
  it('이번 주는 월~일', () => {
    expect(periodWindow('thisWeek', today)).toEqual({ from: '2026-10-26', to: '2026-11-01' });
  });
  it('전체 기간은 거르지 않고, 기간을 걸면 날짜 없는 건은 뺀다', () => {
    expect(periodWindow('all', today)).toBeNull();
    expect(inWindow('', null)).toBe(true);
    expect(inWindow('', { from: '2026-10-01', to: '2026-10-31' })).toBe(false);
    expect(inWindow('2026-10-29 14:05', { from: '2026-10-01', to: '2026-10-31' })).toBe(true);
  });
});
