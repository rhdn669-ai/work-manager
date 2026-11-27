import { describe, it, expect } from 'vitest';
import {
  laborRows,
  applyLaborChange,
  revenueMissingSites,
  payeeOf,
  validVendorName,
  laborKey,
  vatOf,
} from '../../src/domain/laborClosing';
import { applyConfirm } from '../../src/domain/marginClosing';

const sites = [
  { id: 's1', name: '메티스 프로버' },
  { id: 's2', name: 'DH 프로버' },
  { id: 'hq', name: '본사 업무', hideRevenue: true },
];
const freelancers = [
  { name: '김선옥', vendor: '' },
  { name: '이현나', vendor: '엔비에이' },
  { name: '서민주', vendor: '160000' }, // 단가가 소속 칸에 잘못 들어감
];
const items = [
  { siteId: 's1', itemType: 'vendor_case', vendor: '엔비에이', detail: '히터하부', amount: 1000 },
  { siteId: 's2', itemType: 'vendor_case', vendor: '엔비에이', detail: 'S/D BOX', amount: 500 },
  { siteId: 's1', itemType: 'freelancer', detail: '이현나', amount: 200 },
  { siteId: 's1', itemType: 'freelancer', detail: '김선옥', amount: 300 },
  { siteId: 's1', itemType: 'freelancer', detail: '서민주', amount: 100 },
  { siteId: 's1', itemType: 'daily', detail: '이미연', amount: 0 },
  { siteId: 's1', itemType: 'employee', detail: '직원', amount: 9999 }, // 직원 급여는 뺀다
];
const suppliers = [{ name: '엔비에이', paymentTermType: 'nextMonthEnd' }];

describe('받는 쪽', () => {
  it('소속 칸 오류 값은 소속으로 안 쓴다', () => {
    expect(validVendorName('160000')).toBe('');
    expect(validVendorName('?')).toBe('');
    expect(validVendorName(' 엔비에이 ')).toBe('엔비에이');
  });
  it('프리랜서는 소속 협력사, 없으면 사람', () => {
    const m = new Map(freelancers.map((f) => [f.name, f]));
    expect(payeeOf({ itemType: 'freelancer', detail: '이현나' }, m)).toEqual({
      payee: '엔비에이',
      payeeType: 'vendor',
    });
    expect(payeeOf({ itemType: 'freelancer', detail: '서민주' }, m)).toEqual({ payee: '서민주', payeeType: 'person' });
  });
});

describe('laborRows', () => {
  const rows = laborRows(items, { sites, freelancers, suppliers, year: 2026, month: 11 });
  const by = Object.fromEntries(rows.map((r) => [r.vendor, r]));
  it('받는 쪽 × 한 달 한 줄, 여러 현장 합산, 직원 제외', () => {
    expect(Object.keys(by).sort()).toEqual(['김선옥', '서민주', '엔비에이', '이미연'].sort());
    expect(by['엔비에이'].amount).toBe(1700);
    expect(by['엔비에이'].siteName).toBe('메티스 프로버 외 1');
    expect(by['엔비에이'].key).toBe(laborKey(2026, 11, '엔비에이'));
  });
  it('결제일 — 구매처 조건, 개인은 익월 10일, 미등록 표시', () => {
    expect(by['엔비에이'].payDue).toBe('2026-12-31');
    expect(by['엔비에이'].unregistered).toBe(false);
    expect(by['김선옥'].payDue).toBe('2026-12-10');
    const noSup = laborRows(items, { sites, freelancers, suppliers: [], year: 2026, month: 11 });
    const n = noSup.find((r) => r.vendor === '엔비에이');
    expect(n.unregistered).toBe(true);
    expect(n.payDue).toBe('2026-12-10');
  });
  it('0원 줄은 금액 없음으로 센다', () => {
    expect(by['이미연'].missing).toBe(1);
    expect(by['이미연'].amount).toBe(0);
  });
  it('개인은 부가세 없음', () => {
    const w = (n) => Math.round(n * 1.1);
    expect(vatOf(by['김선옥'], w)).toBe(300);
    expect(vatOf(by['엔비에이'], w)).toBe(1870);
  });
});

describe('확정 뒤 현장 금액 변경', () => {
  const row = laborRows(items, { sites, freelancers, suppliers, year: 2026, month: 11 }).find(
    (r) => r.vendor === '김선옥',
  );
  it('미확정으로 시작', () => {
    const [r] = applyLaborChange(applyConfirm([row], {}), {});
    expect(r.confirmed).toBe(false);
  });
  it('확정 금액 그대로면 확정 유지', () => {
    const c = { [row.key]: { confirmed: true, base: 300 } };
    const [r] = applyLaborChange(applyConfirm([row], c), c);
    expect(r.confirmed).toBe(true);
    expect(r.changed).toBeUndefined();
  });
  it('현장 금액이 바뀌면 다시 미확정 + 바뀜', () => {
    const c = { [row.key]: { confirmed: true, base: 250 } };
    const [r] = applyLaborChange(applyConfirm([row], c), c);
    expect(r.confirmed).toBe(false);
    expect(r.changed).toEqual({ from: 250, to: 300 });
  });
});

describe('매출 없음', () => {
  it('비용 있는데 매출 0인 현장, 숨긴 현장 제외', () => {
    const itemsBySite = { s1: [{ amount: 100 }], s2: [{ amount: 50 }], hq: [{ amount: 999 }] };
    const financesBySite = { s2: [{ type: 'expense', amount: 10 }] };
    const out = revenueMissingSites(sites, { itemsBySite, financesBySite, revenueSiteIds: ['s1'] });
    expect(out).toEqual([{ siteId: 's2', siteName: 'DH 프로버', cost: 60 }]);
  });
});
