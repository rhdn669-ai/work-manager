import { describe, it, expect } from 'vitest';
import {
  recompute,
  matOut,
  isLiteBox,
  noMatOut,
  noMatCheck,
  subLabel,
  subNoneLabel,
  sectionsOf,
  BUPMOK,
  boxStage,
  boxStageDates,
  stageLabel,
  MATRIX_BOXES,
  matrixBoxesOf,
  materialBoxesOf,
  boxMatStage,
  boxShipBlock,
  shipTargetsOf,
} from '../../src/domain/production';

// 자재 출고 · 메티스 ROBOT·MP 정리 (2026-10-20 대표님)
const allDone = (extra = {}) => ({
  부품상태: Object.fromEntries(BUPMOK.map((b) => [b, '완료'])),
  ...extra,
});

describe('메티스 ROBOT·MP', () => {
  it('메티스는 ROBOT·MP 가 대기여도 나머지가 끝나면 100%·검수완료', () => {
    const p = recompute(allDone({ 회사: '메티스', 부품상태: { ...allDone().부품상태, ROBOT: '대기', MP: '대기' } }));
    expect(p.progress).toBe(100);
    expect(p.overallStatus).toBe('검수완료');
  });
  it('디에이치는 그대로 ROBOT·MP 를 센다', () => {
    const p = recompute(allDone({ 회사: '디에이치', 부품상태: { ...allDone().부품상태, ROBOT: '대기', MP: '대기' } }));
    expect(p.progress).toBeLessThan(100);
    expect(p.overallStatus).not.toBe('검수완료');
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

describe('생산현황 BOX 단계 (2026-10-20)', () => {
  const full = { 판금: true, 자재_사급: true, 자재_도급: true };
  const P = (extra) => ({ 회사: '디에이치', 프로젝트: 'X-231', ...extra });
  it('현황 칸은 자재가 들어와도 대기 — 자재는 수량으로만 (2026-10-30 대표님)', () => {
    expect(boxStage(P({}), 'P/W BOX').key).toBe('대기');
    expect(boxStage(P({ 박스입고: { 'P/W BOX': { 판금: true } } }), 'P/W BOX').key).toBe('대기');
    expect(boxStage(P({ 박스입고: { 'P/W BOX': full } }), 'P/W BOX').key).toBe('대기');
    // 자재 탭은 그대로 자재중 · 자재완료
    expect(boxMatStage(P({ 박스입고: { 'P/W BOX': { 판금: true } } }), 'P/W BOX').key).toBe('자재중');
  });
  it('출고 → 검수완료 (올린 불량이 다 끝났으면 — 자재는 막지 않는다, 2026-10-30)', () => {
    const base = { 박스입고: { 'P/W BOX': full }, 자재출고: { 'P/W BOX': { at: '2026-10-20', short: 2 } } };
    const s1 = boxStage(P(base), 'P/W BOX');
    expect(s1).toEqual({ key: '자재출고', short: 2 });
    const item = { id: 'a', 사진: 'x', 완료: true };
    expect(
      boxStage(
        P({
          ...base,
          박스입고: { 'P/W BOX': { 판금: true } },
          검수: { 차1: { 공정비고: { 'P/W BOX': { 항목: [item] } } } },
        }),
        'P/W BOX',
      ).key,
    ).toBe('검수완료');
  });
  it('안 끝난 불량이 있으면 불량 N 이 먼저', () => {
    const it2 = (완료) => ({ id: Math.random().toString(), 사진: 'x', 완료 });
    const s = boxStage(
      P({
        박스입고: { 'P/W BOX': full },
        검수: { 차1: { 공정비고: { 'P/W BOX': { 항목: [it2(false), it2(false), it2(true)] } } } },
      }),
      'P/W BOX',
    );
    expect(s).toEqual({ key: '불량', n: 2 });
  });
  it('불량 없음을 먼저 체크하면 출고 없이도 완료', () => {
    const s = boxStage(
      P({ 박스입고: { 'P/W BOX': full }, 검수: { 차1: { 공정비고: { 'P/W BOX': { 항목: [], 불량없음: true } } } } }),
      'P/W BOX',
    );
    expect(s.key).toBe('검수완료');
  });
  it('메티스 ROBOT·MP — 자재까지만: 자재완료 → 자재출고, 판넬이 나가도 그대로 (2026-10-30 대표님)', () => {
    const odd = { 회사: '메티스', 프로젝트: 'YS-TEPS0926471', 박스입고: { ROBOT: full } };
    expect(boxStage(odd, 'ROBOT').key).toBe('자재완료');
    expect(boxStage({ ...odd, 자재출고: { ROBOT: { at: '2026-10-20' } } }, 'ROBOT').key).toBe('자재출고');
    expect(boxStage({ ...odd, 출고완료: true }, 'ROBOT').key).toBe('자재완료');
  });
});

describe('생산 팀 첫 화면 (2026-10-20)', () => {
  it('자재과 → 자재, 품질 → 불량 등록, 그 밖 → 생산현황', async () => {
    const { productionHome } = await import('../../src/utils/workspace');
    expect(productionHome({ productionTeam: '자재과' })).toBe('/production/materials?tab=check');
    expect(productionHome({ productionTeam: '품질' })).toBe('/production/defects?tab=register');
    expect(productionHome({ productionTeam: '생산관리' })).toBe('/production');
    expect(productionHome({})).toBe('/production');
  });
});

describe('메티스 짝수 호기 준비작업·LOCAL (2026-10-20)', () => {
  it('짝수는 없음, 홀수·디에이치는 있음', () => {
    // 준비작업은 정방향도 LAN 을 받아 출고한다 (2026-10-30 대표님)
    expect(noMatOut({ 회사: '메티스', 프로젝트: 'YS-TEPS0926472' }, '준비작업')).toBe(false);
    expect(noMatOut({ 회사: '메티스', 프로젝트: 'YS-TEPS0926472' }, 'LOCAL')).toBe(false); // LOCAL 판금 (2026-10-30)
    expect(noMatOut({ 회사: '메티스', 프로젝트: 'YS-TEPS0926472' }, 'ROBOT')).toBe(true);
    expect(noMatOut({ 회사: '메티스', 프로젝트: 'YS-TEPS0926471' }, '준비작업')).toBe(false);
    expect(noMatOut({ 회사: '디에이치', 프로젝트: 'X-472' }, 'LOCAL')).toBe(false);
  });
});

describe('boxStage 자재중 — 구성품을 하나라도 체크했으면 (2026-10-20 254호기)', () => {
  it('자재 탭 — 판금·사급·도급이 다 안 찼어도 구성품 체크가 있으면 자재중, 없으면 대기', () => {
    const p = { 회사: '메티스', 프로젝트: 'YS-TEPS0926254', 박스입고: {} };
    expect(boxMatStage(p, 'S/D BOX').key).toBe('대기');
    expect(boxMatStage(p, 'S/D BOX', { a: { qty: 1 } }).key).toBe('자재중');
    expect(boxMatStage(p, 'S/D BOX', { a: { qty: 0 } }).key).toBe('대기');
  });
});

describe('boxStage 검수 — 자재출고를 안 눌러도 불량을 올렸으면 (2026-10-20 디에이치 080호기)', () => {
  it('끝난 불량만 있으면 자재가 덜 찼어도 검수완료 (2026-10-30 대표님 「자재 건은 수량으로만」)', () => {
    const p = {
      회사: '디에이치',
      프로젝트: 'YS-TEPS1026080',
      박스입고: {},
      검수: { 차1: { 공정비고: { 'P/W BOX': { 항목: [{ 내용: '마킹미흡', 완료: true }] } } } },
    };
    expect(boxStage(p, 'P/W BOX').key).toBe('검수완료');
    expect(boxStage(p, 'S/D BOX').key).toBe('대기');
    // 불량은 남았는데 확인 안 한 것(검수자만 적힘)은 그대로 검수중
    expect(boxStage({ ...p, 부품검수자: { 'L/D BOX': '김' } }, 'L/D BOX').key).toBe('검수');
  });
});

describe('P/W BOX 층별 검수 (2026-10-20)', () => {
  const base = {
    회사: '디에이치',
    프로젝트: 'YS-TEPS1026090',
    박스입고: { 'P/W BOX': { 판금: 1, 자재_사급: 1, 자재_도급: 1 } },
  };
  const sec = (s) => ({ ...base, 검수: { 차1: { 공정비고: { 'P/W BOX': s } } } });
  it('층 기록이 없는 옛 BOX 는 예전처럼 불량 없음 하나로 검수완료', () => {
    expect(boxStage(sec({ 항목: [], 불량없음: true }), 'P/W BOX').key).toBe('검수완료');
  });
  it('층으로 검수하면 세 층이 다 끝나야 검수완료', () => {
    const two = sec({ 항목: [{ 내용: 'a', 하위: '1층', 완료: true }], 층불량없음: { '2층': { 확인자: 'x' } } });
    expect(boxStage(two, 'P/W BOX').key).toBe('검수');
    const three = sec({ 항목: [{ 내용: 'a', 하위: '1층', 완료: true }], 층불량없음: { '2층': {}, '3층': {} } });
    expect(boxStage(three, 'P/W BOX').key).toBe('검수완료');
  });
});

describe('성적완료 — 검수완료와 출하 사이 (2026-10-29 대표님)', () => {
  // 디에이치는 성적서 과정이 없어(2026-11-02) 메티스 홀수 호기로 본다
  const done = {
    회사: '메티스',
    프로젝트: 'YS-TEPS1026091',
    박스입고: { 'P/W BOX': { 판금: 1, 자재_사급: 1, 자재_도급: 1 } },
    검수: { 차1: { 공정비고: { 'P/W BOX': { 항목: [], 불량없음: true } } } },
  };
  it('검수가 끝나도 성적서가 없으면 검수완료, 올리면 성적완료', () => {
    expect(boxStage(done, 'P/W BOX').key).toBe('검수완료');
    const withCert = { ...done, 출고사진: { 'P/W BOX': { '성적서#2': 'u' } } };
    expect(boxStage(withCert, 'P/W BOX').key).toBe('성적완료');
  });
  it('검수 전에 성적서만 먼저 올려도 성적완료가 아니다 · 출고하면 출하', () => {
    const early = { ...done, 검수: {}, 출고사진: { 'P/W BOX': { 성적서: 'u' } } };
    expect(boxStage(early, 'P/W BOX').key).not.toBe('성적완료');
    expect(boxStage({ ...done, 출고사진: { 'P/W BOX': { 성적서: 'u' } }, 출고완료: true }, 'P/W BOX').key).toBe('출하');
  });
});

describe('메티스 짝수 — 자재 출고가 없는 BOX (탭은 보인다 · 2026-10-30 대표님 「숨기지말고 다시 돌려줘」)', () => {
  const even = { 회사: '메티스', 프로젝트: 'YS-TEPS0926232' };
  const odd = { 회사: '메티스', 프로젝트: 'YS-TEPS0926233' };
  it('짝수는 ROBOT·MP 출고가 없고 LOCAL·준비작업·나머지는 있다', () => {
    expect(['ROBOT', 'MP'].every((b) => noMatOut(even, b))).toBe(true);
    expect(noMatOut(even, 'LOCAL')).toBe(false);
    expect(noMatOut(even, '준비작업')).toBe(false);
    expect(noMatOut(even, 'P/W BOX')).toBe(false);
  });
  it('홀수·디에이치는 출고가 있다', () => {
    expect(noMatOut(odd, 'ROBOT')).toBe(false);
    expect(noMatOut({ 회사: '디에이치', 프로젝트: 'YS-TEPS1026080' }, 'ROBOT')).toBe(false);
  });
});

describe('H/T BOX 하 칸 검수 — 전체·SMPS·드라고·단자대 (2026-10-30 대표님)', () => {
  const base = {
    회사: '디에이치',
    프로젝트: 'YS-TEPS1026092',
    박스입고: { 'H/T BOX 하': { 판금: 1, 자재_사급: 1, 자재_도급: 1 } },
  };
  const sec = (s) => ({ ...base, 검수: { 차1: { 공정비고: { 'H/T BOX 하': s } } } });
  it('칸으로 검수하면 네 칸이 다 끝나야 검수완료', () => {
    const three = sec({ 항목: [{ 내용: 'a', 하위: 'SMPS', 완료: true }], 층불량없음: { 전체: {}, 드라고: {} } });
    expect(boxStage(three, 'H/T BOX 하').key).toBe('검수');
    const four = sec({
      항목: [{ 내용: 'a', 하위: 'SMPS', 완료: true }],
      층불량없음: { 전체: {}, 드라고: {}, 단자대: {} },
    });
    expect(boxStage(four, 'H/T BOX 하').key).toBe('검수완료');
  });
  it('칸 기록이 없는 옛 BOX 는 예전처럼 불량 없음 하나로', () => {
    expect(boxStage(sec({ 항목: [], 불량없음: true }), 'H/T BOX 하').key).toBe('검수완료');
  });
});

describe('메티스 짝수 — 자재 체크에서 빼는 BOX (2026-10-30 대표님 「로봇 엠피 로컬은 빼도되겠다」)', () => {
  const even = { 회사: '메티스', 프로젝트: 'YS-TEPS0926232' };
  it('짝수는 ROBOT·MP 를 빼고 LOCAL(판금)·준비작업은 남긴다', () => {
    expect(['ROBOT', 'MP'].every((b) => noMatCheck(even, b))).toBe(true);
    expect(noMatCheck(even, 'LOCAL')).toBe(false);
    expect(noMatCheck(even, '준비작업')).toBe(false);
  });
  it('홀수는 빼지 않는다', () => {
    expect(noMatCheck({ 회사: '메티스', 프로젝트: 'YS-TEPS0926233' }, 'LOCAL')).toBe(false);
  });
});

describe('H/T 하 칸 이름 (2026-10-30 대표님 「히터하부 전체를 불량으로」)', () => {
  it('전체는 불량으로 보이고 저장 값은 그대로', () => {
    expect(subLabel('H/T BOX 하', '전체')).toBe('불량');
    expect(subNoneLabel('H/T BOX 하', '전체')).toBe('불량 없음');
    expect(subNoneLabel('H/T BOX 하', 'SMPS')).toBe('SMPS 불량 없음');
    expect(subLabel('P/W BOX', '1층')).toBe('1층');
  });
  it('S/D BOX 도 불량 + CP 두 칸 (2026-11-03 대표님)', () => {
    expect(sectionsOf('S/D BOX')).toEqual(['전체', 'CP']);
    expect(subNoneLabel('S/D BOX', '전체')).toBe('불량 없음');
    expect(subNoneLabel('S/D BOX', 'CP')).toBe('CP 불량 없음');
  });
});

describe('LOCAL·준비작업 단계 · 전체 출고 · 단계별 일자 (2026-10-30 대표님)', () => {
  const mats = (d) => ({ 판금: true, 자재_사급: true, 자재_도급: true, _d: d });
  const base = (box, extra = {}) => ({
    회사: '디에이치',
    박스입고: { [box]: mats() },
    박스입고일자: { [box]: { 판금: '2026-10-01', 자재_사급: '2026-10-05', 자재_도급: '2026-10-03' } },
    ...extra,
  });
  it('표 차례 — 현황 표는 메티스 현장 3칸을 빼고, 자재 탭은 현장(LOCAL·MP·ROBOT) 먼저', () => {
    expect(MATRIX_BOXES.slice(0, 2)).toEqual(['LOCAL', '준비작업']);
    expect(matrixBoxesOf('디에이치')).toEqual(MATRIX_BOXES.filter((b) => b !== 'LOCAL'));
    expect(matrixBoxesOf('메티스')[0]).toBe('준비작업');
    expect(matrixBoxesOf('메티스')).not.toContain('MP');
    expect(materialBoxesOf('메티스').slice(0, 4)).toEqual(['LOCAL', 'MP', 'ROBOT', '준비작업']);
    expect(materialBoxesOf('메티스')).toHaveLength(MATRIX_BOXES.length);
  });
  it('LOCAL 은 자재출고에서 멈춘다 — 판넬을 내보내도 전체 출고로 안 넘어간다', () => {
    const p = base('LOCAL', { 자재출고: { LOCAL: { at: '2026-10-29', short: 0 } }, 출고완료: true });
    expect(boxStage(p, 'LOCAL').key).toBe('자재출고');
    expect(boxStage(base('LOCAL'), 'LOCAL').key).toBe('자재완료');
  });
  it('준비작업은 검수를 거치고 성적서가 있어도 성적완료가 없다', () => {
    const sec = { 차1: { 공정비고: { 준비작업: { 항목: [], 불량없음: true, 확인일자: '2026-10-30' } } } };
    const p = base('준비작업', { 검수: sec, 출고사진: { 준비작업: { 성적서: 'u' } } });
    expect(boxStage(p, '준비작업').key).toBe('검수완료');
    expect(boxStage({ ...p, 출고완료: true }, '준비작업').key).toBe('출하');
  });
  it('화면 이름 — 출하도 「출고」 (전체 출고 삭제)', () => {
    expect(stageLabel({ key: '출하' })).toBe('출고');
    expect(stageLabel({ key: '불량', n: 2 })).toBe('불량 2');
    expect(stageLabel({ key: '검수' })).toBe('검수중');
  });
  it('단계별 일자', () => {
    const sec = { 차1: { 공정비고: { 'P/W BOX': { 항목: [], 불량없음: true, 확인일자: '2026-10-30' } } } };
    const p = base('P/W BOX', {
      검수: sec,
      자재출고: { 'P/W BOX': { at: '2026-10-20', short: 0 } },
      출고사진: { 'P/W BOX': { 성적서: 'u', 성적서_정보: { at: '2026-10-28' } } },
    });
    const d = Object.fromEntries(boxStageDates(p, 'P/W BOX').map((r) => [r.key, r.date]));
    expect(d).toEqual({
      자재완료: '2026-10-05',
      자재출고: '2026-10-20',
      검수: '2026-10-30',
      검수완료: '2026-10-30',
      성적완료: '2026-10-28',
      출고: '',
    });
    expect(boxStageDates(base('LOCAL'), 'LOCAL').map((r) => r.key)).toEqual(['자재완료', '자재출고']);
    expect(boxStageDates(base('준비작업'), '준비작업').map((r) => r.key)).not.toContain('성적완료');
  });
});

describe('BOX 출고 (2026-10-30 대표님 「판넬 출고 처리 개별로」)', () => {
  const full = { 판금: true, 자재_사급: true, 자재_도급: true };
  const sec = { 차1: { 공정비고: { 'P/W BOX': { 항목: [], 불량없음: true, 확인일자: '2026-10-30' } } } };
  const p = { 회사: '메티스', 박스입고: { 'P/W BOX': full }, 검수: sec }; // 성적서가 있는 회사
  it('성적서가 없으면 못 나가고, 있으면 나간다', () => {
    expect(boxShipBlock(p, 'P/W BOX')).toBe('성적서를 먼저 등록해 주세요');
    const c = { ...p, 출고사진: { 'P/W BOX': { 성적서: 'u' } } };
    expect(boxShipBlock(c, 'P/W BOX')).toBe('');
    expect(boxShipBlock({ 회사: '디에이치' }, 'P/W BOX')).toBe('검수완료 뒤에 출고할 수 있습니다');
  });
  it('나간 BOX 는 「출고」, 호기가 나가면 「전체 출고」', () => {
    const o = { ...p, 박스출고: { 'P/W BOX': { at: '2026-10-30' } } };
    expect(boxStage(o, 'P/W BOX').key).toBe('출고');
    expect(boxStage({ ...o, 출고완료: true }, 'P/W BOX').key).toBe('출하');
    expect(boxStageDates(o, 'P/W BOX').find((r) => r.key === '출고').date).toBe('2026-10-30');
  });
  it('출고 대상 — 준비작업 + 성적서 BOX(MP 제외), 메티스 짝수도 준비작업 있음', () => {
    expect(shipTargetsOf({ 회사: '디에이치' })).toEqual([
      '준비작업',
      'P/W BOX',
      'H/T BOX 상',
      'H/T BOX 하',
      'L/D BOX',
      'S/D BOX',
      'ROBOT',
    ]);
    expect(shipTargetsOf({ 회사: '메티스', 프로젝트: 'YS-TEPS0926232' })[0]).toBe('준비작업');
  });
});

describe('준비작업 자재는 사급만 (2026-10-30 대표님 233호기 「검수 끝났는데 검수중」)', () => {
  it('사급만 들어오고 불량 없음이면 검수완료', () => {
    const p = {
      회사: '메티스',
      프로젝트: 'YS-TEPS0926233',
      박스입고: { 준비작업: { 자재_사급: true, 자재_도급: false } },
      검수: { 차1: { 공정비고: { 준비작업: { 항목: [], 불량없음: true, 확인일자: '2026-10-30' } } } },
    };
    expect(boxStage(p, '준비작업').key).toBe('검수완료');
  });
});

describe('자재 탭 단계 (2026-10-30 대표님 「자재중, 자재완료, 자재출고」 · 「출하 삭제」)', () => {
  const full = { 판금: true, 자재_사급: true, 자재_도급: true };
  const d = { 판금: '2026-10-01', 자재_사급: '2026-10-05', 자재_도급: '2026-10-03' };
  it('대기 → 자재중 → 자재완료(마지막 입고일) → 자재출고(그날)', () => {
    expect(boxMatStage({}, 'P/W BOX').key).toBe('대기');
    expect(boxMatStage({ 박스입고: { 'P/W BOX': { 판금: true } } }, 'P/W BOX').key).toBe('자재중');
    const done = { 박스입고: { 'P/W BOX': full }, 박스입고일자: { 'P/W BOX': d } };
    expect(boxMatStage(done, 'P/W BOX')).toEqual({ key: '자재완료', date: '2026-10-05' });
    const out = { ...done, 자재출고: { 'P/W BOX': { at: '2026-10-20', short: 0 } } };
    expect(boxMatStage(out, 'P/W BOX')).toMatchObject({ key: '자재출고', date: '2026-10-20' });
    // 판넬이 나가도 자재 단계 그대로 — 「출하」는 없다 (2026-10-30 대표님 「출하 삭제」)
    expect(boxMatStage({ ...out, 출고완료: true, 출고완료일: '2026-10-30' }, 'P/W BOX').key).toBe('자재출고');
  });
});

describe('정방향 LOCAL — 자기 출고 단추, 대기 → 자재출고 (2026-11-05)', () => {
  it('판금 출고와 따로 · 자재중·자재완료 없음', async () => {
    const { boxOutOf, boxMatStage, boxStage, boxStageDates } = await import('../../src/domain/production');
    const even = {
      회사: '메티스',
      프로젝트: 'YS-TEPS0926252',
      판금출고: { 로컬: { at: '2026-11-02', short: 0 } },
      부품상태: { LOCAL: { 판금: '완료' } },
    };
    expect(boxOutOf(even, 'LOCAL')).toBe(null);
    expect(boxMatStage(even, 'LOCAL').key).toBe('대기');
    expect(boxStage(even, 'LOCAL').key).toBe('대기');
    expect(boxStageDates(even, 'LOCAL').map((r) => r.key)).toEqual(['자재출고']);
    const out = { ...even, 자재출고: { LOCAL: { at: '2026-11-05', short: 0 } } };
    expect(boxStage(out, 'LOCAL').key).toBe('자재출고');
    expect(boxMatStage(out, 'LOCAL').date).toBe('2026-11-05');
  });
});

describe('검수완료 날짜 — 불량 조치로 끝난 BOX (2026-11-02)', () => {
  it('확인일을 쓴다', async () => {
    const { boxStageDates } = await import('../../src/domain/production');
    const p = {
      회사: '메티스',
      프로젝트: 'YS-TEPS0926471',
      검수: {
        차1: {
          공정비고: {
            'L/D BOX': {
              항목: [{ 유형: '배선정리', 완료: true, 일자: '2026-10-19', 조치일: '2026-10-19', 확인일: '2026-10-20' }],
            },
          },
        },
      },
    };
    expect(boxStageDates(p, 'L/D BOX').find((r) => r.key === '검수완료').date).toBe('2026-10-20');
  });
});

// 2026-11-02 대표님 「디에이치는 성적서 출고전 등록 과정 삭제」
describe('디에이치 성적서 없음', async () => {
  const { missingShipCert, needsShipCert, boxShipBlock } = await import('../../src/domain/production');
  it('디에이치는 성적서가 없어도 출고를 막지 않는다', () => {
    expect(needsShipCert('디에이치')).toBe(false);
    expect(needsShipCert('메티스')).toBe(true);
    expect(missingShipCert({ 회사: '디에이치' })).toEqual([]);
    expect(missingShipCert({ 회사: '메티스' }).length).toBeGreaterThan(0);
    expect(boxShipBlock({ 회사: '디에이치' }, 'P/W BOX')).not.toBe('성적서를 먼저 등록해 주세요');
  });
});
