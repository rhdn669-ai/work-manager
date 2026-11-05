// 디에이치 프로젝트 묶음 (2026-11-05 대표님)
import { describe, it, expect } from 'vitest';
import {
  parseGroupText,
  groupImportPlan,
  projectGroupsOf,
  sortInGroup,
  hasOursSide,
  hasPaidStock,
} from '../../src/domain/projectGroup';

describe('parseGroupText', () => {
  it('기본 꼴 — 설비호기 · 사양 · 자재 입고예정 · 프로젝트, 순번은 붙여넣은 차례', () => {
    expect(
      parseGroupText('YS-TEPS0926247\tT5391\t2026-10-28\tH1210Z_7\nYS-TEPS0926249 T5391 2026-10-28 H1210Z_7'),
    ).toEqual([
      { code: 'YS-TEPS0926247', spec: 'T5391', group: 'H1210Z_7', jet: '2026-10-28', seq: 1 },
      { code: 'YS-TEPS0926249', spec: 'T5391', group: 'H1210Z_7', jet: '2026-10-28', seq: 2 },
    ]);
  });
  it('종이 목록 그대로 붙여도 읽는다', () => {
    const t =
      'YS-TEPS0926247\tS202615000954-93\tPRIME\tT5391\t2026-10-28\tH1210Z_7\t6\nYS-TEPS1026133 S202615000812-06 SMART RND520 2026-10-19 H1213Z 1';
    expect(parseGroupText(t)).toEqual([
      { code: 'YS-TEPS0926247', spec: 'T5391', group: 'H1210Z_7', jet: '2026-10-28', seq: 6 },
      { code: 'YS-TEPS1026133', spec: 'RND520', group: 'H1213Z', jet: '2026-10-19', seq: 1 },
    ]);
  });
  it('네 칸만 · 머리줄은 건너뛴다', () => {
    expect(parseGroupText('설비코드 WBS 모델\nYS-TEPS0926297\tH1210Z10\t2026-11-05\t4')).toEqual([
      { code: 'YS-TEPS0926297', spec: '', group: 'H1210Z10', jet: '2026-11-05', seq: 4 },
    ]);
  });
});

describe('groupImportPlan · 차례', () => {
  const panels = [
    { id: 'a', 프로젝트: 'YS-TEPS0926247', 프로젝트묶음: 'H1210Z_7', JET: '2026-10-28', 순번: 6 },
    { id: 'b', 프로젝트: 'YS-TEPS0926249' },
  ];
  it('바뀐 것만 · 못 찾은 코드', () => {
    const plan = groupImportPlan(
      [
        { code: 'YS-TEPS0926247', group: 'H1210Z_7', jet: '2026-10-28', seq: 6 },
        { code: 'YS-TEPS0926249', group: 'H1210Z_7', jet: '2026-10-28', seq: 7 },
        { code: 'YS-TEPS0000001', group: 'X', jet: '', seq: 1 },
      ],
      panels,
    );
    expect(plan.rows.map((r) => r.changed)).toEqual([false, true]);
    expect(plan.missing).toEqual(['YS-TEPS0000001']);
  });
  it('JET 먼저, 그다음 순번', () => {
    const list = [
      { 프로젝트: 'c', JET: '2026-10-21', 순번: 1 },
      { 프로젝트: 'b', JET: '2026-09-17', 순번: 3 },
      { 프로젝트: 'a', JET: '2026-09-17', 순번: 1 },
    ];
    expect(sortInGroup(list).map((p) => p.프로젝트)).toEqual(['a', 'b', 'c']);
    expect(projectGroupsOf([{ ...list[0], 프로젝트묶음: 'H1' }, { 프로젝트: 'x' }])).toHaveLength(1);
  });
  it('디에이치만 당사 칸·도급 재고 없음', () => {
    expect(hasOursSide('디에이치')).toBe(false);
    expect(hasPaidStock('디에이치')).toBe(false);
    expect(hasOursSide('메티스')).toBe(true);
  });
});
