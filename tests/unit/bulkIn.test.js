import { describe, it, expect } from 'vitest';
import { planBulkIn } from '../../src/domain/bulkIn';

describe('전체 입고 계획', () => {
  it('같은 품목은 통 하나를 화면 차례대로 나눈다', () => {
    const rows = [
      { key: 'a', itemId: 'x', need: 5, got: 0 },
      { key: 'b', itemId: 'x', need: 4, got: 1 },
      { key: 'c', itemId: 'x', need: 2, got: 0 },
    ];
    expect(planBulkIn(rows, { x: 7 })).toEqual([
      { key: 'a', itemId: 'x', before: 0, add: 5 },
      { key: 'b', itemId: 'x', before: 1, add: 2 },
    ]);
  });
  it('다 찬 줄·통이 빈 품목·품목 없는 줄은 뺀다', () => {
    const rows = [
      { key: 'a', itemId: 'x', need: 3, got: 3 },
      { key: 'b', itemId: 'y', need: 3, got: 0 },
      { key: 'c', itemId: '', need: 3, got: 0 },
      { key: 'd', itemId: 'z', need: 3, got: 1 },
    ];
    expect(planBulkIn(rows, { x: 9, y: 0, z: 10 })).toEqual([{ key: 'd', itemId: 'z', before: 1, add: 2 }]);
  });
});
