import { describe, it, expect } from 'vitest';
import { periodIn } from '../../src/domain/projectStock';

const row = { id: 'b1', itemId: 'i1', box: 'P/W BOX', supplyType: 'free' };
const pick = () => true;
describe('periodIn — 기간 입고', () => {
  const list = [{ rows: [row], mats: { 'P/W BOX': { b1: { qty: 3, at: '2026-12-03' } } } }];
  it('호기 체크로 들어온 수는 그 날짜로 센다', () => {
    expect(periodIn(list, {}, 'G', { from: '2026-12-01', to: '2026-12-03' }, pick).get('i1')).toBe(3);
    expect(periodIn(list, {}, 'G', { from: '2026-12-04', to: '2026-12-05' }, pick).get('i1')).toBe(0);
  });
  it('통으로 받아 같은 기간에 나눈 몫은 두 번 세지 않는다', () => {
    const stock = {
      i1: {
        log: [
          { group: 'G', kind: 'in', n: 3, at: '2026-12-02T01:00:00Z' },
          { group: 'G', kind: 'out', n: 3, at: '2026-12-03T01:00:00Z' },
          { group: 'H', kind: 'in', n: 9, at: '2026-12-02T01:00:00Z' },
        ],
      },
    };
    expect(periodIn(list, stock, 'G', { from: '2026-12-01', to: '2026-12-03' }, pick).get('i1')).toBe(3);
    // 받은 날만 고르면 받은 3
    expect(periodIn(list, stock, 'G', { from: '2026-12-02', to: '2026-12-02' }, pick).get('i1')).toBe(3);
  });
});
