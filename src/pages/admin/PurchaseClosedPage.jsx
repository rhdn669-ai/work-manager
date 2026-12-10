import { useState, useEffect, useMemo } from 'react';
import { fmtLong } from '../../utils/dateUtils';
import { useNavigate } from 'react-router-dom';
import { getPurchases, setPurchaseStatus } from '../../services/purchaseService';
import { useDialog } from '../../components/common/useDialog';
import Skeleton from '../../components/common/Skeleton';

// 종결된 발주 목록 — 정산까지 끝나 보드에서 내린 건들을 모아 본다.
// 삭제가 아니라 옮겨둔 것이므로 언제든 보드로 되돌릴 수 있다.

// 날짜 표기는 앱 공통(utils/dateUtils) — 2026.10.20 (2026-10-20)
const fmtDate = (ts) => fmtLong(ts);

// 월 묶음은 작성일(발주한 달) 기준 — 종결일은 한꺼번에 내린 날이라 달 구분이 안 된다.
// 날짜 읽기는 표의 작성일과 같은 함수로 — 저장 모양({seconds}·문자열·Date)이 섞여 있다
const monthKey = (p) =>
  fmtLong(p.createdAt || p.orderedAt, '')
    .slice(0, 7)
    .replace('.', '-');
const monthLabel = (k) => (k ? `${k.slice(0, 4)}년 ${Number(k.slice(5))}월` : '날짜 없음');

function itemStats(p) {
  const items = Array.isArray(p.items) ? p.items : [];
  return { count: items.length, qty: items.reduce((s, it) => s + Number(it.qty || 0), 0) };
}

