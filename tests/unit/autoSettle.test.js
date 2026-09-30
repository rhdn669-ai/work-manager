import { describe, it, expect } from 'vitest';
import { unpaidSuppliers, readyToSettle } from '../../src/domain/autoSettle';

const suppliers = [
  { id: 'A', name: '가업체' },
  { id: 'B', name: '나업체' },
];
const itemMaster = [
  { id: 'i1', name: '케이블', defaultSupplierId: 'A' },
  { id: 'i2', name: '볼트', defaultSupplierId: 'B' },
];
const base = (over = {}) => ({
  id: 'P1',
  status: 'received',
  siteId: 'S1',
  items: [
    { itemId: 'i1', name: '케이블', qty: 10, receivedQty: 10, unitPrice: 100 },
    { itemId: 'i2', name: '볼트', qty: 5, receivedQty: 5, unitPrice: 200 },
  ],
  ...over,
});

describe('자동 정산 판정', () => {
  it('두 업체 다 전액 결제 → 정산', () => {
    const p = base({ supplierPaid: { 가업체: [{ amount: 1000 }], 나업체: [{ amount: 1000 }] } });
    expect(unpaidSuppliers(p, itemMaster, suppliers)).toEqual([]);
    expect(readyToSettle(p, itemMaster, suppliers, {})).toBe(true);
  });
  it('한 업체 미결제 → 그 업체가 남음', () => {
    const p = base({ supplierPaid: { 가업체: [{ amount: 1000 }] } });
    expect(unpaidSuppliers(p, itemMaster, suppliers)).toEqual(['나업체']);
    expect(readyToSettle(p, itemMaster, suppliers, {})).toBe(false);
  });
  it('일부만 결제(회차) → 남음, 옛 기록(금액 없음)은 전액으로 본다', () => {
    expect(
      unpaidSuppliers(base({ supplierPaid: { 가업체: [{ amount: 400 }], 나업체: [{}] } }), itemMaster, suppliers),
    ).toEqual(['가업체']);
  });
  it('마감에서 고친 확정 금액만큼 냈으면 끝', () => {
    const p = base({ supplierPaid: { 가업체: [{ amount: 900 }], 나업체: [{ amount: 1000 }] } });
    const confirmed = { 'po:P1:가업체': { confirmed: true, amount: 900 } };
    expect(readyToSettle(p, itemMaster, suppliers, confirmed)).toBe(true);
    expect(readyToSettle(p, itemMaster, suppliers, {})).toBe(false);
  });
  it('전체입고가 아니거나 귀속 프로젝트가 없으면 안 한다', () => {
    const paid = { 가업체: [{ amount: 1000 }], 나업체: [{ amount: 1000 }] };
    expect(readyToSettle(base({ status: 'partial', supplierPaid: paid }), itemMaster, suppliers, {})).toBe(false);
    expect(readyToSettle(base({ siteId: '', supplierPaid: paid }), itemMaster, suppliers, {})).toBe(false);
  });
  it('품목에 업체가 없으면 발주서 구매처 몫으로 센다', () => {
    const p = {
      id: 'P2',
      status: 'received',
      siteId: 'S1',
      supplierId: 'A',
      items: [{ name: '직접 적은 품목', qty: 2, receivedQty: 2, unitPrice: 500 }],
    };
    expect(unpaidSuppliers(p, itemMaster, suppliers)).toEqual(['가업체']);
    expect(unpaidSuppliers({ ...p, supplierPaid: { 가업체: [{ amount: 1000 }] } }, itemMaster, suppliers)).toEqual([]);
  });
});
