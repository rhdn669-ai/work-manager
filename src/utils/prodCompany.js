import { useState } from 'react';
import { COMPANIES } from '../domain/production';

// 생산 메뉴(생산현황·불량·자재)가 함께 쓰는 「고른 회사」 — 한 메뉴에서 디에이치를 고르면 다른 메뉴로
// 가도 디에이치로 열린다 (2026-10-20 대표님 「세 메뉴 모두, 고른 회사 기억」)
const KEY = 'wmProdCompany';

export function getProdCompany() {
  try {
    const v = localStorage.getItem(KEY);
    return COMPANIES.includes(v) ? v : COMPANIES[0];
  } catch {
    return COMPANIES[0];
  }
}

export function setProdCompany(c) {
  try {
    if (COMPANIES.includes(c)) localStorage.setItem(KEY, c);
  } catch {
    /* 저장이 막힌 브라우저 — 이번 화면에서만 쓴다 */
  }
}

export function useProdCompany() {
  const [company, setCompany] = useState(getProdCompany);
  const set = (c) => {
    setProdCompany(c);
    setCompany(c);
  };
  return [company, set];
}
