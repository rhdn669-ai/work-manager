// 체크리스트 출력 «부족 합계(발주용)» — 고른 호기 범위에서 모자란 품목만 한 표로 모은다
// (2026-09-28 대표님 「체크리스트 출력은 호기 범위에 어떤 자재가 부족한지 쉽게 확인하기 위함이고 그 리스트를
// 보고 발주서를 작성 할껀데 저렇게 나눠서 주면 확인하기가 힘들잖아」).
//
// 같은 품목은 BOX·호기를 가리지 않고 더한다(발주는 품목 단위). 갈래(도급·사급·판금)는 따로 센다 —
// 누가 사 오는지가 다르다. 제외(사유)한 줄·수량 0 줄·그 호기 방향에서 셈하지 않는 줄은 부족이 아니다.
import { isOutOfScope, bomRowsForBox } from './panelBom';
import { inKindTab } from './itemKind';
import { receivedQty, rowDone, shortageOf } from './panelMaterials';

const KINDS = ['paid', 'free', 'made'];

/** 호기 이름 끝 세 자리(467) — 없으면 뒤 여섯 글자 */
export const unitShort = (p) => {
  const nm = `${p?.프로젝트 || ''}${p?.호기 ? ` ${p.호기}` : ''}`.trim();
  const m = /(\d{3})$/.exec(nm);
  return m ? m[1] : nm.slice(-6);
};

/**
 * @param entries [{ panel, rows(그 호기 타입에 맞춘 BOM 줄), mats({ [box]: 받은 기록 }) }] — 호기 순서대로
 * @param kinds   셀 갈래 Set
 * @param boxes   셀 BOX 목록
 * @returns [{ key, kind, name, drawingNo, spec, need, got, lack, per: [{ panelId, unit, lack }] }]
 *          갈래 → 이름 순, 부족이 있는 품목만
 */
export function shortageSummary(entries, kinds, boxes) {
  const map = new Map();
  for (const { panel, rows, mats } of entries || []) {
    for (const b of boxes || []) {
      const rc = (mats || {})[b] || {};
      for (const r of bomRowsForBox(rows, b)) {
        if (isOutOfScope(r, panel)) continue;
        const kind = KINDS.find((k) => kinds.has(k) && inKindTab(r, k));
        if (!kind) continue;
        const got = receivedQty(rc, r.id);
        const lack = rowDone(r, rc) ? 0 : shortageOf(r.qty, got);
        if (lack <= 0) continue;
        const key = `${kind}|${r.itemId || `${r.name}|${r.spec}`}`;
        if (!map.has(key))
          map.set(key, {
            key,
            kind,
            name: r.name,
            drawingNo: r.drawingNo,
            spec: r.spec,
            need: 0,
            got: 0,
            lack: 0,
            per: [],
          });
        const e = map.get(key);
        e.need += Number(r.qty) || 0;
        e.got += got;
        e.lack += lack;
        const cell = e.per.find((x) => x.panelId === panel.id);
        if (cell) cell.lack += lack;
        else e.per.push({ panelId: panel.id, unit: unitShort(panel), lack });
      }
    }
  }
  const order = { paid: 0, free: 1, made: 2 };
  return [...map.values()].sort(
    (a, b) => order[a.kind] - order[b.kind] || String(a.name).localeCompare(String(b.name), 'ko'),
  );
}
