import { describe, it, expect } from 'vitest';
import { stampNow, shortStamp, markFixed, markRedo } from '../../src/domain/workers';

// 불량 등록·조치 시각 (2026-10-29 대표님 「등록, 조치 일시 기록되게」)
describe('불량 등록·조치 시각', () => {
  it('로컬 시각으로 YYYY-MM-DD HH:mm', () => {
    expect(stampNow(new Date(2026, 9, 29, 9, 5))).toBe('2026-10-29 09:05');
  });
  it('화면에는 짧게 — 날짜만 있던 옛 기록은 날짜만', () => {
    expect(shortStamp('2026-10-29 14:05')).toBe('10.29 14:05');
    expect(shortStamp('2026-10-29')).toBe('10.29');
    expect(shortStamp('')).toBe('');
  });
  it('조치 사진으로 조치하면 조치 시각이 남고, 다시 하면 지워진다', () => {
    const it2 = { 조치사진: 'u', 작업자: 'a' };
    markFixed(it2, { worker: 'a', today: '2026-10-29' });
    expect(it2.조치일시).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d$/);
    markRedo(it2, { checker: 'b', today: '2026-10-29', reason: 'x' });
    expect(it2.조치일시).toBeUndefined();
  });
});
