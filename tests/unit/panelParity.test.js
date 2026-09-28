import { describe, it, expect } from 'vitest';
import { parityOf } from '../../src/domain/panelParity';

describe('호기 홀짝 (2026-09-28 대표님 「짝수,홀수 호기만 표시하기 필터」)', () => {
  it('프로젝트 끝 번호로 가른다', () => {
    expect(parityOf({ 프로젝트: 'YS-TEPS0926467' })).toBe('odd');
    expect(parityOf({ 프로젝트: 'YS-TEPS0926468' })).toBe('even');
    expect(parityOf({ 프로젝트: 'YS-TEPS0926230' })).toBe('even');
  });
  it('프로젝트에 번호가 없으면 호기 칸을 본다', () => {
    expect(parityOf({ 프로젝트: '메티스', 호기: '3' })).toBe('odd');
  });
  it('번호를 못 읽으면 null — 홀·짝 어디에도 안 들어간다', () => {
    expect(parityOf({ 프로젝트: '' })).toBe(null);
    expect(parityOf({})).toBe(null);
  });
});
