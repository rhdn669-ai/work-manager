import { describe, it, expect } from 'vitest';
import { planRosterCopy } from '../../src/domain/rosterCopy';

describe('공수표 전월 복사 — 이미 있는 사람은 건너뛴다 (2026-09-28)', () => {
  const prev = [
    { itemType: 'employee', detail: '홍길동' },
    { itemType: 'freelancer', vendor: 'A', detail: '김철수' },
    { itemType: 'freelancer', vendor: 'A', detail: '김철수' },
  ];
  it('빈 달이면 전월 명단 전부(같은 사람 두 줄은 한 번)', () => {
    expect(planRosterCopy(prev, []).add).toHaveLength(2);
  });
  it('줄이 있는 달이면 없는 사람만', () => {
    const r = planRosterCopy(prev, [{ itemType: 'employee', detail: ' 홍길동 ' }]);
    expect(r.add.map((x) => x.detail)).toEqual(['김철수']);
    expect(r.skip).toBe(1);
  });
  it('업체가 다르면 다른 사람', () => {
    expect(planRosterCopy(prev, [{ itemType: 'freelancer', vendor: 'B', detail: '김철수' }]).add).toHaveLength(2);
  });
});
