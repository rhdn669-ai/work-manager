// 판넬 ↔ BOM 연결 (2026-09-03 대표님 「호기별로 자재 사급 도급 리스트」).
import { describe, it, expect } from 'vitest';
import {
  CHECKABLE_BOXES,
  hasBomLink,
  makeBomLink,
  siblingsForCopy,
  bomRowsForBox,
  defaultBomProjectId,
  variantOptionsFor,
  variantLabelOf,
  typePatchFor,
  panelUsesRow,
  panelNeedOf,
} from '../../src/domain/panelBom';
import { BOX_OPTIONS } from '../../src/domain/boxes';

describe('연결 값', () => {
  // 차례가 BOM 표와 어긋나 있어서 같은 자재를 두 화면에서 다른 순서로 찾아야 했다
  // (2026-09-22 대표님 「재고 호기 체크쪽도 bom이랑 순서 맞춰줄수있음?」)
  it('체크 대상 차례는 BOM 표와 같다', () => {
    expect(CHECKABLE_BOXES).toEqual(BOX_OPTIONS);
  });
  it('준비작업·LOCAL·MP 가 모두 체크 대상이다 (2026-09-05 대표님 「리스트에 MP 가 없네」)', () => {
    for (const b of ['준비작업', 'LOCAL', 'MP', 'P/W BOX']) expect(CHECKABLE_BOXES).toContain(b);
  });
  it('프로젝트가 없으면 연결이 아니다', () => {
    expect(makeBomLink({})).toBeNull();
    expect(hasBomLink({ bomLink: null })).toBe(false);
    expect(hasBomLink({ bomLink: { projectId: 'x' } })).toBe(true);
  });
  it('형태를 고정한다 — 빈 값은 빈 문자열, 이름은 다듬는다', () => {
    expect(makeBomLink({ projectId: 'p1', projectName: ' 프로버 ', variantKey: undefined })).toEqual({
      projectId: 'p1',
      projectName: '프로버',
      variantKey: '',
      variantLabel: '',
    });
  });
});

describe('같은 프로젝트 호기에 복사', () => {
  const me = { id: 'a', 회사: '메티스', 프로젝트: 'YS-TEPS', bomLink: { projectId: 'p1', variantKey: 'v1' } };
  const panels = [
    me,
    { id: 'b', 회사: '메티스', 프로젝트: 'YS-TEPS' }, // 대상
    { id: 'c', 회사: '메티스', 프로젝트: 'YS-TEPS', bomLink: { projectId: 'p1', variantKey: 'v1' } }, // 이미 같음
    { id: 'd', 회사: '메티스', 프로젝트: 'YS-TEPS', bomLink: { projectId: 'p1', variantKey: 'v2' } }, // 타입 다름 → 대상
    { id: 'e', 회사: '디에이치', 프로젝트: 'YS-TEPS' }, // 회사 다름
    { id: 'f', 회사: '메티스', 프로젝트: 'OTHER' }, // 프로젝트 다름
  ];
  it('같은 회사의 다른 호기 가운데 아직 같은 연결이 아닌 것 — 프로젝트명은 안 본다', () => {
    // 실제 데이터는 호기마다 프로젝트명이 다르다(YS-TEPS0926165 · …167). 이름으로 묶으면 아무도 안 잡힌다
    expect(siblingsForCopy(panels, me).map((q) => q.id)).toEqual(['b', 'd', 'f']);
  });
  it('자기 자신은 빠진다', () => {
    expect(siblingsForCopy([me], me)).toEqual([]);
  });
});

describe('BOX 로 BOM 줄 고르기', () => {
  const rows = [
    { id: 1, box: 'P/W BOX' },
    { id: 2, box: 'H/T BOX 상' },
    { id: 3, box: ' P/W BOX ' },
    { id: 4, box: '' },
  ];
  it('이름이 같은 줄만 — 앞뒤 공백은 넘어간다', () => {
    expect(bomRowsForBox(rows, 'P/W BOX').map((r) => r.id)).toEqual([1, 3]);
  });
  it('BOX 가 빈 줄은 어느 BOX 에도 안 잡힌다', () => {
    expect(bomRowsForBox(rows, '').map((r) => r.id)).toEqual([4]);
    expect(bomRowsForBox(rows, 'ROBOT')).toEqual([]);
  });
});

