// 재고 통 — 세 갈래(사급·도급·판금)를 한 손잡이로. (2026-09-15 설계 「재고를 통 실값 하나로」)
//
// 통 하나 = 회사 × 품목 × 갈래.  id = `${회사}__${품목id}`
//   사급        freeStock  { company, itemId, qty, ours, log[] }   ours = 그중 «우리가 댄» 몫
//   도급·판금   paidStock  { company, itemId, qty, log[] }
// 굳히기 전 도급·판금의 qty 는 실값이 아니라 조정치다 — 그동안은 paidStockService 의 예전
// 함수(setPaidStockTo 등)가 그 뜻으로 쓴다. 여기 함수들은 «통이 실값»일 때의 규칙만 안다
// (domain/stockLedger.ledgerOn 이 켜졌을 때).
//
// 규칙: 통에 있는 만큼까지만 꺼낸다. 되돌리면 그만큼 돌아온다. 음수 없음.
import { collection, doc, getDoc, onSnapshot, setDoc, serverTimestamp, arrayUnion, increment } from '../config/data';
import { takeOrder, returnOrder } from '../domain/freeStockOwner';
import { db } from '../config/data';

// 표 이름은 글자 그대로 적는다 — verify:collections 가 이 모양(collection(db, '…'))만 찾아
// 서버에 표가 있는지 대조한다. 변수로 감추면 대조에서 빠져 조용한 빈 값이 된다.
const freeRef = collection(db, 'freeStock');
const paidRef = collection(db, 'paidStock');
const LABEL = { free: '사급 재고', paid: '도급 재고', made: '판금 재고' };

const refOf = (kind) => (kind === 'free' ? freeRef : paidRef);
export const stockId = (company, itemId) => `${company}__${itemId}`;
const docOf = (kind, company, itemId) => doc(refOf(kind), stockId(company, itemId));

/** 회사 것만 골라 { itemId: { qty, ours, log, … } } 으로 */
export function subscribeStock(kind, company, cb) {
  return onSnapshot(
    refOf(kind),
    (snap) => {
      const out = {};
      snap.docs.forEach((d) => {
        const v = d.data() || {};
        if (company && v.company !== company) return;
        out[v.itemId] = { ...v, id: d.id, qty: Number(v.qty) || 0 };
      });
      cb(out);
    },
    (err) => {
      console.error(`[${LABEL[kind] || '재고'}] 구독 오류:`, err);
      cb({});
    },
  );
}

/** 통에 있는 전부와 «우리가 댄» 몫 — 사급만 ours 가 있다 */
export async function getStockSplit(kind, company, itemId) {
  const snap = await getDoc(docOf(kind, company, itemId));
  if (!snap.exists()) return { qty: 0, ours: 0 };
  const v = snap.data() || {};
  const qty = Math.max(0, Number(v.qty) || 0);
  return { qty, ours: kind === 'free' ? Math.min(Math.max(0, Number(v.ours) || 0), qty) : 0 };
}

export async function getStockQty(kind, company, itemId) {
  return (await getStockSplit(kind, company, itemId)).qty;
}

const itemFields = (company, item) => ({
  company,
  itemId: item.itemId,
  code: item.code || '',
  name: item.name || '',
  spec: item.spec || '',
  unit: item.unit || '',
  drawingNo: item.drawingNo || '',
});

/** 들어옴 — 이미 있는 품목이면 더해진다. ours 는 사급에서 «우리가 댄» 몫일 때만 */
// tag — 기록 줄에 덧붙일 꼬리표. 디에이치 프로젝트 재고가 { group, dist, panelId, box, rowId } 를 단다 (2026-11-05)
export async function receiveStock(kind, company, item, n, { by = '', note = '', ours = false, tag = null } = {}) {
  const add = Math.max(0, Number(n) || 0);
  if (!add || !item?.itemId) return 0;
  const mine = kind === 'free' && !!ours;
  await setDoc(
    docOf(kind, company, item.itemId),
    {
      ...itemFields(company, item),
      qty: increment(add),
      ...(mine ? { ours: increment(add) } : {}),
      updatedAt: serverTimestamp(),
      updatedBy: by,
      log: arrayUnion({ at: new Date().toISOString(), by, kind: 'in', n: add, note, ours: mine, ...(tag || {}) }),
    },
    { merge: true },
  );
  return add;
}

/**
 * 나감 — 호기로 가져갈 때. 통에 있는 것보다 많이 가져가지 않는다.
 * 사급은 고객사 것부터 나간다 (대표님 「고객사거 먼저」) — 우리 몫에서 나간 만큼을 fromOurs 로.
 * @returns { take, fromOurs }
 */
