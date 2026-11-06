import { describe, it, expect } from 'vitest';
import { parseScheduleText, diffSchedule, normDate } from '../../src/domain/scheduleSync';

// 대표님이 준 목록 모양 그대로 (2026-09-28)
const PASTE = `YS-TEPS0926149\t2026-07-27\t2026-08-27
YS-TEPS0926273\t2026-07-27\t2026-08-27
YS-TEPS0926275\t2026-08-03\t2026-08-27`;

describe('일정 목록 읽기', () => {
  it('엑셀 붙여넣기(탭) — 한 줄에 세 칸', () => {
    expect(parseScheduleText(PASTE)).toEqual([
      { 프로젝트: 'YS-TEPS0926149', 자재: '', 납기: '2026-07-27', 턴온: '2026-08-27' },
      { 프로젝트: 'YS-TEPS0926273', 자재: '', 납기: '2026-07-27', 턴온: '2026-08-27' },
      { 프로젝트: 'YS-TEPS0926275', 자재: '', 납기: '2026-08-03', 턴온: '2026-08-27' },
    ]);
  });
  it('사진 글자읽기 — 칸이 줄로 흩어져도, 공백 한 칸으로 붙어도', () => {
    expect(parseScheduleText('YS-TEPS0926149\n2026.7.27\n2026.8.27\nYS-TEPS0926273 2026-07-27 2026-08-27')).toEqual([
      { 프로젝트: 'YS-TEPS0926149', 자재: '', 납기: '2026-07-27', 턴온: '2026-08-27' },
      { 프로젝트: 'YS-TEPS0926273', 자재: '', 납기: '2026-07-27', 턴온: '2026-08-27' },
    ]);
  });
  it('열 단위로 읽힌 사진 — 이름 다음에 날짜가 몰려 와도', () => {
    const r = parseScheduleText('YS-TEPS0926149\nYS-TEPS0926273\n2026-07-27\n2026-07-28\n2026-08-27\n2026-08-28');
    expect(r[1]).toEqual({ 프로젝트: 'YS-TEPS0926273', 자재: '', 납기: '2026-07-28', 턴온: '2026-08-28' });
  });
  it('머리줄·빈 줄은 건너뛴다', () => {
    expect(parseScheduleText('설비호기\t판넬납기\t턴온\n\n' + PASTE)).toHaveLength(3);
  });
  it('날짜 표기', () => {
    expect(normDate('2026년 7월 3일')).toBe('2026-07-03');
    expect(normDate('2026-13-01')).toBe('');
  });
});

describe('생산현황과 비교', () => {
  const panels = [
    { id: 'a', 프로젝트: 'YS-TEPS0926273', 납기: '2026-07-27', 턴온: '2026-08-20' },
    { id: 'b', 프로젝트: 'YS-TEPS0926149', 납기: '2026-07-27', 턴온: '2026-08-27' },
    { id: 'c', 프로젝트: 'YS-TEPS0926999', 납기: '2026-06-01', 턴온: '' },
    { id: 'd', 프로젝트: 'YS-TEPS0926100', overallStatus: '출고완료' },
  ];
  const d = diffSchedule(parseScheduleText(PASTE + '\nYS-TEPS0926149\t2026-07-27\t2026-08-27'), panels);
  it('새로 추가 · 날짜 바뀜 · 목록에 없음(진행 중만) · 목록 안 중복', () => {
    expect(d.adds.map((r) => r.프로젝트)).toEqual(['YS-TEPS0926275']);
    expect(d.changes).toHaveLength(1);
    expect(d.changes[0].diff.턴온).toEqual({ from: '2026-08-20', to: '2026-08-27' });
    expect(d.missing.map((p) => p.id)).toEqual(['c']);
    expect(d.dupes).toEqual(['YS-TEPS0926149']);
  });
  it('순서 — 목록 차례대로, 새 호기 자리 포함, 나머지는 뒤에', () => {
    expect(d.moves.map((m) => [m.panel.id, m.from, m.to])).toEqual([
      ['b', 2, 1],
      ['a', 1, 2],
    ]);
    expect(d.orderIds).toEqual(['b', 'a', 'new:YS-TEPS0926275', 'c', 'd']);
  });
});

