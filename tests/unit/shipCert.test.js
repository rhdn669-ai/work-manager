import { describe, it, expect } from 'vitest';
import {
  hasShipCert,
  shipExtraKeys,
  shipPhotoCount,
  missingShipCert,
  shipBoxesOf,
  shipCertKeys,
} from '../../src/domain/production';

// 출고사진 — 성적서 고정 칸 · 나머지는 추가 사진 (2026-10-27 대표님)
describe('출고 성적서', () => {
  const p = {
    회사: '디에이치',
    출고사진: {
      'P/W BOX': {
        성적서: 'u0',
        성적서_정보: { by: 'a' },
        추가_2: 'u2',
        전면: 'u1',
        전면_정보: { by: 'a' },
        추가_1: 'u3',
      },
      'H/T BOX 상': { 전면: 'u4' },
    },
  };

  it('성적서는 사진 수에 안 들고, 예전 면 → 추가 순서', () => {
    expect(hasShipCert(p, 'P/W BOX')).toBe(true);
    expect(shipExtraKeys(p, 'P/W BOX')).toEqual(['전면', '추가_1', '추가_2']);
    expect(shipPhotoCount(p, 'P/W BOX')).toBe(3);
  });

  it('성적서 없는 BOX 를 출고 전에 짚는다 — MP 는 대상 아님', () => {
    expect(shipBoxesOf(p)).not.toContain('MP');
    // 디에이치는 성적서 등록 과정이 없다 (2026-11-02) — 메티스로 본다(ROBOT 은 대상 아님)
    expect(missingShipCert({ ...p, 회사: '메티스' })).toEqual(['H/T BOX 상', 'H/T BOX 하', 'L/D BOX', 'S/D BOX']);
    expect(missingShipCert(p)).toEqual([]);
  });

  it('메티스는 ROBOT 도 대상이 아니다', () => {
    expect(shipBoxesOf({ 회사: '메티스' })).not.toContain('ROBOT');
  });

  it('성적서 여러 쪽 — 첫 장이 먼저, 사진 수에는 안 든다 (2026-10-28)', () => {
    const q = {
      출고사진: {
        'P/W BOX': {
          '성적서#20': 'c3',
          '성적서#3': 'c2',
          '성적서#3_정보': { by: 'a' },
          성적서: 'c1',
          추가_1: 'p1',
        },
        'L/D BOX': { '성적서#5': 'only-later-page' },
      },
    };
    expect(shipCertKeys(q, 'P/W BOX')).toEqual(['성적서', '성적서#3', '성적서#20']);
    expect(shipExtraKeys(q, 'P/W BOX')).toEqual(['추가_1']);
    // 첫 장을 지웠어도 다른 쪽이 남아 있으면 등록된 것
    expect(hasShipCert(q, 'L/D BOX')).toBe(true);
  });
});
