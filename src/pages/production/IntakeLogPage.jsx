import { useEffect, useMemo, useState } from 'react';
import Icon from '../../components/common/Icon';
import ViewSwitch from '../../components/common/ViewSwitch';
import { useArrived } from '../../utils/useArrived';
import { useFillHeight } from '../../utils/useFillHeight';
import { subscribeStock } from '../../services/stockService';
import { subscribePurchaseItems } from '../../services/purchaseService';

// 입고 이력 — 사급·도급 통에 «들어온» 기록만 모아 본다 (2026-10-29 대표님 「자재쪽에 입고이력으로 해서
// 사급,도급통에 들어온거 이력남는곳」). 통마다 이미 log[] 가 쌓이고 있어 새로 적는 것은 없다 — 보는 곳이다.
// 도급 통(paidStock)은 판금도 함께 쓴다 — 같은 통이라 「도급」으로 묶어 보인다.
const IN_KINDS = {
  in: { label: '직접 넣음', cls: 'status-badge--done', sign: 1 },
  'po-in': { label: '발주 입고', cls: 'status-badge--done', sign: 1 },
  back: { label: '호기에서 돌아옴', cls: 'status-badge--wait', sign: 1 },
  'po-cancel': { label: '입고 취소', cls: 'status-badge--cancel', sign: -1 },
  // 통을 거치지 않고 호기에 바로 넣은 것 — 통에는 «들어옴→나감» 한 쌍으로 남는다 (2026-10-30 대표님)
  direct: { label: '재고 없이 입고', cls: 'status-badge--wait', sign: 1 },
};
// 기록 → 구분 키. 재고 없이 입고의 «들어옴»은 따로 보인다
const kindOf = (l) => (l?.direct && l?.kind === 'in' ? 'direct' : l?.kind);
const TONG = { free: '사급', paid: '도급' };

