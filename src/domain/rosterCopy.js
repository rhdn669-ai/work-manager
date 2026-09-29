// 공수표 전월 복사 — 이번 달에 이미 있는 사람은 건너뛴다 (2026-09-28 대표님 「프로젝트 공수표에 전월
// 복사기능버튼이 사라졌네」). 예전엔 복사가 전월 명단을 통째로 다시 넣어서, 줄이 있는 달에서 누르면
// 같은 사람이 두 번 들어갔다 — 그래서 빈 달에만 버튼을 보였고, 한 줄만 넣어도 버튼이 사라졌다.
// 같은 사람 = 구분(직원·프리랜서…) + 업체 + 이름(상세)이 같은 줄.
export const rosterKey = (it) =>
  `${it?.itemType || 'freelancer'}|${String(it?.vendor || '').trim()}|${String(it?.detail || '').trim()}`;

/** 전월 명단 중 이번 달에 없는 사람만 — { add: [...], skip: 건너뛴 수 } */
export function planRosterCopy(prevItems, existing) {
  const have = new Set((existing || []).map(rosterKey));
  const taken = new Set(); // 전월에 같은 사람이 두 줄이면 한 번만 — 「이미 있음」 수에는 넣지 않는다
  const add = [];
  let skip = 0; // 이번 달에 이미 있어 건너뛴 사람 수(확인창에 보인다)
  for (const it of prevItems || []) {
    const k = rosterKey(it);
    if (have.has(k)) {
      if (!taken.has(k)) skip += 1;
      taken.add(k);
      continue;
    }
    if (taken.has(k)) continue;
    taken.add(k);
    add.push(it);
  }
  return { add, skip };
}
