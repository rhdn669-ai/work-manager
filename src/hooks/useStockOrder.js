// 재고 통 줄 차례 저장 — settings/stockOrder { [회사]: { [갈래]: { [BOX]: [품목 id…] } } } (2026-10-15)
import { useEffect, useState } from 'react';
import { doc, onSnapshot, setDoc, db } from '../config/data';

const ref = doc(db, 'settings', 'stockOrder');

/** 그 회사·갈래의 BOX 별 차례 + 저장 함수 */
export function useStockOrder(company, kind) {
  const [order, setOrder] = useState({});
  useEffect(() => {
    if (!company) return undefined;
    return onSnapshot(
      ref,
      (snap) => setOrder((snap.exists() && snap.data()?.[company]?.[kind]) || {}),
      () => setOrder({}),
    );
  }, [company, kind]);
  const saveBox = (box, ids) => {
    // 화면부터 바꾼다 — 저장 왕복을 기다리면 끌어 놓은 줄이 한 박자 제자리로 튄다
    setOrder((o) => ({ ...o, [box]: ids }));
    return setDoc(ref, { [company]: { [kind]: { [box]: ids } } }, { merge: true });
  };
  return { order, saveBox };
}
