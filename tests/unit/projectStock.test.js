// 디에이치 프로젝트 재고 — 프로젝트 꼬리표 · 분배 (2026-11-05 대표님)
import { describe, it, expect } from 'vitest';
import {
  groupTally,
  groupAvail,
  groupItems,
  groupItemsByBox,
  distributePlan,
  distributionsOf,
  groupLeft,
  isMadeGroupRow,
  pickOf,
} from '../../src/domain/projectStock';

const row = (id, itemId, qty, extra = {}) => ({
  id,
  itemId,
  qty,
  box: 'P/W BOX',
  supplyType: 'free',
  name: itemId,
  ...extra,
});

describe('프로젝트 꼬리표', () => {
  const log = [
    { kind: 'in', n: 10, group: 'H1' },
    { kind: 'in', n: 5, group: 'H2' },
    { kind: 'out', n: 4, group: 'H1' },
    { kind: 'back', n: 1, group: 'H1' },
    { kind: 'out', n: 2 }, // 호기 체크에서 꺼낸 것 — 꼬리표 없음
  ];
  it('들어옴·분배함', () => {
    expect(groupTally(log, 'H1')).toEqual({ in: 10, out: 3, inAt: '' });
  });
  it('마지막 입고 시각 — 그 프로젝트 in 중 가장 늦은 것', () => {
    const l2 = [
      { kind: 'in', n: 3, group: 'H1', at: '2026-11-10T01:00:00Z' },
      { kind: 'in', n: 2, group: 'H1', at: '2026-11-17T01:00:00Z' },
      { kind: 'in', n: 9, group: 'H2', at: '2026-11-18T01:00:00Z' },
      { kind: 'out', n: 1, group: 'H1', at: '2026-11-18T02:00:00Z' },
    ];
    expect(groupTally(l2, 'H1').inAt).toBe('2026-11-17T01:00:00Z');
  });
  it('꺼내 쓸 수 있는 수 = 프로젝트 남음과 통 실물 중 작은 쪽', () => {
    expect(groupAvail({ qty: 100, log }, 'H1')).toBe(7);
    expect(groupAvail({ qty: 4, log }, 'H1')).toBe(4);
  });
});

describe('분배', () => {
  const pA = { id: 'a', 프로젝트: 'A' };
  const pB = { id: 'b', 프로젝트: 'B' };
  const pC = { id: 'c', 프로젝트: 'C' };
  const list = [
    {
      panel: pA,
      rows: [row('r1', 'X', 2), row('r2', 'M', 1, { supplyType: 'made' })],
      mats: { 'P/W BOX': { r1: { qty: 1 } } },
    },
    { panel: pB, rows: [row('r1', 'X', 2)], mats: {} },
    { panel: pC, rows: null, mats: {} },
  ];
  it('차례대로 모자란 만큼 · 판금 제외 · BOM 없는 호기 건너뜀', () => {
    const plan = distributePlan(list, { X: 2, M: 5 });
    expect(plan.moves).toEqual([
      { panelId: 'a', name: 'A', box: 'P/W BOX', rowId: 'r1', itemId: 'X', before: 1, n: 1 },
      { panelId: 'b', name: 'B', box: 'P/W BOX', rowId: 'r1', itemId: 'X', before: 0, n: 1 },
    ]);
    expect(plan.panels.map((p) => p.short)).toEqual([0, 1]);
    expect(plan.noBom).toEqual(['C']);
    expect(plan.left.X).toBe(0);
  });
  it('품목표 — 필요·들어감', () => {
    expect(groupItems(list).map((r) => [r.itemId, r.need, r.got])).toEqual([['X', 4, 1]]);
  });
  it('품목표 BOX 구분 — 같은 품목도 BOX 마다 한 줄, 그 BOX 몫만', () => {
    const two = [{ panel: pA, rows: [row('r1', 'X', 2), { ...row('r9', 'X', 3), box: 'L/D BOX' }], mats: {} }];
    expect(groupItemsByBox(two).map((g) => [g.box, g.rows.map((r) => [r.itemId, r.need])])).toEqual([
      ['P/W BOX', [['X', 2]]],
      ['L/D BOX', [['X', 3]]],
    ]);
  });
  it('분배 기록 묶기', () => {
    const stock = {
      X: {
        log: [
          {
            kind: 'out',
            n: 1,
            group: 'H1',
            dist: 'd1',
            at: '2026-11-05T01:00:00Z',
            panelId: 'a',
            box: 'B',
            rowId: 'r1',
          },
          {
            kind: 'out',
            n: 2,
            group: 'H1',
            dist: 'd1',
            at: '2026-11-05T01:00:01Z',
            panelId: 'b',
            box: 'B',
            rowId: 'r1',
          },
          { kind: 'back', n: 1, group: 'H1', dist: 'd0', at: '2026-11-04T01:00:00Z' },
          {
            kind: 'out',
            n: 1,
            group: 'H1',
            dist: 'd0',
            at: '2026-11-04T00:00:00Z',
            panelId: 'a',
            box: 'B',
            rowId: 'r1',
          },
        ],
      },
    };
    const ds = distributionsOf(stock, 'H1');
    expect(ds.map((d) => [d.dist, d.n, d.undone])).toEqual([
      ['d1', 3, false],
      ['d0', 1, true],
    ]);
  });
});

