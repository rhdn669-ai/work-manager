// 요약 숫자 카드 — 색은 뜻으로만(주 = 네이비 · 진행 = 파랑 · 주의 = 노랑 · 위험 = 빨강). 오렌지는 안 쓴다
export default function SummaryCard({ label, value, tone = 'primary' }) {
  return (
    <div className={`card summary-card is-${tone}`}>
      <div className="summary-label">{label}</div>
      <div className="summary-value">{value}</div>
    </div>
  );
}
