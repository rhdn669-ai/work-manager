import { useCallback, useMemo } from 'react';
import { EditLockContext } from './useEditLock';

// 「잠금」은 없앴다 — 앱 전체가 늘 풀린 상태다 (2026-10-15 대표님 「잠금 버튼은 삭제 하자 전체로」).
// 9/18 에 마우스 PC 에서 먼저 없앴고, 이제 태블릿도 같다. 칸 수정·끌어서 순서·골라서 지우기가
// 자물쇠 없이 바로 된다. 화면들은 그대로 useEditLock() 으로 「지금 고칠 수 있나」를 묻는다 —
// 관리자 전용 같은 조건(enabled)은 거기서 계속 걸린다.
export function EditLockProvider({ children }) {
  const register = useCallback(() => () => {}, []);
  const value = useMemo(() => ({ on: true, register, toggle: () => {} }), [register]);
  return <EditLockContext.Provider value={value}>{children}</EditLockContext.Provider>;
}