// 기록 시각 — 서버 층이 ISO 글자를 «toDate 가 있는 값»으로 바꿔 넘긴다. 글자로만 다루면 빈칸이 되고
// 정렬도 뒤섞였다 (2026-10-29 대표님 「오늘 기록이 왜 없지」). 어느 모양이든 밀리초로
const msOf = (v) => {
  if (!v) return 0;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.toDate === 'function') return v.toDate().getTime();
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? 0 : t;
};
const p2 = (n) => String(n).padStart(2, '0');
// 날짜·시각을 두 줄로 — 좁은 화면에서도 날짜가 잘리지 않게 (2026-10-29 대표님 「숫자 짤림」)
const dayOf = (ms) => {
  if (!ms) return '';
  const d = new Date(ms);
  const year = d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}.`;
  return `${year}${p2(d.getMonth() + 1)}.${p2(d.getDate())}`;
};
const timeOf = (ms) => (ms ? `${p2(new Date(ms).getHours())}:${p2(new Date(ms).getMinutes())}` : '');

export default function IntakeLogPage({ company = '' }) {
  const scrollRef = useFillHeight();
  const { take, has } = useArrived();
  const [free, setFree] = useState({});
  const [paid, setPaid] = useState({});
  const [view, setView] = useState('all'); // all · free · paid
  const [q, setQ] = useState('');
  // 품목 목록 — 통에 도번·이름이 비어 있으면 여기서 채운다 (통 129개 중 119개가 도번 없이 저장돼 있었다)
  const [master, setMaster] = useState([]);
  useEffect(() => subscribePurchaseItems(setMaster), []);
  const masterMap = useMemo(() => Object.fromEntries(master.map((m) => [m.id, m])), [master]);
  useEffect(() => subscribeStock('free', company, take('free', setFree)), [company, take]);
  useEffect(() => subscribeStock('paid', company, take('paid', setPaid)), [company, take]);

  const rows = useMemo(() => {
    const out = [];
    for (const [tong, map] of [
      ['free', free],
      ['paid', paid],
    ]) {
      for (const s of Object.values(map)) {
        (Array.isArray(s.log) ? s.log : []).forEach((l, i) => {
          if (!IN_KINDS[kindOf(l)]) return;
          out.push({ key: `${tong}-${s.id}-${i}`, tong, s, l, ms: msOf(l.at) });
        });
      }
    }
    return out.sort((a, b) => b.ms - a.ms);
  }, [free, paid]);

  const list = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (view !== 'all' && r.tong !== view) return false;
      if (!kw) return true;
      const m = masterMap[r.s.itemId] || {};
      return [r.s.code, r.s.name, r.s.spec, r.s.drawingNo || m.drawingNo, r.l.note, r.l.by]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(kw));
    });
  }, [rows, view, q, masterMap]);

  if (!has('free') || !has('paid'))
    return (
      <div className="empty-state">
        <p>불러오는 중…</p>
      </div>
    );

  const sumIn = list.reduce((a, r) => a + IN_KINDS[kindOf(r.l)].sign * (Number(r.l.n) || 0), 0);

  return (
    <div className="fstock">
      <div className="fstock-head no-print">
        <div className="fstock-sums">
          <ViewSwitch
            options={[
              { value: 'all', label: '전체' },
              { value: 'free', label: '사급' },
              { value: 'paid', label: '도급' },
            ]}
            value={view}
            onChange={setView}
            ariaLabel="입고 이력 통"
          />
          <span className="fstock-sum">
            기록 <b>{list.length}건</b>
          </span>
          <span className="fstock-sum fstock-sum-other">들어온 수량 합 {sumIn.toLocaleString()}</span>
        </div>
        <input
          className="fstock-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="품목·도번·발주서·담당으로 찾기"
          aria-label="입고 이력 찾기"
        />
      </div>

      {list.length === 0 ? (
        <div className="empty-state">
          <Icon name="box" />
          <p>{company} 입고 이력이 없습니다</p>
          <span>발주서 입고나 재고 화면에서 넣은 수량이 여기에 남습니다.</span>
        </div>
      ) : (
        <div className="table-scroll-x pmat-scroll no-print" ref={scrollRef}>
          <table className="table pmat-table inc-table">
            <colgroup>
              {['56px', '72px', '60px', '10%', '16%', null, '124px', '72px', '80px', '15%'].map((w, i) => (
                <col key={i} style={w ? { width: w } : undefined} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className="col-no">
                  No
                </th>
                <th scope="col">일시</th>
                <th scope="col">통</th>
                <th scope="col">도번</th>
                <th scope="col">품명</th>
                <th scope="col">규격</th>
                <th scope="col">구분</th>
                <th scope="col">수량</th>
                <th scope="col">담당</th>
                <th scope="col">비고</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r, i) => {
                const k = IN_KINDS[kindOf(r.l)];
                const n = Number(r.l.n) || 0;
                return (
                  <tr key={r.key}>
                    <td className="col-no intake-no">{i + 1}</td>
                    <td className="pmat-meta intake-at">
                      <b>{dayOf(r.ms)}</b>
                      <span>{timeOf(r.ms)}</span>
                    </td>
                    <td>
                      <span className={`intake-tong is-${r.tong}`}>{TONG[r.tong]}</span>
                    </td>
                    <td className="pmat-drawing">{r.s.drawingNo || masterMap[r.s.itemId]?.drawingNo || ''}</td>
                    <td className="u-wrap">{r.s.name || masterMap[r.s.itemId]?.name || r.s.code || ''}</td>
                    <td className="pmat-spec u-wrap" title={r.s.spec || masterMap[r.s.itemId]?.spec || ''}>
                      {r.s.spec || masterMap[r.s.itemId]?.spec || ''}
                    </td>
                    <td>
                      <span className={`status-badge ${k.cls}`}>{k.label}</span>
                    </td>
                    <td className={`intake-n${k.sign < 0 ? ' is-minus' : ''}`}>
                      {k.sign < 0 ? '−' : '+'}
                      {n.toLocaleString()}
                    </td>
                    <td className="u-wrap">{r.l.by || ''}</td>
                    <td className="u-wrap">
                      {[
                        r.l.note,
                        r.l.ours ? '우리 몫' : '',
                        r.l.kind === 'po-in' && r.l.applied === false ? '기록만' : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
