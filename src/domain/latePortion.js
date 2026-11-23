// 늦게 들어온 몫 — 결제 요청 때 마감 달을 정해 둔 업체라도, 그 달보다 뒤에 들어온 줄은
// 들어온 달의 마감·결제로 뗀다 (2026-11-23 대표님 「10월 발주건이지만 입고는 11월에 됐고
// 마감을 11월에 잡고 결제를 12월로 가야 맞는건데」 · 답: 발주서에서도 달별로 나눠 보이게).
//
// 그전에는 결제 요청 창이 마감 달을 늘 채워 저장해서, 한 번 요청한 업체는 뒤늦은 입고까지
// 그 달 마감·그 결제일로 몰렸다 — 이미 확정한 10월 마감 금액이 11월 입고로 저절로 바뀌었다.
//
// 저장 — 늦은 몫은 업체 키 뒤에 「@YYYY-MM」을 붙인 따로 된 키로 요청·결제를 적는다
//   paymentRequested['(주)형제전기@2026-11'] = { dueDate, closingMonth: '2026-11', … }
//   supplierPaid['(주)형제전기@2026-11']     = [{ seq, amount, paidAt }]
// 그래서 본 몫(업체 키)의 회차 결제·확정은 손대지 않는다.
//
// 떼지 않는 때 — 이미 낸 돈이 늦은 몫까지 덮으면(발주 때 전액 선결제, 예전처럼 2차로 함께 낸 건)
// 예전 그대로 한 몫으로 둔다. 없는 돈을 다시 달라고 하지 않게.
import { paidList, paidTotal, hasLegacyPaid } from './payment';

export const lateKey = (vkey, month) => `${vkey}@${month}`;
export const isLateKey = (k) => /@\d{4}-\d{2}$/.test(String(k || ''));

function monthOf(v) {
  if (!v) return '';
  const d = v.toDate ? v.toDate() : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const gotOf = (l) => Math.min(Number(l.receivedQty) || 0, Number(l.qty) || 0);
const moneyOf = (l) => Math.max(0, gotOf(l)) * (Number(l.unitPrice) || 0);

/** 「11월분」 */
export const monthLabel = (month) => `${Number(String(month).slice(5, 7)) || ''}월분`;

/**
 * 한 업체 줄을 본 몫과 늦은 몫(달별)으로 가른다.
 * @param lines   그 업체 줄 (qty · receivedQty · receivedAt · unitPrice)
 * @param req     paymentRequested[업체 키] — closingMonth 가 없으면 가르지 않는다
 * @param paidRaw supplierPaid[업체 키]
 * @returns { baseLines, late: [{ month, lines, amount, receivedAt }] } — late 는 달 순서
 */
export function splitLate(lines, req, paidRaw) {
  const all = lines || [];
  const none = { baseLines: all, late: [] };
  const baseMonth = req?.closingMonth || '';
  if (!baseMonth) return none;
  const byMonth = new Map();
  const baseLines = [];
  for (const l of all) {
    const m = gotOf(l) > 0 ? monthOf(l.receivedAt) : '';
    if (m && m > baseMonth) {
      if (!byMonth.has(m)) byMonth.set(m, []);
      byMonth.get(m).push(l);
    } else baseLines.push(l);
  }
  if (!byMonth.size) return none;
  if (hasLegacyPaid(paidRaw)) return none;
  const total = all.reduce((s, l) => s + moneyOf(l), 0);
  if (paidList(paidRaw).length > 0 && paidTotal(paidRaw) >= total) return none;
  const late = [...byMonth.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, ls]) => {
      let at = null;
      for (const l of ls) {
        const d = l.receivedAt?.toDate ? l.receivedAt.toDate() : new Date(l.receivedAt);
        if (!Number.isNaN(d.getTime()) && (!at || d > at)) at = d;
      }
      return { month, lines: ls, amount: ls.reduce((s, l) => s + moneyOf(l), 0), receivedAt: at };
    });
  return { baseLines, late };
}
