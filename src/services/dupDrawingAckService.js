import { doc, onSnapshot, setDoc } from '../config/data';
import { db } from '../config/data';

// 겹치는 도번 「확인」 기록 — settings/dupDrawingAck { acks: { [도번]: { sig, by, at } } }
// 확인한 도번은 경고에서 빠진다. sig 는 그 도번에 붙은 품목 id 묶음이라, 품목이 하나 더 겹치면
// 다시 경고에 뜬다 (2026-10-27 대표님 「확인하면 경고 문구 사라지게」).
const ref = doc(db, 'settings', 'dupDrawingAck');

export const dupSig = (list) =>
  list
    .map((it) => it.id)
    .sort()
    .join(',');

// 도번을 그대로 키로 쓰면 「.」 이 들어간 번호가 경로로 읽힌다 — 키는 글자 그대로 감싸 둔다
export const dupKey = (dn) => encodeURIComponent(dn).replace(/\./g, '%2E');

export function subscribeDupDrawingAcks(cb) {
  return onSnapshot(
    ref,
    (snap) => cb(snap.exists() ? snap.data()?.acks || {} : {}),
    () => cb({}),
  );
}

export async function ackDupDrawing(dn, sig, by = '') {
  await setDoc(
    ref,
    { acks: { [dupKey(dn)]: { sig, by, at: new Date().toISOString().slice(0, 10) } } },
    { merge: true },
  );
}
