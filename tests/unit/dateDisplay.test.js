import { describe, it, expect } from 'vitest';
import { fmtLong, fmtShort, fmtDateTimeDisplay } from '../../src/utils/dateUtils';

// 화면 날짜 표기 앱 공통 (2026-10-20 대표님 확정: 긴 2026.10.20 · 짧은 10.20)
describe('날짜 표기', () => {
  const y = new Date().getFullYear();
  it('긴 표기 — 문자열·Date·Timestamp 모양 모두', () => {
    expect(fmtLong('2026-10-20')).toBe('2026.10.20');
    expect(fmtLong(new Date(2026, 9, 20))).toBe('2026.10.20');
    expect(fmtLong({ toDate: () => new Date(2026, 9, 20) })).toBe('2026.10.20');
    expect(fmtLong('')).toBe('-');
    expect(fmtLong('엉터리')).toBe('-');
  });
  it('짧은 표기 — 올해는 MM.DD, 지난해는 YY.MM.DD', () => {
    expect(fmtShort(`${y}-03-05`)).toBe('03.05');
    expect(fmtShort(`${y - 1}-03-05`)).toBe(`${String(y - 1).slice(2)}.03.05`);
    expect(fmtShort('')).toBe('');
  });
  it('시각까지', () => {
    expect(fmtDateTimeDisplay(new Date(2026, 9, 20, 9, 5))).toBe('2026.10.20 09:05');
  });
});