export async function takeStock(kind, company, itemId, n, { by = '', note = '', split = null, tag = null } = {}) {
  const want = Math.max(0, Number(n) || 0);
  if (!want || !itemId) return { take: 0, fromOurs: 0 };
  // split — 부르는 쪽이 방금(같은 줄 차례 안에서) 읽은 통 값. 있으면 다시 읽지 않는다 — 터널 너머라
  // 한 번 더 읽는 데 0.3초가 든다 (2026-10-08 대표님 「어플이 느려졌다」)
  const { qty, ours } = split || (await getStockSplit(kind, company, itemId));
  const { take, fromOurs } = takeOrder({ qty, ours, want });
  if (take <= 0) return { take: 0, fromOurs: 0 };
  await setDoc(
    docOf(kind, company, itemId),
    {
      qty: increment(-take),
      ...(fromOurs > 0 ? { ours: increment(-fromOurs) } : {}),
      updatedAt: serverTimestamp(),
      updatedBy: by,
      log: arrayUnion({ at: new Date().toISOString(), by, kind: 'out', n: take, note, fromOurs, ...(tag || {}) }),
    },
    { merge: true },
  );
  return { take, fromOurs };
}

/** 되돌림 — 호기에서 뺀 것을 통으로. 사급은 우리 몫에서 꺼냈던 만큼(tookOurs)을 먼저 우리 몫으로 */
export async function returnStock(kind, company, itemId, n, { by = '', note = '', tookOurs = 0, tag = null } = {}) {
  const { back, toOurs } = returnOrder({ back: n, tookOurs: kind === 'free' ? tookOurs : 0 });
  if (!back || !itemId) return 0;
  await setDoc(
    docOf(kind, company, itemId),
    {
      qty: increment(back),
      ...(toOurs > 0 ? { ours: increment(toOurs) } : {}),
      updatedAt: serverTimestamp(),
      updatedBy: by,
      log: arrayUnion({ at: new Date().toISOString(), by, kind: 'back', n: back, note, toOurs, ...(tag || {}) }),
    },
    { merge: true },
  );
  return back;
}

/** 손으로 맞추기 — 실물을 세어 보고 그 값으로. ours 는 사급만.
 *  side 를 주면 to 는 «그 통 하나»의 값이고, 반대 통은 저장된 값을 그대로 쓴다.
 *  전에는 화면이 기억한 반대 통 값을 같이 써 넣어, 창을 열어 둔 사이 호기가 꺼내 간 만큼이
 *  되살아났다 (2026-09-16 야간 조사 S9). side: 'ours'(당사) | 'theirs'(고객사) */
export async function setStockTo(kind, company, item, to, { by = '', reason = '', ours = null, side = null } = {}) {
  const { qty: from, ours: hadOurs } = await getStockSplit(kind, company, item.itemId);
  let t = Math.max(0, Number(to) || 0);
  // 기록에 적을 값 — 칸 하나를 고쳤으면 «그 칸» 이야기로 남겨야 한다. 합계로 적으면 고객사
  // 칸을 보는데 당사 몫까지 더해진 숫자가 떠 읽을 수가 없다
  // (2026-09-16 대표님 「사급재고 기록 고객사와당사 공유x」)
  let logFrom = from;
  const logTo = t;
  if (kind === 'free' && side) {
    const theirsHad = Math.max(0, from - hadOurs);
    logFrom = side === 'ours' ? hadOurs : theirsHad;
    if (side === 'ours') {
      ours = t;
      t += theirsHad;
    } else {
      ours = hadOurs;
      t += hadOurs;
    }
  }
  // 사급은 「우리가 댄 몫」도 남음을 넘지 못한다. 남음을 줄이면서 우리 몫을 그대로 두면
  // 「남음 0 · 우리 것 3」 같은 헛장부가 남는다 (2026-09-15 ELCB, 대표님 「우리것없는데?」).
  const nextOurs = kind === 'free' ? Math.min(ours === null ? hadOurs : Math.max(0, Number(ours) || 0), t) : null;
  await setDoc(
    docOf(kind, company, item.itemId),
    {
      ...itemFields(company, item),
      qty: t,
      ...(nextOurs === null ? {} : { ours: nextOurs }),
      updatedAt: serverTimestamp(),
      updatedBy: by,
      log: arrayUnion({
        at: new Date().toISOString(),
        by,
        kind: 'fix',
        from: logFrom,
        n: logTo,
        note: reason,
        ...(kind === 'free' && side ? { side } : {}),
      }),
    },
    { merge: true },
  );
  return t;
}

