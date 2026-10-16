import { describe, it, expect } from 'vitest';
import { retypeDefects } from '../../src/domain/defectTypes';

const insp = () => ({
  공정작업자: {},
  차1: {
    공정비고: {
      BOX: { 항목: [{ 유형: '케이블' }, { 유형: '오배선' }] },
      MP: { 항목: [{ 유형: '케이블', 하위: 'PLC' }] },
    },
  },
  차2: { 공정비고: { BOX: { 항목: [{ 유형: '케이블' }] } } },
});

describe('불량 유형 옮기기 (2026-10-16 대표님)', () => {
  it('to 가 없으면 세기만 한다', () => {
    const x = insp();
    expect(retypeDefects(x, '케이블')).toBe(3);
    expect(x.차1.공정비고.BOX.항목[0].유형).toBe('케이블');
  });
  it('1·2차, 모든 BOX 의 그 유형만 바꾼다', () => {
    const x = insp();
    expect(retypeDefects(x, '케이블', '배선정리')).toBe(3);
    expect(x.차1.공정비고.MP.항목[0].유형).toBe('배선정리');
    expect(x.차2.공정비고.BOX.항목[0].유형).toBe('배선정리');
    expect(x.차1.공정비고.BOX.항목[1].유형).toBe('오배선');
  });
  it('빈 검수·이상한 칸은 0', () => {
    expect(retypeDefects(undefined, '케이블', '오배선')).toBe(0);
    expect(retypeDefects({ 차1: { 공정비고: { BOX: { 항목: null } } } }, '케이블')).toBe(0);
  });
});
