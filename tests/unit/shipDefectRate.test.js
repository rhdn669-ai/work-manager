import { describe, it, expect } from 'vitest';
import { shipDefectRate } from '../../src/domain/productionQuality';

// 출하 불량률 — 그 기간에 나간 호기 «전체»가 분모 (2026-11-14 대표님 「해당하는 기간에 전체 호기로」)
const win = { from: '2026-11-01', to: '2026-11-30' };
// 판넬 검수 구조 그대로 — 검수.차1.공정비고[BOX].항목[]
const withDefects = (spec) => ({
  검수: {
    차1: {
      공정비고: Object.fromEntries(
        Object.entries(spec).map(([box, n]) => [
          box,
          { 항목: Array.from({ length: n }, (_, i) => ({ 내용: `불량${i}`, 일자: '2026-11-03' })) },
        ]),
      ),
    },
  },
});

describe('shipDefectRate', () => {
  it('불량 없는 호기도 분모에 든다', () => {
    const panels = [
      { id: 'a', 회사: '메티스', 출하: '2026-11-05' },
      { id: 'b', 회사: '메티스', 출하: '2026-11-06' },
    ];
    const r = shipDefectRate(panels, win);
    expect(r.units).toBe(2);
    expect(r.inspected).toBe(12);
    expect(r.defective).toBe(0);
    expect(r.rate).toBe(0);
  });

  it('회사마다 기준 날짜 — 메티스 출하일, 디에이치 I/O CHECK', () => {
    const panels = [
      { id: 'a', 회사: '메티스', 출하: '2026-10-30', ioCheck: '2026-11-02' }, // 출하가 10월 → 빠짐
      { id: 'b', 회사: '디에이치', 출하: '2026-12-01', ioCheck: '2026-11-10' }, // I/O CHECK 11월 → 듦
    ];
    const r = shipDefectRate(panels, win);
    expect(r.units).toBe(1);
    expect(shipDefectRate(panels, win, '메티스').units).toBe(0);
    expect(shipDefectRate(panels, win, '디에이치').units).toBe(1);
  });

  it('출하·I/O CHECK 가 비었으면 출고완료일, 강제 종결은 뺀다', () => {
    const panels = [
      { id: 'a', 회사: '디에이치', 출고완료일: '2026-11-11' },
      { id: 'b', 회사: '메티스', 출고완료일: '2026-11-08' },
      { id: 'c', 회사: '디에이치', 출고완료일: '2026-11-15', 강제종결: { at: '2026-11-15', by: 'x' } },
    ];
    expect(shipDefectRate(panels, win).units).toBe(2);
  });

  it('날짜 없는 호기는 아직 안 나간 것 — 세지 않는다', () => {
    expect(shipDefectRate([{ id: 'a', 회사: '메티스' }], win).units).toBe(0);
  });

  it('대표님 예시 — 40대 중 2대 불량(BOX 3칸) → 1.25%', () => {
    const panels = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, 회사: '메티스', 출하: '2026-11-10' }));
    Object.assign(panels[0], withDefects({ 'L/D BOX': 1, 'S/D BOX': 1 }));
    Object.assign(panels[1], withDefects({ 'H/T BOX 상': 3 })); // 한 BOX 3건 → 1칸
    const r = shipDefectRate(panels, win);
    expect(r.units).toBe(40);
    expect(r.inspected).toBe(240);
    expect(r.defective).toBe(3);
    expect(r.rate).toBe(1.25);
  });
});
