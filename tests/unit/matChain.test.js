import { describe, it, expect } from 'vitest';
import { buildChains, isChainLink } from '../../src/domain/matChain';

// 202 기록 「201호기로 빼기」 = 201 이 202 것을 당겨 씀
const link = (id, lender, borrower, at = '2026-10-06', extra = {}) => ({
  panelId: lender,
  box: 'MP',
  rowId: 'r1',
  log: { id, kind: 'out', why: '가져감', n: 1, mate: borrower, at, ...extra },
});

describe('꼬리물기 고리', () => {
  it('받은 호기가 앞 마디의 뺀 호기면 한 고리로 이어진다', () => {
    const [c, ...rest] = buildChains([link('b', 'p203', 'p202'), link('a', 'p202', 'p201')]);
    expect(rest).toHaveLength(0);
    expect(c.links.map((l) => l.lender)).toEqual(['p202', 'p203']);
    expect(c.start).toBe('p201');
    expect(c.end).toBe('p203');
    expect(c.closed).toBe(false);
  });

  it('종결된 고리 뒤의 같은 품목 빼기는 새 고리가 된다', () => {
    const chains = buildChains([
      link('a', 'p202', 'p201', '2026-10-06', { final: { at: '2026-10-07', n: 1 } }),
      link('b', 'p203', 'p202', '2026-10-08'),
    ]);
    expect(chains).toHaveLength(2);
    expect(chains[0].closed).toBe(true);
    expect(chains[1].start).toBe('p202');
  });

  it('이어지지 않는 빼기·다른 품목·옛 기록·상대 없는 빼기는 따로', () => {
    const other = { ...link('c', 'p205', 'p204'), rowId: 'r2' };
    const old = link('d', 'p207', 'p206', '2026-10-01');
    const noMate = link('e', 'p209', '');
    expect(isChainLink(old.log)).toBe(false);
    expect(isChainLink(noMate.log)).toBe(false);
    expect(buildChains([link('a', 'p202', 'p201'), other, old, noMate])).toHaveLength(2);
  });
});
