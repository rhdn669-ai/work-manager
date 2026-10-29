import { useEffect, useState } from 'react';
import { subscribeDefectTypes } from '../services/defectTypeService';
import { allDefectTypes, setCustomDefectTypes, buildTaxonomy, resolveGroups } from '../domain/defectTypes';
import { syncDefectTypeFields } from '../domain/qualityFormFields';

// 불량 유형 목록(기본 12종 + 현장에서 더한 것) — 쓰는 화면마다 부르면 된다.
// 받는 순간 공용 목록(domain/defectTypes)과 품질 서식 칸(FORM_FIELDS)을 함께 맞춘다 —
// 그래야 품질 연동(부적합·출하검사 실적의 유형별 건수)이 어느 화면에서 저장해도 같은 목록으로 센다.
// Layout 에서도 부르므로 앱이 켜지면 곧바로 채워진다. (2026-09-28 대표님 「집계랑 자동연동」)
export function useDefectTypes() {
  const [types, setTypes] = useState(allDefectTypes);
  // 지운(숨긴) 유형도 목록에는 남긴다 — hidden 표시만 붙여, 등록 화면은 거르고 집계·차트는 그대로 센다
  // (2026-10-16 대표님 「유형 삭제도 가능하게」)
  useEffect(
    () =>
      subscribeDefectTypes((list, hidden = []) => {
        setCustomDefectTypes(list);
        syncDefectTypeFields();
        const off = new Set(hidden);
        setTypes(allDefectTypes().map((t) => (off.has(t.key) ? { ...t, hidden: true } : t)));
      }),
    [],
  );
  return types;
}

/**
 * 대분류·중분류(유형)·소분류를 함께 — { types, taxonomy: [{ id, label, types }], groups: [{ id, label, keys }], subs }
 * 등록 화면·불량 유형 탭·품질보증이 같은 묶음을 본다 (2026-10-29 대표님 「품질보증이랑도 연계」)
 */
export function useDefectTaxonomy() {
  const [state, setState] = useState(() => {
    const types = allDefectTypes();
    return { types, taxonomy: buildTaxonomy(types, null), groups: resolveGroups(types, null), subs: {} };
  });
  useEffect(
    () =>
      subscribeDefectTypes((list, hidden = [], saved = null, subs = {}) => {
        setCustomDefectTypes(list);
        syncDefectTypeFields();
        const off = new Set(hidden);
        const types = allDefectTypes().map((t) => (off.has(t.key) ? { ...t, hidden: true } : t));
        setState({
          types,
          taxonomy: buildTaxonomy(types, saved),
          groups: resolveGroups(types, saved),
          subs: subs || {},
        });
      }),
    [],
  );
  return state;
}
