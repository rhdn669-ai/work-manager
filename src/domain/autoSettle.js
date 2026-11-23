// 자동 정산 — 입고가 다 됐고 모든 업체 결제가 끝난 발주는 「정산완료」로 넘긴다
// (2026-09-30 대표님 「결제완료된게 왜 … 정산완료로 안넘어가지?」 → 「결제 다 끝나고 입고도 다 됐으면 자동 정산」).
//
// 「업체 결제가 끝났다」는 결제 화면과 같은 눈으로 본다 — 결제 화면에 그 업체의 «남은 몫» 줄이
// 없으면 끝난 것이다. 마감 대조에서 금액을 고쳤으면(확정 금액) 그 금액만큼 냈을 때 끝난 것으로 본다.
// 살 것이 없던 업체(금액 0)는 결제할 것도 없으니 따지지 않는다.
import { computeSupplierList } from '../utils/purchaseOrder';
import { supplierKey } from './supplierContacts';
import { paidList, paidTotal, unpaidAmount } from './payment';
import { splitLate, lateKey, monthLabel } from './latePortion';

/** 결제가 아직 안 끝난 업체 이름들 — 빈 배열이면 모두 끝났다 */
export function unpaidSuppliers(purchase, itemMaster = [], suppliers = [], confirmedKeys = {}) {
  const items = purchase?.items || [];
  // 줄마다 업체 이름 — computeSupplierList 와 같은 규칙(품목의 기본 구매처 → 발주서의 구매처)으로 묶는다.
  // 결제 화면의 품목 묶음(mapPrintItems)은 발주서 구매처로 떨어지는 줄을 놓쳐 그 몫을 0원으로 본다
  const fallback = purchase?.supplierId ? suppliers.find((x) => x.id === purchase.supplierId) : null;
  const supOf = (ln) => {
    const m = ln.itemId ? itemMaster.find((x) => x.id === ln.itemId) : null;
    const sup = (m?.defaultSupplierId ? suppliers.find((x) => x.id === m.defaultSupplierId) : null) || fallback;
    return sup?.name || purchase?.supplierName || '(구매처 미지정)';
  };
  const out = [];
  const seen = new Set();
  for (const sup of computeSupplierList(items, itemMaster, suppliers, purchase)) {
    const key = supplierKey(sup.name, null); // 결제는 업체 단위 — 담당이 갈려도 하나
    if (seen.has(key)) continue;
    seen.add(key);
    const mine = items.filter((l) => (l.name || '').trim() && supOf(l) === sup.name);
    const byContact = (m) => Object.entries(m || {}).find(([k]) => k.startsWith(`${key}__`))?.[1];
    const paid = purchase?.supplierPaid?.[key] || byContact(purchase?.supplierPaid);
    const req = purchase?.paymentRequested?.[key] || byContact(purchase?.paymentRequested);
    // 늦게 들어온 몫은 따로 낸다 — 본 몫·늦은 몫이 각각 끝나야 끝 (2026-11-23 대표님)
    const sp = splitLate(mine, req, paid);
    const parts = [
      { name: sup.name, lines: sp.baseLines, pk: key, raw: paid },
      ...sp.late.map((lp) => ({
        name: `${sup.name} ${monthLabel(lp.month)}`,
        lines: lp.lines,
        pk: lateKey(key, lp.month),
        raw: purchase?.supplierPaid?.[lateKey(key, lp.month)],
      })),
    ];
    for (const part of parts) {
      const supply = part.lines.reduce((s, l) => {
        const qty = Number(l.qty) || 0;
        return s + Math.min(Number(l.receivedQty) || 0, qty) * (Number(l.unitPrice) || 0);
      }, 0);
      if (supply <= 0) continue; // 들어온 금액이 없는 몫 — 낼 돈이 없다
      if (paidList(part.raw).length === 0) {
        out.push(part.name);
        continue;
      }
      const c = confirmedKeys[`po:${purchase.id}:${part.pk}`];
      const confirmedDone = c && c.amount != null && paidTotal(part.raw) >= Number(c.amount);
      if (unpaidAmount(supply, part.raw) > 0 && !confirmedDone) out.push(part.name);
    }
  }
  return out;
}

/** 자동 정산해도 되는가 — 전체입고 · 귀속 프로젝트 있음 · 모든 업체 결제 끝 */
export function readyToSettle(purchase, itemMaster, suppliers, confirmedKeys) {
  if (!purchase || purchase.status !== 'received' || !purchase.siteId) return false;
  return unpaidSuppliers(purchase, itemMaster, suppliers, confirmedKeys).length === 0;
}
