import { describe, it, expect } from 'vitest';
import { renderPoMailBody, DEFAULT_PO_MAIL_TEMPLATE } from '../../src/utils/poMailBody';

describe('발주 메일 공통 문구 (2026-10-14)', () => {
  it('비어 있으면 기본 문구, {보내는 사람} 자리는 회사 줄로 바뀐다', () => {
    const out = renderPoMailBody('', '');
    expect(out).toContain('안녕하세요.');
    expect(out).toContain('주식회사 아이오피엔');
    expect(out).not.toContain('{보내는 사람}');
    expect(DEFAULT_PO_MAIL_TEMPLATE).toContain('{보내는 사람}');
  });
  it('등록한 문구를 그대로 쓰고 자리 표시가 여러 번이어도 모두 바꾼다', () => {
    const out = renderPoMailBody('{보내는 사람}\n발주드립니다.\n{보내는 사람}', '');
    expect(out.split('주식회사 아이오피엔').length - 1).toBe(2);
    expect(out).toContain('발주드립니다.');
  });
});

describe('예전에 자동으로 채워진 본문 (2026-10-14)', () => {
  it('기본 문구 그대로면 비운 것으로 본다 — 사람이 고친 글은 그대로', async () => {
    const { isAutoFilledBody, renderPoMailBody: r } = await import('../../src/utils/poMailBody');
    expect(isAutoFilledBody(r('', ''), [])).toBe(true);
    expect(isAutoFilledBody('', [])).toBe(true);
    expect(isAutoFilledBody('이번 건은 급합니다', [])).toBe(false);
  });
});
