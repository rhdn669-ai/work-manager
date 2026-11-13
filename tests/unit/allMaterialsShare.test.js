import { describe, it, expect, vi } from 'vitest';

// 전 호기 입고 기록 구독 — 바뀐 호기만 새로 만들고, 안 바뀐 호기는 지난번 것을 그대로 넘기는가
// (2026-11-14 대표님 「입고처리 반응이 느림」)
let emit = null;
vi.mock('../../src/config/data', () => ({
  db: {},
  collection: () => ({}),
  doc: () => ({}),
  getDocs: async () => ({ docs: [] }),
  query: () => ({}),
  where: () => ({}),
  setDoc: async () => {},
  serverTimestamp: () => null,
  onSnapshot: (_ref, fn) => {
    emit = fn;
    return () => {};
  },
}));

const { subscribeAllMaterials } = await import('../../src/services/panelMaterialsService');

const d = (id, panelId, box, items) => ({ id, data: () => ({ panelId, box, items }) });
const snap = (changes) => ({ docChanges: () => changes });

describe('subscribeAllMaterials 나눠 쓰기', () => {
  it('바뀐 호기만 새 물건, 나머지는 그대로', () => {
    const got = [];
    subscribeAllMaterials((m) => got.push(m));
    emit(
      snap([
        { type: 'added', doc: d('A__L/D', 'A', 'L/D', { r1: { qty: 1 } }) },
        { type: 'added', doc: d('A__MP', 'A', 'MP', { r2: { qty: 0 } }) },
        { type: 'added', doc: d('B__L/D', 'B', 'L/D', { r1: { qty: 2 } }) },
      ]),
    );
    expect(got[0]).toEqual({
      A: { 'L/D': { r1: { qty: 1 } }, MP: { r2: { qty: 0 } } },
      B: { 'L/D': { r1: { qty: 2 } } },
    });
    emit(snap([{ type: 'modified', doc: d('A__MP', 'A', 'MP', { r2: { qty: 3 } }) }]));
    expect(got[1]).not.toBe(got[0]);
    expect(got[1].A).not.toBe(got[0].A);
    expect(got[1].A['L/D']).toBe(got[0].A['L/D']); // 같은 호기의 안 바뀐 BOX 도 그대로
    expect(got[1].B).toBe(got[0].B); // 안 바뀐 호기는 같은 물건
    expect(got[1].A.MP).toEqual({ r2: { qty: 3 } });
    expect(got[0].A.MP).toEqual({ r2: { qty: 0 } }); // 지난 값은 건드리지 않는다
  });

  it('지워진 문서는 빠지고, 빈 호기는 사라진다', () => {
    const got = [];
    subscribeAllMaterials((m) => got.push(m));
    emit(snap([{ type: 'added', doc: d('C__MP', 'C', 'MP', { r: { qty: 1 } }) }]));
    emit(snap([{ type: 'removed', doc: { id: 'C__MP', data: () => ({}) } }]));
    expect(got[1]).toEqual({});
  });
});
