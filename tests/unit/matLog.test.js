import { describe, it, expect } from 'vitest';
import { needsMate, needsStock, newLog, mateLog, mateDelta, logLabel, rowSummary, allLogs, whyOf, OUT_WHYS, WHY_WHYS, canComeBack, whyLabel } from '../../src/domain/matLog';

const name = (id) => ({ p207: '207', p209: '209', p213: '213' })[id] || id;

describe('자재 이력 — 왜 없나 / 어떻게 채웠나', () => {
  it('상대 호기를 골라야 하는 까닭', () => {
    expect(needsMate('out', '가져감')).toBe(true);
    expect(needsMate('out', '파손')).toBe(false);
    expect(needsMate('in', '가져옴')).toBe(true);
    expect(needsMate('in', '구매')).toBe(false);
    expect(needsMate('why', '가져감')).toBe(true);
    expect(needsMate('why', '미입고')).toBe(false);
  });

  it('재고 통에 실물이 있어야 하는 까닭 — 구매·수리 입고 (대표님 「재고에서는 수량이 있어야」)', () => {
    expect(needsStock('in', '구매')).toBe(true);
    expect(needsStock('in', '수리 입고')).toBe(true);
    expect(needsStock('in', '가져옴')).toBe(false);
    expect(needsStock('out', '파손')).toBe(false);
  });

  it('한쪽에서 가져감·가져옴을 고르면 상대에도 짝이 남고 수량이 움직인다', () => {
    // 207 이 209 것을 가져감
    const out = newLog({ id: 'L1', kind: 'out', why: '가져감', n: 1, mate: 'p207', at: '2026-09-15' });
    const pair = mateLog(out, 'p209');
    expect(pair).toMatchObject({ kind: 'in', why: '가져옴', mate: 'p209', pair: 'L1', n: 1 });
    expect(mateDelta(out)).toBe(+1); // 207 줄이 +1

    // 207 이 209 에서 가져옴
    const inLog = newLog({ id: 'L2', kind: 'in', why: '가져옴', n: 1, mate: 'p209', at: '2026-09-15' });
    expect(mateLog(inLog, 'p207')).toMatchObject({ kind: 'out', why: '가져감', mate: 'p207', pair: 'L2' });
    expect(mateDelta(inLog)).toBe(-1); // 209 줄이 −1
  });

  it('0 인 줄 사유는 기록만 — 상대 수량은 안 건드린다', () => {
    const why = newLog({ id: 'L3', kind: 'why', why: '가져감', n: 1, mate: 'p207', at: '2026-09-15' });
    expect(mateDelta(why)).toBe(0);
    expect(mateLog(why, 'p209')).toMatchObject({ kind: 'why', why: '가져옴', mate: 'p209' });
    expect(mateLog(newLog({ kind: 'why', why: '미입고' }), 'p209')).toBeNull();
  });

  it('한 줄 요약', () => {
    expect(logLabel(newLog({ kind: 'out', why: '가져감', mate: 'p207' }), name)).toBe('207호기로 빼기 1');
    expect(logLabel(newLog({ kind: 'in', why: '가져옴', mate: 'p209' }), name)).toBe('209에서 가져옴 1');
    // 옛 낱말로 저장된 기록도 새 낱말로 읽힌다
    expect(logLabel(newLog({ kind: 'in', why: '차용', mate: 'p209' }), name)).toBe('209에서 가져옴 1');
    expect(logLabel(newLog({ kind: 'out', why: '차용해 줌', mate: 'p207' }), name)).toBe('207호기로 빼기 1');
    expect(logLabel(newLog({ kind: 'why', why: '미입고' }), name)).toBe('미입고');
    expect(logLabel(newLog({ kind: 'out', why: '파손', n: 2 }), name)).toBe('파손 2');
  });

  it('줄 상태 — 왜 없나 → 어떻게 채웠나', () => {
    const logs = [
      newLog({ id: 'a', kind: 'why', why: '가져감', mate: 'p207', at: '2026-09-14' }),
      newLog({ id: 'b', kind: 'in', why: '구매', at: '2026-09-16' }),
    ];
    expect(rowSummary(logs, name)).toBe('207호기로 빼기 → 구매 1');
    expect(rowSummary([], name)).toBe('');
  });

  it('모든 호기에서 모아 최신순', () => {
    const all = {
      p207: { MP: { rowA: { log: [newLog({ id: 'a', kind: 'out', why: '파손', at: '2026-09-15' })] } } },
      p209: { MP: { rowA: { log: [newLog({ id: 'b', kind: 'in', why: '구매', at: '2026-09-16' })] } } },
    };
    expect(allLogs(all).map((x) => x.log.id)).toEqual(['b', 'a']);
  });
});

describe('감소 창 낱말 통일 (2026-09-17)', () => {
  it('옛 「그냥 빼기」는 「미입고」로 읽힌다 — 실물이 통으로 돌아가는 같은 뜻', () => {
    expect(whyOf({ kind: 'out', why: '그냥 빼기' })).toBe('미입고');
  });
  it('감소 창은 사유 창 선택지 + 「가져감」 — 실물 이동은 빼기에서만 (2026-09-17 대표님)', () => {
    expect(WHY_WHYS).toEqual(['미입고', '제외']);
    expect(OUT_WHYS).toEqual(['미입고', '가져감', '제외', '불량', '대여']);
  });
});

describe('불량·대여 · 다른 호기로 빼기 (2026-10-06)', () => {
  it('불량·대여만 「들어옴」을 받고, 가져감은 화면에 「다른 호기로 빼기」로 보인다', () => {
    expect(canComeBack({ kind: 'out', why: '불량' })).toBe(true);
    expect(canComeBack({ kind: 'out', why: '대여' })).toBe(true);
    expect(canComeBack({ kind: 'out', why: '미입고' })).toBe(false);
    expect(whyLabel('out', '가져감')).toBe('다른 호기로 빼기');
    expect(whyLabel('in', '가져옴')).toBe('가져옴');
  });
});
