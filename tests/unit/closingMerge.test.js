import { describe, it, expect } from 'vitest';
import { mergeClosingRow, absorbMerged } from '../../src/domain/closingMerge';

const row = (dq, extra = {}) => ({ unitPrice: 100000, dailyQuantities: dq, closings: [], ...extra });

describe('공수표 줄 저장 — 고친 칸만 얹기 (2026-10-15)', () => {
  it('내가 안 건드린 날은 서버 값(남이 넣은 공수·연차 동기화)을 지키고, 내가 고친 날만 바꾼다', () => {
    const base = row({ 1: 1, 2: 1, 14: 1 });
    const edited = row({ 1: 1, 2: 0.5, 14: 1 }); // 내가 2일만 0.5 로
    const fresh = row({ 1: 1, 2: 1, 3: 1 }); // 그사이 서버: 14일 연차로 비움 · 3일 추가
    const out = mergeClosingRow(fresh, base, edited);
    expect(out.dailyQuantities).toEqual({ 1: 1, 2: 0.5, 3: 1 });
    expect(out.quantity).toBe(2.5);
    expect(out.amount).toBe(250000);
  });
  it('내가 지운 칸은 지운다', () => {
    const out = mergeClosingRow(row({ 5: 1 }), row({ 5: 1 }), row({}));
    expect(out.dailyQuantities).toEqual({});
    expect(out.amount).toBe(0);
  });
  it('단가를 바꾸면 합친 공수로 다시 센다 — 반올림 한 규칙', () => {
    const out = mergeClosingRow(row({ 1: 0.75 }), row({ 1: 0.75 }), row({ 1: 0.75 }, { unitPrice: 123457 }));
    expect(out.amount).toBe(92593);
  });
  it('저장 뒤 화면에는 남이 바꾼 칸만 들어오고, 그사이 내가 더 친 칸은 남는다', () => {
    const sent = row({ 2: 0.5 });
    const merged = row({ 2: 0.5, 3: 1 }); // 3일은 남이 넣음
    const cur = row({ 2: 0.5, 4: 1 }); // 저장하는 사이 내가 4일을 더 침
    const next = absorbMerged(cur, sent, merged);
    expect(next.dailyQuantities).toEqual({ 2: 0.5, 3: 1, 4: 1 });
    expect(next.quantity).toBe(2.5);
  });
});
