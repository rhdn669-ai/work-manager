// 품질 통계 기간 — 품질보증 첫 화면(불량률 추이·불량 유형 분포)과 불량 모아보기가 같은 기간 셈을 쓴다
// (2026-10-29 대표님 「월별 주간별 품질보증 첫페이지 값을 통일」 · 「불량 모아보기도 기간 선택」).

// 'YYYY-MM-DD' — 로컬 날짜 그대로 (toISOString 은 UTC 라 하루 밀린다)
export const isoDay = (dt) =>
  `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

const mondayOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));

const WD = ['일', '월', '화', '수', '목', '금', '토'];

/** 추이 묶음 — 'month' 최근 6개월 · 'week' 최근 12주(월~일) · 'day' 최근 14일. 날짜가 from~to 안이면 그 묶음 */
export function trendBuckets(period, today = new Date()) {
  if (period === 'day') {
    // 일별 (2026-10-30 대표님 「품질보증 월,주,일 별까지 볼수있게」)
    const out = [];
    for (let i = 13; i >= 0; i--) {
      const t = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      const k = isoDay(t);
      out.push({ key: k, label: `${t.getMonth() + 1}/${t.getDate()}`, from: k, to: k });
    }
    return out;
  }
  if (period === 'week') {
    const monday = mondayOf(today);
    const out = [];
    for (let i = 11; i >= 0; i--) {
      const from = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - i * 7);
      const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6);
      out.push({
        key: isoDay(from),
        label: `${from.getMonth() + 1}/${from.getDate()}`,
        from: isoDay(from),
        to: isoDay(to),
      });
    }
    return out;
  }
  const out = [];
  for (let i = 5; i >= 0; i--) {
    const t = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const m = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`;
    out.push({ key: m, label: `${t.getMonth() + 1}월`, from: `${m}-01`, to: `${m}-31` });
  }
  return out;
}

/** 걸러 보는 기간 — 불량 모아보기의 선택지 */
export const PERIODS = [
  { value: 'month', label: '최근 6개월' },
  { value: 'week', label: '최근 12주' },
  { value: 'thisMonth', label: '이번 달' },
  { value: 'thisWeek', label: '이번 주' },
  { value: 'all', label: '전체 기간' },
];

/** 기간 → { from, to } ('YYYY-MM-DD', 끝 포함). 전체 기간이면 null */
export function periodWindow(per, today = new Date()) {
  if (per === 'month' || per === 'week') {
    const b = trendBuckets(per, today);
    return { from: b[0].from, to: b[b.length - 1].to };
  }
  if (per === 'thisMonth') {
    const m = isoDay(today).slice(0, 7);
    return { from: `${m}-01`, to: `${m}-31` };
  }
  if (per === 'thisWeek') {
    const mon = mondayOf(today);
    const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
    return { from: isoDay(mon), to: isoDay(sun) };
  }
  return null;
}

/** 날짜(앞 10자리)가 기간 안인가 — 날짜가 없으면 기간을 걸었을 때 뺀다 */
export function inWindow(date, win) {
  if (!win) return true;
  const d = String(date || '').slice(0, 10);
  return !!d && d >= win.from && d <= win.to;
}

/** 기준일을 한 칸(달·주) 앞뒤로 — ‹ › 단추 (2026-10-30 대표님 「월별,주별이면 해당하는 월,주를 보여주는게 맞는듯」) */
export function shiftAnchor(period, d, step) {
  if (period === 'day') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + step);
  return period === 'week'
    ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * step)
    : new Date(d.getFullYear(), d.getMonth() + step, 1);
}
/** 기준일이 속한 달·주 한 칸 — { from, to, label } */
export function anchorBucket(period, d) {
  const b = trendBuckets(period, d);
  const last = b[b.length - 1];
  if (period === 'day') return { ...last, label: `${d.getMonth() + 1}월 ${d.getDate()}일 (${WD[d.getDay()]})` };
  if (period === 'week') {
    const [, fm, fd] = last.from.split('-').map(Number);
    const [, tm, td] = last.to.split('-').map(Number);
    return { ...last, label: `${fm}/${fd} ~ ${tm}/${td}` };
  }
  const [y, m] = last.key.split('-').map(Number);
  return { ...last, label: `${y}년 ${m}월` };
}
