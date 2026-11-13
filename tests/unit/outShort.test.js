import { describe, expect, it } from 'vitest';
import {
  fieldMissing,
  outFlags,
  outShortByBox,
  outShortFor,
  outShortList,
  outShortRows,
  toggleDiff,
} from '../../src/domain/outShort';

describe('outShortFor — 내가 맡은 BOX 만', () => {
  const box = (b) => ({ box: b, out: {}, rows: [{}] });
  const list = [
    {
      panel: { id: 'p1', 회사: '디에이치', 검수: { 공정작업자: { 'P/W BOX': '김철수' } } },
      boxes: [box('P/W BOX'), box('L/D BOX'), box('S/D BOX')],
    },
  ];
  const owners = { 디에이치: { 'L/D BOX': '김철수', 'P/W BOX': '이영희' } };
  it('호기 BOX 작업자가 먼저, 비면 고정 담당 · 담당 없는 BOX 는 빠진다', () => {
    expect(outShortFor(list, '김철수', owners)[0].boxes.map((b) => b.box)).toEqual(['P/W BOX', 'L/D BOX']);
    expect(outShortFor(list, '이영희', owners)).toEqual([]); // P/W 는 호기에서 김철수로 바뀜
  });
  it('이름이 없으면 아무것도 안 보인다', () => {
    expect(outShortFor(list, '', owners)).toEqual([]);
  });
});

// 출고 부족 자재 — 호기 자재 체크의 출고 숫자와 공용 아이디 화면이 같은 셈을 쓴다 (2026-11-13)
const bom = [
  { id: 'a', box: 'P/W BOX', qty: 4, supplyType: 'paid' },
  { id: 'b', box: 'P/W BOX', qty: 2, supplyType: 'free' },
  { id: 'c', box: 'P/W BOX', qty: 1, supplyType: 'made' }, // 판금 — P/W 에선 안 센다
  { id: 'r1', box: 'ROBOT', qty: 3, supplyType: 'made' }, // ROBOT 판금은 센다
  { id: 'l1', box: 'L/D BOX', qty: 1, supplyType: 'made' }, // 판금뿐인 BOX — 자재 출고 없음
];
const panel = (extra = {}) => ({
  id: 'p1',
  회사: '디에이치',
  프로젝트: 'YS-TEPS0926467',
  bomLink: { projectId: 'bom1', variantKey: '' },
  자재출고: { 'P/W BOX': { at: '2026-11-12', by: '김', short: 0 } },
  ...extra,
});

describe('outShortRows', () => {
  it('도급·사급만 센다 — 판금은 빼고, 모자란 만큼 돌려준다', () => {
    const got = { 'P/W BOX': { a: { qty: 1 }, b: { qty: 2 }, c: { qty: 0 } } };
    const rows = outShortRows(bom, got, panel(), 'P/W BOX');
    expect(rows.map((x) => [x.row.id, x.need, x.got, x.short])).toEqual([['a', 4, 1, 3]]);
  });
  it('일시 제외한 줄은 모자라도 안 센다', () => {
    const got = { 'P/W BOX': { a: { qty: 0, skip: true } } };
    expect(outShortRows(bom, got, panel(), 'P/W BOX').map((x) => x.row.id)).toEqual(['b']);
  });
  it('ROBOT 은 판금도 센다 · 판금뿐인 BOX 는 null', () => {
    expect(outShortRows(bom, {}, panel(), 'ROBOT').map((x) => x.row.id)).toEqual(['r1']);
    expect(outShortRows(bom, {}, panel(), 'L/D BOX')).toBeNull();
  });
});

describe('outShortByBox', () => {
  it('셀 줄이 있는 BOX 만 숫자를 준다', () => {
    const out = outShortByBox(bom, {}, panel());
    expect(out['P/W BOX']).toBe(2);
    expect(out.ROBOT).toBe(1);
    expect('L/D BOX' in out).toBe(false);
  });
});

