import { doc, getDoc, onSnapshot, setDoc } from '../config/data';
import { db } from '../config/data';
import { makeCustomType } from '../domain/defectTypes';

// 현장에서 더한 불량 유형 — settings/defectTypes { list: [{ key, label, color }], hidden: [key…] }
// (2026-09-28 대표님 「불량 유형 추가도 검수자가 가능하게 하고 집계랑 자동연동」)
const ref = doc(db, 'settings', 'defectTypes');

export function subscribeDefectTypes(cb) {
  return onSnapshot(ref, (snap) => {
    const d = snap.exists() ? snap.data() || {} : {};
    cb(
      Array.isArray(d.list) ? d.list : [],
      Array.isArray(d.hidden) ? d.hidden : [],
      // 대분류 묶음 · 소분류 — 없으면 화면이 초안(DEFAULT_GROUPS)을 쓴다 (2026-10-29)
      Array.isArray(d.groups) ? d.groups : null,
      d.subs && typeof d.subs === 'object' ? d.subs : {},
    );
  });
}

/** 대분류 묶음 통째로 저장 — [{ id, label, keys }] (2026-10-29 대표님 「대분류 중분류 소분류」) */
export async function saveDefectGroups(groups, by = '') {
  await setDoc(
    ref,
    { groups: groups.map((g) => ({ id: g.id, label: g.label, keys: g.keys })), groupsBy: by, updatedAt: new Date() },
    { merge: true },
  );
}

/** 한 유형의 소분류 목록 저장 */
export async function saveDefectSubs(typeKey, list, by = '') {
  await setDoc(ref, { subs: { [typeKey]: list }, subsBy: by, updatedAt: new Date() }, { merge: true });
}

/** 유형 지우기·되살리기 — 고르는 목록에서만 빼고 넣는다. 이름·키는 남겨 지난 불량의 집계가 그대로 간다
 *  (2026-10-16 대표님 「유형 삭제도 가능하게」) */
export async function setDefectTypeHidden(key, hidden, by = '') {
  const snap = await getDoc(ref);
  const cur = snap.exists() && Array.isArray(snap.data()?.hidden) ? snap.data().hidden : [];
  const next = hidden ? [...new Set([...cur, key])] : cur.filter((k) => k !== key);
  await setDoc(ref, { hidden: next, hiddenBy: by, updatedAt: new Date() }, { merge: true });
}

/** 새 유형 — 저장된 최신 목록에 붙인다. 이름이 이미 있으면 null (기본 유형 포함) */
export async function addDefectType(label, by = '') {
  const snap = await getDoc(ref);
  const list = snap.exists() && Array.isArray(snap.data()?.list) ? snap.data().list : [];
  const t = makeCustomType(list, label);
  if (!t) return null;
  await setDoc(
    ref,
    { list: [...list, { ...t, by, at: new Date().toISOString() }], updatedAt: new Date() },
    { merge: true },
  );
  return t;
}
