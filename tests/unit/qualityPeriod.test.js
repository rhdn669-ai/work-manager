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

import { shiftAnchor, anchorBucket } from '../../src/domain/qualityPeriod';

describe('고른 달·주 (2026-10-30 대표님 「해당하는 월,주」)', () => {
  const d = new Date(2026, 9, 29);
  it('월별 — 그 달 한 칸, 앞뒤로 넘기기', () => {
    expect(anchorBucket('month', d)).toMatchObject({ from: '2026-10-01', label: '2026년 10월' });
    expect(anchorBucket('month', shiftAnchor('month', d, -1)).label).toBe('2026년 9월');
    expect(anchorBucket('month', shiftAnchor('month', new Date(2026, 0, 31), -1)).label).toBe('2025년 12월');
  });
  it('주별 — 월~일 한 주', () => {
    expect(anchorBucket('week', d)).toMatchObject({ from: '2026-10-26', to: '2026-11-01', label: '10/26 ~ 11/1' });
    expect(anchorBucket('week', shiftAnchor('week', d, -1)).from).toBe('2026-10-19');
  });
});

describe('일별 (2026-10-30 대표님 「월,주,일 별까지」)', () => {
  const d = new Date(2026, 9, 30);
  it('최근 14일, 맨 끝이 기준일', () => {
    const b = trendBuckets('day', d);
    expect(b).toHaveLength(14);
    expect(b[13]).toMatchObject({ from: '2026-10-30', to: '2026-10-30', label: '10/30' });
    expect(b[0].from).toBe('2026-10-17');
  });
  it('‹ › 는 하루씩, 이름은 요일까지', () => {
    expect(anchorBucket('day', d).label).toBe('10월 30일 (금)');
    expect(anchorBucket('day', shiftAnchor('day', new Date(2026, 10, 1), -1)).from).toBe('2026-10-31');
  });
});
