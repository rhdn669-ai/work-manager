import { doc, onSnapshot, setDoc } from '../config/data';
import { db } from '../config/data';

// 발주 요청 메일의 공통 문구 — settings/poMailTemplate { body, updatedBy, updatedAt }
// 코드에 박혀 있던 문구를 발주현황에서 고칠 수 있게 (2026-10-14 대표님 「공용 문구 하드코딩 내역을 발주현황에서 등록」).
// 비어 있으면 utils/poMailBody 의 기본 문구를 쓴다.
const ref = doc(db, 'settings', 'poMailTemplate');

export function subscribePoMailTemplate(cb) {
  return onSnapshot(
    ref,
    (snap) => cb(snap.exists() ? String(snap.data()?.body || '') : ''),
    () => cb(''),
  );
}

export async function savePoMailTemplate(body, by = '') {
  await setDoc(ref, { body: String(body || ''), updatedBy: by, updatedAt: new Date() }, { merge: true });
}
