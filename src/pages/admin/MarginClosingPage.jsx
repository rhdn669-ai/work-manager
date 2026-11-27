import { useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/useAuth';
import { useDialog } from '../../components/common/useDialog';
import Select from '../../components/common/Select';
import MoneyInput from '../../components/common/MoneyInput';
import Skeleton from '../../components/common/Skeleton';
import Modal from '../../components/common/Modal';
import MoneyCard from '../../components/common/MoneyCard';
import Icon from '../../components/common/Icon';
import EmptyState from '../../components/common/EmptyState';
import TrashModal from '../../components/common/TrashModal';
import MailReplyList from '../../components/common/MailReplyList';
import { useEditLock } from '../../contexts/useEditLock';
import { getAllSites, getFinanceItems, getClosingItems } from '../../services/siteService';
import { getFreelancers } from '../../services/outsourceService';
import { getPurchases, getSuppliers, subscribePurchaseItems } from '../../services/purchaseService';
import { addMailLog, getStatementRequests } from '../../services/mailService';
import {
  sendTrackedMail,
  getStatementReplies,
  subscribeStatementReplies,
  subscribeStatementThreads,
} from '../../services/mailThreadService';
import { resolveEmail } from '../../domain/supplierContacts';
import { buildMailHtml, mailSubject, senderLine, cardAttachment } from '../../utils/mailTemplate';
import CardPicker from '../../components/common/CardPicker';
import {
  getMonthClosing,
  getManualItems,
  addManualItem,
  trashManualItem,
  setRowConfirm,
  getLaborSettings,
  lockMonth,
  unlockMonth,
} from '../../services/marginClosingService';
import {
  closingRowsOf,
  groupByVendor,
  payMonthLabel,
  revenueRows,
  applyConfirm,
  sumRows,
  groupState,
  withVat,
  MISC_VENDOR,
} from '../../domain/marginClosing';
import { laborRows, applyLaborChange, revenueMissingSites, vatOf } from '../../domain/laborClosing';
import { useArrived } from '../../utils/useArrived';
import { isSitePickableOn } from '../../utils/siteRules';
import '../../styles/margin-closing.css';

const won = (n) => (Number(n) || 0).toLocaleString();

// 마감 리스트 — 그달 매출과 업체에 줄 돈을 건별로 펼쳐 대표님이 금액을 확정하는 화면.
// 확정한 것만 합계에 들어간다. 총 마감 숫자를 믿을 수 있게 만드는 근거 화면이다.
export default function MarginClosingPage() {
  const { canApproveAll, canPurchase, userProfile } = useAuth();
  const { toast, confirm } = useDialog();
  const navigate = useNavigate();
  const [mailing, setMailing] = useState(''); // 발송 중인 업체
  const [askModal, setAskModal] = useState(null); // 내역 요청 모달 { vendor, to, cardName }
  const [reasonModal, setReasonModal] = useState(null); // 금액 고칠 때 이유 { row, amount, reason }
  const [asked, setAsked] = useState({}); // 그달 이미 요청한 업체 { 업체명: 보낸시각 }
  const [replies, setReplies] = useState({}); // 답장이 온 업체 { 업체명: [답장…] }
  const [openReply, setOpenReply] = useState(''); // 답장을 펼쳐 둔 업체
  const me = userProfile?.name || '';
  const now = new Date();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlY = Number(searchParams.get('y'));
  const urlM = Number(searchParams.get('m'));
  const year = urlY >= 2024 && urlY <= 2030 ? urlY : now.getFullYear();
  const month = urlM >= 1 && urlM <= 12 ? urlM : now.getMonth() + 1;
  const setYM = (y, m) => {
    const next = new URLSearchParams(searchParams);
    next.set('y', String(y));
    next.set('m', String(m));
    setSearchParams(next);
  };

  const [loading, setLoading] = useState(true);
  const [purchases, setPurchases] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [itemMaster, setItemMaster] = useState([]);
  const { take, has } = useArrived(); // 품목 마스터가 첫 값을 줬는지 — 지출 합계가 덜 셈된 채 보이지 않게
  const [sites, setSites] = useState([]);
  const [financesBySite, setFinancesBySite] = useState({});
  const [itemsBySite, setItemsBySite] = useState({}); // 현장 마감 인원·업체 표 — 협력사·프리랜서·일용직 돈
  const [freelancers, setFreelancers] = useState([]);
  const [laborPaid, setLaborPaid] = useState({}); // 현장 인력 결제 기록 { 키: [{ amount, paidAt }] }
  const [personTerm, setPersonTerm] = useState(null); // 개인 결제일 (결제 › 인력·협력사에서 고름)
  const [confirms, setConfirms] = useState({});
  const [locked, setLocked] = useState(false);
  const [lockedBy, setLockedBy] = useState('');
  const [manual, setManual] = useState([]);
  const [editing, setEditing] = useState(null); // { key, value }
  const [adding, setAdding] = useState(null); // { kind, ... }
  const [openVendors, setOpenVendors] = useState(() => new Set()); // 펼쳐 둔 업체 폴더
  const [tab, setTab] = useState('expense'); // 'expense' | 'revenue' | 'all' — 지출을 먼저 본다(업체에 줄 돈)
  const [trashOpen, setTrashOpen] = useState(false);
  const [busy, setBusy] = useState('');
  // 잠금 토글 — 기본 잠김. 풀면 수기 입력 항목에 체크박스 + 선택 삭제 (2026-09-04 대표님 「잠금」 통일)
  const [pick, setPick] = useState(() => new Set()); // 골라 둔 수기 입력 항목 id(manualId)
  const editMode = useEditLock({ onLock: () => setPick(new Set()) });

  const loadClosing = useCallback(async () => {
    const mk = `${year}-${String(month).padStart(2, '0')}`;
    const [mc, mi, req, rep, term] = await Promise.all([
      getMonthClosing(year, month),
      getManualItems(year, month),
      // 이미 보낸 업체는 버튼이 「요청완료」로 바뀐다 — 두 번 보내면 업체 쪽에서 재촉으로 읽힌다
      getStatementRequests(mk).catch(() => ({})),
      // 답장이 온 업체는 한 걸음 더 나아가 「내역 도착」이 된다 (2026-09-01 대표님)
      getStatementReplies(mk).catch(() => ({})),
      getLaborSettings().catch(() => null),
    ]);
    setConfirms(mc.confirms);
    setLaborPaid(mc.laborPaid);
    setPersonTerm(term);
    setLocked(mc.locked);
    setLockedBy(mc.lockedBy);
    setManual(mi);
    setAsked(req);
    setReplies(rep);
  }, [year, month]);
  // 답장은 실시간으로 — 화면을 열어 둔 채 기다려도 수집되는 즉시 「내역 도착」으로 바뀐다 (2026-10-06)
  useEffect(() => subscribeStatementReplies(`${year}-${String(month).padStart(2, '0')}`, setReplies), [year, month]);
  // 우리가 보낸 요청·회신 — 답장과 엮어 대화로 보인다 (2026-10-26)
  const [sentMails, setSentMails] = useState({});
  useEffect(() => subscribeStatementThreads(`${year}-${String(month).padStart(2, '0')}`, setSentMails), [year, month]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [ps, sp, st] = await Promise.all([getPurchases(), getSuppliers(), getAllSites()]);
        if (cancelled) return;
        setPurchases(ps);
        setSuppliers(sp);
        setSites(st);
        // 매출은 현장별 마감에 적힌 것을 그대로 가져온다 — 총 마감과 같은 소스라야 숫자가 어긋나지 않는다.
        const [fin, its, fl] = await Promise.all([
          Promise.all(st.map((s) => getFinanceItems(s.id, year, month))),
          Promise.all(st.map((s) => getClosingItems(s.id, year, month))),
          getFreelancers().catch(() => []),
        ]);
        if (cancelled) return;
        setFinancesBySite(Object.fromEntries(st.map((s, i) => [s.id, fin[i]])));
        setItemsBySite(Object.fromEntries(st.map((s, i) => [s.id, its[i]])));
        setFreelancers(fl);
        await loadClosing();
      } catch (err) {
        console.error(err);
        toast('마감 자료 불러오기 실패', 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [year, month, loadClosing, toast]);

  useEffect(() => subscribePurchaseItems(take('master', setItemMaster)), [take]);

  // ── 매출: 현장별 / 지출: 업체별 ──────────────────────────
  const revenue = useMemo(() => {
    const auto = revenueRows(sites, financesBySite);
    const hand = manual
      .filter((m) => m.kind === 'revenue')
      .map((m) => ({
        key: `manual:${m.id}`,
        manualId: m.id,
        siteName: m.siteName || '(사용처 없음)',
        itemName: m.itemName || '',
        description: m.description || '(내역 없음)',
        amount: Number(m.amount) || 0,
        manual: true,
      }));
    // 매출은 마감 절차가 없어 미확정으로 시작한다 — 대표님이 한 건씩 확인해야 합계에 든다.
    return applyConfirm([...auto, ...hand], confirms);
  }, [sites, financesBySite, manual, confirms]);

  const expense = useMemo(() => {
    // 발주서에서 「결제 요청」을 누른 건이 올라온다. 결제 리스트와 같은 문이라
    // 두 목록이 항상 짝이 맞는다 (2026-08-28 대표님).
    const rows = purchases
      .flatMap((p) => closingRowsOf(p, itemMaster, suppliers, year, month))
      .map((r) => ({ ...r, payMonth: payMonthLabel(r.payDue) }));
    const hand = manual
      .filter((m) => m.kind !== 'revenue')
      .map((m) => ({
        key: `manual:${m.id}`,
        manualId: m.id,
        vendor: m.vendor || '(업체 없음)',
        siteName: m.siteName || '(사용처 없음)',
        itemName: m.itemName || '',
        description: m.description || '(내역 없음)',
        amount: Number(m.amount) || 0,
        payDue: m.payDue || '',
        payMonth: payMonthLabel(m.payDue),
        manual: true,
      }));
    // 확정은 대표님이 마감 리스트에서 하신다 — 업체 마감내역을 받아 대조해야 하기 때문.
    // 선결제만 예외로 확정으로 선다(이미 나간 돈이라 대조할 것이 없다).
    // 현장 마감의 협력사·프리랜서·일용직 — 받는 쪽 × 한 달 한 줄, 미확정으로 올라온다 (2026-11-27 명세)
    const labor = laborRows(Object.values(itemsBySite).flat(), {
      sites,
      freelancers,
      suppliers,
      year,
      month,
      personTerm: personTerm || undefined,
    }).map((r) => {
      const list = laborPaid[r.key] || [];
      const paidSum = list.reduce((a, p) => a + (Number(p.amount) || 0), 0);
      return {
        ...r,
        payMonth: payMonthLabel(r.payDue),
        paid: list.length > 0 && paidSum >= r.amount,
        paidAt: list.length ? list[list.length - 1].paidAt : null,
      };
    });
    const all = [
      ...rows.map((r) => applyConfirm([r], confirms, { defaultConfirmed: !!r.closed })[0]),
      ...applyLaborChange(applyConfirm(labor, confirms, { defaultConfirmed: false }), confirms),
      ...applyConfirm(hand, confirms, { defaultConfirmed: false }),
    ];
    return groupByVendor(all);
  }, [
    purchases,
    itemMaster,
    suppliers,
    year,
    month,
    manual,
    confirms,
    itemsBySite,
    sites,
    freelancers,
    laborPaid,
    personTerm,
  ]);

  // 매출 없음 — 비용은 나갔는데 그달 매출이 0인 현장 (2026-11-27 명세)
  const revenueMissing = useMemo(
    () =>
      revenueMissingSites(sites, {
        itemsBySite,
        financesBySite,
        revenueSiteIds: revenue.filter((r) => r.siteId && r.amount).map((r) => r.siteId),
        revenueSiteNames: revenue.filter((r) => r.manual && r.amount).map((r) => r.siteName),
      }),
    [sites, itemsBySite, financesBySite, revenue],
  );

  // 손으로 넣을 때 고를 명단 — 이름을 직접 치면 오타로 업체가 갈라진다
  // (2026-09-10 대표님 「입력 명단에서 선택하게 해야지」)
  const vendorOptions = useMemo(() => {
    const names = new Set();
    for (const sp of suppliers) if (sp.name) names.add(sp.name);
    for (const g of expense)
      if (g.vendor && g.vendor !== MISC_VENDOR && !g.lines.every((l) => l.payeeType === 'person')) names.add(g.vendor);
    return [...names].sort((a, b) => a.localeCompare(b)).map((n) => ({ value: n, label: n }));
  }, [suppliers, expense]);

  // 새 항목을 걸 수 있는 프로젝트만 — 끝난(완료·기간 밖) 프로젝트는 고르는 목록에서 뺀다 (2026-11-12 대표님).
  // 이미 적힌 항목은 siteName 글자로 남아 있어 그대로 보인다.
  const siteOptions = useMemo(
    () =>
      sites
        .filter((st) => isSitePickableOn(st, `${year}-${String(month).padStart(2, '0')}-01`))
        .map((st) => st.name)
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b))
        .map((n) => ({ value: n, label: n })),
    [sites, year, month],
  );

  const itemOptions = useMemo(
    () =>
      itemMaster
        .map((it) => {
          const label = [it.code, it.name, it.spec].filter(Boolean).join(' · ');
          return { value: it.name || it.code || '', label, key: it.id };
        })
        .filter((o) => o.value)
        .sort((a, b) => a.label.localeCompare(b.label)),
    [itemMaster],
  );

  const expenseRows = useMemo(() => expense.flatMap((g) => g.lines), [expense]);
  const revSum = useMemo(() => sumRows(revenue), [revenue]);
  const expSum = useMemo(() => sumRows(expenseRows), [expenseRows]);
  // 진행 막대는 보고 있는 탭 것만 센다 — 지출을 보는데 매출 미확정까지 세면 남은 수가 안 맞는다
  const shown = tab === 'revenue' ? [revSum] : tab === 'expense' ? [expSum] : [revSum, expSum];
  const totalCount = shown.reduce((a, x) => a + x.count, 0);
  const doneCount = shown.reduce((a, x) => a + x.confirmedCount, 0);
  const leftCount = totalCount - doneCount;

  // ── 확정·금액 수정 ──────────────────────────────────────
  async function toggleConfirm(row) {
    if (locked) return toast('마감된 달. 잠금을 풀어야 수정 가능', 'error');
    setBusy(row.key);
    try {
      await setRowConfirm(year, month, row.key, {
        amount: row.edited ? row.amount : undefined,
        confirmed: !row.confirmed,
        by: me,
        // 현장 인력 줄은 확정 때 현장 금액을 적어 둔다 — 뒤에 바뀌면 다시 미확정
        base: row.labor ? row.autoAmount : undefined,
      });
      await loadClosing();
    } catch (err) {
      console.error(err);
      toast('확정 실패', 'error');
    } finally {
      setBusy('');
    }
  }

  // 금액을 고치면 이유를 묻는다 — 몇 달 뒤에 「이 숫자 왜 이렇지」 할 때 답이 되는 한 줄.
  // 결제 페이지에서도 이 이유가 보인다 (2026-08-27 대표님).
  function saveAmount(row, value) {
    setEditing(null);
    const next = Number(String(value).replace(/[^0-9-]/g, ''));
    if (!Number.isFinite(next) || next === row.amount) return;
    setReasonModal({ row, amount: next, reason: row.reason || '' });
  }

  async function confirmAmountChange() {
    if (!reasonModal) return;
    const { row, amount, reason } = reasonModal;
    setReasonModal(null);
    try {
      await setRowConfirm(year, month, row.key, {
        amount,
        confirmed: row.confirmed,
        by: me,
        reason,
        base: row.labor && row.confirmed ? row.autoAmount : undefined,
      });
      await loadClosing();
      toast('금액 수정됨', 'success');
    } catch (err) {
      console.error(err);
      toast('금액 저장 실패', 'error');
    }
  }

  // 업체에 「그달 마감내역 보내 주세요」 요청 메일.
  //
  // 금액을 우리가 먼저 적어 보내면 업체가 그 숫자에 맞춰 오기 쉽다. 요청 문구만 보내
  // 업체 장부에서 나온 숫자를 받고, 우리 숫자와 대조한다 (2026-08-27 대표님).
  //
  // 제목·본문을 여기서 한 번만 만든다 — 모달에 보여 주는 글과 실제 나가는 글이
  // 갈리면 미리보기가 거짓말을 한다.
  // 「… 요청 건.」 — 발주서 제목과 같은 말끝이다. 월은 화면에서 고른 달을 따라간다.
  const askSubject = mailSubject(`${year}년 ${month}월 마감내역 요청 건.`);
  // 「주식회사 아이오피엔 ○○○입니다」 — 누가 보냈는지 첫머리에 드러나야 회신이 그 사람에게 온다.
  // 이름은 고른 명함을 따라간다. 아무도 안 골랐으면 이름 없이 회사명까지만 나간다.
  const askBodyOf = (who) =>
    ['안녕하세요.', senderLine(who), '', `${year}년 ${month}월 마감내역 회신 부탁드립니다.`, '', '감사합니다.'].join(
      '\n',
    );

  function openAskModal(vendor) {
    const sup = suppliers.find((x) => x.name === vendor);
    const to = resolveEmail(sup, '');
    if (!to) return toast(`"${vendor}" 이메일 없음. 구매처 관리에서 등록해 주세요`, 'error', 0);
    setAskModal({ vendor, to, cardName: me, body: askBodyOf(me) });
  }

  async function sendStatementRequest() {
    if (!askModal) return;
    const { vendor, to, cardName, body } = askModal;
    setAskModal(null);
    setMailing(vendor);

    const subject = askSubject;
    // 발신·수신 줄과 명함은 공용 틀이 붙인다 — 발주서와 같은 얼굴로 나간다
    const html = buildMailHtml({ to: vendor, body, cardName });

    try {
      // 명함은 첨부로 실어 보낸다 — 상대 경로 이미지는 받는 쪽에서 깨진다
      const attachments = await cardAttachment(cardName);
      await sendTrackedMail(
        { to, subject, html, attachments },
        { kind: 'statement-request', vendor, monthKey: `${year}-${String(month).padStart(2, '0')}`, by: me },
      );
      await addMailLog({
        // 메일 발송 화면이 읽는 모양 — 이게 없으면 「0/0 · 발송자 -」로 뜬다
        by: me,
        targetType: 'supplier',
        subject,
        total: 1,
        okCount: 1,
        failCount: 0,
        recipients: [{ name: vendor, email: to }],
        // 마감 리스트가 「요청완료」를 가리는 데 쓰는 것들
        to,
        supplier: vendor,
        kind: 'statement-request',
        monthKey: `${year}-${String(month).padStart(2, '0')}`,
        sentBy: me,
        sentAt: new Date(),
      });
      setAsked((prev) => ({ ...prev, [vendor]: new Date() }));
      toast(`${vendor} 마감내역 요청 완료`, 'success', 0);
    } catch (err) {
      console.error(err);
      toast('메일 발송 실패', 'error', 0);
    } finally {
      setMailing('');
    }
  }

  async function onLock() {
    if (locked) {
      if (!(await confirm(`${month}월 마감을 풀까요?`))) return;
      await unlockMonth(year, month);
      await loadClosing();
      return toast(`${month}월 마감 해제`, 'success');
    }
    const msg =
      leftCount > 0
        ? `미확정 ${leftCount}건이 합계에서 빠진 채로 마감됩니다. 그대로 진행할까요?`
        : `${month}월을 마감할까요? 숫자가 고정됩니다.`;
    if (!(await confirm(msg))) return;
    await lockMonth(year, month, me);
    await loadClosing();
    toast(`${month}월 마감 완료`, 'success', 0);
  }

  async function onAdd(e) {
    e.preventDefault();
    const f = adding;
    if (!f.description.trim() || !Number(f.amount)) return toast('내역과 금액을 입력해 주세요', 'error');
    try {
      await addManualItem(year, month, { ...f, createdBy: me });
      setAdding(null);
      await loadClosing();
      toast('항목 추가됨', 'success');
    } catch (err) {
      console.error(err);
      toast('추가 실패', 'error');
    }
  }

  function togglePick(id) {
    setPick((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // 고른 수기 입력 항목을 한꺼번에 — 기존 onTrash와 같은 길(휴지통)로 하나씩 보낸다
  async function deletePicked() {
    const targets = manual.filter((m) => pick.has(m.id));
    if (targets.length === 0) return;
    if (!(await confirm(`고른 ${targets.length}건을 휴지통으로 보낼까요?`))) return;
    try {
      for (const m of targets) await trashManualItem(m.id, me);
      setPick(new Set());
      await loadClosing();
      toast(`${targets.length}건 휴지통으로 이동`, 'success');
    } catch (err) {
      console.error(err);
      toast('삭제 실패', 'error');
    }
  }

  // 대표·부사장 + 구매 권한자 (2026-10-28 대표님 「마감 리스트도 구매권한에 포함」)
  if (!canApproveAll && !canPurchase) {
    return (
      <div className="card">
        <div className="card-body empty-state">접근 권한 없음</div>
      </div>
    );
  }

  const amountCell = (row) => (
    <td className="col-num mc-amt-cell">
      {editing?.key === row.key ? (
        <input
          className="mc-amt-input"
          autoFocus
          defaultValue={row.amount}
          onBlur={(e) => saveAmount(row, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') setEditing(null);
          }}
          aria-label="금액"
        />
      ) : (
        <button
          type="button"
          className={`mc-amt${row.edited ? ' is-edited' : ''}`}
          onClick={() => {
            if (locked || !editMode) return;
            setEditing({ key: row.key });
          }}
          disabled={locked || !editMode}
          title={
            !editMode
              ? '수정 권한 없음'
              : row.edited
                ? `자동 계산 ${won(row.autoAmount)}원${row.reason ? ` · ${row.reason}` : ''}`
                : '눌러서 수정'
          }
        >
          {won(row.amount)}
        </button>
      )}
      {/* 고친 이유는 숨기지 않고 금액 밑에 그대로 적는다 — 마우스를 올려야 보이면 아무도 안 본다 */}
      {row.edited && row.reason && <span className="mc-amt-reason">{row.reason}</span>}
    </td>
  );

  // 고르기 칸 — 다른 표처럼 맨 앞 칸에 둔다(전에는 「확정」 칸 안). 직접 적은 항목만 지울 수 있다
  // (2026-10-20 점검 · No 열 표준)
  const manualIdsOf = (rows) => rows.filter((r) => r.manual).map((r) => r.manualId);
  const checkHead = (rows) => {
    const ids = manualIdsOf(rows);
    return (
      <th scope="col" className="mc-check-col">
        {ids.length > 0 && (
          <input
            type="checkbox"
            className="sel-check"
            checked={ids.every((id) => pick.has(id))}
            onChange={(e) =>
              setPick((prev) => {
                const next = new Set(prev);
                ids.forEach((id) => (e.target.checked ? next.add(id) : next.delete(id)));
                return next;
              })
            }
            disabled={locked}
            aria-label="직접 적은 항목 모두 고르기"
          />
        )}
      </th>
    );
  };
  const checkCell = (row) => (
    <td className="mc-check-col">
      {row.manual && (
        <input
          type="checkbox"
          className="sel-check"
          checked={pick.has(row.manualId)}
          onChange={() => togglePick(row.manualId)}
          disabled={locked}
          aria-label="삭제할 항목 고르기"
        />
      )}
    </td>
  );

  const confirmCell = (row) => (
    <td className="col-action">
      <div className="row-actions">
        <button
          type="button"
          className={`mc-chip ${row.confirmed ? 'is-done' : 'is-todo'}`}
          onClick={() => toggleConfirm(row)}
          disabled={locked || busy === row.key}
          title={
            row.paid
              ? `결제 완료 ${payMonthLabel(row.paidAt)} · 확정`
              : row.confirmed
                ? '금액 확정 (결제 전)'
                : '업체 내역과 대조 후 확정'
          }
        >
          {row.confirmed ? '확정' : '미확정'}
        </button>
      </div>
    </td>
  );

  return (
    <div className="margin-closing-page">
      {/* 매출·지출 탭 (제목 위 — 상단 탭 표준) */}
      <div className="tab-nav">
        <button
          type="button"
          className={`tab-nav-item ${tab === 'expense' ? 'active' : ''}`}
          onClick={() => setTab('expense')}
        >
          지출{expSum.count > 0 && <span className="tab-nav-count">{expSum.count}</span>}
        </button>
        <button
          type="button"
          className={`tab-nav-item ${tab === 'revenue' ? 'active' : ''}`}
          onClick={() => setTab('revenue')}
        >
          매출{revSum.count > 0 && <span className="tab-nav-count">{revSum.count}</span>}
        </button>
        <button type="button" className={`tab-nav-item ${tab === 'all' ? 'active' : ''}`} onClick={() => setTab('all')}>
          전체
        </button>
      </div>

      <div className="page-header">
        <h2>마감 리스트</h2>
        <div className="page-actions">
          <button type="button" className="btn btn-sm btn-outline" onClick={() => setTrashOpen(true)}>
            <Icon name="trash" className="btn-ic" />
            휴지통
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() =>
              setAdding({ kind: tab, vendor: '', siteName: '', itemName: '', description: '', amount: '', payDue: '' })
            }
            disabled={locked}
          >
            <Icon name="plus" className="btn-ic" />
            항목 추가
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={onLock}>
            <Icon name={locked ? 'unlock' : 'check'} className="btn-ic" />
            {locked ? `${month}월 마감 풀기` : `${month}월 마감 완료`}
          </button>
        </div>
      </div>

      <div className="filters">
        <Select
          value={year}
          onChange={(v) => setYM(Number(v), month)}
          options={[2024, 2025, 2026, 2027, 2028].map((y) => ({ value: y, label: `${y}년` }))}
          ariaLabel="연도 선택"
        />
        <Select
          value={month}
          onChange={(v) => setYM(year, Number(v))}
          options={[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => ({ value: m, label: `${m}월` }))}
          ariaLabel="월 선택"
        />
        {locked && (
          <span className="mc-locked-tag">
            <Icon name="lock" /> 마감됨{lockedBy ? ` · ${lockedBy}` : ''}
          </span>
        )}
      </div>

      {/* 품목 마스터까지 받아야 지출 줄이 다 셈된다 (2026-10-20 대표님 「들어갈 때 반쯤 그려짐」) */}
      {loading || !has('master') ? (
        <Skeleton.Rows count={8} />
      ) : (
        <>
          {/* 카드도 탭을 따른다 — 지출 탭에서 매출 카드가 보이면 무엇을 보는지 흐려진다.
              카드마다 공급가와 VAT 포함을 나란히 세운다. 결제 화면과 같은 문법이다
              (2026-08-27 대표님 「공급가 부가세포함가로 나눠줘」) */}
          <div className="sum-cards">
            <MoneyCard
              label="매출"
              supply={revSum.confirmed}
              tone="good"
              hidden={tab === 'expense'}
              sub={
                <>
                  확정 {revSum.confirmedCount}건{revSum.pendingCount > 0 && <b> · 미확정 {revSum.pendingCount}건</b>}
                </>
              }
            />
            <MoneyCard
              label="지출"
              note="확정분"
              supply={expSum.confirmed}
              hidden={tab === 'revenue'}
              sub={
                <>
                  업체 {expense.length}곳{expSum.pendingCount > 0 && <b> · 미확정 {expSum.pendingCount}건</b>}
                </>
              }
            />
            {/* 확정분만 세면 「아직 얼마가 더 남았나」를 알 수 없다 — 예정까지 더한 카드를 따로 세운다 */}
            <MoneyCard
              label="지출"
              note="예정 포함"
              supply={expSum.confirmed + expSum.pending}
              tone="wait"
              hidden={tab === 'revenue'}
              sub={expSum.pendingCount > 0 ? `미확정 ${expSum.pendingCount}건 포함` : '모두 확정'}
            />
            {/* 차액은 매출에서 지출을 뺀 값이라 둘 다 보는 「전체」에서만 뜻이 있다 */}
            {/* 마이너스인데 초록이면 「좋다」로 읽힌다 — 부호에 색을 맞춘다 */}
            <MoneyCard
              label="차액"
              note="매출 − 지출"
              supply={revSum.confirmed - expSum.confirmed}
              tone={revSum.confirmed - expSum.confirmed >= 0 ? 'good' : 'bad'}
              hidden={tab !== 'all'}
              sub={leftCount > 0 ? `미확정 ${leftCount}건 제외` : '모두 확정'}
            />
          </div>

          <div className="sum-prog">
            <div className="sum-prog-text">
              {totalCount}건 중 <b>{doneCount}건</b> 확정
            </div>
            <div className="sum-prog-bar">
              <i style={{ width: `${totalCount ? Math.round((doneCount / totalCount) * 100) : 0}%` }} />
            </div>
            <div className="sum-prog-left">남은 {leftCount}건</div>
          </div>

          {editMode && pick.size > 0 && (
            <div className="sel-bar">
              <span className="sel-count">
                <strong>{pick.size}</strong>건 선택
              </span>
              <button type="button" className="btn btn-sm btn-danger" onClick={deletePicked}>
                <Icon name="trash" className="btn-ic" />
                선택 삭제
              </button>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setPick(new Set())}>
                선택 해제
              </button>
            </div>
          )}

          {/* 매출 — 현장이 곧 고객사라 현장별로 본다 */}
          <section className="mc-sec" hidden={tab === 'expense'}>
            <div className="mc-sec-head">
              <h3>매출</h3>
              <span className="mc-sec-n">{revSum.count}건</span>
              <div className="mc-sec-sp" />
              <div className="mc-sec-total">{won(revSum.confirmed)}</div>
            </div>
            {revenueMissing.length > 0 && (
              <ul className="mc-rev-missing">
                {revenueMissing.map((m) => (
                  <li key={m.siteId}>
                    <button type="button" onClick={() => navigate(`/sites/${m.siteId}/${year}/${month}`)}>
                      <span className="pay-unconfirmed">매출 없음</span>
                      <strong>{m.siteName}</strong>
                      <span className="mc-rev-missing-cost">비용 {won(m.cost)}원</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {revenue.length === 0 ? (
              revenueMissing.length === 0 && (
                <EmptyState
                  icon="inbox"
                  title="이 달 매출 없음"
                  desc="프로젝트 마감에 매출을 적으면 여기 올라옵니다."
                />
              )
            ) : (
              <div className="table-scroll-x">
                <table className="table mc-table">
                  <thead>
                    <tr>
                      {editMode && checkHead(revenue)}
                      <th style={{ width: 180 }}>사용처</th>
                      <th>내역</th>
                      <th className="col-unit" style={{ width: 76 }}>
                        출처
                      </th>
                      <th className="col-num" style={{ width: 190 }}>
                        금액
                      </th>
                      <th className="col-action">확정</th>
                    </tr>
                  </thead>
                  <tbody>
                    {revenue.map((r) => (
                      <tr key={r.key} className={r.confirmed ? '' : 'is-todo'}>
                        {editMode && checkCell(r)}
                        <td className="mc-site">{r.siteName || <span className="mc-none">—</span>}</td>
                        <td className="mc-desc">
                          {r.itemName ? <strong className="mc-item">{r.itemName}</strong> : null}
                          {r.itemName && r.description ? ' · ' : ''}
                          {r.description}
                        </td>
                        <td className="col-unit">
                          <span className="mc-src">{r.manual ? '직접입력' : '자동'}</span>
                        </td>
                        {amountCell(r)}
                        {confirmCell(r)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 지출 — 결제할 업체로 묶는다 */}
          <section className="mc-sec" hidden={tab === 'revenue'}>
            <div className="mc-sec-head">
              <h3>지출</h3>
              <span className="mc-sec-n">업체에 줄 돈 · {expSum.count}건</span>
              <div className="mc-sec-sp" />
              <div className="mc-sec-total">{won(expSum.confirmed)}</div>
            </div>
            {expenseRows.length === 0 ? (
              <EmptyState
                icon="inbox"
                title="이 달 결제분 없음"
                desc="그달에 입고 확정된 발주가 있으면 업체별로 올라옵니다."
              />
            ) : (
              <div className="payment-folders mc-folders">
                {expense.map((g) => {
                  const st = groupState(g.lines);
                  const open = openVendors.has(g.vendor);
                  const todo = g.lines.filter((l) => !l.confirmed).length;
                  // 결제일은 업체별로 같다 — 그래서 안쪽 표 대신 업체 줄에 적는다 (2026-08-27 대표님).
                  // 혹시 갈리면 「9.30 외」로 알린다. 숨기지 않는다.
                  const payDays = [...new Set(g.lines.map((l) => l.payMonth).filter(Boolean))];
                  const anyPrepaid = g.lines.some((l) => l.prepaid); // 이미 나간 선결제
                  // 「결제 예정」과 「결제 완료」는 다른 사실이다. 예정일만 보여 주면
                  // 이미 나간 돈인지 알 수 없다 (2026-08-27 대표님 「결제 완료인지 아닌지는?」).
                  const allPaid = g.lines.length > 0 && g.lines.every((l) => l.paid);
                  // 확정분만 보여 주면 「이 업체에 아직 얼마가 더 남았나」를 알 수 없다
                  const gConfirmed = g.lines
                    .filter((l) => l.confirmed)
                    .reduce((a, l) => a + (Number(l.amount) || 0), 0);
                  const paidDays = [...new Set(g.lines.map((l) => payMonthLabel(l.paidAt)).filter(Boolean))];
                  return (
                    <div
                      key={g.vendor}
                      className={`payment-folder${open ? ' is-open' : ''}${st === 'confirmed' ? ' is-paid' : ''}`}
                    >
                      <div className="mc-fold-row">
                        <button
                          type="button"
                          className="payment-folder-head"
                          onClick={() =>
                            setOpenVendors((prev) => {
                              const next = new Set(prev);
                              if (next.has(g.vendor)) next.delete(g.vendor);
                              else next.add(g.vendor);
                              return next;
                            })
                          }
                        >
                          <Icon name={open ? 'chevronDown' : 'chevronRight'} className="payment-folder-caret" />
                          <Icon name="building" className="payment-folder-ic" />
                          {/* 한 줄에 아홉 조각이 나란히 있어 무엇이 무엇인지 구분이 안 됐다.
                              「누구 · 어떤 상태 · 얼마」 세 구역으로 나누고, 각 구역 안에서만
                              위아래로 쌓는다 (2026-08-27 대표님 「너무 복잡해서 헷갈려」). */}
                          <span className="fold-id">
                            <span className="fold-name" title={g.vendor}>
                              {g.vendor}
                            </span>
                            <span className="fold-meta">
                              <span>{g.lines.length}건</span>
                              {allPaid && paidDays.length > 0 ? (
                                <span className="mc-paid-tag" title="실제로 돈이 나간 날">
                                  결제완료 {paidDays[0]}
                                  {paidDays.length > 1 ? ' 외' : ''}
                                </span>
                              ) : (
                                payDays.length > 0 && (
                                  <span className="mc-when" title="구매처 결제 조건으로 계산한 결제 예정일">
                                    결제예정 {payDays[0]}
                                    {payDays.length > 1 ? ' 외' : ''}
                                  </span>
                                )
                              )}
                              {anyPrepaid && <span className="mc-prepaid-tag">선결제</span>}
                              {g.lines.some((l) => l.unregistered) && (
                                <span className="mc-unreq-tag" title="구매처에 없어 개인 결제일로 잡음">
                                  업체 미등록
                                </span>
                              )}
                              {g.lines.some((l) => l.payeeType === 'person') && <span>개인</span>}
                              {/* 입고는 됐는데 결제 요청 전 — 눌러야 결제 목록으로 넘어간다
                                  (2026-09-01 대표님). 누르면 그 발주서로 간다. */}
                              {g.lines.some((l) => l.purchaseId && !l.requested) && (
                                <span className="mc-unreq-tag" title="결제 요청 전">
                                  결제요청 전
                                </span>
                              )}
                            </span>
                          </span>
                          <span className="fold-state">
                            {todo > 0 ? (
                              <span className="payment-folder-badge">미확정 {todo}</span>
                            ) : (
                              <span className="payment-folder-badge is-done">확정</span>
                            )}
                          </span>
                          <span className="fold-money">
                            <span className="payment-folder-amount" title="확정·미확정 합계 공급가">
                              {won(g.total)}원
                            </span>
                            <span className="fold-money-sub">
                              <span title="부가세 포함 금액 · 개인은 부가세 없음">
                                VAT {won(g.lines.reduce((a, l) => a + vatOf(l, withVat), 0))}
                              </span>
                              <span title="확정 금액">확정 {won(gConfirmed)}</span>
                            </span>
                          </span>
                        </button>
                        {/* 세 단계 — 안 보냄 / 보냄 / 답장 옴.
                            답장이 오면 누를 곳이 「다시 보내기」가 아니라 「읽기」가 된다 */}
                        {(replies[g.vendor] || []).length > 0 ? (
                          <button
                            type="button"
                            className="btn btn-sm mc-ask-btn mc-ask-btn--got"
                            onClick={() => setOpenReply((v) => (v === g.vendor ? '' : g.vendor))}
                            title={`${payMonthLabel(replies[g.vendor].at(-1).receivedAt)} 에 답장 도착 · 눌러서 읽기`}
                          >
                            <Icon name="inbox" className="btn-ic" />
                            내역 도착 {payMonthLabel(replies[g.vendor].at(-1).receivedAt)}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={`btn btn-sm mc-ask-btn${asked[g.vendor] ? ' po-act-btn--on' : ' btn-outline'}`}
                            onClick={() => openAskModal(g.vendor)}
                            disabled={mailing === g.vendor}
                            title={
                              asked[g.vendor]
                                ? `${payMonthLabel(asked[g.vendor])} 에 요청함 · 눌러서 다시 보내기`
                                : `${g.vendor}에 ${month}월 마감내역을 요청합니다`
                            }
                          >
                            <Icon name={asked[g.vendor] ? 'check' : 'mail'} className="btn-ic" />
                            {mailing === g.vendor ? '보내는 중…' : asked[g.vendor] ? '요청완료' : '내역 요청'}
                          </button>
                        )}
                      </div>

                      {openReply === g.vendor && (
                        <div className="mc-reply-box">
                          <MailReplyList replies={replies[g.vendor] || []} sent={sentMails[g.vendor] || []} />
                        </div>
                      )}

                      {open && (
                        <div className="payment-folder-body table-scroll-x">
                          <table className="table mc-table">
                            <thead>
                              <tr>
                                {editMode && checkHead(g.lines)}
                                <th style={{ width: 180 }}>사용처</th>
                                <th style={{ width: 230 }}>발주서</th>
                                <th>내역</th>
                                <th className="col-unit" style={{ width: 76 }}>
                                  출처
                                </th>
                                <th className="col-num" style={{ width: 190 }}>
                                  금액 <span className="mc-th-sub">공급가</span>
                                </th>
                                <th className="col-num" style={{ width: 140 }}>
                                  VAT 포함
                                </th>
                                <th className="col-action">확정</th>
                              </tr>
                            </thead>
                            <tbody>
                              {g.lines.map((r) => (
                                <tr key={r.key} className={r.confirmed ? '' : 'is-todo'}>
                                  {editMode && checkCell(r)}
                                  <td className="mc-site">{r.siteName || <span className="mc-none">—</span>}</td>
                                  <td className="mc-po">
                                    {r.labor ? (
                                      <button
                                        type="button"
                                        className="mc-po-link"
                                        onClick={() => navigate(`/sites/${r.siteIds[0]}/${year}/${month}`)}
                                        title={`${r.sites.join(' · ')} · 눌러서 현장 마감으로 이동`}
                                      >
                                        현장 마감 {month}월
                                      </button>
                                    ) : r.purchaseId ? (
                                      <button
                                        type="button"
                                        className="mc-po-link"
                                        onClick={() => navigate(`/admin/purchase/${r.purchaseId}`)}
                                        title={`${r.title || ''} · 눌러서 발주서로 이동`}
                                      >
                                        {r.title || '(제목 없음)'}
                                      </button>
                                    ) : (
                                      <span title={r.title || ''}>{r.title || '—'}</span>
                                    )}
                                  </td>
                                  <td className="mc-desc">
                                    {r.itemName ? <strong className="mc-item">{r.itemName}</strong> : null}
                                    {r.itemName && r.description ? ' · ' : ''}
                                    {r.description}
                                    {r.missing > 0 && (
                                      <span className="pay-unconfirmed" title="현장 마감에 적었지만 금액이 0인 줄">
                                        금액 없음 {r.missing}
                                      </span>
                                    )}
                                    {r.changed && (
                                      <span
                                        className="pay-unconfirmed"
                                        title="확정한 뒤 현장 마감 금액이 바뀜 · 다시 확정 필요"
                                      >
                                        현장 금액 바뀜 {won(r.changed.from)} → {won(r.changed.to)}
                                      </span>
                                    )}
                                  </td>
                                  <td className="col-unit">
                                    <span className="mc-src">
                                      {r.manual ? '직접입력' : r.labor ? '현장 마감' : '발주서'}
                                    </span>
                                  </td>
                                  {amountCell(r)}
                                  <td className="col-num mc-vat" title={r.noVat ? '개인 · 부가세 없음' : undefined}>
                                    {won(vatOf(r, withVat))}
                                  </td>
                                  {confirmCell(r)}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <p className="mc-note">
            {/* 굵은 두 줄만 남긴다 (2026-10-26 대표님 「진한글만 남기고 삭제」) */}
            <b>지출은 발주서에서 「마감」을 누른 건이 올라옵니다.</b>
            <br />
            <b>매출은 미확정으로 올라옵니다</b>
          </p>
        </>
      )}

      {adding && (
        <Modal isOpen onClose={() => setAdding(null)} title="항목 추가">
          <form onSubmit={onAdd}>
            <div className="form-group">
              <label>구분</label>
              <Select
                value={adding.kind}
                onChange={(v) => setAdding((s) => ({ ...s, kind: v }))}
                options={[
                  { value: 'expense', label: '지출 (업체에 줄 돈)' },
                  { value: 'revenue', label: '매출' },
                ]}
                ariaLabel="구분"
              />
            </div>
            {adding.kind === 'expense' && (
              <div className="form-group">
                <label>업체</label>
                <Select
                  value={adding.vendor}
                  onChange={(v) => setAdding((s) => ({ ...s, vendor: v }))}
                  options={vendorOptions}
                  placeholder="결제할 업체 고르기"
                  ariaLabel="업체"
                />
              </div>
            )}
            <div className="form-group">
              <label>사용처</label>
              <Select
                value={adding.siteName}
                onChange={(v) => setAdding((s) => ({ ...s, siteName: v }))}
                options={siteOptions}
                placeholder="프로젝트 고르기"
                ariaLabel="사용처"
              />
            </div>
            <div className="form-group">
              <label>품목</label>
              <Select
                value={adding.itemName}
                onChange={(v) => setAdding((s) => ({ ...s, itemName: v }))}
                options={itemOptions}
                placeholder="품목 고르기"
                ariaLabel="품목"
              />
            </div>
            <div className="form-group">
              <label>내역</label>
              <input
                aria-label="내역"
                value={adding.description}
                onChange={(e) => setAdding((s) => ({ ...s, description: e.target.value }))}
                placeholder="무엇에 대한 돈인지"
              />
            </div>
            <div className="form-group">
              <label>금액 (공급가)</label>
              <MoneyInput
                value={adding.amount}
                onChange={(e) => setAdding((s) => ({ ...s, amount: e.target.value }))}
                placeholder="0"
              />
            </div>
            {adding.kind === 'expense' && (
              <div className="form-group">
                <label>결제일</label>
                <input
                  type="date"
                  value={adding.payDue}
                  onChange={(e) => setAdding((s) => ({ ...s, payDue: e.target.value }))}
                  aria-label="결제일"
                />
              </div>
            )}
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={() => setAdding(null)}>
                취소
              </button>
              <button type="submit" className="btn btn-primary">
                추가
              </button>
            </div>
          </form>
        </Modal>
      )}

      {reasonModal && (
        <Modal isOpen onClose={() => setReasonModal(null)} title="금액 수정">
          <p className="field-hint" style={{ marginTop: 0 }}>
            <strong>{reasonModal.row.vendor}</strong> · {reasonModal.row.title || '항목'}
          </p>
          <div className="form-group">
            <label>금액</label>
            <input
              value={won(reasonModal.amount)}
              onChange={(e) =>
                setReasonModal((p) => ({ ...p, amount: Number(String(e.target.value).replace(/[^0-9-]/g, '')) || 0 }))
              }
              aria-label="금액"
            />
            <p className="field-hint">발주 계산값 {won(reasonModal.row.autoAmount)}원</p>
          </div>
          <div className="form-group">
            <label>고친 이유</label>
            <input
              autoFocus
              value={reasonModal.reason}
              onChange={(e) => setReasonModal((p) => ({ ...p, reason: e.target.value }))}
              placeholder="예) 단가 인하 반영, 반품 2개 차감"
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.nativeEvent?.isComposing) return;
                // 여기서 멈추지 않으면 모달의 Enter 처리까지 이어져 두 번 저장된다
                e.stopPropagation();
                e.preventDefault();
                confirmAmountChange();
              }}
              aria-label="고친 이유"
            />
            <p className="field-hint">결제 화면에서도 이 이유가 보입니다.</p>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={() => setReasonModal(null)}>
              취소
            </button>
            <button type="button" className="btn btn-primary" onClick={confirmAmountChange}>
              저장
            </button>
          </div>
        </Modal>
      )}

      {askModal && (
        <Modal isOpen onClose={() => setAskModal(null)} title="마감내역 요청" size="lg">
          <p className="field-hint" style={{ marginTop: 0 }}>
            <strong>{askModal.vendor}</strong>에 {year}년 {month}월 마감내역을 요청합니다.
          </p>
          <div className="form-group">
            <label>받는 곳</label>
            <input value={askModal.to} readOnly aria-label="받는 곳" />
          </div>
          <div className="form-group">
            <label>제목</label>
            <div className="mail-preview-subject">{askSubject}</div>
          </div>
          <CardPicker
            value={askModal.cardName}
            onChange={(v) =>
              setAskModal((p) => ({
                ...p,
                cardName: v,
                // 손대지 않은 본문이면 이름도 함께 바꾼다. 고쳐 쓴 글은 건드리지 않는다.
                body: p.body === askBodyOf(p.cardName) ? askBodyOf(v) : p.body,
              }))
            }
          />
          <div className="form-group">
            <label>본문 (이 건만 고쳐 보냅니다)</label>
            <textarea
              className="mail-body-edit"
              rows={7}
              value={askModal.body}
              onChange={(e) => setAskModal((p) => ({ ...p, body: e.target.value }))}
              aria-label="메일 본문"
            />
          </div>
          {/* 실제로 나갈 모습 그대로 — 본문을 고치면 여기도 바로 따라 바뀐다 */}
          <div className="form-group">
            <label>발송 미리보기</label>
            <div
              className="mail-body-preview"
              dangerouslySetInnerHTML={{
                __html: buildMailHtml({
                  to: askModal.vendor,
                  body: askModal.body,
                  cardName: askModal.cardName,
                  preview: true, // 브라우저는 cid: 를 모른다 — 파일 경로로 보여 준다
                }),
              }}
            />
            <p className="field-hint">발송 내용 미리보기</p>
          </div>
          <p className="field-hint">금액은 넣지 않습니다. 업체 장부 숫자와 대조하기 위함입니다.</p>
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={() => setAskModal(null)}>
              취소
            </button>
            <button type="button" className="btn btn-primary" data-no-enter onClick={sendStatementRequest}>
              <Icon name="mail" className="btn-ic" />
              보내기
            </button>
          </div>
        </Modal>
      )}

      <TrashModal
        isOpen={trashOpen}
        onClose={() => setTrashOpen(false)}
        types={['marginClosingItems']}
        title="마감 리스트 휴지통"
        onChange={loadClosing}
      />
    </div>
  );
}
