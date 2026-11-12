// 발주 뒤 단가 변경 — 발주서의 «그 줄»만 고친다. 품목 기본 단가는 건드리지 않는다.
// (2026-11-12 대표님 「발주를 하고난 후에 금액이 단건으로 인상된 경우에 수정이 가능했으면」)
//
// 바꿀 때마다 줄에 priceLog 를 한 건씩 쌓는다: { from, to, by, at, reason }.
// 결제 금액은 「입고 수량 × 줄 단가」로 그때그때 계산하므로(domain/payment) 단가만 바꾸면 따라온다.

// 단가 변경 patch — 값이 같으면 null (기록을 남기지 않는다)
export function priceChangePatch(ln, newPrice, { by = '', reason = '', at = 0 } = {}) {
  const from = Number(ln?.unitPrice) || 0;
  const to = Math.max(0, Math.round(Number(newPrice) || 0));
  if (from === to) return null;
  const entry = { from, to, by, at, reason: String(reason || '').trim() };
  return { unitPrice: to, priceLog: [...(ln?.priceLog || []), entry] };
}

// 처음 발주한 단가와 지금 단가의 차이 — 바뀐 적이 없거나 원래 값으로 돌아왔으면 null
export function priceShift(ln) {
  const log = ln?.priceLog || [];
  if (!log.length) return null;
  const was = Number(log[0].from) || 0;
  const now = Number(ln.unitPrice) || 0;
  if (was === now) return null;
  return { was, now, up: now > was };
}

// 마우스 설명용 — 「20,000 → 22,000원 · 손성욱 · 원자재 인상」 줄들
export function priceLogText(ln) {
  return (ln?.priceLog || [])
    .map((e) =>
      [`${(Number(e.from) || 0).toLocaleString()} → ${(Number(e.to) || 0).toLocaleString()}원`, e.by, e.reason]
        .filter(Boolean)
        .join(' · '),
    )
    .join('\n');
}