describe('자재 타입 칸 — 설비호기 · 자재 · 판넬납기 · 턴온 (2026-09-28)', async () => {
  const { sameType, variantForType } = await import('../../src/domain/scheduleSync');
  const TYPED = `YS-TEPS0926273\tMT8311\t2026-07-27
YS-TEPS0926467\tM7HSV\t2026-09-30
YS-TEPS0926165\tT5391\t2026-08-11\t2026-09-08`;
  it('타입을 읽고, 턴온은 없어도 된다 — 타입을 호기로 읽지 않는다', () => {
    expect(parseScheduleText(TYPED)).toEqual([
      { 프로젝트: 'YS-TEPS0926273', 자재: 'MT8311', 납기: '2026-07-27', 턴온: '' },
      { 프로젝트: 'YS-TEPS0926467', 자재: 'M7HSV', 납기: '2026-09-30', 턴온: '' },
      { 프로젝트: 'YS-TEPS0926165', 자재: 'T5391', 납기: '2026-08-11', 턴온: '2026-09-08' },
    ]);
  });
  it('열 단위 사진 — 이름들 · 타입들 · 날짜들', () => {
    const r = parseScheduleText('YS-TEPS0926273\nYS-TEPS0926275\nMT8311\nT5391\n2026-07-27\n2026-08-03');
    expect(r[1]).toEqual({ 프로젝트: 'YS-TEPS0926275', 자재: 'T5391', 납기: '2026-08-03', 턴온: '' });
  });
  it('두 이름 타입(T5391 / MT8311)은 하나만 맞아도 같다', () => {
    expect(sameType('T5391 / MT8311', 'mt8311')).toBe(true);
    expect(sameType('T5391', 'M7HSV')).toBe(false);
    // 전체 모델명 ↔ BOM 의 줄인 이름 (실데이터: 목록 M7HSV · 앱 M7H)
    expect(sameType('M7H', 'M7HSV')).toBe(true);
    expect(sameType('MT8311', 'T5391')).toBe(false);
    expect(sameType('T5', 'T5391')).toBe(false); // 두 글자 앞부분은 같다고 보지 않는다
    expect(variantForType('M7HSV', [{ key: 'a', label: 'T5391' }, { key: 'b', label: 'M7HSV' }]).key).toBe('b');
  });
  it('타입이 다르면 바뀜으로', () => {
    const d = diffSchedule(parseScheduleText(TYPED), [
      { id: 'x', 프로젝트: 'YS-TEPS0926467', 납기: '2026-09-30', bomLink: { variantLabel: 'MT8311' } },
    ]);
    expect(d.changes[0].diff.자재).toEqual({ from: 'MT8311', to: 'M7HSV' });
  });
  it('타입 글자는 같은데 BOM 연결이 빈 호기 — 맞는 BOM 타입으로 연결 (T5391 → T5391 / MT8311)', () => {
    const panels = [{ id: 'y', 프로젝트: 'YS-TEPS0926165', 자재: 'T5391', 납기: '2026-08-11', 턴온: '2026-09-08' }];
    const linkTo = (pn, t) => (sameType(t, 'T5391 / MT8311') ? 'T5391 / MT8311' : '');
    const d = diffSchedule(parseScheduleText(TYPED), panels, linkTo);
    expect(d.changes[0].diff.자재).toEqual({ from: 'T5391', to: 'T5391 / MT8311' });
    // 이미 연결된 호기, 또는 linkTo 를 안 준 비교는 그대로
    expect(diffSchedule(parseScheduleText(TYPED), panels).changes).toHaveLength(0);
    const linked = [{ ...panels[0], bomLink: { variantKey: 'v', variantLabel: 'T5391 / MT8311' } }];
    expect(diffSchedule(parseScheduleText(TYPED), linked, linkTo).changes).toHaveLength(0);
  });
});
