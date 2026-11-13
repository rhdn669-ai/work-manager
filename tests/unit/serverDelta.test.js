import { describe, it, expect, vi, beforeAll } from 'vitest';

// 구독의 «바뀐 줄만 받기» — 두 번째부터는 번호 목록 + 최근 고친 줄만 받고, 고침·지움·새 줄을 놓치지 않는가.
// 바뀐 게 없으면 화면에 알리지 않는가 (2026-11-14 대표님 「어플 전체적으로 느린 반응, 로딩」)

// ── 가짜 서버 ──
const table = new Map(); // id → { id, data, updated_at }
const calls = []; // 받은 조회의 모양
let clock = Date.parse('2026-11-14T00:00:00Z');
const stamp = () => {
  clock += 1000;
  return new Date(clock).toISOString().replace('Z', '+00:00');
};
const put = (id, data) => table.set(id, { id, data, updated_at: stamp() });

function builder(select) {
  const f = { select, gt: null };
  const b = {
    eq: () => b,
    order: () => b,
    limit: () => b,
    gt: (col, v) => {
      f.gt = [col, v];
      return b;
    },
    then(res, rej) {
      calls.push({ ...f });
      let rows = [...table.values()];
      if (f.gt) rows = rows.filter((r) => Date.parse(r.updated_at) > Date.parse(f.gt[1]));
      const cols = select.split(',');
      const data = rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]])));
      return Promise.resolve({ data, error: null }).then(res, rej);
    },
  };
  return b;
}
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: (t) => ({ select: (s) => (t === 'change_log' ? builder('none') : builder(s)) }) }),
}));
vi.mock('../../src/services/serverDocDelete', () => ({ removeRow: async () => {} }));
vi.mock('../../src/config/nearestServer', () => ({ pickServer: async () => '' }));

const wakers = [];
globalThis.document = {
  hidden: false,
  addEventListener: (_e, fn) => wakers.push(fn),
  removeEventListener: () => {},
};

let S;
beforeAll(async () => {
  vi.stubEnv('VITE_SB_URL', 'http://fake');
  vi.stubEnv('VITE_SB_ANON_KEY', 'k');
  S = await import('../../src/config/serverData');
});

const settle = () => new Promise((r) => setTimeout(r, 120));

describe('구독 — 바뀐 줄만 받기', () => {
  it('고침·지움·새 줄을 반영하고, 바뀐 게 없으면 알리지 않는다', async () => {
    put('a', { n: 1 });
    put('b', { n: 2 });
    const got = [];
    const stop = S.onSnapshot(S.collection(null, 'thing'), (snap) =>
      got.push(Object.fromEntries(snap.docs.map((d) => [d.id, d.data().n]))),
    );
    await settle();
    expect(got).toEqual([{ a: 1, b: 2 }]);
    expect(calls.filter((c) => c.select === 'id,data,updated_at' && !c.gt)).toHaveLength(1); // 처음은 통째로

    const wake = wakers[wakers.length - 1];
    // 아무것도 안 바뀜 — 받긴 하되 알리지 않는다
    calls.length = 0;
    wake();
    await settle();
    expect(got).toHaveLength(1);
    expect(calls.map((c) => c.select).sort()).toEqual(['id', 'id,data,updated_at']); // 번호 목록 + 최근 고친 줄
    expect(calls.find((c) => c.gt)?.gt[0]).toBe('updated_at');

    // 고침 + 지움
    put('a', { n: 10 });
    table.delete('b');
    wake();
    await settle();
    expect(got[got.length - 1]).toEqual({ a: 10 });

    // 한참 전에 고친 줄이 «새로» 나타남(받은 적 없음) — 통째로 다시 받아 잡는다
    table.set('old', { id: 'old', data: { n: 7 }, updated_at: '2020-01-01T00:00:00+00:00' });
    calls.length = 0;
    wake();
    await settle();
    expect(got[got.length - 1]).toEqual({ a: 10, old: 7 });
    expect(calls.some((c) => c.select === 'id,data,updated_at' && !c.gt)).toBe(true);
    stop();
  });

  it('칸 순서만 다른 같은 내용은 바뀜이 아니다', async () => {
    table.clear();
    put('x', { p: 1, q: 2 });
    const got = [];
    const stop = S.onSnapshot(S.collection(null, 'thing2'), (snap) => got.push(snap.docChanges().length));
    await settle();
    const row = table.get('x');
    table.set('x', { ...row, data: { q: 2, p: 1 }, updated_at: stamp() }); // 내용 같고 순서만 다름
    wakers[wakers.length - 1]();
    await settle();
    expect(got).toEqual([1]);
    stop();
  });
});
