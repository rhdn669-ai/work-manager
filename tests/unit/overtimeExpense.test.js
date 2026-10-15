// 잔업 → 프로젝트 지출 순수 로직 고정 (2026-10-15 「전부ㄱㄱ — 프로젝트 점검」)
import { describe, it, expect } from 'vitest';
import { ymOfDate, overtimeExpenseFields, OVERTIME_NO_RATE_NOTE } from '../../src/services/attendanceService';

describe('ymOfDate — 날짜 문자열은 로컬 날짜로', () => {
  it('월초 날짜가 전월로 가지 않는다', () => {
    expect(ymOfDate('2026-10-01')).toEqual({ year: 2026, month: 10 });
    expect(ymOfDate('2026-01-01')).toEqual({ year: 2026, month: 1 });
  });
  it('시각이 붙은 문자열도 앞 10자리로', () => {
    expect(ymOfDate('2026-12-31T23:00:00Z')).toEqual({ year: 2026, month: 12 });
  });
  it('Date 객체는 그대로 로컬 기준', () => {
    expect(ymOfDate(new Date(2026, 2, 1))).toEqual({ year: 2026, month: 3 });
  });
});

describe('overtimeExpenseFields', () => {
  it('시급 × 1.5 × 시간', () => {
    const f = overtimeExpenseFields('홍길동', '2026-10-01', 90, 10000);
    expect(f.amount).toBe(22500);
    expect(f.note).toBe('');
    expect(f.description).toBe('잔업 - 홍길동 (2026-10-01, 1h 30m)');
  });
  it('시급 0 이면 금액 0 + 재계산 표식 (줄은 만든다)', () => {
    const f = overtimeExpenseFields('홍길동', '2026-10-01', 120, 0);
    expect(f.amount).toBe(0);
    expect(f.note).toBe(OVERTIME_NO_RATE_NOTE);
    expect(f.description).toBe('잔업 - 홍길동 (2026-10-01, 2h)');
  });
});
