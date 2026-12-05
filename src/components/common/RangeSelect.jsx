import Select from './Select';

// 「시작 ~ 끝」 범위 고르기 — 출력 창 공용 (2026-12-05 대표님 「프로젝트 범위·입고일 범위」 · 단추가 끝없이 늘던 것 대신)
//   options: 차례대로 [{ value, label }]  from/to: value  onChange({ from, to })
// 시작이 끝보다 뒤면 둘을 맞춘다 — 거꾸로 된 범위는 만들지 않는다
export default function RangeSelect({ options, from, to, onChange, ariaLabel = '범위' }) {
  const idx = (v) => options.findIndex((o) => String(o.value) === String(v));
  const set = (nf, nt) => {
    if (idx(nf) > idx(nt)) {
      if (nf !== from) nt = nf;
      else nf = nt;
    }
    onChange({ from: nf, to: nt });
  };
  return (
    <div className="range-select">
      <Select value={from} onChange={(v) => set(v, to)} options={options} ariaLabel={`${ariaLabel} 시작`} />
      <span className="range-select-sep">~</span>
      <Select value={to} onChange={(v) => set(from, v)} options={options} ariaLabel={`${ariaLabel} 끝`} />
    </div>
  );
}