describe('outShortList', () => {
  const byProject = { bom1: bom };
  it('자재 출고를 찍은 BOX 중 모자란 것만 나온다', () => {
    const list = outShortList([panel()], { p1: {} }, byProject);
    expect(list).toHaveLength(1);
    expect(list[0].boxes.map((b) => b.box)).toEqual(['P/W BOX']); // ROBOT 은 출고 안 찍음
  });
  const full = { p1: { 'P/W BOX': { a: { qty: 4 }, b: { qty: 2 } } } };
  const withOut = (o) => panel({ 자재출고: { 'P/W BOX': { at: '2026-11-12', ...o } } });
  it('다 들어와도 종결 전엔 남는다 — 작업자가 실물을 보고 종결해야 빠진다', () => {
    const list = outShortList([panel()], full, byProject);
    expect(list[0].boxes[0]).toMatchObject({ box: 'P/W BOX', shortN: 0, diffN: 0, closed: false });
  });
  it('종결하면 빠진다 · 다시 모자라지면 종결이 풀린다', () => {
    const closed = withOut({ 종결: { at: '2026-11-13', by: '김' } });
    expect(outShortList([closed], full, byProject)).toEqual([]);
    expect(outShortList([closed], { p1: {} }, byProject)[0].boxes[0].shortN).toBe(2);
  });
  it('다름은 그때 받음 수와 같을 때만 — 사무실이 수량을 고치면 풀린다', () => {
    const p = withOut({ 다름: { a: { at: '2026-11-13', by: '김', qty: 4 } }, 종결: { at: '2026-11-13' } });
    const s = outShortList([p], full, byProject)[0].boxes[0];
    expect([s.diffN, s.closed, s.rows.find((x) => x.row.id === 'a').diff]).toEqual([1, false, true]);
    const fixed = { p1: { 'P/W BOX': { a: { qty: 3 }, b: { qty: 2 } } } };
    expect(outShortList([p], fixed, byProject)[0].boxes[0].diffN).toBe(0);
  });
  it('현장 미입고 목록 — 미입고로 표시한 줄만, 누가·언제와 함께', () => {
    const p = withOut({ 다름: { a: { at: '2026-11-13', by: '김철수', qty: 4 } } });
    const items = fieldMissing(outShortList([p], full, byProject));
    expect(items.map((x) => [x.box, x.row.id, x.got, x.need, x.by])).toEqual([['P/W BOX', 'a', 4, 4, '김철수']]);
    expect(fieldMissing(outShortList([withOut({})], full, byProject))).toEqual([]);
  });
  it('toggleDiff 는 켜고 끈다', () => {
    const on = toggleDiff({ at: 'x' }, 'a', 4, '김', '2026-11-13');
    expect(on.다름.a).toEqual({ at: '2026-11-13', by: '김', qty: 4 });
    expect(toggleDiff(on, 'a', 4, '김', '2026-11-13').다름).toEqual({});
  });
  it('자재 칸 표시 — 종결·현장 요청', () => {
    const flags = (p, m) => outFlags(bom, m, p);
    expect(flags(withOut({ 종결: { at: 'd' } }), full['p1'])).toEqual({ 'P/W BOX': 'closed' });
    // 「현장 요청」은 미입고 표시가 있을 때만 — 그냥 모자란 것은 사무실이 이미 아는 숫자다
    expect(flags(withOut({}), {})).toEqual({});
    expect(flags(withOut({ 다름: { a: { qty: 4 } } }), full['p1'])).toEqual({ 'P/W BOX': 'request' });
    expect(flags(withOut({}), full['p1'])).toEqual({});
  });
  it('출고된 호기는 뺀다', () => {
    expect(outShortList([panel({ overallStatus: '출고완료' })], { p1: {} }, byProject)).toEqual([]);
    expect(outShortList([panel({ 강제종결: true })], { p1: {} }, byProject)).toEqual([]);
  });
  it('BOM 을 아직 못 읽은 호기는 건너뛴다', () => {
    expect(outShortList([panel()], { p1: {} }, {})).toEqual([]);
  });
});

// 마지막 출고일 — 출고 누른 날과 그 뒤 채워 보낸 날 중 가장 늦은 날 (2026-11-14 대표님)
describe('outShortList — 마지막 출고일(lastAt)', () => {
  const byProject = { bom1: bom };
  it('뒤에 채운 줄이 있으면 그 날, 없으면 출고일', () => {
    const later = { p1: { 'P/W BOX': { a: { qty: 4, at: '2026-11-14' }, b: { qty: 1, at: '2026-11-10' } } } };
    expect(outShortList([panel()], later, byProject)[0].boxes[0].lastAt).toBe('2026-11-14');
    const none = { p1: { 'P/W BOX': { a: { qty: 0, at: '2026-11-15' } } } }; // 0 개인 줄은 안 셈
    expect(outShortList([panel()], none, byProject)[0].boxes[0].lastAt).toBe('2026-11-12');
  });
});
