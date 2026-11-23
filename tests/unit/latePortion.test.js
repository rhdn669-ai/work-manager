// 늦게 들어온 몫 — 정해 둔 마감 달보다 뒤에 들어온 줄은 들어온 달 마감·결제로 (2026-11-23 대표님)
import { describe, it, expect } from 'vitest';
import { splitLate, lateKey, monthLabel } from '../../src/domain/latePortion';
import { closingRowsOf } from '../../src/domain/marginClosing';
import { unpaidSuppliers } from '../../src/domain/autoSettle';

const oct = '2026-10-02T03:00:00.000Z';
const nov = '2026-11-23T03:00:00.000Z';
const L = (id, qty, price, at) => ({
  itemId: id,
  name: id,
  qty,
  receivedQty: at ? qty : 0,
  receivedAt: at,
  unitPrice: price,
});
const req = { closingMonth: '2026-10', dueDate: '2026-11-30' };

describe('splitLate', () => {
  const lines = [L('A', 10, 100, oct), L('B', 176, 480, nov)];
  it('마감 달보다 뒤에 들어온 줄은 그 달 몫', () => {
    const sp = splitLate(lines, req, null);
    expect(sp.baseLines.map((l) => l.itemId)).toEqual(['A']);
    expect(sp.late.map((x) => [x.month, x.amount])).toEqual([['2026-11', 84480]]);
  });
  it('마감 달을 안 정했으면 가르지 않는다', () => {
    expect(splitLate(lines, { dueDate: 'x' }, null).late).toEqual([]);
  });
  it('이미 낸 돈이 전부를 덮으면(선결제·예전 2차) 가르지 않는다', () => {
    expect(splitLate(lines, req, [{ amount: 1000 + 84480 }]).late).toEqual([]);
    expect(splitLate(lines, req, [{}]).late).toEqual([]); // 금액 없는 옛 기록
  });
  it('본 몫만 냈으면 늦은 몫은 그대로 뗀다', () => {
    expect(splitLate(lines, req, [{ amount: 1000 }]).late).toHaveLength(1);
  });
  it('키·이름', () => {
    expect(lateKey('(주)형제전기', '2026-11')).toBe('(주)형제전기@2026-11');
    expect(monthLabel('2026-11')).toBe('11월분');
    expect(monthLabel('2026-01')).toBe('1월분');
  });
});

describe('마감 리스트 · 자동 정산', () => {
  const sup = { id: 's1', name: '형제' };
  const master = [
    { id: 'A', defaultSupplierId: 's1' },
    { id: 'B', defaultSupplierId: 's1' },
  ];
  const p = (extra = {}) => ({
    id: 'p1',
    title: 'M 10월',
    status: 'received',
    siteId: 'x',
    items: [L('A', 10, 100, oct), L('B', 176, 480, nov)],
    paymentRequested: { 형제: req },
    ...extra,
  });
  it('10월 마감에는 10월 입고분만, 11월 마감에 늦은 몫 한 줄', () => {
    const o = closingRowsOf(p(), master, [sup], 2026, 10);
    expect(o.map((r) => [r.key, r.amount])).toEqual([['po:p1:형제', 1000]]);
    const n = closingRowsOf(p(), master, [sup], 2026, 11);
    expect(n.map((r) => [r.key, r.amount, r.requested, r.late])).toEqual([['po:p1:형제@2026-11', 84480, false, true]]);
  });
  it('본 몫을 냈어도 늦은 몫이 남으면 정산 안 됨', () => {
    const paid = p({ supplierPaid: { 형제: [{ amount: 1000 }] } });
    expect(unpaidSuppliers(paid, master, [sup])).toEqual(['형제 11월분']);
    const both = p({ supplierPaid: { 형제: [{ amount: 1000 }], '형제@2026-11': [{ amount: 84480 }] } });
    expect(unpaidSuppliers(both, master, [sup])).toEqual([]);
  });
});