export default function PurchaseClosedPage() {
  const { confirm, toast } = useDialog();
  const navigate = useNavigate();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState('');
  // 기본은 월별 — 가장 최근 달부터 (2026-12-10 대표님 「월별 업체별 등 필터 … 기본을 월별로」)
  const [month, setMonth] = useState(null); // null = 아직 안 정함(최근 달), '' = 전체 기간
  const [supplier, setSupplier] = useState('');
  const [site, setSite] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const all = await getPurchases();
        setRows(all.filter((p) => p.status === 'closed'));
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const months = useMemo(() => [...new Set(rows.map(monthKey))].filter(Boolean).sort().reverse(), [rows]);
  const curMonth = month === null ? months[0] || '' : month;
  const suppliers = useMemo(
    () => [...new Set(rows.map((p) => p.supplierName || ''))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ko')),
    [rows],
  );
  const sites = useMemo(
    () => [...new Set(rows.map((p) => p.siteName || ''))].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ko')),
    [rows],
  );

  const shown = useMemo(() => {
    const kw = search.trim().toLowerCase();
    const list = rows.filter(
      (p) =>
        (!curMonth || monthKey(p) === curMonth) &&
        (!supplier || p.supplierName === supplier) &&
        (!site || p.siteName === site) &&
        (!kw ||
          [p.title, p.supplierName, p.siteName, p.requesterName].some((v) => (v || '').toLowerCase().includes(kw))),
    );
    // 최근에 종결한 것이 위로
    const t = (p) => {
      const d = p.closedAt?.toDate ? p.closedAt.toDate() : p.closedAt ? new Date(p.closedAt) : null;
      return d ? d.getTime() : 0;
    };
    return [...list].sort((a, b) => t(b) - t(a));
  }, [rows, search, curMonth, supplier, site]);

  const total = useMemo(() => shown.reduce((s, p) => s + Number(p.totalAmount || 0), 0), [shown]);

  async function handleReopen(e, p) {
    e.stopPropagation();
    const ok = await confirm({
      title: '보드로 되돌리기',
      message: `"${p.title}"\n\n종결을 풀고 결제완료 상태로 되돌립니다.`,
    });
    if (!ok) return;
    setBusyId(p.id);
    try {
      await setPurchaseStatus(p.id, 'settled', { closedAt: null });
      setRows((prev) => prev.filter((x) => x.id !== p.id));
      toast('보드로 복귀', 'success');
    } catch {
      toast('되돌리기 실패. 다시 시도해 주세요', 'error');
    } finally {
      setBusyId('');
    }
  }

  if (loading) return <Skeleton.Rows count={6} />;

  return (
    <div className="purchase-list-page">
      {/* (2026-09-05 대표님 UI 기준안) page-actions 보강 */}
      <div className="page-header">
        <h2>종결 발주</h2>
        <div className="page-actions"></div>
      </div>

      <p className="field-hint" style={{ marginBottom: 12 }}>
        정산까지 끝나 보드에서 내린 발주. 삭제가 아니라 언제든 되돌릴 수 있습니다.
      </p>

      <div className="purchase-filters no-print">
        <input
          type="text"
          className="purchase-filter-search"
          placeholder="제목 · 구매처 · 프로젝트 · 등록자 검색"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select aria-label="작성월" value={curMonth} onChange={(e) => setMonth(e.target.value)}>
          <option value="">전체 기간</option>
          {months.map((k) => (
            <option key={k} value={k}>
              {monthLabel(k)}
            </option>
          ))}
        </select>
        <select aria-label="구매처" value={supplier} onChange={(e) => setSupplier(e.target.value)}>
          <option value="">전체 구매처</option>
          {suppliers.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <select aria-label="프로젝트" value={site} onChange={(e) => setSite(e.target.value)}>
          <option value="">전체 프로젝트</option>
          {sites.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </div>

      {shown.length === 0 ? (
        <p className="purchase-empty">{rows.length === 0 ? '종결된 발주 없음' : '조건에 맞는 발주 없음'}</p>
      ) : (
        <>
          <div className="table-scroll-x pur-table-wrap">
            <table className="table pur-table">
              <thead>
                <tr>
                  <th scope="col" className="pur-c-status">
                    상태
                  </th>
                  <th scope="col" className="pur-c-title">
                    제목
                  </th>
                  <th scope="col" className="pur-c-sup">
                    구매처
                  </th>
                  <th scope="col" className="pur-c-proj">
                    프로젝트
                  </th>
                  <th scope="col" className="pur-c-items">
                    품목/수량
                  </th>
                  <th scope="col" className="pur-c-amt">
                    공급가
                  </th>
                  <th scope="col" className="pur-c-vat">
                    VAT 포함
                  </th>
                  <th scope="col" className="pur-c-date">
                    작성일
                  </th>
                  <th scope="col" className="pur-c-date">
                    종결일
                  </th>
                  <th scope="col" className="pur-c-act col-action">
                    작업
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => {
                  const amt = Number(p.totalAmount || 0);
                  return (
                    <tr key={p.id} className="pur-row" onClick={() => navigate(`/admin/purchase/${p.id}`)}>
                      <td data-label="상태">
                        <span className="purchase-badge purchase-badge-closed">종결</span>
                      </td>
                      <td data-label="제목" className="pur-c-title">
                        <div className="pur-title u-ellipsis-1" title={p.title || ''}>
                          {p.title || '-'}
                        </div>
                        {p.subtitle && (
                          <div className="pur-sub u-ellipsis-1" title={p.subtitle}>
                            {p.subtitle}
                          </div>
                        )}
                      </td>
                      <td data-label="구매처" className="pur-c-sup u-ellipsis-1" title={p.supplierName || ''}>
                        {p.supplierName || '-'}
                      </td>
                      <td data-label="프로젝트" className="pur-c-proj u-ellipsis-1" title={p.siteName || ''}>
                        {p.siteName || '프로젝트 미지정'}
                      </td>
                      <td data-label="품목/수량" className="pur-c-items pur-items">
                        품목 {itemStats(p).count} · 수량 {itemStats(p).qty}
                      </td>
                      <td data-label="공급가" className="pur-c-amt pur-amt">
                        {amt.toLocaleString()}원
                      </td>
                      <td data-label="VAT 포함" className="pur-c-vat pur-vat">
                        {Math.round(amt * 1.1).toLocaleString()}원
                      </td>
                      <td data-label="작성일" className="pur-c-date">
                        {fmtDate(p.createdAt || p.orderedAt)}
                      </td>
                      <td data-label="종결일" className="pur-c-date">
                        {fmtDate(p.closedAt)}
                      </td>
                      <td data-label="작업" className="pur-c-act col-action" onClick={(e) => e.stopPropagation()}>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            onClick={(e) => handleReopen(e, p)}
                            disabled={busyId === p.id}
                          >
                            되돌리기
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="pur-closed-sum">
            {shown.length}건 · 합계 {total.toLocaleString()}원 (부가세 포함 {Math.round(total * 1.1).toLocaleString()}
            원)
          </p>
        </>
      )}
    </div>
  );
}
