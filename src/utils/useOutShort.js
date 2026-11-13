import { useEffect, useMemo, useState } from 'react';
import { getBomBySite } from '../services/bomService';
import { outShortList, outShortTargets } from '../domain/outShort';

/** 공용 아이디 「출고 부족 자재」 — 자재 출고를 찍은 출고 전 호기의 BOM 만 읽어 모자란 품목을 센다.
 *  materials 가 아직 안 왔으면(null) 빈 목록 — 부족 0 으로 잘못 보이지 않게 ready 로 구분한다. */
export function useOutShort(panels, materials) {
  const [bomByProject, setBomByProject] = useState({});
  const targets = useMemo(() => outShortTargets(panels), [panels]);
  useEffect(() => {
    const ids = [...new Set(targets.map((p) => p.bomLink.projectId))].filter((id) => !(id in bomByProject));
    if (ids.length === 0) return undefined;
    let alive = true;
    Promise.all(ids.map((id) => getBomBySite(id).then((rows) => [id, rows || []])))
      .then((pairs) => {
        if (alive) setBomByProject((prev) => ({ ...prev, ...Object.fromEntries(pairs) }));
      })
      .catch((err) => console.error('[출고 부족] BOM 읽기 실패:', err));
    return () => {
      alive = false;
    };
  }, [targets, bomByProject]);
  const ready = materials !== null && targets.every((p) => p.bomLink.projectId in bomByProject);
  const list = useMemo(
    () => (materials ? outShortList(targets, materials, bomByProject) : []),
    [targets, materials, bomByProject],
  );
  return { list, ready };
}
