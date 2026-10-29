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

import { buildTaxonomy, resolveGroups, groupOfType, DEFECT_TYPES } from '../../src/domain/defectTypes';

// 대분류 › 유형 › 세부 (2026-10-29 대표님)
describe('불량 유형 묶음', () => {
  it('설정이 없으면 초안 묶음 — 기본 유형은 모두 어딘가에 든다', () => {
    const tx = buildTaxonomy(DEFECT_TYPES, null);
    const inGroups = tx.filter((g) => g.id !== 'g-none').flatMap((g) => g.types.map((t) => t.label));
    expect(inGroups).toContain('케이블');
    expect(inGroups).toContain('크리닝');
    expect(tx.find((g) => g.id === 'g-none')).toBeUndefined();
  });
  it('저장된 묶음이 이기고, 어디에도 없는 유형은 미분류로', () => {
    const saved = [{ id: 'a', label: '배선', keys: ['defectCable', 'defectCable', 'nope'] }];
    const g = resolveGroups(DEFECT_TYPES, saved);
    expect(g[0].keys).toEqual(['defectCable']);
    const tx = buildTaxonomy(DEFECT_TYPES, saved);
    expect(tx.at(-1).label).toBe('미분류');
    expect(groupOfType('케이블', tx).label).toBe('배선');
    // 옛 이름도 지금 유형의 묶음으로
    expect(groupOfType('아이마킹 누락', tx).label).toBe('미분류');
  });
});
