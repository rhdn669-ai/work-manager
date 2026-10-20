import { describe, it, expect } from 'vitest';
import { recompute, matOut, isLiteBox, noMatOut, BUPMOK } from '../../src/domain/production';

// 자재 출고 · 메티스 ROBOT·MP 정리 (2026-10-20 대표님)
const allDone = (extra = {}) => ({
  부품상태: Object.fromEntries(BUPMOK.map((b) => [b, '완료'])),
  ...extra,
});

describe('메티스 ROBOT·MP', () => {
  it('메티스는 ROBOT·MP 가 대기여도 나머지가 끝나면 100%·검수대기', () => {
    const p = recompute(allDone({ 회사: '메티스', 부품상태: { ...allDone().부품상태, ROBOT: '대기', MP: '대기' } }));
    expect(p.progress).toBe(100);
    expect(p.overallStatus).toBe('검수대기');
  });
  it('디에이치는 그대로 ROBOT·MP 를 센다', () => {
    const p = recompute(allDone({ 회사: '디에이치', 부품상태: { ...allDone().부품상태, ROBOT: '대기', MP: '대기' } }));
    expect(p.progress).toBeLessThan(100);
    expect(p.overallStatus).not.toBe('검수대기');
  });
  it('isLiteBox — 메티스 ROBOT·MP 만', () => {
    expect(isLiteBox('메티스', 'ROBOT')).toBe(true);
    expect(isLiteBox('메티스', 'MP')).toBe(true);
    expect(isLiteBox('메티스', 'S/D BOX')).toBe(false);
    expect(isLiteBox('디에이치', 'MP')).toBe(false);
  });
  it('noMatOut — 메티스 짝수 호기의 ROBOT·MP 만 자재 출고 없음', () => {
    expect(noMatOut({ 회사: '메티스', 프로젝트: 'YS-TEPS0926472' }, 'ROBOT')).toBe(true);
    expect(noMatOut({ 회사: '메티스', 프로젝트: 'YS-TEPS0926471' }, 'ROBOT')).toBe(false);
    expect(noMatOut({ 회사: '메티스', 프로젝트: 'YS-TEPS0926472' }, 'L/D BOX')).toBe(false);
    expect(noMatOut({ 회사: '디에이치', 프로젝트: 'X-472' }, 'MP')).toBe(false);
  });
});

describe('matOut', () => {
  it('BOX 기록을 돌려주고, 없거나 지운(null) 것은 null', () => {
    const p = { 자재출고: { 'L/D BOX': { at: '2026-10-20', by: '하수연', short: 2 }, 'S/D BOX': null } };
    expect(matOut(p, 'L/D BOX').short).toBe(2);
    expect(matOut(p, 'S/D BOX')).toBeNull();
    expect(matOut({}, 'P/W BOX')).toBeNull();
  });
});

describe('하네스 뺀 뒤 BOX 상태 (2026-10-20)', () => {
  it('판금·자재가 다 차면 하네스가 비어도 「대기」가 아니다', () => {
    const p = recompute({
      회사: '디에이치',
      부품상태: { 'P/W BOX': '대기' },
      박스입고: { 'P/W BOX': { 판금: true, 자재_사급: true, 자재_도급: true } },
    });
    expect(p.부품상태['P/W BOX']).toBe('진행중');
    expect(p.overallStatus).toBe('제작중');
  });
  it('저장된 상태가 「대기」가 아니면 건드리지 않는다', () => {
    const p = recompute({ 회사: '디에이치', 부품상태: { 'P/W BOX': '완료' } });
    expect(p.부품상태['P/W BOX']).toBe('완료');
  });
});