/** 통 줄의 비고 — 품목마다 한 줄 메모 (2026-09-15 대표님 「사급도급 재고창고에 비고란도넣어줘」) */
export async function setStockMemo(kind, company, item, memo, { by = '' } = {}) {
  if (!item?.itemId) return;
  await setDoc(
    docOf(kind, company, item.itemId),
    { ...itemFields(company, item), memo: String(memo || '').trim(), updatedAt: serverTimestamp(), updatedBy: by },
    { merge: true },
  );
}

/**
 * 발주서 입고가 통에 닿는 자리 (설계 3절 「발주서 입고 체크 → 통 +」).
 * apply 가 false 면(굳히기 전) 기록만 남기고 qty 는 건드리지 않는다 — 그동안 도급 남음은
 * 발주서를 다시 세서 얻으므로 여기서도 더하면 두 번 센다. 입고 취소(n < 0)는 0 밑으로
 * 내려가지 않고 그 사실을 기록에 남긴다.
 */
export async function noteOrderIntake(kind, company, item, n, { by = '', note = '', apply = false } = {}) {
  const d = Number(n) || 0;
  if (!d || !item?.itemId) return 0;
  let delta = d;
  if (apply && d < 0) {
    const have = await getStockQty(kind, company, item.itemId);
    delta = -Math.min(have, -d);
  }
  await setDoc(
    docOf(kind, company, item.itemId),
    {
      ...itemFields(company, item),
      ...(apply && delta !== 0 ? { qty: increment(delta) } : {}),
      updatedAt: serverTimestamp(),
      updatedBy: by,
      log: arrayUnion({
        at: new Date().toISOString(),
        by,
        kind: d > 0 ? 'po-in' : 'po-cancel',
        n: Math.abs(d),
        note,
        applied: !!apply,
        ...(apply && delta !== d ? { clipped: Math.abs(d) - Math.abs(delta) } : {}),
      }),
    },
    { merge: true },
  );
  return apply ? delta : 0;
}

/**
 * 기록만 — 통 수량은 그대로 두고 기록 줄 하나만 남긴다. 판금 통을 굳히기 전 디에이치 프로젝트 판금이
 * 「프로젝트로 들어옴 · 분배 · 취소」를 꼬리표로 셀 때 쓴다 (2026-11-18). 수량을 움직이면 판금 재고 화면의
 * «발주 입고 − 호기 나감 + 조정치» 셈에 조정치로 끼어 어긋난다.
 */
export async function noteStockLog(kind, company, item, entry, { by = '' } = {}) {
  if (!item?.itemId || !entry) return;
  await setDoc(
    docOf(kind, company, item.itemId),
    {
      ...(item.name !== undefined ? itemFields(company, item) : { company, itemId: item.itemId }),
      updatedAt: serverTimestamp(),
      updatedBy: by,
      log: arrayUnion({ at: new Date().toISOString(), by, logOnly: true, ...entry }),
    },
    { merge: true },
  );
}

/**
 * 프로젝트 × 품목 비고 — 통 문서의 groupMemo[프로젝트] 한 칸. 수량·기록은 안 건드린다
 * (2026-11-18 대표님 「프로젝트재고 … 비고도 넣어주고」 · 답: 프로젝트 × 품목마다). 빈 글이면 그 칸을 비운다
 */
export async function setGroupMemo(kind, company, item, group, text, { by = '' } = {}) {
  if (!item?.itemId || !group) return;
  await setDoc(
    docOf(kind, company, item.itemId),
    {
      ...(item.name !== undefined ? itemFields(company, item) : { company, itemId: item.itemId }),
      groupMemo: { [group]: String(text || '').trim() },
      updatedAt: serverTimestamp(),
      updatedBy: by,
    },
    { merge: true },
  );
}

/**
 * 재고 없이 입고 — 통 수량은 그대로 두고, 통을 거쳐 간 것과 똑같이 «들어옴 → 호기로 나감» 기록을 한 쌍 남긴다.
 * 그래야 입고 이력·출납이 통을 거친 입고와 같은 모양으로 읽힌다
 * (2026-10-30 대표님 「재고없이 입고도 기록 통 거쳐 가는거랑 동일하게 기록 남겨줘야함」).
 */
export async function noteDirectIntake(kind, company, item, n, { by = '', where = '' } = {}) {
  const add = Math.max(0, Number(n) || 0);
  if (!add || !item?.itemId) return 0;
  const at = new Date().toISOString();
  await setDoc(
    docOf(kind, company, item.itemId),
    {
      ...itemFields(company, item),
      updatedAt: serverTimestamp(),
      updatedBy: by,
      log: arrayUnion(
        { at, by, kind: 'in', n: add, note: `${where} 재고 없이 입고`, direct: true },
        { at, by, kind: 'out', n: add, note: where, fromOurs: 0, direct: true },
      ),
    },
    { merge: true },
  );
  return add;
}
