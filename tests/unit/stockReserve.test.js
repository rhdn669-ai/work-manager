import { describe, it, expect } from 'vitest';
import { reservedByOthers, availableStock } from '../../src/domain/stockReserve';

const P = (id, status, items, extra = {}) => ({ id, status, items, ...extra });

describe('발주서 재고 예약', () => {
  it('다른 열린 발주서가 잡은 양만 센다 — 나 자신과 끝난 발주서는 뺀다', () => {
    const list = [
      P('me', 'ordered', [{ itemId: 'A', stockUsed: 10 }]),
      P('p1', 'ordered', [
        { itemId: 'A', stockUsed: 5 },
        { itemId: 'B', stockUsed: 2 },
      ]),
      P('p2', 'settled', [{ itemId: 'A', stockUsed: 99 }]),
      P('p3', 'closed', [{ itemId: 'A', stockUsed: 99 }]),
      P('p4', 'partial', [
        { itemId: 'A', stockUsed: 3 },
        { itemId: 'A', qty: 4 },
      ]),
    ];
    expect(reservedByOthers(list, 'me')).toEqual({ A: 8, B: 2 });
  });
  it('같은 통이 아닌 발주서는 뺀다', () => {
    const list = [P('p1', 'ordered', [{ itemId: 'A', stockUsed: 5 }], { siteId: 'S2' })];
    expect(reservedByOthers(list, 'me', (p) => p.siteId === 'S1')).toEqual({});
    expect(reservedByOthers(list, 'me', (p) => p.siteId === 'S2')).toEqual({ A: 5 });
  });
  it('쓸 수 있는 재고 = 통 − 예약, 0 밑으로 안 내려감', () => {
    expect(availableStock({ A: { qty: 33 } }, { A: 10 }, 'A')).toBe(23);
    expect(availableStock({ A: { qty: 5 } }, { A: 10 }, 'A')).toBe(0);
    expect(availableStock({}, {}, 'A')).toBe(0);
  });
});
