import { describe, it, expect } from 'vitest';
import { needsOff } from '../../src/utils/noAutofill';

// 가짜 칸 — 브라우저 없이 판단만 본다
const el = (tagName, attrs = {}) => ({
  tagName,
  type: attrs.type,
  hasAttribute: (k) => k in attrs,
});

describe('입력칸 자동완성 끄기 (2026-09-28 「키보드 위에 비번 카드 주소 뜨는거 안뜨게」)', () => {
  it('숫자·글자 칸과 긴 글 칸에는 붙인다', () => {
    expect(needsOff(el('INPUT', { type: 'number' }))).toBe(true);
    expect(needsOff(el('INPUT', {}))).toBe(true);
    expect(needsOff(el('TEXTAREA'))).toBe(true);
  });
  it('이미 정해 둔 칸(로그인 등)은 건드리지 않는다', () => {
    expect(needsOff(el('INPUT', { autocomplete: 'current-password' }))).toBe(false);
  });
  it('비밀번호·체크·파일 칸과 입력칸 아닌 것은 건너뛴다', () => {
    expect(needsOff(el('INPUT', { type: 'password' }))).toBe(false);
    expect(needsOff(el('INPUT', { type: 'checkbox' }))).toBe(false);
    expect(needsOff(el('INPUT', { type: 'file' }))).toBe(false);
    expect(needsOff(el('DIV'))).toBe(false);
  });
});
