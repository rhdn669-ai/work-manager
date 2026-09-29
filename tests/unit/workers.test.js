import { describe, it, expect } from 'vitest';
import {
  cleanRoster, activeWorkers, addWorker, toggleWorker,
  fixStage, tasksFor, waitingChecks, markFixed, markChecked, markRedo,
} from '../../src/domain/workers';

describe('작업자 명단 (2026-09-28 대표님 인터뷰)', () => {
  it('빈 이름·겹친 이름을 걸러 낸다', () => {
    expect(cleanRoster([{ name: ' 홍길동 ' }, { name: '홍길동' }, { name: '' }]).map((w) => w.name)).toEqual(['홍길동']);
  });
  it('고르는 목록은 사용 중만, 가나다순', () => {
    const list = [{ id: 'a', name: '하', active: true }, { id: 'b', name: '가', active: false }, { id: 'c', name: '나' }];
    expect(activeWorkers(list).map((w) => w.name)).toEqual(['나', '하']);
  });
  it('퇴사한 이름을 다시 넣으면 새로 만들지 않고 복귀시킨다', () => {
    const list = addWorker([{ id: 'a', name: '홍길동', active: false }], '홍길동');
    expect(list).toHaveLength(1);
    expect(list[0].active).toBe(true);
  });
  it('퇴사 ↔ 복귀', () => {
    expect(toggleWorker([{ id: 'a', name: '홍', active: true }], 'a')[0].active).toBe(false);
  });
});

describe('불량 조치 흐름', () => {
  it('단계', () => {
    expect(fixStage({})).toBe('none'); // 옛 불량 — 작업자 없음
    expect(fixStage({ 작업자: '홍' })).toBe('todo');
    expect(fixStage({ 작업자: '홍', 다시: { 사유: 'x' } })).toBe('redo');
    expect(fixStage({ 작업자: '홍', 확인대기: true })).toBe('wait');
    expect(fixStage({ 작업자: '홍', 완료: true })).toBe('done');
    expect(fixStage({ 완료: true })).toBe('done');
  });
  it('조치 사진 없이는 조치 완료가 안 된다', () => {
    const it0 = { 작업자: '홍' };
    expect(markFixed(it0, { worker: '홍', today: '2026-09-28' })).toBe(false);
    expect(it0.확인대기).toBeUndefined();
  });
  it('조치 완료 → 확인 → 끝, 다시 → 사진 비움', () => {
    const it0 = { 작업자: '홍', 조치사진: 'u' };
    expect(markFixed(it0, { worker: '홍', today: 'd1' })).toBe(true);
    expect(fixStage(it0)).toBe('wait');
    markRedo(it0, { checker: '김', today: 'd2', reason: '단자 다시' });
    expect(fixStage(it0)).toBe('redo');
    expect(it0.조치사진).toBeUndefined();
    expect(it0.다시.사유).toBe('단자 다시');
    it0.조치사진 = 'u2';
    markFixed(it0, { worker: '홍', today: 'd3' });
    markChecked(it0, { checker: '김', today: 'd4' });
    expect(fixStage(it0)).toBe('done');
    expect(it0.다시).toBeUndefined();
  });
  it('작업자 할 일 — 내 것만, 다시 받은 것이 맨 앞, 옛 불량은 빠진다', () => {
    const panels = [{
      id: 'p',
      검수: { 차1: { 공정비고: { 'P/W BOX': { 항목: [
        { 작업자: '홍', 일자: '2026-09-01' },
        { 작업자: '홍', 일자: '2026-09-05', 다시: { 사유: 'x', 일자: '2026-09-06' } },
        { 작업자: '김', 일자: '2026-09-02' },
        { 일자: '2026-09-03' },
        { 작업자: '홍', 확인대기: true, 조치사진: 'u' },
      ] } } } },
    }];
    const t = tasksFor(panels, '홍');
    expect(t.todo.map((d) => d.index)).toEqual([1, 0]);
    expect(t.wait.map((d) => d.index)).toEqual([4]);
    expect(waitingChecks(panels).map((d) => d.index)).toEqual([4]);
  });
});

describe('불량현황 작업자별 집계 (2026-09-28 점검)', async () => {
  const { defectStatsByWorker } = await import('../../src/domain/workers');
  const panels = [{
    프로젝트: 'YS-1',
    검수: {
      공정작업자: { A: '홍', B: '김' },
      차1: { 공정비고: { A: { 항목: [
        { 내용: '옛 불량' },                                  // 작업자 없음 → BOX 작업자(홍)
        { 내용: '맡김', 작업자: '박', 확인대기: true },        // 불량의 작업자(박)
        { 내용: '', 사진: '' },                               // 빈 줄 — 안 셈
        { 내용: '끝', 작업자: '홍', 완료: true },
      ] } } },
    },
  }];
  const s = defectStatsByWorker(panels, ['A', 'B']);
  const of = (n) => s.find((w) => w.name === n);
  it('불량은 불량의 작업자 몫, 없으면 BOX 작업자 몫', () => {
    expect(of('홍').total).toBe(2);
    expect(of('박').total).toBe(1);
    expect(of('김').total).toBe(0);
  });
  it('담당은 맡은 BOX 수 — BOX 가 없으면 불량률 없음', () => {
    expect(of('홍').담당).toBe(1);
    expect(of('박').rate).toBeNull();
    expect(of('홍').rate).toBe(200);
  });
  it('단계 — 옛 불량은 미조치, 확인 대기는 그대로, 끝난 건 아래로', () => {
    expect(of('박').items[0].stage).toBe('wait');
    expect(of('홍').items.map((d) => d.stage)).toEqual(['none', 'done']);
    expect(of('홍').open).toBe(1);
  });
});
