import { COMPANIES } from '../../domain/production';

// 회사 탭(메티스 · 디에이치) — 생산현황·불량·자재가 같은 모양으로 쓴다 (2026-10-20 생산 메뉴 분리).
// counts: { 메티스: 49, … } 가 있으면 숫자를 붙인다. children 은 오른쪽 끝(보기 전환 등).
export default function CompanyTabs({ value, onChange, counts = null, children = null }) {
  return (
    <div className="company-tabs">
      {COMPANIES.map((c) => (
        <button key={c} type="button" className={`company-tab ${value === c ? 'on' : ''}`} onClick={() => onChange(c)}>
          {c}
          {counts && <b>{counts[c] || 0}</b>}
        </button>
      ))}
      {children}
    </div>
  );
}
