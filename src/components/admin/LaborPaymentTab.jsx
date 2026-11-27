import { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDialog } from '../common/useDialog';
import Icon from '../common/Icon';
import Modal from '../common/Modal';
import Select from '../common/Select';
import MoneyCard from '../common/MoneyCard';
import { getAllSites } from '../../services/siteService';
import { getFreelancers, getAllClosingItems } from '../../services/outsourceService';
import {
  getLaborLedger,
  addLaborPaid,
  removeLastLaborPaid,
  getLaborSettings,
  setLaborPersonTerm,
} from '../../services/marginClosingService';
import { laborPayRows, DEFAULT_PERSON_TERM } from '../../domain/laborClosing';
import { withVat } from '../../domain/marginClosing';
import { paymentTermLabel } from '../../utils/paymentTerms';
import { fmtLong } from '../../utils/dateUtils';

const won = (n) => (Number(n) || 0).toLocaleString();

// 개인 결제일 고르기 — 「익월 N일 · 익월 말일 · 당월 말일」
const TERM_OPTIONS = [
  ...[5, 10, 15, 20, 25].map((d) => ({ value: `nextMonth:${d}`, label: `익월 ${d}일` })),
  { value: 'nextMonthEnd:0', label: '익월 말일' },
  { value: 'thisMonthEnd:0', label: '당월 말일' },
];
const termValue = (t) => `${t?.paymentTermType || 'nextMonth'}:${Number(t?.paymentTermDay) || 0}`;

const STATE = {
  wait: { label: '결제대기', cls: 'purchase-badge-draft' },
  extra: { label: '추가 결제', cls: 'purchase-badge-partial' },
  paid: { label: '결제완료', cls: 'purchase-badge-received' },
  over: { label: '결제완료', cls: 'purchase-badge-received' },
  recheck: { label: '재확정 대기', cls: 'purchase-badge-draft' },
};

// 결제마감일 'YYYY-MM-DD' → 'YYYY.MM' (발주 탭 년월 선택과 같은 키)
const dueMonth = (d) => (d ? String(d).slice(0, 7).replace('-', '.') : '');

function ymdToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 결제 › 인력·협력사 — 현장 마감의 협력사·프리랜서·일용직 돈.
// 마감 리스트에서 대표님이 확정한 줄이 결제 대기로 온다. 한 줄 = 받는 쪽 × 한 달 (2026-11-27 명세).
// month 를 주면(결제 › 전체 탭) 위쪽 년월 선택을 따르고, 안 주면 자기 년월 선택을 보인다.
export default function LaborPaymentTab({ suppliers, by, month }) {
  const navigate = useNavigate();
  const { toast, confirm } = useDialog();
  const [loading, setLoading] = useState(true);
  const [ledger, setLedger] = useState({});
  const [items, setItems] = useState([]);
  const [sites, setSites] = useState([]);
  const [freelancers, setFreelancers] = useState([]);
  const [personTerm, setPersonTerm] = useState(DEFAULT_PERSON_TERM);
  const [payDlg, setPayDlg] = useState(null); // { r, date }
  const [busy, setBusy] = useState('');
  const [ownMonth, setOwnMonth] = useState(() => dueMonth(ymdToday())); // 기본: 현재 월 (발주 탭과 같음)
  const monthFilter = month ?? ownMonth;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [lg, its, st, fl, term] = await Promise.all([
        getLaborLedger(),
        getAllClosingItems(),
        getAllSites(),
        getFreelancers().catch(() => []),
        getLaborSettings().catch(() => null),
      ]);
      setLedger(lg.byMonth);
      setItems(its);
      setSites(st);
      setFreelancers(fl);
      if (term) setPersonTerm(term);
    } catch (err) {
      console.error(err);
      toast('인력·협력사 결제 불러오기 실패', 'error', 0);
    } finally {
      setLoading(false);
    }
  }, [toast]);
  useEffect(() => {
    load();
  }, [load]);

  const allRows = useMemo(
    () => laborPayRows(ledger, items, { sites, freelancers, suppliers, personTerm }),
    [ledger, items, sites, freelancers, suppliers, personTerm],
  );
  // 년월 선택 — 결제마감월 기준, 최신순. 현재 월은 데이터가 없어도 고를 수 있게
  const monthOptions = useMemo(() => {
    const set = new Set([dueMonth(ymdToday())]);
    for (const r of allRows) if (r.payDue) set.add(dueMonth(r.payDue));
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [allRows]);
  const rows = useMemo(
    () => (monthFilter === 'all' ? allRows : allRows.filter((r) => dueMonth(r.payDue) === monthFilter)),
    [allRows, monthFilter],
  );
  const waitSum = rows.reduce((a, r) => a + r.due, 0);
  const paidSum = rows.reduce((a, r) => a + r.paid, 0);
  const waitCount = rows.filter((r) => r.due > 0).length;

  async function changeTerm(v) {
    const [type, day] = String(v).split(':');
    const t = { paymentTermType: type, paymentTermDay: Number(day) || 0 };
    setPersonTerm(t);
    try {
      await setLaborPersonTerm(t, by);
      toast(`개인 결제일 ${paymentTermLabel(t)}`, 'success');
    } catch (err) {
      console.error(err);
      toast('저장 실패', 'error', 0);
    }
  }

  async function submitPay() {
    const { r, date } = payDlg;
    if (!date) return;
    setPayDlg(null);
    setBusy(r.key);
    try {
      const [y, m, d] = date.split('-').map(Number);
      const paidAt = date === ymdToday() ? new Date() : new Date(y, m - 1, d, 12);
      await addLaborPaid(r.monthKey, r.key, { amount: r.due, paidAt, by });
      await load();
      toast(`「${r.vendor}」 ${won(r.due)}원 결제 완료`, 'success', 0);
    } catch (err) {
      console.error(err);
      toast('결제 완료 실패', 'error', 0);
    } finally {
      setBusy('');
    }
  }

  async function cancelPay(r) {
    const last = r.paidList[r.paidList.length - 1];
    if (!last) return;
    if (
      !(await confirm({ title: '결제 취소', message: `「${r.vendor}」 ${won(last.amount)}원 결제 완료를 취소할까요?` }))
    )
      return;
    setBusy(r.key);
    try {
      await removeLastLaborPaid(r.monthKey, r.key);
      await load();
      toast('결제 완료 취소', 'success');
    } catch (err) {
      console.error(err);
      toast('취소 실패', 'error', 0);
    } finally {
      setBusy('');
    }
  }

  if (loading) return <p className="text-muted">불러오는 중...</p>;

  return (
    <>
      <div className="payment-filterbar no-print">
        {month == null && (
          <Select
            className="payment-month-select"
            value={ownMonth}
            onChange={setOwnMonth}
            options={[
              { value: 'all', label: '전체 기간' },
              ...monthOptions.map((m) => ({ value: m, label: `${m.replace('.', '년 ')}월` })),
            ]}
            ariaLabel="결제마감 년월 선택"
          />
        )}
        <span className="labor-term-label">개인 결제일</span>
        <Select
          value={termValue(personTerm)}
          onChange={changeTerm}
          options={TERM_OPTIONS}
          ariaLabel="프리랜서·일용직 결제일"
        />
      </div>

      {rows.length === 0 ? (
        <div className="trash-empty">
          {allRows.length === 0 ? '마감 리스트에서 확정한 현장 인력 없음' : '이 달 결제마감 없음'}
        </div>
      ) : (
        <>
          <div className="sum-cards no-print">
            <MoneyCard
              label="결제 대기"
              supply={waitSum}
              tone="wait"
              sub={waitCount > 0 ? `대기 ${waitCount}건` : '대기 없음'}
            />
            <MoneyCard label="결제 완료" supply={paidSum} tone="good" />
            <MoneyCard label="합계" supply={waitSum + paidSum} sub={`받는 쪽 ${rows.length}건`} />
          </div>

          <div className="table-scroll-x">
            <table className="table cards-sm payment-detail-table labor-pay-table">
              <thead>
                <tr>
                  <th scope="col" style={{ width: 110 }}>
                    상태
                  </th>
                  <th scope="col" style={{ width: 160 }}>
                    받는 쪽
                  </th>
                  <th scope="col" style={{ width: 70 }}>
                    일한 달
                  </th>
                  <th scope="col">내역</th>
                  <th scope="col" className="col-num" style={{ width: 130 }}>
                    확정 금액
                  </th>
                  <th scope="col" className="col-num" style={{ width: 130 }}>
                    낼 돈
                  </th>
                  <th scope="col" style={{ width: 104 }}>
                    결제마감일
                  </th>
                  <th scope="col" style={{ width: 104 }}>
                    결제완료일
                  </th>
                  <th scope="col" className="col-action">
                    작업
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const st = STATE[r.state];
                  return (
                    <tr key={r.key} className={r.state === 'paid' ? 'is-paid-row' : ''}>
                      <td data-label="상태">
                        <span className={`purchase-badge ${st.cls}`}>{st.label}</span>
                      </td>
                      <td data-label="받는 쪽" className="u-ellipsis" title={r.vendor}>
                        <strong>{r.vendor}</strong>
                        {r.unregistered && <span className="pay-unconfirmed">업체 미등록</span>}
                      </td>
                      <td data-label="일한 달">{r.workMonth}월</td>
                      <td data-label="내역" className="u-ellipsis" title={`${r.sites.join(' · ')} · ${r.description}`}>
                        {r.siteName ? `${r.siteName} · ` : ''}
                        {r.description}
                        {r.changed && (
                          <span className="pay-unconfirmed" title="마감 리스트에서 다시 확정해야 결제 대기로 옴">
                            {won(r.changed.from)} → {won(r.changed.to)}
                          </span>
                        )}
                        {r.state === 'over' && (
                          <span className="pay-unconfirmed">초과 지급 {won(r.paid - r.amount)}</span>
                        )}
                      </td>
                      <td data-label="확정 금액" className="col-num payment-amount-cell">
                        {won(r.amount)}원
                        {!r.noVat && <span className="pay-adjusted">VAT 포함 {won(withVat(r.amount))}</span>}
                      </td>
                      <td data-label="낼 돈" className="col-num payment-amount-cell pay-supply">
                        {r.due > 0 ? `${won(r.due)}원` : '-'}
                      </td>
                      <td data-label="결제마감일">{r.payDue ? fmtLong(r.payDue) : '-'}</td>
                      <td data-label="결제완료일">{r.lastPaidAt ? fmtLong(r.lastPaidAt) : '-'}</td>
                      <td data-label="작업" className="col-action">
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            onClick={() =>
                              navigate(`/admin/margin-closing?y=${r.monthKey.slice(0, 4)}&m=${r.workMonth}`)
                            }
                            title={r.state === 'recheck' ? '현장 금액이 바뀜 · 마감 리스트에서 다시 확정' : undefined}
                          >
                            <Icon name="chevronRight" className="btn-ic" />
                            마감 리스트
                          </button>
                          {r.due > 0 && (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => setPayDlg({ r, date: ymdToday() })}
                              disabled={busy === r.key}
                            >
                              {r.state === 'extra' ? '추가 결제 완료' : '결제 완료'}
                            </button>
                          )}
                          {r.paidList.length > 0 && r.due === 0 && (
                            <button
                              type="button"
                              className="btn btn-sm po-act-btn--on"
                              onClick={() => cancelPay(r)}
                              disabled={busy === r.key}
                              title="마지막 회차 결제 완료를 취소합니다"
                            >
                              결제 취소
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {payDlg && (
        <Modal isOpen onClose={() => setPayDlg(null)} title="결제 완료">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitPay();
            }}
          >
            <p className="field-hint">
              {payDlg.r.vendor} · {payDlg.r.workMonth}월분 · {won(payDlg.r.due)}원
            </p>
            <div className="form-group">
              <label htmlFor="labor-paid-date">실제 결제일</label>
              <input
                id="labor-paid-date"
                type="date"
                max={ymdToday()}
                required
                value={payDlg.date}
                onChange={(e) => setPayDlg((s) => ({ ...s, date: e.target.value }))}
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={() => setPayDlg(null)}>
                취소
              </button>
              <button type="submit" className="btn btn-primary">
                결제 완료
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