describe('자재 칸의 타입 선택', () => {
  const projects = [
    {
      id: 'P',
      name: '프로버',
      variants: [
        { key: 'vT', label: 'T5391 / MT8311' },
        { key: 'vM', label: 'M7H' },
      ],
    },
    { id: 'Q', name: '다른', variants: [] },
  ];
  it('회사 기본 프로젝트 = 가장 많이 연결한 것', () => {
    expect(
      defaultBomProjectId([
        { bomLink: { projectId: 'P' } },
        { bomLink: { projectId: 'P' } },
        { bomLink: { projectId: 'Q' } },
      ]),
    ).toBe('P');
    expect(defaultBomProjectId([{}, {}])).toBe('');
  });
  it('한 대도 안 붙은 회사는 이름에 회사가 들어간 BOM 을 기본으로 (디에이치 연동 안 되던 것)', () => {
    const list = [
      { id: 'M', name: '프로버 (메티스)', variants: [] },
      { id: 'D', name: '프로버 (디에이치)', variants: [] },
    ];
    expect(defaultBomProjectId([{}, {}], list, '디에이치')).toBe('D');
    expect(defaultBomProjectId([{}, {}], list, '메티스')).toBe('M');
    // 이미 붙어 있으면 그쪽이 이긴다 — 회사 이름 짐작은 «마지막 수단»이다
    expect(defaultBomProjectId([{ bomLink: { projectId: 'M' } }], list, '디에이치')).toBe('M');
    // 짝이 없으면 빈 값 (예전처럼 글자로 적는 화면으로 간다)
    expect(defaultBomProjectId([{}], list, '없는회사')).toBe('');
  });
  it('연결된 프로젝트의 타입, 없으면 기본 프로젝트의 타입', () => {
    expect(variantOptionsFor({ bomLink: { projectId: 'P' } }, projects, '').options.map((o) => o.label)).toEqual([
      'T5391 / MT8311',
      'M7H',
    ]);
    expect(variantOptionsFor({}, projects, 'P').options).toHaveLength(2);
    expect(variantOptionsFor({}, projects, '').options).toEqual([]);
  });
  it('자재 글자를 넣으면 같은 BOM 타입에 저절로 연결 — T5391 → T5391 / MT8311', () => {
    const p = typePatchFor({}, 'T5391', projects, 'P');
    expect(p.자재).toBe('T5391 / MT8311');
    expect(p.bomLink).toMatchObject({ projectId: 'P', variantKey: 'vT', variantLabel: 'T5391 / MT8311' });
    expect(typePatchFor({}, 'M7HSV', projects, 'P').bomLink.variantKey).toBe('vM');
    // BOM 에 없는 타입은 글자만
    expect(typePatchFor({}, 'RND 520', projects, 'P')).toEqual({ 자재: 'RND 520' });
    expect(typePatchFor({}, '', projects, 'P')).toEqual({});
  });
  it('칸 글자는 연결된 타입이 우선, 없으면 손으로 적은 자재', () => {
    expect(variantLabelOf({ 자재: 'T5391', bomLink: { variantLabel: 'M7H' } })).toBe('M7H');
    expect(variantLabelOf({ 자재: 'T5391' })).toBe('T5391');
  });
});

import { isOutOfScope, rowsForPanel } from '../../src/domain/panelBom';

// 2026-09-21 「정방향 제외」가 「정·역 개별 체크」로 넓어졌다 — 옛 skipForward 는 «역만»으로 읽힌다
describe('정·역 — 옛 skipForward 줄과 호기의 정역', () => {
  const rowA = { id: 'a', skipForward: true };
  const rowB = { id: 'b' };
  const fwd = { 정역: '정', bomLink: { variantKey: '' } };
  const rev = { 정역: '역', bomLink: { variantKey: '' } };

  it('정방향 호기에서만 빠진다', () => {
    expect(isOutOfScope(rowA, fwd)).toBe(true);
    expect(isOutOfScope(rowA, rev)).toBe(false);
    expect(isOutOfScope(rowB, fwd)).toBe(false);
  });

  it('호기가 쓰는 줄 — 타입에 맞고 방향이 맞는 것', () => {
    const rows = [rowA, rowB, { id: 'c', variantKeys: ['vX'] }, { id: 'd', variantKeys: ['vY'] }];
    expect(rowsForPanel(rows, fwd).map((r) => r.id)).toEqual(['b', 'c', 'd']);
    expect(rowsForPanel(rows, rev).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(rowsForPanel(rows, { 정역: '정', bomLink: { variantKey: 'vX' } }).map((r) => r.id)).toEqual(['b', 'c']);
  });
});

// 2026-11-02 대표님 「이미 입고된 호기, 필요없는호기도 목록에뜨네」 — 상대 호기 목록이 타입별 수량·방향을 본다
describe('panelUsesRow · panelNeedOf', () => {
  // 실데이터 모양: D106-60174B 줄 — 역방향 전용, M7H 0 · T5391 1
  const row = { id: 'r', qty: 1, dirs: ['역'], variantKeys: [], qtyByVariant: { vM7H: 0, vT5391: 1 } };
  const pan = (vk, d) => ({ 정역: d, bomLink: { variantKey: vk } });
  it('타입별 수량 0 인 타입은 안 쓴다', () => {
    expect(panelUsesRow(row, pan('vM7H', '역'))).toBe(false);
  });
  it('반대 방향 전용 줄은 안 쓴다', () => {
    expect(panelUsesRow(row, pan('vT5391', '정'))).toBe(false);
  });
  it('타입·방향이 맞으면 쓰고, 필요 수량은 그 타입 값', () => {
    expect(panelUsesRow(row, pan('vT5391', '역'))).toBe(true);
    expect(panelNeedOf({ ...row, qtyByVariant: { vT5391: 3 } }, pan('vT5391', '역'))).toBe(3);
  });
});
