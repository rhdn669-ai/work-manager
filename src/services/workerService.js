import { doc, onSnapshot, setDoc } from '../config/data';
import { db } from '../config/data';

// 작업자 명단 — 불량을 누구에게 맡길지 고르는 «고정 목록» (2026-09-28 대표님 인터뷰)
//
//   settings/workers  { list: [{ id, name, active }], updatedAt }
//
// 관리자가 이름만 넣는다. 퇴사한 사람은 지우지 않고 active=false 로 — 고르는 목록에서만 빠지고,
// 이미 그 이름이 남은 불량 기록은 그대로 읽힌다. 앱 계정이 없는 현장 인력도 넣을 수 있다.

const ref = doc(db, 'settings', 'workers');

export function subscribeWorkers(cb) {
  return onSnapshot(ref, (snap) => {
    const list = snap.exists() ? snap.data()?.list : [];
    cb(Array.isArray(list) ? list : []);
  });
}

export async function saveWorkers(list) {
  await setDoc(ref, { list, updatedAt: new Date() }, { merge: true });
}
