import { describe, it, expect } from 'vitest';
import {
  cleanRoster, activeWorkers, addWorker, toggleWorker,
  fixStage, tasksFor, waitingChecks, markFixed, markChecked, markRedo, defectsOf,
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
        { 작업자: '홍', 일자: '2026-09-01', 내용: '단자 풀림' },
        { 작업자: '홍', 일자: '2026-09-05', 내용: '케이블', 다시: { 사유: 'x', 일자: '2026-09-06' } },
        { 작업자: '김', 일자: '2026-09-02', 내용: '라벨' },
        { 일자: '2026-09-03', 내용: '옛 불량' },
        { 작업자: '홍', 확인대기: true, 조치사진: 'u' },
        // 「사진 없이」를 누르고 아무것도 안 적은 칸 — 어디에서도 세지 않는다 (2026-10-13)
        { 작업자: '홍', 일자: '2026-09-07' },
      ] } } } },
    }];
    const t = tasksFor(panels, '홍');
    expect(t.todo.map((d) => d.index)).toEqual([1, 0]);
    expect(t.wait.map((d) => d.index)).toEqual([4]);
    expect(waitingChecks(panels).map((d) => d.index)).toEqual([4]);
  });

  it('빈 불량이라도 조치 사진이 붙었으면 확인 대기 숫자와 목록에 똑같이 잡힌다 (283호기 MP, 2026-10-13)', () => {
    const panels = [{ id: 'p', 검수: { 차1: { 공정비고: { MP: { 항목: [
      { id: 'd1', 내용: '', 유형: '', 작업자: '엔비에이', 확인대기: true, 조치사진: 'u' },
    ] } } } } }];
    expect(waitingChecks(panels)).toHaveLength(1);
    expect(defectsOf(panels)).toHaveLength(1);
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

describe('불량 번호로 찾기 (2026-09-28 잔상 검토 D1·D2)', async () => {
  const { defectIndex, newDefectId } = await import('../../src/domain/workers');
  it('번호가 있으면 번호로 — 앞 줄이 지워져 밀려도 제 불량', () => {
    const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    list.splice(0, 1); // 앞 불량 삭제
    expect(defectIndex(list, { id: 'c', index: 2 })).toBe(1);
  });
  it('그사이 지워진 불량은 못 찾는다 — 엉뚱한 불량을 고치지 않는다', () => {
    expect(defectIndex([{ id: 'b' }], { id: 'a', index: 0 })).toBe(-1);
  });
  it('번호 없는 옛 불량은 순번, 범위 밖은 -1', () => {
    expect(defectIndex([{}, {}], { index: 1 })).toBe(1);
    expect(defectIndex([{}], { index: 3 })).toBe(-1);
  });
  it('번호는 겹치지 않는다', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newDefectId()));
    expect(ids.size).toBe(200);
  });
});

describe('생산 사진 표시 모으기 (D3)', async () => {
  const { productionMarksIn } = await import('../../src/services/serverFiles');
  it('불량·조치·출고 사진 표시만 모으고 다른 값은 건너뛴다', () => {
    const panel = {
      검수: { 차1: { 공정비고: { A: { 항목: [{ 사진: 'wm-file://production/defects/1.jpg', 조치사진: 'wm-file://production/defects/2.jpg' }] } } } },
      출고사진: { A: { 전면: 'wm-file://production/ship/3.jpg' } },
      비고: 'https://example.com/x.jpg',
      자료: 'wm-file://library/doc.pdf',
    };
    expect([...productionMarksIn(panel)].sort()).toEqual([
      'wm-file://production/defects/1.jpg',
      'wm-file://production/defects/2.jpg',
      'wm-file://production/ship/3.jpg',
    ]);
  });
});

describe('조치 사진 = 조치 완료 (2026-09-28 「사진 올리면 자동완료로하고 검수자 확인대기에 집계」)', async () => {
  const { markFixed, fixStage, waitingChecks } = await import('../../src/domain/workers');
  it('사진이 붙은 맡긴 불량은 곧장 확인 대기로 집계된다', () => {
    const it0 = { 작업자: '홍', 조치사진: 'u' };
    markFixed(it0, { worker: '홍', today: '2026-09-28' });
    expect(fixStage(it0)).toBe('wait');
    const panels = [{ id: 'p', 검수: { 차1: { 공정비고: { A: { 항목: [it0] } } } } }];
    expect(waitingChecks(panels)).toHaveLength(1);
  });
});

