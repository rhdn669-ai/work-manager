// 꼬리물기 — 한 품목이 없어 뒤 호기 것을 당겨 쓰고, 그 뒤 호기는 또 그 뒤 호기 것을 당겨 쓰는 줄.
// 자재 이력에는 품목당 한 줄로 묶어 보이고, 발주 물건이 오면 「최종 입고」로 맨 끝 호기를 채워 끝낸다
// (2026-10-06 대표님 「꼬리물기로 뒷 호기껄 땡겨서 사용하면서 하나의 품목의 땡겨쓰기는 한개로 이력 관리
//  … 하다가 최종 입고 처리하는방식」).
//
// 새 표를 만들지 않는다 — 호기 줄의 「다른 호기로 빼기」(out · 가져감 · mate) 기록이 곧 고리의 한 마디다.
//   마디 = { lender: 뺀 호기(기록이 붙은 호기), borrower: 받은 호기(mate), log }
// 같은 BOX·같은 줄에서 «받은 호기 = 앞 마디의 뺀 호기»면 이어 붙는다: 201←202, 202←203 → 201←202←203.
// 끝 마디 기록에 final 이 있으면 종결 — 그 뒤 같은 품목 빼기는 새 고리가 된다.
//
// 이 기능 전에 적힌 빼기는 고리로 묶지 않는다(대표님께 보고: 「새로 하는 빼기부터」).
import { whyOf } from './matLog';

export const CHAIN_SINCE = '2026-10-06';

/** 고리의 한 마디가 될 기록인가 */
export const isChainLink = (log) =>
  log?.kind === 'out' && whyOf(log) === '가져감' && !!log.mate && String(log.at || '') >= CHAIN_SINCE;

/**
 * allLogs() 결과([{ panelId, box, rowId, log }])에서 고리를 만든다.
 * @returns [{ key, box, rowId, links: [{ lender, borrower, log }], start, end, closed, final }]
 */
export function buildChains(entries) {
  const links = (entries || [])
    .filter((x) => isChainLink(x.log))
    .sort(
      (a, b) => String(a.log.at).localeCompare(String(b.log.at)) || String(a.log.id).localeCompare(String(b.log.id)),
    );
  const chains = [];
  const open = new Map(); // `${box}|${rowId}|${끝 호기}` → 고리
  for (const x of links) {
    const lk = { lender: x.panelId, borrower: x.log.mate, log: x.log };
    const at = `${x.box}|${x.rowId}|${lk.borrower}`;
    let c = open.get(at);
    if (c) open.delete(at);
    else {
      c = { key: `${x.box}|${x.rowId}|${x.log.id}`, box: x.box, rowId: x.rowId, links: [] };
      chains.push(c);
    }
    c.links.push(lk);
    if (!x.log.final) open.set(`${x.box}|${x.rowId}|${lk.lender}`, c);
  }
  for (const c of chains) {
    const last = c.links[c.links.length - 1];
    c.start = c.links[0].borrower;
    c.end = last.lender;
    c.final = last.log.final || null;
    c.closed = !!c.final;
  }
  return chains;
}
