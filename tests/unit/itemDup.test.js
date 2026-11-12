import { describe, it, expect } from 'vitest';
import { findDupItems, dupOf, bomTwinId } from '../../src/domain/itemDup';

describe('BOM 쌍둥이 품목 — 발주서가 어느 쪽을 골라도 BOM 통으로', () => {
  const rows = [
    { itemId: 'relay-bom', name: 'Relay', spec: 'G6B-4BND DC24V', drawingNo: '3509-001017' },
    { itemId: 'cable-1', name: '케이블 베어', spec: 'DUCT CABLE', drawingNo: '6731-000269' },
    { itemId: 'cable-2', name: '케이블 베어', spec: 'DUCT CABLE', drawingNo: '6731-000270' },
  ];
  it('BOM 에 있는 품목이면 그대로', () => {
    expect(bomTwinId(rows, 'relay-bom', {})).toBe('relay-bom');
  });
  it('BOM 에 없는 겹친 품목은 BOM 쪽으로 (G6B-4BND 사고)', () => {
    expect(bomTwinId(rows, 'relay-dup', { name: 'Relay', spec: 'G6B-4BND DC24V', drawingNo: '' })).toBe('relay-bom');
  });
  it('도번이 다르면 다른 물건 — 그대로', () => {
    expect(bomTwinId(rows, 'x', { name: 'Relay', spec: 'G6B-4BND DC24V', drawingNo: '9999' })).toBe('x');
  });
  it('후보가 둘이면 어느 쪽인지 모르니 그대로', () => {
    expect(bomTwinId(rows, 'x', { name: '케이블 베어', spec: 'DUCT CABLE' })).toBe('x');
  });
  it('품명·도번이 같으면 규격 글자가 달라도 BOM 쪽으로 (FERRITE CORE 대·소)', () => {
    const r = [{ itemId: 'core-bom', name: 'FERRITE CORE', spec: 'ZCAT3035-1330', drawingNo: '3301-001110' }];
    expect(bomTwinId(r, 'core-dup', { name: 'FERRITE CORE', spec: 'ZCAT3035-1330 대', drawingNo: '3301-001110' })).toBe(
      'core-bom',
    );
  });
  it('품명을 모르면 그대로', () => {
    expect(bomTwinId(rows, 'x', null)).toBe('x');
  });
});

describe('겹치는 품목', () => {
  it('품명·규격이 같고 한쪽 도번이 비면 잡는다 (G6B-4BND 사고)', () => {
    const items = [
      { id: 'a', name: 'Relay', spec: 'G6B-4BND DC24V', drawingNo: '3509-001017' },
      { id: 'b', name: 'Relay ', spec: 'g6b-4bnd  dc24v', drawingNo: '' },
    ];
    const g = findDupItems(items);
    expect(g).toHaveLength(1);
    expect(g[0].kind).toBe('name');
    expect(g[0].list.map((x) => x.id)).toEqual(['a', 'b']);
  });
  it('도번이 모두 다르면 다른 물건이다 (케이블 베어)', () => {
    const items = [
      { id: 'a', name: '케이블 베어', spec: 'DUCT CABLE', drawingNo: '6731-000269' },
      { id: 'b', name: '케이블 베어', spec: 'DUCT CABLE', drawingNo: '6731-000270' },
    ];
    expect(findDupItems(items)).toEqual([]);
  });
  it('도번이 같으면 품명이 달라도 잡고, 같은 묶음을 두 번 내지 않는다', () => {
    const items = [
      { id: 'a', name: 'FERRITE CORE', spec: '대', drawingNo: '3301-001110' },
      { id: 'b', name: 'FERRITE CORE', spec: '대', drawingNo: '3301-001110' },
    ];
    const g = findDupItems(items);
    expect(g).toHaveLength(1);
    expect(g[0].kind).toBe('drawing');
  });
  it('둘 다 도번이 없어도 잡는다', () => {
    const items = [
      { id: 'a', name: '서포터', spec: '' },
      { id: 'b', name: '서포터', spec: '' },
      { id: 'c', name: '', spec: '' },
      { id: 'd', name: '', spec: '' },
    ];
    expect(findDupItems(items)).toHaveLength(1);
  });
  it('dupOf — 겹친 상대만 돌려준다', () => {
    const items = [
      { id: 'a', name: 'Relay', spec: 'X', drawingNo: '1' },
      { id: 'b', name: 'Relay', spec: 'X' },
      { id: 'c', name: 'SMPS', spec: 'Y' },
    ];
    expect(dupOf(items, { id: 'b' }).map((x) => x.id)).toEqual(['a']);
    expect(dupOf(items, { id: 'c' })).toBeNull();
  });
});
