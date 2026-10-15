import { describe, it, expect } from 'vitest';
import { unitsCount, revenueQty, revenueAmount } from '../../src/domain/revenueQty';

describe('공수표 매출 댓수·매출액 (2026-10-15)', () => {
  it('호기 글자를 콤마·공백·슬래시로 센다', () => {
    expect(unitsCount('283,289,465,467')).toBe(4);
    expect(unitsCount(' 1호기, 2호기 / 3호기 ')).toBe(3);
    expect(unitsCount('')).toBe(0);
  });
  it('호기가 비어 있는 옛 줄은 count 를 쓴다', () => {
    expect(revenueQty([{ units: '', count: 3 }, { units: 'a,b', count: 9 }])).toBe(5);
  });
  it('양산은 1대당 × 총 댓수, 단발은 적은 금액', () => {
    expect(revenueAmount({ unitPrice: 8350000, closings: [{ units: '1,2,3,4,5,6,7,8' }] }, false)).toBe(66800000);
    expect(revenueAmount({ unitPrice: 310000, amount: 310000, closings: [{ units: '', count: 0 }] }, false)).toBe(0);
    expect(revenueAmount({ amount: 300000 }, true)).toBe(300000);
  });
});

describe('마감 줄 없는 양산 매출 (2026-10-15 실수 점검 #3)', () => {
  it('마감 줄이 하나도 없으면 적힌 금액 그대로', () => {
    expect(revenueAmount({ unitPrice: 0, amount: 1200000, closings: [] }, false)).toBe(1200000);
    expect(revenueAmount({ amount: 500000 }, false)).toBe(500000);
  });
});
