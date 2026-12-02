// 발주서 줄의 입고 칸 — 자동 저장이 화면에 남은 «입고 전» 값으로 서버의 입고를 덮지 않게 한다.
// 줄 입고 직후 다음 줄 입고 창을 빨리 열면 자동 저장이 옛 줄 목록을 통째로 써서 앞 줄 입고가 0 으로 돌아갔고,
// 다시 입고하면 통에 한 번 더 들어갔다 (2026-12-01 M 12월납품 1차 METER·CP 10A, 2026-12-03 대표님).
export const RECEIVE_FIELDS = ['receivedQty', 'receivedAt', 'receivedBy', 'receiveNote'];

/** 화면 줄에 서버 줄의 입고 칸을 얹는다 — 같은 자리 같은 품목일 때만(줄을 지우거나 끼웠으면 그 줄은 화면 값 그대로) */
export function keepReceiveFields(lines, serverItems) {
  const srv = serverItems || [];
  return (lines || []).map((ln, i) => {
    const s = srv[i];
    if (!s || (s.itemId || '') !== (ln.itemId || '') || (s.name || '') !== (ln.name || '')) return ln;
    const out = { ...ln };
    for (const k of RECEIVE_FIELDS) {
      if (s[k] !== undefined) out[k] = s[k];
      else delete out[k];
    }
    return out;
  });
}
