import { describe, it, expect } from 'vitest';
import { shortageSummary } from '../../src/domain/shortagePrint';

// 2026-09-28 「호기 범위에 어떤 자재가 부족한지 … 발주서를 작성」
const rows = [
  { id: 'r1', box: 'P/W BOX', itemId: 'cable', name: '케이블', qty: 3, supplyType: '' },
  { id: 'r2', box: 'H/T BOX 상', itemId: 'cable', name: '케이블', qty: 2, supplyType: '' },
  { id: 'r3', box: 'P/W BOX', itemId: 'lan', name: 'LAN', qty: 1, supplyType: 'free' },
  { id: 'r4', box: 'P/W BOX', itemId: 'bolt', name: '볼트', qty: 4, supplyType: '' },
];
const p1 = { id: 'a', 프로젝트: 'YS-TEPS0926467' };
const p2 = { id: 'b', 프로젝트: 'YS-TEPS0926468' };
const entries = [
  { panel: p1, rows, mats: { 'P/W BOX': { r1: { qty: 1 }, r4: { qty: 4 } }, 'H/T BOX 상': {} } },
  { panel: p2, rows, mats: { 'P/W BOX': { r1: { qty: 3 }, r4: { skip: true } }, 'H/T BOX 상': { r2: { qty: 1 } } } },
];
const boxes = ['P/W BOX', 'H/T BOX 상'];

describe('부족 합계(발주용)', () => {
  const s = shortageSummary(entries, new Set(['paid', 'free']), boxes);
  it('같은 품목은 BOX·호기를 더하고, 부족한 품목만', () => {
    const cable = s.find((x) => x.name === '케이블');
    // 467: P/W 2 + H/T 2 = 4, 468: P/W 0 + H/T 1 = 1
    expect(cable.lack).toBe(5);
    expect(cable.per).toEqual([
      { panelId: 'a', unit: '467', lack: 4 },
      { panelId: 'b', unit: '468', lack: 1 },
    ]);
    expect(s.find((x) => x.name === '볼트')).toBeUndefined(); // 다 들어왔거나 제외
  });
  it('갈래는 따로 — 도급 먼저', () => {
    expect(s.map((x) => [x.kind, x.name])).toEqual([
      ['paid', '케이블'],
      ['free', 'LAN'],
    ]);
  });
  it('고르지 않은 갈래는 빠진다', () => {
    expect(shortageSummary(entries, new Set(['free']), boxes).map((x) => x.name)).toEqual(['LAN']);
  });
});
