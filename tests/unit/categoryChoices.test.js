import { describe, it, expect } from 'vitest';
import { categoryChoices, mapPrintItems } from '../../src/utils/purchaseOrder';

describe('분류 고르기', () => {
  it('쉼표로 나뉜 값은 고르기가 된다', () => {
    expect(categoryChoices('BU, BK, OR, RD, G/Y')).toEqual(['BU', 'BK', 'OR', 'RD', 'G/Y']);
  });
  it('괄호 안 쉼표는 나누지 않는다 · 하나뿐이면 고르기가 아니다', () => {
    expect(categoryChoices('히터하 밑판(SMPS,부스바)고정')).toEqual([]);
    expect(categoryChoices('케이블')).toEqual([]);
    expect(categoryChoices('')).toEqual([]);
  });
  it('고른 값은 발주서 규격과 따로 실려 규격 칸 앞에 찍힌다', () => {
    const [ln] = mapPrintItems(
      [{ itemId: 'i1', name: '케이블', pick: 'BK' }],
      [{ id: 'i1', spec: 'UL 1015 22 AWG x 2C' }],
      [],
    );
    expect(ln._spec).toBe('UL 1015 22 AWG x 2C');
    expect(ln._pick).toBe('BK');
    const [plain] = mapPrintItems([{ itemId: 'i1', name: '케이블' }], [{ id: 'i1', spec: 'UL 1015 22 AWG x 2C' }], []);
    expect(plain._spec).toBe('UL 1015 22 AWG x 2C');
    expect(plain._pick).toBe('');
  });
});
