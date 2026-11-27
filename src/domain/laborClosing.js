// 현장 인력·협력사 돈 — 현장 마감 인원·업체 표(siteClosingItems)에서 업체·사람에게 나가는 돈을
// 마감 리스트 지출로 올린다 (2026-11-27 대표님 「지출에 협력사에 나가는 돈, 매출이 아직 집계를 못하고있음」).
// 명세: docs/superpowers/specs/2026-11-27-margin-closing-labor-design.md
//
// 넣는 것 — 협력사 건당(vendor_case) · 업체 공수(vendor) · 프리랜서 · 일용직. 직원 급여·잔업은 뺀다.
// 한 줄 = 받는 쪽 × 한 달 (여러 현장 합산). 결제가 그 단위로 나가기 때문이다.
// 받는 쪽 — 업체 건은 그 업체, 프리랜서·일용직은 명단에 소속 협력사가 있으면 협력사, 없으면 사람.
// 확정 — 미확정으로 올라오고 대표님이 눌러야 확정(= 결제 대기). 확정할 때 금액(base)을 함께 적어,
//   그 뒤 현장 금액이 바뀌면 다시 미확정으로 돌리고 「바뀜」을 보인다.
import { calcPaymentDue } from '../utils/paymentTerms';

export const LABOR_TYPES = ['vendor_case', 'vendor', 'freelancer', 'daily'];
const VENDOR_TYPES = ['vendor_case', 'vendor'];

// 개인(프리랜서·일용직) 결제일 — 처음 값 익월 10일. 결제 설정에서 바꾼다.
export const DEFAULT_PERSON_TERM = { paymentTermType: 'nextMonth', paymentTermDay: 10 };

export const laborKey = (year, month, payee) => `labor:${year}-${String(month).padStart(2, '0')}:${payee}`;
export const isLaborKey = (k) => String(k || '').startsWith('labor:');

// 소속 칸에 단가(「160000」)나 「?」가 잘못 들어간 명단이 있다 — 그런 값은 소속으로 안 쓴다
export function validVendorName(v) {
  const s = String(v || '').trim();
  if (!s || s === '?' || /^[\d,.\s]+$/.test(s)) return '';
  return s;
}

/** 한 항목의 받는 쪽 — { payee, payeeType: 'vendor' | 'person' } */
export function payeeOf(item, freelancerByName) {
  if (VENDOR_TYPES.includes(item.itemType)) {
    return { payee: validVendorName(item.vendor) || '(업체 미입력)', payeeType: 'vendor' };
  }
  const name = String(item.detail || '').trim() || '(이름 없음)';
  const fl = freelancerByName?.get?.(name);
  const v = validVendorName(fl?.vendor);
  return v ? { payee: v, payeeType: 'vendor' } : { payee: name, payeeType: 'person' };
}

const TYPE_LABEL = { vendor_case: '건당', vendor: '공수', freelancer: '프리랜서', daily: '일용직' };

/**
 * 그달 현장 마감 항목 → 받는 쪽별 지출 줄.
 * @param items       그달 siteClosingItems (여러 현장)
 * @param sites       현장 목록 (이름)
 * @param freelancers 프리랜서·일용직 명단
 * @param suppliers   구매처 (결제 조건) — 없으면 개인 결제일로 잡고 unregistered
 */
export function laborRows(items, { sites = [], freelancers = [], suppliers = [], year, month, personTerm } = {}) {
  const siteName = new Map(sites.map((s) => [s.id, s.name || '']));
  const flByName = new Map(freelancers.map((f) => [String(f.name || '').trim(), f]));
  const supByName = new Map(suppliers.map((s) => [s.name, s]));
  const byPayee = new Map();
  for (const it of items || []) {
    if (!LABOR_TYPES.includes(it.itemType)) continue;
    const { payee, payeeType } = payeeOf(it, flByName);
    if (!byPayee.has(payee)) byPayee.set(payee, { payee, payeeType, lines: [] });
    byPayee.get(payee).lines.push(it);
  }
  const monthEnd = new Date(year, month, 0);
  const out = [];
  for (const { payee, payeeType, lines } of byPayee.values()) {
    const amount = lines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
    const sitesOf = [...new Set(lines.map((l) => siteName.get(l.siteId) || '').filter(Boolean))];
    // 내역 — 「건당 로봇판넬 · 프리랜서 김선옥」처럼 무엇이 묶였는지
    const parts = [...new Set(lines.map((l) => `${TYPE_LABEL[l.itemType]} ${String(l.detail || '').trim()}`.trim()))];
    const sup = payeeType === 'vendor' ? supByName.get(payee) : null;
    const term = sup?.paymentTermType ? sup : personTerm || DEFAULT_PERSON_TERM;
    out.push({
      key: laborKey(year, month, payee),
      vendor: payee,
      payeeType,
      siteName: sitesOf.length > 1 ? `${sitesOf[0]} 외 ${sitesOf.length - 1}` : sitesOf[0] || '',
      sites: sitesOf,
      siteIds: [...new Set(lines.map((l) => l.siteId))],
      description: parts.length > 3 ? `${parts.slice(0, 3).join(' · ')} 외 ${parts.length - 3}` : parts.join(' · '),
      amount,
      // 0원 줄 — 적어 놓고 금액을 안 채운 것. 합계엔 0, 대신 「금액 없음」으로 누락을 잡는다
      missing: lines.filter((l) => !(Number(l.amount) || 0)).length,
      lineCount: lines.length,
      payDue: calcPaymentDue(term, monthEnd),
      // 업체인데 구매처에 없으면 결제 조건을 몰라 개인 결제일로 잡는다
      unregistered: payeeType === 'vendor' && !sup,
      noVat: payeeType === 'person', // 개인은 부가세 없음
      labor: true,
    });
  }
  return out.sort((a, b) => b.amount - a.amount);
}

