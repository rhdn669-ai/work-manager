// 정역 자동 (2026-09-04 대표님 「끝자리 짝수는 정, 홀수는 역 자동 입력」)
import { describe, it, expect } from 'vitest';
import { autoDir, withAutoDir, recompute, dirLocked } from '../../src/domain/production';

describe('정역 자동', () => {
  it('호기 이름 맨 뒷자리 숫자로 — 짝수 정, 홀수 역', () => {
    expect(autoDir('YS-TEPS0926273')).toBe('역');
    expect(autoDir('YS-TEPS0926274')).toBe('정');
    expect(autoDir('H0123-2 정')).toBe('정');
    expect(autoDir('')).toBe('');
    expect(autoDir('ABC')).toBe('');
  });
  it('프로젝트가 든 저장이면 번호 홀짝이 손으로 준 정역보다 먼저다 (2026-10-19 대표님 「버튼 눌러도 안바뀌게」)', () => {
    expect(withAutoDir({ 프로젝트: 'YS-1' })).toEqual({ 프로젝트: 'YS-1', 정역: '역' });
    expect(withAutoDir({ 프로젝트: 'YS-2', 정역: '역' })).toEqual({ 프로젝트: 'YS-2', 정역: '정' });
    expect(withAutoDir({ 프로젝트: 'ABC', 정역: '역' })).toEqual({ 프로젝트: 'ABC', 정역: '역' });
    expect(withAutoDir({ 납기: '2026-09-10' })).toEqual({ 납기: '2026-09-10' });
  });
  it('읽을 때도 번호를 따른다 — 예전에 잘못 저장된 232 역 → 정', () => {
    expect(recompute({ 프로젝트: 'YS-TEPS0926232', 정역: '역' }).정역).toBe('정');
    expect(recompute({ 프로젝트: 'ABC', 정역: '역' }).정역).toBe('역');
    expect(dirLocked({ 프로젝트: 'YS-TEPS0926232' })).toBe(true);
    expect(dirLocked({ 프로젝트: 'ABC' })).toBe(false);
  });
});