describe('명단 삭제 (2026-09-28 「퇴사처리말고 삭제」)', async () => {
  const { removeWorker, activeWorkers } = await import('../../src/domain/workers');
  it('명단에서 빠지고 고르는 목록에도 없다', () => {
    const list = removeWorker([{ id: 'a', name: '홍' }, { id: 'b', name: '김' }], 'a');
    expect(activeWorkers(list).map((w) => w.name)).toEqual(['김']);
  });
});

describe('현장에서 더한 불량 유형 (2026-09-28 「집계랑 자동연동」)', async () => {
  const dt = await import('../../src/domain/defectTypes');
  it('더한 유형이 집계 키로 잡히고, 기본 유형과 이름이 겹치면 못 더한다', () => {
    const t = dt.makeCustomType([], '커넥터 체결 불량');
    expect(t.key).toMatch(/^defectX/);
    dt.setCustomDefectTypes([t]);
    expect(dt.countByType([{ 유형: '커넥터 체결 불량' }, { 유형: '케이블' }])).toEqual({ [t.key]: 1, defectCable: 1 });
    expect(dt.countUnclassified([{ 유형: '커넥터 체결 불량' }])).toBe(0);
    expect(dt.defectTypeFields().some((f) => f.key === t.key)).toBe(true);
    expect(dt.makeCustomType([t], '케이블')).toBeNull();
    expect(dt.makeCustomType([t], '커넥터 체결 불량')).toBeNull();
    dt.setCustomDefectTypes([]);
  });
  it('모양이 틀리거나 기본과 겹치는 설정은 버린다', () => {
    expect(dt.setCustomDefectTypes([{ key: 'defectCable', label: '케이블2' }, { key: 'x', label: 'y' }])).toEqual([]);
  });
});

describe('MP 불량 — 품질 검사 단위 (2026-09-28 「Mp에 불량등록이 안됨」)', async () => {
  const { panelToNcrFacts } = await import('../../src/domain/productionQuality');
  const panel = (box) => ({ id: 'p', 프로젝트: 'YS-1', 검수: { 차1: { 공정비고: { [box]: { 항목: [{ 내용: 'x' }] } } } } });
  it('MP 불량이 있으면 MP 를 한 단위로 더한다 — 불량률이 100% 를 넘지 않게', () => {
    const f = panelToNcrFacts(panel('MP'));
    expect(f.inspectedQty).toBe(7);
    expect(f.defectQty).toBe(1);
  });
  it('MP 불량이 없으면 예전 그대로(지난 불량률 불변)', () => {
    expect(panelToNcrFacts(panel('P/W BOX')).inspectedQty).toBe(6);
  });
});

describe('MP 하위 항목 불량 (2026-09-28 A안)', async () => {
  const { mpSubDefects, mpSubResolved, boxLabel } = await import('../../src/domain/production');
  const insp = {
    차1: { 공정비고: { MP: { 항목: [
      { 하위: 'PLC', 내용: 'a', 일자: '2026-09-28' },
      { 하위: 'PLC', 내용: 'b', 일자: '2026-09-20' },
      { 하위: 'INV', 내용: 'c', 완료: true },
      { 내용: '항목 없음' },
    ] } } },
  };
  it('안 끝난 불량이 있는 하위 항목만, 가장 이른 날짜로', () => {
    expect(mpSubDefects(insp)).toEqual({ PLC: '2026-09-20' });
  });
  it('불량이 있었고 모두 끝난 항목만 초록 — 하나라도 남으면 아니다 (2026-10-16)', () => {
    expect([...mpSubResolved(insp)]).toEqual(['INV']);
    expect(mpSubResolved({}).size).toBe(0);
  });
  it('이름표 — MP 하위가 있으면 붙인다', () => {
    expect(boxLabel('MP', { 하위: 'PLC' })).toBe('MP · PLC');
    expect(boxLabel('P/W BOX', { 하위: 'PLC' })).toBe('P/W BOX');
  });
});