/**
 * applyConfirm 뒤에 얹는다 — 확정 때 적어 둔 금액(base)과 지금 현장 금액이 다르면 다시 미확정.
 * 대표님이 금액을 고쳤어도(amount) 현장 금액이 바뀐 건 알려야 하므로 같이 본다.
 */
export function applyLaborChange(rows, confirmMap) {
  return (rows || []).map((r) => {
    if (!r.labor) return r;
    const c = confirmMap?.[r.key];
    if (!c?.confirmed || c.base == null) return r;
    const base = Number(c.base) || 0;
    if (base === r.autoAmount) return r;
    return { ...r, confirmed: false, changed: { from: base, to: r.autoAmount } };
  });
}

/**
 * 「매출 없음」 — 그달 현장 마감 비용(직원·잔업·협력사·프리랜서·일용직)이 있는데 매출이 0인 현장.
 * 매출을 숨긴 현장(본사·지사 업무)은 뺀다.
 * @param revenueSiteIds 매출 줄이 있는 현장 id
 * @param revenueSiteNames 직접 넣은 매출의 사용처 이름
 */
export function revenueMissingSites(
  sites,
  { itemsBySite = {}, financesBySite = {}, revenueSiteIds, revenueSiteNames },
) {
  const ids = new Set(revenueSiteIds || []);
  const names = new Set(revenueSiteNames || []);
  const out = [];
  for (const s of sites || []) {
    if (s.hideRevenue) continue;
    if (ids.has(s.id) || names.has(s.name)) continue;
    const labor = (itemsBySite[s.id] || []).reduce((a, it) => a + (Number(it.amount) || 0), 0);
    const fin = (financesBySite[s.id] || [])
      .filter((f) => f.type === 'expense')
      .reduce((a, f) => a + (Number(f.amount) || 0), 0);
    const cost = labor + fin;
    if (cost > 0) out.push({ siteId: s.id, siteName: s.name || '', cost });
  }
  return out.sort((a, b) => b.cost - a.cost);
}

// 부가세 포함 — 개인은 부가세가 없다
export const vatOf = (r, withVat) => (r.noVat ? Number(r.amount) || 0 : withVat(r.amount));

const paidSum = (list) => (list || []).reduce((a, p) => a + (Number(p.amount) || 0), 0);

/**
 * 결제 화면 「인력·협력사」 줄 — 확정됐거나 이미 돈이 나간 받는 쪽 × 한 달.
 *   due      지금 낼 돈 (확정 금액 − 낸 돈, 확정 안 됐으면 0)
 *   state    'wait' 결제 대기 · 'extra' 추가 결제 · 'paid' 결제완료 · 'over' 초과 지급 · 'recheck' 현장 금액 바뀜(재확정 필요)
 * @param byMonth { 'YYYY-MM': { confirms, laborPaid } }
 * @param items   전체 siteClosingItems
 */
export function laborPayRows(byMonth, items, { sites = [], freelancers = [], suppliers = [], personTerm } = {}) {
  const out = [];
  for (const [mk, { confirms = {}, laborPaid = {} }] of Object.entries(byMonth || {})) {
    const keys = new Set([
      ...Object.keys(confirms).filter((k) => isLaborKey(k) && confirms[k]?.confirmed),
      ...Object.keys(laborPaid).filter((k) => isLaborKey(k) && (laborPaid[k] || []).length),
    ]);
    if (!keys.size) continue;
    const [y, m] = mk.split('-').map(Number);
    const monthItems = (items || []).filter((it) => Number(it.year) === y && Number(it.month) === m);
    const rows = laborRows(monthItems, { sites, freelancers, suppliers, year: y, month: m, personTerm });
    // 현장 마감에서 줄이 통째로 지워졌어도 결제 기록은 남긴다
    const byKey = new Map(rows.map((r) => [r.key, r]));
    for (const k of keys) {
      const base = byKey.get(k) || {
        key: k,
        vendor: k.split(':').slice(2).join(':'),
        amount: 0,
        siteName: '',
        description: '(현장 마감에 없음)',
        payDue: '',
        sites: [],
        siteIds: [],
      };
      const c = confirms[k];
      const amt = c && c.amount != null ? Number(c.amount) : base.amount;
      const changed = c?.confirmed && c.base != null && Number(c.base) !== base.amount;
      const confirmed = !!c?.confirmed && !changed;
      const list = laborPaid[k] || [];
      const paid = paidSum(list);
      let state;
      if (changed) state = 'recheck';
      else if (!confirmed) state = paid > 0 ? 'paid' : 'wait';
      else if (paid === 0) state = 'wait';
      else if (paid < amt) state = 'extra';
      else if (paid > amt) state = 'over';
      else state = 'paid';
      out.push({
        ...base,
        monthKey: mk,
        workMonth: m,
        amount: amt,
        paid,
        paidList: list,
        lastPaidAt: list.length ? list[list.length - 1].paidAt : null,
        due: confirmed ? Math.max(0, amt - paid) : 0,
        state,
        changed: changed ? { from: Number(c.base), to: base.amount } : null,
      });
    }
  }
  // 낼 돈 먼저, 결제일 빠른 순
  return out.sort((a, b) => (b.due > 0) - (a.due > 0) || String(a.payDue).localeCompare(String(b.payDue)));
}
