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

// BOX 담당 고정 — 회사마다 「판넬 BOX = 홍길동」을 한 번 정해 두면 새 호기에서도 그 사람이 BOX 작업자로 들어간다
// (2026-11-13 대표님 「박스당 작업자 고정할수있게」 · 회사별 · 이미 만든 호기는 빈 칸만).
//   settings/workers.boxOwners = { 메티스: { 'P/W BOX': '홍길동', … } } — '' 는 고정 없음
export function subscribeBoxOwners(cb) {
  return onSnapshot(ref, (snap) => {
    const m = snap.exists() ? snap.data()?.boxOwners : null;
    cb(m && typeof m === 'object' ? m : {});
  });
}

export async function saveBoxOwner(company, box, name) {
  await setDoc(ref, { boxOwners: { [company]: { [box]: name || '' } }, updatedAt: new Date() }, { merge: true });
}