// 판금도 프로젝트로 받고 분배 — 판금 통은 수량을 안 쓰고 꼬리표로만 센다 (2026-11-18 대표님)
describe('판금 프로젝트 분배', () => {
  const pA = { id: 'a', 프로젝트: 'A' };
  const rows = [row('r1', 'sheet', 2, { supplyType: 'made' }), row('r2', 'cable', 3)];
  const list = [{ panel: pA, rows, mats: {} }];
  it('판금 몫은 통 수량 없이 꼬리표로', () => {
    expect(
      groupLeft(
        {
          qty: 0,
          log: [
            { kind: 'in', n: 5, group: 'H1' },
            { kind: 'out', n: 2, group: 'H1' },
          ],
        },
        'H1',
      ),
    ).toBe(3);
  });
  it('판금 줄만 고른다', () => {
    expect(groupItems(list, isMadeGroupRow).map((x) => x.itemId)).toEqual(['sheet']);
    expect(groupItems(list).map((x) => x.itemId)).toEqual(['cable']);
    expect(pickOf('made')).toBe(isMadeGroupRow);
  });
  it('판금 분배는 판금 줄에만', () => {
    const plan = distributePlan(list, { sheet: 5, cable: 5 }, isMadeGroupRow);
    expect(plan.moves).toEqual([expect.objectContaining({ rowId: 'r1', itemId: 'sheet', n: 2 })]);
  });
});

describe('입고일 — 호기 체크로 들어간 날', () => {
  it('들어간 줄 중 가장 늦은 at, 0 인 줄은 안 셈', () => {
    const list = [
      { panel: { id: 'a' }, rows: [row('r1', 'X', 2)], mats: { 'P/W BOX': { r1: { qty: 1, at: '2026-10-05' } } } },
      { panel: { id: 'b' }, rows: [row('r1', 'X', 2)], mats: { 'P/W BOX': { r1: { qty: 2, at: '2026-11-03' } } } },
      { panel: { id: 'c' }, rows: [row('r1', 'X', 2)], mats: { 'P/W BOX': { r1: { qty: 0, at: '2026-11-18' } } } },
    ];
    expect(groupItems(list)[0].at).toBe('2026-11-03');
  });
});

describe('기록 시각 — 서버가 toDate() 값으로 줄 때', () => {
  const ts = (iso) => ({ toDate: () => new Date(iso) });
  it('마지막 입고 시각을 ISO 글자로', () => {
    const log = [
      { kind: 'in', n: 4, group: 'H8', at: ts('2026-11-18T07:35:09.940Z') },
      { kind: 'in', n: 1, group: 'H8', at: ts('2026-11-10T01:00:00.000Z') },
    ];
    expect(groupTally(log, 'H8').inAt).toBe('2026-11-18T07:35:09.940Z');
  });
  it('분배 기록 시각도 글자로, 최근 것 먼저', () => {
    const stock = {
      X: {
        log: [
          { kind: 'out', n: 1, group: 'H8', dist: 'd1', at: ts('2026-11-10T01:00:00.000Z') },
          { kind: 'out', n: 1, group: 'H8', dist: 'd2', at: ts('2026-11-18T01:00:00.000Z') },
        ],
      },
    };
    expect(distributionsOf(stock, 'H8').map((d) => [d.dist, d.at])).toEqual([
      ['d2', '2026-11-18T01:00:00.000Z'],
      ['d1', '2026-11-10T01:00:00.000Z'],
    ]);
  });
});
