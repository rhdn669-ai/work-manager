import { describe, it, expect } from 'vitest';
import { priceChangePatch, priceShift, priceLogText } from '../../src/domain/priceChange';

describe('발주 뒤 단가 변경', () => {
  it('바꾸면 단가와 기록이 함께 나온다', () => {
    const p = priceChangePatch({ unitPrice: 20000 }, 22000, { by: '손', reason: '인상', at: 1 });
    expect(p.unitPrice).toBe(22000);
    expect(p.priceLog).toEqual([{ from: 20000, to: 22000, by: '손', at: 1, reason: '인상' }]);
  });
  it('같은 값이면 기록하지 않는다', () => {
    expect(priceChangePatch({ unitPrice: 20000 }, 20000)).toBeNull();
  });
  it('기록은 쌓이고, 차이는 «처음 단가» 기준이다', () => {
    const a = { unitPrice: 20000 };
    const b = { ...a, ...priceChangePatch(a, 22000) };
    const c = { ...b, ...priceChangePatch(b, 25000) };
    expect(c.priceLog).toHaveLength(2);
    expect(priceShift(c)).toEqual({ was: 20000, now: 25000, up: true });
    expect(priceLogText(c).split('\n')).toHaveLength(2);
  });
  it('원래 값으로 돌아오면 표시가 없다', () => {
    const a = { unitPrice: 20000 };
    const b = { ...a, ...priceChangePatch(a, 22000) };
    const c = { ...b, ...priceChangePatch(b, 20000) };
    expect(priceShift(c)).toBeNull();
    expect(priceShift(a)).toBeNull();
  });
  it('내린 경우', () => {
    const a = { unitPrice: 20000 };
    expect(priceShift({ ...a, ...priceChangePatch(a, 18000) }).up).toBe(false);
  });
});
