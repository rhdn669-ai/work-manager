import { describe, it, expect } from 'vitest';
import { orderRows } from '../../src/domain/stockOrder';

const rows = ['a', 'b', 'c', 'd'].map((itemId) => ({ itemId }));
const ids = (list) => list.map((r) => r.itemId);

describe('재고 통 줄 차례 (2026-10-15)', () => {
  it('정한 차례가 없으면 들어온 차례 그대로', () => {
    expect(ids(orderRows(rows, undefined))).toEqual(['a', 'b', 'c', 'd']);
  });
  it('정한 차례를 먼저, 새 품목은 뒤에', () => {
    expect(ids(orderRows(rows, ['c', 'a']))).toEqual(['c', 'a', 'b', 'd']);
  });
  it('목록에서 빠진 품목 id 는 건너뛴다', () => {
    expect(ids(orderRows(rows, ['z', 'd', 'b', 'a', 'c']))).toEqual(['d', 'b', 'a', 'c']);
  });
});
