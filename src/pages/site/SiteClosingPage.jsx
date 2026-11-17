import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/useAuth';
import {
  getSite,
  getClosingItems,
  addClosingItem,
  updateClosingItem,
  saveClosingItemMerged,
  getFinanceItems,
  addFinanceItem,
  updateFinanceItem,
  initRosterFromPreviousMonth,
  updateSite,
  getAssignedEmployeeIds,
  getAllSites,
  getEmployeeClosingItemsByMonth,
} from '../../services/siteService';
import { getUsers } from '../../services/userService';
import { getApprovedLeavesByMonth } from '../../services/leaveService';
import { getAllOvertimeRecords } from '../../services/attendanceService';
import { getEvents } from '../../services/eventService';
import { getPurchaseCostBySite } from '../../services/purchaseService';
import { getKoreanHolidayDates, getKoreanHolidaysMap } from '../../utils/koreanHolidays';
import { getFreelancers, getVendors, getRateForDate, addFreelancer } from '../../services/outsourceService';
import { QUARTER_LEAVE_TYPES } from '../../utils/constants';
import MoneyInput from '../../components/common/MoneyInput';
import { absorbMerged } from '../../domain/closingMerge';
import { unitsCount, revenueQty, revenueAmount } from '../../domain/revenueQty';
import Modal from '../../components/common/Modal';
import Select from '../../components/common/Select';
import Icon from '../../components/common/Icon';
import ViewSwitch from '../../components/common/ViewSwitch'; // (2026-09-05 대표님 UI 기준안)
import { planRosterCopy } from '../../domain/rosterCopy';
import { useDialog } from '../../components/common/useDialog';
import Skeleton from '../../components/common/Skeleton';
import TrashModal from '../../components/common/TrashModal';
import { trashGeneric } from '../../services/trashService';
import { useEditLock } from '../../contexts/useEditLock';

// 공수표 항목 유형 라벨 (휴지통 요약용)
const CLOSING_TYPE_LABEL = {
  employee: '직원',
  freelancer: '프리랜서',
  daily: '일용직',
  vendor: '업체(공수)',
  vendor_case: '업체(프로젝트)',
};

function daysInMonth(yr, mo) {
  return new Date(yr, mo, 0).getDate();
}

function getWorkingDaysInMonth(yr, mo) {
  const total = daysInMonth(yr, mo);
  let count = 0;
  for (let d = 1; d <= total; d++) {
    const day = new Date(yr, mo - 1, d).getDay();
    if (day !== 0 && day !== 6) count++;
  }
  return count;
}

// 연차 유형별 실제 근무 비율 (공수 계산용)
function leaveWorkFraction(type) {
  if (!type) return 1;
  if (type === 'half_am' || type === 'half_pm') return 0.5;
  if (QUARTER_LEAVE_TYPES.includes(type)) return 0.75;
  return 0; // annual, sick 등 전일 휴가
}

function leaveBadgeLabel(type) {
  if (type === 'half_am') return '오전반차';
  if (type === 'half_pm') return '오후반차';
  if (QUARTER_LEAVE_TYPES.includes(type)) return '반반차';
  if (type === 'sick') return '병가';
  return '연차';
}

// 양산형 프로젝트 자동 채움 범위: 과거 월=전체 평일, 현재 월=오늘까지, 미래 월=0
function autofillUpToDay(year, month) {
  const today = new Date();
  const ty = today.getFullYear();
  const tm = today.getMonth() + 1;
  if (year < ty || (year === ty && month < tm)) return daysInMonth(year, month);
  if (year === ty && month === tm) return today.getDate();
  return 0;
}

// 프로젝트 시작월 이전은 자동 채우지 않음 (신규 프로젝트 직원 추가 시 과거 일자가 1로 채워지는 버그 방지)
function autofillUpToDayForSite(site, year, month) {
  const sy = Number(site?.startYear) || 0;
  const sm = Number(site?.startMonth) || 0;
  if (sy && sm) {
    if (year < sy || (year === sy && month < sm)) return 0;
  }
  return autofillUpToDay(year, month);
}

// 직원 dailyQuantities에서 평일 빈 칸을 자동 채움 (수동값/연차일/공휴일/주말 보존)
// fromDay: 채우기 시작일 (기본 1) — 직원 신규 추가 시 추가 당일부터 채울 때 사용
// otherDailyByDay: { [day]: { total, sources } } — 다른 프로젝트의 같은 직원·같은 날 공수 합. 1일 합 1 초과 방지
function autofillEmployeeDq({
  oldDq,
  year,
  month,
  holidaySet,
  leaveMap,
  upToDay,
  fromDay = 1,
  otherDailyByDay = {},
  skipAutofill = false,
}) {
  // 같은 직원이 다른 양산형 프로젝트에도 배정돼 있으면 자동 채움 스킵
  // (직원은 하루에 한 프로젝트만 수행 — 어느 프로젝트에서 일했는지는 사용자가 직접 입력)
  if (skipAutofill) return { newDq: oldDq || {}, changed: false };
  if (upToDay <= 0) return { newDq: oldDq || {}, changed: false };
  const newDq = { ...(oldDq || {}) };
  let changed = false;
  for (let d = fromDay; d <= upToDay; d++) {
    const dow = new Date(year, month - 1, d).getDay();
    if (dow === 0 || dow === 6) continue;
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (holidaySet.has(iso)) continue;
    // 휴가일: 전일 휴가(연차·병가)는 빈칸(0), 반차/반반차는 근무비율(0.5/0.75)만큼 자동채움
    const leaveFrac = leaveMap && leaveMap[d] ? leaveWorkFraction(leaveMap[d]) : 1;
    if (leaveFrac <= 0) continue;
    const cur = newDq[d];
    if (cur === undefined || cur === null || cur === '') {
      // 다른 프로젝트에 이미 들어간 공수만큼 빼고, 휴가 근무비율 한도 내에서 채움
      const otherTotal = Number(otherDailyByDay[d]?.total) || 0;
      const allowed = Math.min(leaveFrac, Math.max(0, 1 - otherTotal));
      if (allowed > 0) {
        newDq[d] = allowed;
        changed = true;
      }
      // allowed === 0 → 다른 프로젝트가 이미 1, 빈 칸으로 둠
    }
  }
  return { newDq, changed };
}

const AUTO_SAVE_DELAY_MS = 800;

function useViewportWidth() {
  const [vw, setVw] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1024));
  useEffect(() => {
    const handler = () => setVw(window.innerWidth);
    window.addEventListener('resize', handler);
    return () => window.removeEventListener('resize', handler);
  }, []);
  return vw;
}

export default function SiteClosingPage() {
  const { siteId, year, month } = useParams();
  const y = Number(year);
  const m = Number(month);
  const { isAdmin, canViewSalary, userProfile } = useAuth();
  const { confirm, alert, toast } = useDialog();
  const navigate = useNavigate();
  const vw = useViewportWidth();
  const isXSmall = vw <= 360;
  // (2026-09-05 뒤로가기 표준)
  const back = () =>
    window.history.state?.idx > 0 ? navigate(-1) : navigate(`/sites?y=${y}&m=${m}`, { replace: true });

  const [site, setSite] = useState(null);
  const [userMap, setUserMap] = useState({});
  const [items, setItems] = useState([]);
  const [editBuf, setEditBuf] = useState({});
  const [loading, setLoading] = useState(true);
  const [finances, setFinances] = useState([]);
  const [financeBuf, setFinanceBuf] = useState({});
  const [mirroredFinances, setMirroredFinances] = useState([]); // 합산 대상 프로젝트의 지출 (읽기 전용)
  const [mirroredLabor, setMirroredLabor] = useState(0); // 합산 대상 프로젝트의 공수비 총액
  const [purchaseCost, setPurchaseCost] = useState({ total: 0, count: 0, rows: [] }); // 발주 자재비(그 달 입고분)
  // 같은 이름끼리 묶인 지출 중 펼쳐 놓은 묶음 (키: 항목명|비고)
  const [openExpenseGroups, setOpenExpenseGroups] = useState(() => new Set());
  const [leaveDays, setLeaveDays] = useState({}); // { userId: Set of day numbers }
  const [showEmployeeSelect, setShowEmployeeSelect] = useState(false);
  const [assignedNames, setAssignedNames] = useState(new Set());
  // 다른 프로젝트 같은 월의 직원 일별 공수 합 — 1일 합 1 초과 검증용
  const [otherSitesEmployeeDaily, setOtherSitesEmployeeDaily] = useState({});
  // 같은 월에 다른 양산형 프로젝트에도 항목으로 존재하는 직원 이름 set ({name: true})
  const [employeesInOtherSites, setEmployeesInOtherSites] = useState({});
  // 다른 프로젝트의 같은 직원 항목 목록 — { 이름: [{ id, siteName, total }] } (중복 배정 경고·자동채움 끄기용)
  const [otherSitesEmployeeItems, setOtherSitesEmployeeItems] = useState({});
  // 중복 배정 직원 추가 확인 모달 — { user, others:[{id,siteName,total}] }
  const [dupAddModal, setDupAddModal] = useState(null);
  // 휴무일(주말 + 회사 공휴일 + 한국 공휴일) 집합 — 'YYYY-MM-DD'
  const [holidaySet, setHolidaySet] = useState(new Set());
  const [holidayNameMap, setHolidayNameMap] = useState({}); // 날짜 → 공휴일 이름 (툴팁)
  // 이 사이트 같은 월의 직원 잔업일 집합 — { 이름: Set<day> } (휴무일에 잔업 신청 → 출근으로 표시)
  const [siteOvertimeDays, setSiteOvertimeDays] = useState({});
  // 1일 초과 경고 모달 데이터
  const [overflowAlert, setOverflowAlert] = useState(null);
  const [addingAll, setAddingAll] = useState(false);
  const [savingCount, setSavingCount] = useState(0);
  const [lastSavedAt, setLastSavedAt] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const [dirtyFinances, setDirtyFinances] = useState(new Set());
  const [showOvertimeDetail, setShowOvertimeDetail] = useState(false);
  // 업체(공수/프로젝트) 추가 모달 — 업체 → 프로젝트 2단계 선택
  const [vendorPickerMode, setVendorPickerMode] = useState(null); // 'vendor' | 'vendor_case' | null
  const [vendorPickerStep, setVendorPickerStep] = useState('vendor'); // 'vendor' | 'project'
  const [pickedVendor, setPickedVendor] = useState(null);
  const [closingTab, setClosingTab] = useState('all'); // 'all' | 'employee' | 'freelancer' | 'daily' | 'vendor'
  // 프리랜서/일용직 추가 모달
  const [freelancerPickerMode, setFreelancerPickerMode] = useState(null); // 'freelancer' | 'daily' | null
  // 프리랜서/일용직 직접 입력 모달
  const [directInputModal, setDirectInputModal] = useState(null); // { type, name, vendor, dailyRate } | null
  // CS 셀 입력 모달 — site.isCS일 때 셀 탭하면 공수+현장명 함께 입력
  const [csCellModal, setCsCellModal] = useState(null); // { itemId, day, qty, siteName } | null
  // 공수표 행 펼침/접힘 — 기본 접힘(요약 1줄만), 탭하면 해당 행만 캘린더로 펼쳐 편집.
  // 이름 미입력(신규) 행은 자동 펼침. allExpanded는 헤더의 "전체 펼치기" 토글.
  const [expandedRows, setExpandedRows] = useState(() => new Set());
  // 모바일은 원래 공수표처럼 인원별 달력이 펼쳐진 상태로 시작(접힌 요약막대 X)
  const [allExpanded, setAllExpanded] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches,
  );
  // 공수표 보기 방식 — PC는 'matrix'(표), 모바일은 'card'(인원별 카드+달력)로 시작.
  // 표는 날짜 30칸 가로스크롤이라 폰에서 불편 → DESIGN-SYSTEM(모바일=달력/카드) 방향.
  const [viewMode, setViewMode] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches ? 'card' : 'matrix',
  );
  // 공수표 휴지통 모달
  const [trashOpen, setTrashOpen] = useState(false);
  // 잠금 토글 — 이 화면 전체가 하나를 공유. 목록마다 고른 것은 따로 둔다 (2026-09-04 대표님 「잠금」 통일)
  const [pickExpense, setPickExpense] = useState(() => new Set());
  const [pickRevenue, setPickRevenue] = useState(() => new Set());
  const [pickClosing, setPickClosing] = useState(() => new Set());
  function toggleExpensePick(id) {
    setPickExpense((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleRevenuePick(id) {
    setPickRevenue((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleClosingPick(id) {
    setPickClosing((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  // 공수표 항목 1건을 휴지통으로 소프트 삭제 (영구삭제 금지 규칙)
  function trashClosingItem(item) {
    const b = editBuf[item.id] || item || {};
    const tLabel = CLOSING_TYPE_LABEL[b.itemType] || '';
    return trashGeneric(
      'siteClosingItems',
      item.id,
      {
        title: b.detail || b.vendor || '(이름없음)',
        summary: `${tLabel} · ${Number(b.quantity || 0)}공수 · ${site?.name || ''} ${y}/${String(m).padStart(2, '0')}`,
      },
      userProfile?.name || '',
    );
  }
  function toggleRow(id) {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  // 이름 미입력(작성중) 행은 자동으로 펼침 유지 — 타이핑 중 접히지 않도록 행 추가 시 1회만 등록.
  // items(행 추가/삭제/로드) 변화에만 반응 — editBuf 타이핑에는 반응하지 않음(접힘 깜빡임 방지).
  useEffect(() => {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      let changed = false;
      items.forEach((it) => {
        const nm = (it.detail || '').trim();
        const vn = (it.vendor || '').trim();
        if (!nm && !vn && !next.has(it.id)) {
          next.add(it.id);
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [items]);

  function resetVendorPicker() {
    setVendorPickerMode(null);
    setVendorPickerStep('vendor');
    setPickedVendor(null);
  }
  const [freelancers, setFreelancers] = useState([]);
  const [vendors, setVendors] = useState([]);

  useEffect(() => {
    (async () => {
      try {
        const [fs, vs] = await Promise.all([getFreelancers(), getVendors()]);
        setFreelancers(fs);
        setVendors(vs);
      } catch (err) {
        console.error(err);
      }
    })();
  }, []);

  const timersRef = useRef({});
  // 화면이 마지막으로 서버에서 받은 줄 — 저장 때 «내가 고친 칸»을 가려내는 기준 (2026-10-15 점검)
  const baseRef = useRef({});
  // 지금 서버로 나가는 중인 줄 — 그사이 다시 읽기가 와도 그 줄의 화면 값은 덮지 않는다
  const savingRowsRef = useRef(new Set());
  // 다시 읽기 차례 — 늦게 도착한 이전 달 응답이 지금 화면을 덮지 않게
  const loadSeqRef = useRef(0);
  // 추가 버튼 연타 막기 — 태블릿에서 두 번 탭하면 같은 사람이 두 줄 들어갔다
  const addingRef = useRef(false);
  const once = async (fn) => {
    if (addingRef.current) return;
    addingRef.current = true;
    try {
      await fn();
    } finally {
      addingRef.current = false;
    }
  };
  const handleAddFinance = (...a) => once(() => handleAddFinanceNow(...a));
  const handlePickFreelancer = (...a) => once(() => handlePickFreelancerNow(...a));
  const handlePickMember = (...a) => once(() => handlePickMemberNow(...a));
  const handlePickProject = (...a) => once(() => handlePickProjectNow(...a));
  const handleAddEmployee = (...a) => once(() => handleAddEmployeeNow(...a));
  // 잠금 중에는 줄을 만들지 않는다 — 잠금 중 생긴 마감·납기 줄은 입력칸이 막혀 채울 수도 지울 수도
  // 없는 0대 줄로 남았다 (2026-10-15 점검). 「공수표 초기화」와 같은 규칙
  const needUnlock = () => {
    if (editMode) return false;
    toast('수정 권한 없음', 'error');
    return true;
  };

  function canEditSite(s) {
    return s && (isAdmin || (s.managerIds || []).includes(userProfile?.uid));
  }
  const isCompleted = site?.status === 'completed';
  const canEdit = canEditSite(site) && !isCompleted;
  const editMode = useEditLock({
    enabled: canEdit,
    onLock: () => {
      setPickExpense(new Set());
      setPickRevenue(new Set());
      setPickClosing(new Set());
    },
  });
  const [copying, setCopying] = useState(false);
  // 매출 목록 — 프로젝트(현장)마다 자주 쓰는 매출 항목과 1대당 단가를 저장해 두고 골라 넣는다
  // (2026-10-14 대표님 「프로젝트에 매출 추가 할때도 사진처럼 목록 저장 · 금액 열람 권한자는 단가까지」).
  // 업체(프로젝트) 고르기와 같은 시트 모양. 단가는 금액 열람 권한자(canViewSalary)만 적고 본다.
  const [revPicker, setRevPicker] = useState(false);
  const [revNewName, setRevNewName] = useState('');
  const [revNewPrice, setRevNewPrice] = useState('');
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    loadAll();
  }, [siteId, y, m]);

  useEffect(() => {
    return () => {
      Object.values(timersRef.current).forEach(clearTimeout);
      timersRef.current = {};
    };
  }, []);

  async function loadAll(opts = {}) {
    // silent 모드: 로딩 스피너 안 띄우고 백그라운드 동기화 → 현재 스크롤 위치 유지
    const silent = opts.silent === true;
    const seq = ++loadSeqRef.current;
    const stale = () => seq !== loadSeqRef.current; // 그사이 새로 읽기 시작했으면 이 결과는 버린다
    if (!silent) setLoading(true);
    try {
      const monthStart = `${y}-${String(m).padStart(2, '0')}-01`;
      const totalDaysInMonth = new Date(y, m, 0).getDate();
      const monthEnd = `${y}-${String(m).padStart(2, '0')}-${String(totalDaysInMonth).padStart(2, '0')}`;
      const [s, its, fins, users, approvedLeaves, assigned, allEmpItemsThisMonth, eventList, allOvertime] =
        await Promise.all([
          getSite(siteId),
          getClosingItems(siteId, y, m),
          getFinanceItems(siteId, y, m),
          getUsers(),
          getApprovedLeavesByMonth(y, m),
          getAssignedEmployeeIds(y, m),
          getEmployeeClosingItemsByMonth(y, m),
          getEvents().catch(() => []),
          getAllOvertimeRecords(monthStart, monthEnd).catch(() => []),
        ]);

      // 휴무일 집합 — 한국 공휴일 + Firestore 등록 휴일 (해당 월만)
      const hSet = new Set();
      const hNames = {};
      try {
        const koreanHolidays = getKoreanHolidayDates(y) || [];
        koreanHolidays.forEach((iso) => {
          if (iso.startsWith(`${y}-${String(m).padStart(2, '0')}`)) hSet.add(iso);
        });
        const nameMap = getKoreanHolidaysMap(y) || {};
        Object.entries(nameMap).forEach(([iso, name]) => {
          if (iso.startsWith(`${y}-${String(m).padStart(2, '0')}`)) hNames[iso] = name;
        });
      } catch {
        /* 무시 */
      }
      eventList
        .filter((e) => e.type === 'holiday')
        .forEach((e) => {
          const start = new Date(e.startDate);
          const end = new Date(e.endDate || e.startDate);
          const cur = new Date(start);
          while (cur <= end) {
            if (cur.getFullYear() === y && cur.getMonth() + 1 === m) {
              const iso = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`;
              hSet.add(iso);
              if (e.title) hNames[iso] = e.title;
            }
            cur.setDate(cur.getDate() + 1);
          }
        });
      if (stale()) return;
      setHolidaySet(hSet);
      setHolidayNameMap(hNames);

      // 이 사이트의 승인된 잔업 — 직원 이름별 잔업일 집합 (휴무일 출근 표시용)
      const otMap = {};
      const userIdToName = Object.fromEntries(users.map((u) => [u.uid, u.name]));
      allOvertime
        .filter((r) => r.status === 'approved' && r.siteId === siteId)
        .forEach((r) => {
          const name = userIdToName[r.userId] || r.userName;
          if (!name) return;
          const day = new Date(r.date).getDate();
          if (!otMap[name]) otMap[name] = new Set();
          otMap[name].add(day);
        });
      setSiteOvertimeDays(otMap);
      // 다른 프로젝트(현재 사이트 제외) 같은 월의 직원 일별 공수 분포
      // { 이름: { day: { total, sources: [{siteName, qty}] } } }
      const allSitesList = await getAllSites();
      const allSitesNameMap = Object.fromEntries(allSitesList.map((x) => [x.id, x.name]));
      const allSitesTypeMap = Object.fromEntries(allSitesList.map((x) => [x.id, x.projectType || 'recurring']));
      const currentClosingId = `${siteId}_${y}_${String(m).padStart(2, '0')}`;
      const otherDaily = {};
      const inOtherSites = {};
      const otherItemsByName = {};
      allEmpItemsThisMonth.forEach((it) => {
        // closingId 포맷: `{siteId}_{year}_{MM}` — siteId 필드가 누락된 legacy 항목의 출처 복원용
        const effectiveSiteId = it.siteId || (it.closingId ? String(it.closingId).split('_')[0] : '');
        if (!effectiveSiteId) return; // 출처 식별 불가 → 합계 제외
        if (effectiveSiteId === siteId) return; // 현재 사이트 본인 항목 제외
        if (it.closingId === currentClosingId) return; // 안전망
        const name = it.detail || '';
        if (!name) return;
        const siteName = allSitesNameMap[effectiveSiteId] || '(삭제된 프로젝트)';
        // 자동채움을 끄는 "중복 배정"은 양산↔양산 끼리만 — 단발성 추가는 양산 기본 자동채움을 막지 않음
        const isOtherRecurring = (allSitesTypeMap[effectiveSiteId] || 'recurring') === 'recurring';
        if (!otherDaily[name]) otherDaily[name] = {};
        const dq = it.dailyQuantities || {};
        let itemTotal = 0;
        for (const [day, qty] of Object.entries(dq)) {
          const q = Number(qty) || 0;
          if (q <= 0) continue;
          itemTotal += q;
          // 양산 현장에 실제 공수가 있을 때만 '중복 배정'으로 보고 자동채움 끔
          if (isOtherRecurring) inOtherSites[name] = true;
          // 일별 합 누적은 단발 포함 모든 현장 — 같은 날 1공수 초과 방지(남는 만큼만 자동채움)
          if (!otherDaily[name][day]) otherDaily[name][day] = { total: 0, sources: [] };
          otherDaily[name][day].total += q;
          otherDaily[name][day].sources.push({ siteName, qty: q });
        }
        if (itemTotal > 0 && isOtherRecurring) {
          if (!otherItemsByName[name]) otherItemsByName[name] = [];
          otherItemsByName[name].push({ id: it.id, siteName, total: itemTotal });
        }
      });
      if (stale()) return;
      setOtherSitesEmployeeDaily(otherDaily);
      setEmployeesInOtherSites(inOtherSites);
      setOtherSitesEmployeeItems(otherItemsByName);
      setSite(s);
      setAssignedNames(assigned);
      setFinances(fins);

      // 이 프로젝트로 잡힌 발주 중 그 달에 입고된 금액 — 지출에 읽기 전용으로 얹는다
      getPurchaseCostBySite(siteId, y, m)
        .then((r) => !stale() && setPurchaseCost(r))
        .catch(() => setPurchaseCost({ total: 0, count: 0, rows: [] }));

      // 합산 대상 프로젝트들의 지출/공수를 읽기 전용으로 가져오기
      const mirrorIds = s?.mirrorFromSiteIds || [];
      if (mirrorIds.length > 0) {
        const siteNameMap = allSitesNameMap;
        const results = await Promise.all(
          mirrorIds.map(async (srcId) => {
            const [srcFins, srcItems] = await Promise.all([getFinanceItems(srcId, y, m), getClosingItems(srcId, y, m)]);
            const srcName = siteNameMap[srcId] || '(삭제된 프로젝트)';
            const expenseFins = srcFins
              .filter((f) => f.type === 'expense')
              .map((f) => ({ ...f, _mirrored: true, _sourceName: srcName, _sourceSiteId: srcId }));
            const labor = srcItems.reduce((sum, it) => sum + (Number(it.amount) || 0), 0);
            return { expenseFins, labor };
          }),
        );
        setMirroredFinances(results.flatMap((r) => r.expenseFins));
        setMirroredLabor(results.reduce((sum, r) => sum + r.labor, 0));
      } else {
        setMirroredFinances([]);
        setMirroredLabor(0);
      }
      const uMap = Object.fromEntries(users.map((u) => [u.uid, u]));
      setUserMap(uMap);

      // 연차 날짜 매핑: userId → { [day]: leaveType }
      // 같은 날 복수 신청이 있으면 더 긴 휴가 타입(연차 > 반차 > 반반차)을 유지
      const ldMap = {};
      const typeRank = (t) => {
        if (!t || t === 'annual' || t === 'sick') return 3;
        if (t === 'half_am' || t === 'half_pm') return 2;
        if (QUARTER_LEAVE_TYPES.includes(t)) return 1;
        return 0;
      };
      for (const leave of approvedLeaves) {
        const start = new Date(leave.startDate);
        const end = new Date(leave.endDate);
        const cur = new Date(start);
        while (cur <= end) {
          if (cur.getFullYear() === y && cur.getMonth() + 1 === m) {
            const uid = leave.userId;
            const day = cur.getDate();
            if (!ldMap[uid]) ldMap[uid] = {};
            const prev = ldMap[uid][day];
            if (!prev || typeRank(leave.type) > typeRank(prev)) {
              ldMap[uid][day] = leave.type || 'annual';
            }
          }
          cur.setDate(cur.getDate() + 1);
        }
      }
      // 이름 → 날짜별 타입 매핑 (공수표 detail이 이름이므로)
      const ldByName = {};
      for (const [uid, map] of Object.entries(ldMap)) {
        const user = uMap[uid];
        if (user) ldByName[user.name] = map;
      }
      setLeaveDays(ldByName);

      // 양산형 프로젝트: 직원 평일 빈 칸을 오늘까지 1로 자동 채움 (단발성은 제외)
      let finalItems = its;
      // 자동채움은 «고칠 수 있는 사람이 · 마감 안 된 프로젝트를» 열 때만 — 전에는 보기만 해도 저장돼,
      // 「수정 불가」로 마감한 프로젝트도 매일 공수가 늘었다 (2026-10-15 점검)
      const mayWrite = canEditSite(s) && s?.status !== 'completed';
      if (s?.projectType === 'recurring' && mayWrite) {
        const upToDay = autofillUpToDayForSite(s, y, m);
        if (upToDay > 0) {
          const updates = [];
          finalItems = its.map((it) => {
            if (it.itemType !== 'employee') return it;
            const leaveMap = ldByName[it.detail] || {};
            // 직원의 참여 시작일(participatedFrom) 이전 평일은 자동 채움 제외
            let fromDay = 1;
            if (it.participatedFrom) {
              const [py, pm, pd] = it.participatedFrom.split('-').map(Number);
              if (py === y && pm === m) fromDay = pd;
              else if (py > y || (py === y && pm > m)) fromDay = upToDay + 1; // 참여 전 월
            }
            const { newDq, changed } = autofillEmployeeDq({
              oldDq: it.dailyQuantities,
              year: y,
              month: m,
              holidaySet: hSet,
              leaveMap,
              upToDay,
              fromDay,
              otherDailyByDay: otherDaily[it.detail] || {},
              skipAutofill: !!inOtherSites[it.detail] || !!it.autofillDisabled,
            });
            if (!changed) return it;
            const quantity = Object.values(newDq).reduce((sum, v) => sum + Number(v || 0), 0);
            const unitPrice = Number(it.unitPrice) || 0;
            const amount = Math.round(unitPrice * quantity);
            updates.push(updateClosingItem(it.id, { dailyQuantities: newDq, quantity, amount }));
            return { ...it, dailyQuantities: newDq, quantity, amount };
          });
          if (updates.length > 0) await Promise.all(updates);
        }
      }

      // vendor_case: 캘린더(dailyQuantities) → 납기일 행(closings) 자동 마이그레이션
      // closings가 비어있고 dailyQuantities에 값이 있는 항목만 1회 변환 후 firestore 저장
      const migrationUpdates = [];
      finalItems = finalItems.map((it) => {
        if (it.itemType !== 'vendor_case' || !mayWrite) return it;
        const closings = Array.isArray(it.closings) ? it.closings : [];
        const dq = it.dailyQuantities || {};
        const hasDq = Object.values(dq).some((v) => Number(v) > 0);
        if (closings.length > 0 || !hasDq) return it;
        const migrated = Object.entries(dq)
          .map(([day, n]) => ({ day: Number(day), count: Number(n) || 0 }))
          .filter((r) => r.count > 0)
          .sort((a, b) => a.day - b.day)
          .map((r, i) => ({
            id: `c-${Date.now()}-${i}`,
            date: `${y}-${String(m).padStart(2, '0')}-${String(r.day).padStart(2, '0')}`,
            count: r.count,
            units: '',
          }));
        const quantity = migrated.reduce((s, r) => s + (r.count || 0), 0);
        const amount = (Number(it.unitPrice) || 0) * quantity;
        migrationUpdates.push(updateClosingItem(it.id, { closings: migrated, dailyQuantities: {}, quantity, amount }));
        return { ...it, closings: migrated, dailyQuantities: {}, quantity, amount };
      });
      if (migrationUpdates.length > 0) {
        try {
          await Promise.all(migrationUpdates);
        } catch (e) {
          console.error('vendor_case 마이그레이션 일부 실패', e);
        }
      }

      if (stale()) return;
      setItems(finalItems);
      // 저장을 기다리거나 보내는 중인 줄은 화면 값을 그대로 둔다 — 서버 값으로 덮으면 방금 친 칸이
      // 옛 값으로 돌아가고, 그 줄을 다시 고치면 앞 입력이 사라졌다 (2026-10-15 점검)
      const pendingRow = (id) => !!timersRef.current[id] || savingRowsRef.current.has(id);
      // 비교 기준(base)도 같은 규칙 — 화면 값은 옛 것인데 기준만 새 것이 되면, 그사이 남이 바꾼 칸이
      // «내가 고친 칸»으로 잡혀 되돌려졌다 (2026-10-15 실수 점검 #2)
      baseRef.current = Object.fromEntries(
        finalItems.map((it) => [it.id, pendingRow(it.id) && baseRef.current[it.id] ? baseRef.current[it.id] : it]),
      );
      setEditBuf((prev) => {
        const buf = {};
        finalItems.forEach((it) => {
          buf[it.id] =
            pendingRow(it.id) && prev[it.id]
              ? prev[it.id]
              : {
                  ...it,
                  dailyQuantities: { ...(it.dailyQuantities || {}) },
                  closings: Array.isArray(it.closings) ? it.closings.map((c) => ({ ...c })) : [],
                };
        });
        return buf;
      });
      setFinanceBuf((prev) => {
        const fbuf = {};
        fins.forEach((f) => {
          fbuf[f.id] = timersRef.current['fin_' + f.id] && prev[f.id] ? prev[f.id] : { ...f };
        });
        return fbuf;
      });
    } catch (err) {
      console.error(err);
    } finally {
      if (!silent) setLoading(false);
    }
  }

  // 전월 복사 — 줄이 있는 달에서도 누를 수 있다. 이번 달에 이미 있는 사람은 건너뛴다
  // (2026-09-28 대표님 「전월 복사기능버튼이 사라졌네」 — 빈 달에만 보여서 한 줄만 넣어도 사라졌다)
  async function handleCopyPrevMonth() {
    if (needUnlock()) return;
    const py = m === 1 ? y - 1 : y;
    const pm = m === 1 ? 12 : m - 1;
    let plan;
    try {
      const prev = await getClosingItems(siteId, py, pm);
      if (prev.length === 0) {
        toast(`${pm}월 공수표 비어 있음. 복사할 명단 없음`, 'error');
        return;
      }
      plan = planRosterCopy(prev, items);
    } catch {
      toast('전월 명단 불러오기 실패', 'error');
      return;
    }
    if (plan.add.length === 0) {
      toast(`${pm}월 명단 모두 등록됨`, 'success');
      return;
    }
    const msg =
      items.length > 0
        ? `${pm}월 명단 중 이번 달에 없는 ${plan.add.length}명을 복사합니다.
(이미 있는 ${plan.skip}명 제외 · 수량·금액 0 · 매출/지출 복사 안 함)

계속하시겠습니까?`
        : `${pm}월 직원/프리랜서 명단 ${plan.add.length}명을 복사합니다.
(수량·금액 0 · 매출/지출 복사 안 함)

계속하시겠습니까?`;
    if (!(await confirm(msg))) return;
    setCopying(true);
    try {
      // 직원 단가는 이번 달 평일 수로 다시 — 직원 추가(handleAddEmployee)와 같은 셈
      const workingDays = getWorkingDaysInMonth(y, m);
      const rateOf = (it) => {
        if (it.itemType !== 'employee') return null;
        const u = Object.values(userMap).find((x) => x.name === it.detail);
        const monthlySalary = Number(u?.fixedCost) || 0;
        if (!monthlySalary || workingDays <= 0) return null;
        return {
          unitPrice: Math.round(monthlySalary / workingDays),
          category: `월급 ${monthlySalary.toLocaleString()} ÷ ${workingDays}일`,
        };
      };
      const count = await initRosterFromPreviousMonth(siteId, y, m, { existing: items, rateOf });
      toast(`복사 완료: 명단 ${count}건`);
      await loadAll({ silent: true });
    } catch {
      toast('명단 복사 실패. 다시 시도해 주세요', 'error');
    } finally {
      setCopying(false);
    }
  }

  async function handleClearItems() {
    if (!editMode) return;
    if (!(await confirm(`공수표 항목 ${items.length}건을 모두 삭제할까요?\n휴지통에서 복원 가능`))) return;
    setClearing(true);
    try {
      for (const item of items) {
        if (timersRef.current[item.id]) {
          clearTimeout(timersRef.current[item.id]);
          delete timersRef.current[item.id];
        }
        await trashClosingItem(item);
      }
      await loadAll({ silent: true });
    } catch {
      toast('삭제 실패. 다시 시도해 주세요', 'error');
    } finally {
      setClearing(false);
    }
  }

  async function handleCloseProject() {
    if (
      !(await confirm(
        `"${site.name}" 프로젝트를 마감 처리하시겠습니까?\n\n마감 후 수정 불가. 프로젝트 목록에서 재활성할 수 있습니다.`,
      ))
    )
      return;
    try {
      await updateSite(siteId, { status: 'completed' });
      await loadAll({ silent: true });
    } catch {
      toast('마감 처리 실패. 다시 시도해 주세요', 'error');
    }
  }

  function managerNames() {
    const ids = site?.managerIds || [];
    const names = ids.map((uid) => userMap[uid]?.name).filter(Boolean);
    return names.length ? names.join(', ') : '-';
  }

  async function persistRow(itemId, data) {
    setSavingCount((c) => c + 1);
    savingRowsRef.current.add(itemId);
    try {
      const sent = {
        no: Number(data.no) || 0,
        vendor: data.vendor || '',
        detail: data.detail || '',
        category: data.category || '',
        itemType: data.itemType || 'freelancer',
        unitPrice: Number(data.unitPrice) || 0,
        dailyQuantities: data.dailyQuantities || {},
        dailySites: data.dailySites || {},
        closings: Array.isArray(data.closings) ? data.closings : [],
        quantity: Number(data.quantity) || 0,
        amount: Number(data.amount) || 0,
      };
      // 줄 전체를 덮어쓰지 않고 «내가 고친 칸만» 서버 최신 값에 얹는다 (2026-10-15 점검)
      const base = baseRef.current[itemId] || sent;
      const merged = await saveClosingItemMerged(itemId, base, sent);
      if (merged) {
        baseRef.current[itemId] = { ...base, ...merged };
        setItems((prev) => prev.map((it) => (it.id === itemId ? { ...it, ...merged } : it)));
        // 남이 바꾼 칸만 화면에 들인다 — 그사이 내가 더 친 칸은 그대로
        setEditBuf((b) => (b[itemId] ? { ...b, [itemId]: absorbMerged(b[itemId], sent, merged) } : b));
      }
      setLastSavedAt(new Date());
      setSaveError(null);
      // 프리랜서/일용직 직접입력 → 외주관리에 미등록 이름이면 자동 등록
      maybeAutoRegisterFreelancer(data);
    } catch (err) {
      console.error('자동 저장 실패', err);
      setSaveError(err.message || '저장 실패');
    } finally {
      savingRowsRef.current.delete(itemId);
      setSavingCount((c) => Math.max(0, c - 1));
    }
  }

  // 프리랜서/일용직 직접입력 자동 외주관리 등록
  async function maybeAutoRegisterFreelancer(data) {
    if (!data) return;
    const type = data.itemType;
    if (type !== 'freelancer' && type !== 'daily') return;
    const name = (data.detail || '').trim();
    if (!name) return;
    // 이미 등록되어 있으면 skip (이름 + workerType 동일)
    const wt = type === 'daily' ? 'daily' : 'freelancer';
    const exists = freelancers.some((f) => {
      const fwt = f.workerType || 'freelancer';
      return (f.name || '').trim() === name && fwt === wt;
    });
    if (exists) return;
    try {
      await addFreelancer({
        name,
        vendor: (data.vendor || '').trim(),
        dailyRate: Number(data.unitPrice) || 0,
        contact: '',
        note: '',
        workerType: wt,
        autoCreated: true,
        createdBy: userProfile?.uid || '',
      });
      // 로컬 freelancers state 갱신 — 같은 이름이 중복 호출돼도 한 번만 등록되도록
      setFreelancers((prev) => [
        ...prev,
        {
          id: `auto-${Date.now()}`,
          name,
          vendor: (data.vendor || '').trim(),
          dailyRate: Number(data.unitPrice) || 0,
          workerType: wt,
          autoCreated: true,
        },
      ]);
    } catch (err) {
      console.error('외주관리 자동 등록 실패:', err);
    }
  }

  function scheduleSave(itemId, data) {
    if (timersRef.current[itemId]) clearTimeout(timersRef.current[itemId]);
    timersRef.current[itemId] = setTimeout(() => {
      persistRow(itemId, data);
      delete timersRef.current[itemId];
    }, AUTO_SAVE_DELAY_MS);
  }

  function openFreelancerPicker(mode) {
    setFreelancerPickerMode(mode);
  }

  // 프리랜서/일용직 직접 입력 모달 열기 (picker 모달 닫고 입력 폼 표시)
  function openDirectInput(itemType) {
    setFreelancerPickerMode(null);
    const vendorSuggestion = itemType === 'freelancer' ? site?.defaultVendors?.[items.length] || '' : '';
    setDirectInputModal({ type: itemType, name: '', vendor: vendorSuggestion, dailyRate: 0 });
  }

  // 직접 입력 모달 제출 — 행 생성 + 외주관리 자동 등록
  async function submitDirectInput() {
    const m_ = directInputModal;
    if (!m_) return;
    const name = (m_.name || '').trim();
    if (!name) {
      alert('이름을 입력해주세요.');
      return;
    }
    const vendor = (m_.vendor || '').trim();
    const isVendor = m_.type === 'vendor';
    const dup = items.some(
      (it) =>
        it.itemType === m_.type &&
        (it.detail || '').trim() === name &&
        (!isVendor || (it.vendor || '').trim() === vendor),
    );
    if (dup) {
      alert(`${name}은(는) 이미 추가되어 있습니다.`);
      return;
    }
    const nextOrder = items.length ? Math.max(...items.map((i) => i.order || 0)) + 1 : 1;
    const nextNo = items.length ? Math.max(...items.map((i) => i.no || 0)) + 1 : 1;
    const dailyRate = Number(m_.dailyRate) || 0;
    if (isVendor) {
      // 업체 직원 — 외주관리에 그 업체 소속으로 올린다(같은 업체·이름이 있으면 그대로)
      try {
        if (!freelancers.some((f) => (f.name || '').trim() === name && (f.vendor || '').trim() === vendor)) {
          // 개인 단가는 관리자가 외주관리에서 넣는다 — 비워 두면 관리자 홈에 「단가 미입력」으로 뜬다
          // (2026-11-17 대표님 「단가는 관리자에서 입력… 누락된거 관리자 홈 화면에」). 줄은 업체 기본 단가로 시작
          await addFreelancer({
            name,
            vendor,
            dailyRate: 0,
            contact: '',
            note: '',
            workerType: 'freelancer',
            autoCreated: true,
            createdBy: userProfile?.uid || '',
          });
          setFreelancers((prev) => [
            ...prev,
            { id: `auto-${Date.now()}`, name, vendor, dailyRate: 0, autoCreated: true },
          ]);
        }
        await addVendorRow({
          itemType: 'vendor',
          vendorName: vendor,
          projectName: name,
          unitPrice: dailyRate,
          vendorLocked: true,
          detailLocked: true,
        });
        setDirectInputModal(null);
      } catch {
        toast('추가 실패. 다시 시도해 주세요', 'error');
      }
      return;
    }
    try {
      await addClosingItem(siteId, y, m, {
        no: nextNo,
        vendor,
        detail: name,
        category: '',
        itemType: m_.type,
        unitPrice: dailyRate,
        dailyQuantities: {},
        quantity: 0,
        amount: 0,
        order: nextOrder,
      });
      // 외주관리 자동 등록 (이름 미등록인 경우)
      await maybeAutoRegisterFreelancer({
        itemType: m_.type,
        detail: name,
        vendor,
        unitPrice: dailyRate,
      });
      setDirectInputModal(null);
      await loadAll({ silent: true });
    } catch {
      toast('추가 실패. 다시 시도해 주세요', 'error');
    }
  }

  // 프리랜서 선택 시 — 이름/업체/단가 자동 입력
  async function handlePickFreelancerNow(f, itemType) {
    const alreadyExists = items.some((it) => it.itemType === itemType && it.detail === f.name);
    if (alreadyExists) {
      alert(`${f.name}은(는) 이미 추가되어 있습니다.`);
      return;
    }
    const nextOrder = items.length ? Math.max(...items.map((i) => i.order || 0)) + 1 : 1;
    const nextNo = items.length ? Math.max(...items.map((i) => i.no || 0)) + 1 : 1;
    const targetDate = `${y}-${String(m).padStart(2, '0')}-01`;
    const rate = getRateForDate(f, targetDate);
    await addClosingItem(siteId, y, m, {
      no: nextNo,
      vendor: f.vendor || '',
      detail: f.name || '',
      category: '',
      itemType,
      unitPrice: Number(rate) || 0,
      dailyQuantities: {},
      quantity: 0,
      amount: 0,
      order: nextOrder,
      vendorLocked: !!(f.vendor || '').trim(),
      detailLocked: true,
    });
    setFreelancerPickerMode(null);
    await loadAll({ silent: true });
  }

  function openVendorPicker(mode) {
    setVendorPickerMode(mode);
    setVendorPickerStep('vendor');
    setPickedVendor(null);
  }

  async function addVendorRow({
    itemType,
    vendorName,
    projectName = '',
    unitPrice = 0,
    vendorLocked = false,
    detailLocked = false,
  }) {
    const nextOrder = items.length ? Math.max(...items.map((i) => i.order || 0)) + 1 : 1;
    const nextNo = items.length ? Math.max(...items.map((i) => i.no || 0)) + 1 : 1;
    await addClosingItem(siteId, y, m, {
      no: nextNo,
      vendor: vendorName || '',
      detail: projectName || '',
      category: '',
      itemType,
      unitPrice: Number(unitPrice) || 0,
      dailyQuantities: {},
      closings: [],
      quantity: 0,
      amount: 0,
      order: nextOrder,
      vendorLocked,
      detailLocked,
    });
    await loadAll({ silent: true });
  }

  async function handlePickVendor(v) {
    setPickedVendor(v);
    if (vendorPickerMode === 'vendor') {
      setVendorPickerStep('member');
    } else {
      setVendorPickerStep('project');
    }
  }

  async function handlePickMemberNow(f) {
    const dup = items.some(
      (it) =>
        it.itemType === 'vendor' &&
        (it.vendor || '') === (pickedVendor?.name || '') &&
        (it.detail || '') === (f?.name || ''),
    );
    if (dup) {
      alert(`${pickedVendor?.name} · ${f?.name}는 이미 추가되어 있습니다.`);
      return;
    }
    const targetDate = `${y}-${String(m).padStart(2, '0')}-01`;
    const rate = getRateForDate(f, targetDate) || Number(pickedVendor?.dailyRate) || 0;
    await addVendorRow({
      itemType: 'vendor',
      vendorName: pickedVendor?.name || '',
      projectName: f?.name || '',
      unitPrice: rate,
      vendorLocked: true,
      detailLocked: true,
    });
    resetVendorPicker();
  }

  // 「직원 없이 추가」 → 「직원 추가」: 이 업체 소속 직원을 새로 적어 외주관리에 올리고 줄도 만든다
  // (2026-11-17 대표님 「직원없이 추가가 아니라 직원 추가 버튼으로 변경」)
  function handleAddVendorMember() {
    setDirectInputModal({
      type: 'vendor',
      name: '',
      vendor: pickedVendor?.name || '',
      dailyRate: Number(pickedVendor?.dailyRate) || 0,
    });
    resetVendorPicker();
  }

  async function handlePickProjectNow(p) {
    const dup = items.some(
      (it) =>
        it.itemType === 'vendor_case' &&
        (it.vendor || '') === (pickedVendor?.name || '') &&
        (it.detail || '') === (p?.name || ''),
    );
    if (dup) {
      alert(`${pickedVendor?.name} · ${p?.name}는 이미 추가되어 있습니다.`);
      return;
    }
    await addVendorRow({
      itemType: 'vendor_case',
      vendorName: pickedVendor?.name || '',
      projectName: p?.name || '',
      unitPrice: Number(p?.unitPrice) || Number(pickedVendor?.caseRate) || 0,
      vendorLocked: true,
      detailLocked: true,
    });
    resetVendorPicker();
  }

  async function handlePickProjectBlank() {
    // 프로젝트 없는 업체 — 업체만 지정하고 행 생성
    await addVendorRow({
      itemType: 'vendor_case',
      vendorName: pickedVendor?.name || '',
      projectName: '',
      unitPrice: Number(pickedVendor?.caseRate) || 0,
      vendorLocked: true,
      detailLocked: false,
    });
    resetVendorPicker();
  }

  // opts.seq — 일괄 추가에서 몇 번째인지. 같은 렌더의 items 로 번호를 세면 모두 같은 #번호가 됐다 (2026-10-15 점검)
  // opts.reload=false — 일괄 추가는 끝에 한 번만 다시 읽는다
  async function handleAddEmployeeNow(user, opts = {}) {
    const { seq = 0, reload = true } = opts;
    const resolvedType = 'employee';
    const alreadyExists = items.some((it) => it.itemType === resolvedType && it.detail === user.name);
    if (alreadyExists) {
      alert(`${user.name}은(는) 이미 추가되어 있습니다.`);
      return;
    }
    const nextOrder = (items.length ? Math.max(...items.map((i) => i.order || 0)) + 1 : 1) + seq;
    const nextNo = (items.length ? Math.max(...items.map((i) => i.no || 0)) + 1 : 1) + seq;
    const monthlySalary = Number(user.fixedCost) || 0;
    const workingDays = getWorkingDaysInMonth(y, m);
    const dailyRate = workingDays > 0 ? Math.round(monthlySalary / workingDays) : 0;
    // 양산형: 평일 빈 칸을 오늘까지 1로 자동 채움 / 단발성: 빈 상태로 생성
    let initDq = {};
    let initQuantity = 0;
    let initAmount = 0;
    if (site?.projectType === 'recurring') {
      const upToDay = autofillUpToDayForSite(site, y, m);
      if (upToDay > 0) {
        // 직원 추가일부터 채움 — 현재 월이면 오늘 날짜부터, 과거 월이면 채우지 않음(추가일이 범위 밖)
        const today = new Date();
        const isCurrentMonth = today.getFullYear() === y && today.getMonth() + 1 === m;
        const fromDay = isCurrentMonth ? today.getDate() : upToDay + 1;
        const leaveMap = leaveDays[user.name] || {};
        const { newDq } = autofillEmployeeDq({
          oldDq: {},
          year: y,
          month: m,
          holidaySet,
          leaveMap,
          upToDay,
          fromDay,
          otherDailyByDay: otherSitesEmployeeDaily[user.name] || {},
          skipAutofill: !!employeesInOtherSites[user.name],
        });
        initDq = newDq;
        initQuantity = Object.values(newDq).reduce((sum, v) => sum + Number(v || 0), 0);
        initAmount = Math.round(dailyRate * initQuantity);
      }
    }
    const todayDate = new Date();
    const joinDateStr = `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}-${String(todayDate.getDate()).padStart(2, '0')}`;
    await addClosingItem(siteId, y, m, {
      no: nextNo,
      vendor: '직원',
      detail: user.name,
      category: `월급 ${monthlySalary.toLocaleString()} ÷ ${workingDays}일`,
      itemType: resolvedType,
      unitPrice: dailyRate,
      participatedFrom: joinDateStr,
      dailyQuantities: initDq,
      quantity: initQuantity,
      amount: initAmount,
      order: nextOrder,
      vendorLocked: true,
      detailLocked: true,
    });
    setShowEmployeeSelect(false);
    if (reload) await loadAll({ silent: true });
  }

  // 중복 배정 직원 추가 — disableOthers=true면 기존 프로젝트 항목의 자동채움만 끄고(값 유지) 추가
  async function confirmDupAdd(disableOthers) {
    if (!dupAddModal) return;
    const { user, others } = dupAddModal;
    setDupAddModal(null);
    try {
      if (disableOthers && others.length > 0) {
        await Promise.all(others.map((o) => updateClosingItem(o.id, { autofillDisabled: true })));
      }
      await handleAddEmployee(user);
    } catch {
      toast('직원 추가 실패. 다시 시도해 주세요', 'error');
    }
  }

  async function toggleEmployeeAutofill(itemId) {
    if (!editMode) return;
    const buf = editBuf[itemId];
    if (!buf) return;
    const next = !buf.autofillDisabled;
    setEditBuf((prev) => ({ ...prev, [itemId]: { ...prev[itemId], autofillDisabled: next } }));
    setItems((prev) => prev.map((it) => (it.id === itemId ? { ...it, autofillDisabled: next } : it)));
    try {
      await updateClosingItem(itemId, { autofillDisabled: next });
    } catch {
      toast('자동 채움 설정 변경 실패', 'error');
    }
  }

  // 공수표 항목 하나를 휴지통으로 — deletePickedClosing이 항목마다 호출한다
  async function trashRow(itemId) {
    if (timersRef.current[itemId]) {
      clearTimeout(timersRef.current[itemId]);
      delete timersRef.current[itemId];
    }
    const item = items.find((x) => x.id === itemId) || { id: itemId };
    await trashClosingItem(item);
    // 낙관적 업데이트 — 전체 reload 대신 로컬 상태에서만 제거해 스크롤 위치 유지
    setItems((prev) => prev.filter((x) => x.id !== itemId));
    setEditBuf((prev) => {
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  }

  // 고른 공수표 항목을 한꺼번에 — 확인 한 번 후 trashRow로 하나씩 보낸다
  async function deletePickedClosing() {
    const ids = [...pickClosing];
    if (ids.length === 0) return;
    if (!(await confirm(`고른 항목 ${ids.length}건을 휴지통으로 보낼까요?`))) return;
    try {
      for (const id of ids) await trashRow(id);
      setPickClosing(new Set());
    } catch {
      toast('삭제 실패. 다시 시도해 주세요', 'error');
    }
  }

  function updateField(itemId, field, value) {
    setEditBuf((b) => {
      const cur = { ...b[itemId], [field]: value };
      if (field === 'unitPrice' || field === 'quantity') {
        const q = Number(cur.quantity || 0);
        cur.quantity = q;
        cur.amount = Number(cur.unitPrice || 0) * q;
      }
      // 외주관리 연동: 프리랜서/일용직 행에서 이름을 등록된 프리랜서로 바꾸면 업체·단가 자동 채움
      // 단가는 해당 월(1일 기준)에 유효한 rateHistory 값 사용 (없으면 기본 dailyRate)
      if (field === 'detail' && (cur.itemType === 'freelancer' || cur.itemType === 'daily' || !cur.itemType) && value) {
        const match = freelancers.find((f) => f.name === value);
        if (match) {
          if (match.vendor) cur.vendor = match.vendor;
          const targetDate = `${y}-${String(m).padStart(2, '0')}-01`;
          const rate = getRateForDate(match, targetDate);
          if (rate > 0) {
            cur.unitPrice = rate;
            cur.amount = cur.unitPrice * Number(cur.quantity || 0);
          }
        }
      }
      // 외주관리 연동: 업체(공수/건당) 행에서 업체명 선택 시 단가 자동 채움
      if (field === 'vendor' && (cur.itemType === 'vendor' || cur.itemType === 'vendor_case') && value) {
        const match = vendors.find((v) => v.name === value);
        if (match) {
          const rate = cur.itemType === 'vendor_case' ? match.caseRate : match.dailyRate;
          if (rate > 0) {
            cur.unitPrice = Number(rate) || 0;
            cur.amount = cur.unitPrice * Number(cur.quantity || 0);
          }
        }
      }
      // 업체(건당): 프로젝트명(detail) 선택 시 해당 업체 프로젝트 단가로 override
      if (field === 'detail' && cur.itemType === 'vendor_case' && value) {
        const vendorMatch = vendors.find((v) => v.name === cur.vendor);
        const projects = vendorMatch?.projects || [];
        const proj = projects.find((p) => p.name === value);
        if (proj && Number(proj.unitPrice) > 0) {
          cur.unitPrice = Number(proj.unitPrice) || 0;
          cur.amount = cur.unitPrice * Number(cur.quantity || 0);
        }
      }
      scheduleSave(itemId, cur);
      return { ...b, [itemId]: cur };
    });
  }

  function updateDay(itemId, day, value) {
    setEditBuf((b) => {
      const cur = { ...b[itemId] };
      const dq = { ...(cur.dailyQuantities || {}) };
      if (value === '' || value === null) {
        delete dq[day];
      } else {
        let num = Number(value);
        if (!isNaN(num)) {
          if (cur.itemType === 'employee') {
            // 휴가 종류에 따라 일 최대 입력값 제한 (반차 0.5 / 반반차 0.75)
            const leaveType = leaveDays[cur.detail]?.[day];
            let dayMax = 1;
            if (leaveType === 'half_am' || leaveType === 'half_pm') dayMax = 0.5;
            else if (QUARTER_LEAVE_TYPES.includes(leaveType)) dayMax = 0.75;
            num = Math.max(0, Math.min(dayMax, num));
            const info = otherSitesEmployeeDaily[cur.detail || '']?.[day];
            const otherTotal = info?.total || 0;
            const allowed = Math.max(0, Math.min(dayMax - otherTotal, dayMax));
            if (num > allowed) {
              setOverflowAlert({
                name: cur.detail || '직원',
                day,
                otherTotal,
                allowed,
                attempted: num,
                sources: info?.sources || [],
              });
              num = allowed;
            }
          }
          dq[day] = num;
        }
      }
      cur.dailyQuantities = dq;
      const sum = Object.values(dq).reduce((a, v) => a + (Number(v) || 0), 0);
      cur.quantity = sum;
      cur.amount = Number(cur.unitPrice || 0) * sum;
      scheduleSave(itemId, cur);
      return { ...b, [itemId]: cur };
    });
  }

  function flushRow(itemId) {
    if (!timersRef.current[itemId]) return;
    clearTimeout(timersRef.current[itemId]);
    delete timersRef.current[itemId];
    const data = editBuf[itemId];
    if (data) persistRow(itemId, data);
  }

  // CS 셀 모달 열기 — 기존 값(공수/현장명) 채워서 표시
  function openCsCellModal(itemId, day) {
    const buf = editBuf[itemId];
    if (!buf) return;
    setCsCellModal({
      itemId,
      day,
      qty: buf.dailyQuantities?.[day] ?? '',
      siteName: buf.dailySites?.[day] || '',
    });
  }

  // CS 셀 모달 저장 — dailyQuantities와 dailySites 동시 업데이트
  function saveCsCellModal() {
    if (!csCellModal) return;
    const { itemId, day, qty, siteName } = csCellModal;
    setEditBuf((b) => {
      const cur = { ...b[itemId] };
      const dq = { ...(cur.dailyQuantities || {}) };
      const ds = { ...(cur.dailySites || {}) };
      const trimmedSite = (siteName || '').trim();
      const rawQty = qty;
      let num = Number(rawQty);
      if (rawQty === '' || rawQty === null || isNaN(num) || num <= 0) {
        delete dq[day];
        delete ds[day];
      } else {
        // CS는 보통 직원/프리랜서/일용직 → 1일 최대 1로 클램프 (직원일 때 다른 사이트 합산 검증)
        const isEmployee = cur.itemType === 'employee';
        const leaveType = isEmployee ? leaveDays[cur.detail]?.[day] : null;
        let dayMax = 1;
        if (leaveType === 'half_am' || leaveType === 'half_pm') dayMax = 0.5;
        else if (QUARTER_LEAVE_TYPES.includes(leaveType)) dayMax = 0.75;
        num = Math.max(0, Math.min(dayMax, num));
        if (isEmployee) {
          const info = otherSitesEmployeeDaily[cur.detail || '']?.[day];
          const otherTotal = info?.total || 0;
          const allowed = Math.max(0, Math.min(dayMax - otherTotal, dayMax));
          if (num > allowed) {
            setOverflowAlert({
              name: cur.detail || '직원',
              day,
              otherTotal,
              allowed,
              attempted: num,
              sources: info?.sources || [],
            });
            num = allowed;
          }
        }
        if (num <= 0) {
          delete dq[day];
          delete ds[day];
        } else {
          dq[day] = num;
          if (trimmedSite) ds[day] = trimmedSite;
          else delete ds[day];
        }
      }
      cur.dailyQuantities = dq;
      cur.dailySites = ds;
      const sum = Object.values(dq).reduce((a, v) => a + (Number(v) || 0), 0);
      cur.quantity = sum;
      cur.amount = Number(cur.unitPrice || 0) * sum;
      scheduleSave(itemId, cur);
      return { ...b, [itemId]: cur };
    });
    setCsCellModal(null);
  }

  // --- 업체(프로젝트) 납기일 행 추가/삭제/수정 ---
  function addRowClosing(itemId) {
    if (needUnlock()) return;
    setEditBuf((b) => {
      const cur = { ...b[itemId] };
      const closings = Array.isArray(cur.closings) ? [...cur.closings] : [];
      const today = new Date();
      const tYear = today.getFullYear();
      const tMonth = today.getMonth() + 1;
      let yyyy = tYear,
        mm = tMonth,
        dd = today.getDate();
      if (tYear !== y || tMonth !== m) {
        yyyy = y;
        mm = m;
        dd = 1;
      }
      const dateStr = `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      closings.push({ id: `c-${Date.now()}`, date: dateStr, count: 0, units: '' });
      cur.closings = closings;
      const totalQty = closings.reduce((s, c) => s + (Number(c.count) || 0), 0);
      cur.quantity = totalQty;
      cur.amount = (Number(cur.unitPrice) || 0) * totalQty;
      scheduleSave(itemId, cur);
      return { ...b, [itemId]: cur };
    });
  }
  function removeRowClosing(itemId, idx) {
    setEditBuf((b) => {
      const cur = { ...b[itemId] };
      const closings = Array.isArray(cur.closings) ? [...cur.closings] : [];
      closings.splice(idx, 1);
      cur.closings = closings;
      const totalQty = closings.reduce((s, c) => s + (Number(c.count) || 0), 0);
      cur.quantity = totalQty;
      cur.amount = (Number(cur.unitPrice) || 0) * totalQty;
      scheduleSave(itemId, cur);
      return { ...b, [itemId]: cur };
    });
  }
  function updateRowClosing(itemId, idx, field, value) {
    setEditBuf((b) => {
      const cur = { ...b[itemId] };
      const closings = Array.isArray(cur.closings) ? [...cur.closings] : [];
      const row = { ...(closings[idx] || {}) };
      row[field] = value;
      // units 텍스트에서 콤마/공백/슬래시로 분리 → 자동 댓수 카운트
      if (field === 'units') row.count = unitsCount(value);
      closings[idx] = row;
      cur.closings = closings;
      const totalQty = closings.reduce((s, c) => s + (Number(c.count) || 0), 0);
      cur.quantity = totalQty;
      cur.amount = (Number(cur.unitPrice) || 0) * totalQty;
      scheduleSave(itemId, cur);
      return { ...b, [itemId]: cur };
    });
  }

  // --- 지출/매출 ---
  async function handleAddFinanceNow(type, description = '', extra = {}) {
    if (needUnlock()) return;
    const list = finances.filter((f) => f.type === type);
    const nextOrder = list.length ? Math.max(...list.map((f) => f.order || 0)) + 1 : 1;
    // 지출은 발생일 기본값을 설정 — 오늘이 현재 마감월 안이면 오늘, 아니면 마감월 1일
    let date = '';
    if (type === 'expense') {
      const today = new Date();
      if (today.getFullYear() === y && today.getMonth() + 1 === m) {
        const mm = String(today.getMonth() + 1).padStart(2, '0');
        const dd = String(today.getDate()).padStart(2, '0');
        date = `${today.getFullYear()}-${mm}-${dd}`;
      } else {
        date = `${y}-${String(m).padStart(2, '0')}-01`;
      }
    }
    await addFinanceItem(siteId, y, m, { type, description, amount: 0, note: '', order: nextOrder, date, ...extra });
    await loadAll({ silent: true });
  }

  function updateFinanceField(id, field, value) {
    setDirtyFinances((s) => new Set([...s, id]));
    setFinanceBuf((b) => {
      const cur = { ...b[id], [field]: field === 'amount' ? Number(value) || 0 : value };
      scheduleFinanceSave(id, cur);
      return { ...b, [id]: cur };
    });
  }
  // 매출 단가 갱신 → 매출액 = 단가 × 총 댓수 자동 재계산
  function updateFinanceUnitPrice(id, value) {
    setFinanceBuf((b) => {
      const cur = { ...b[id] };
      cur.unitPrice = Number(String(value).replace(/[,\s]/g, '')) || 0;
      const closings = Array.isArray(cur.closings) ? cur.closings : [];
      const totalQty = revenueQty(closings);
      cur.quantity = totalQty;
      cur.amount = cur.unitPrice * totalQty;
      scheduleFinanceSave(id, cur);
      return { ...b, [id]: cur };
    });
  }
  // 지출 묶음 펼치기 — 바깥(항목명)·안쪽(항목명|비고) 둘 다 이 하나로 여닫는다
  function toggleExpenseGroup(key) {
    setOpenExpenseGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  // 지출 한 줄 — 묶인 것과 안 묶인 것이 같은 모양이어야 해서 한 곳에서 그린다
  function renderExpenseCard(f) {
    const buf = financeBuf[f.id] || f;
    const desc = (buf.description || '').trim();
    const chipMap = { 식대: 'meal', 교통비: 'transport', 자재비: 'material', 운송비: 'shipping' };
    const chipKey = chipMap[desc];
    return (
      <div
        className={`expense-card ${chipKey ? `expense-card-${chipKey}` : ''}${pickExpense.has(f.id) ? ' is-checked' : ''}`}
        key={f.id}
      >
        {canEdit && editMode && (
          <input
            type="checkbox"
            className="sel-check"
            checked={pickExpense.has(f.id)}
            onChange={() => toggleExpensePick(f.id)}
            aria-label="삭제할 지출 항목 고르기"
          />
        )}
        <span className={`expense-tag ${chipKey ? `expense-chip-${chipKey}` : 'expense-chip-default'}`}>
          {chipKey ? desc : '지출'}
        </span>
        <input
          type="date"
          className="expense-input-date"
          value={buf.date || ''}
          onChange={(e) => updateFinanceField(f.id, 'date', e.target.value)}
          onBlur={() => flushFinance(f.id)}
          disabled={!canEdit || !editMode}
          aria-label="발생일"
          title={canEdit && !editMode ? '고칠 권한이 없습니다' : undefined}
        />
        <input
          className="expense-input-desc"
          value={buf.description || ''}
          placeholder="항목명"
          onChange={(e) => updateFinanceField(f.id, 'description', e.target.value)}
          onBlur={() => flushFinance(f.id)}
          disabled={!canEdit || !editMode || !!chipKey}
          title={canEdit && !editMode ? '고칠 권한이 없습니다' : undefined}
        />
        <input
          className="expense-input-note"
          value={buf.note || ''}
          placeholder="비고"
          onChange={(e) => updateFinanceField(f.id, 'note', e.target.value)}
          onBlur={() => flushFinance(f.id)}
          disabled={!canEdit || !editMode}
          title={canEdit && !editMode ? '고칠 권한이 없습니다' : undefined}
        />
        <MoneyInput
          className={`expense-input-amount ${!dirtyFinances.has(f.id) && lastSavedAt && (buf.amount || 0) > 0 ? 'is-saved' : ''}`}
          value={buf.amount || 0}
          onChange={(e) => updateFinanceField(f.id, 'amount', e.target.value)}
          onBlur={() => flushFinance(f.id)}
          disabled={!canEdit || !editMode}
        />
        <span className="expense-won">원</span>
        {/* 행별 삭제는 뺐다 — 「잠금」 풀고 체크 → 선택 삭제 (2026-09-04 대표님 「잠금」 통일) */}
      </div>
    );
  }

  const revenueCatalog = Array.isArray(site?.revenueCatalog) ? site.revenueCatalog : [];
  async function saveRevenueCatalog(next) {
    await updateSite(siteId, { revenueCatalog: next });
    setSite((s) => (s ? { ...s, revenueCatalog: next } : s));
  }
  async function addRevenueCatalog(e) {
    e.preventDefault();
    const name = revNewName.trim();
    if (!name) return toast('항목 이름을 적어 주세요', 'error');
    if (revenueCatalog.some((c) => c.name === name)) return toast(`「${name}」은(는) 이미 목록에 있음`, 'error');
    const unitPrice = canViewSalary ? Number(String(revNewPrice).replace(/[,\s]/g, '')) || 0 : 0;
    try {
      await saveRevenueCatalog([...revenueCatalog, { id: `rc${Date.now().toString(36)}`, name, unitPrice }]);
      setRevNewName('');
      setRevNewPrice('');
    } catch (err) {
      console.error(err);
      toast('목록 추가 실패', 'error', 0);
    }
  }
  async function removeRevenueCatalog(c) {
    if (!(await confirm(`매출 목록에서 「${c.name}」을(를) 뺄까요?\n이미 넣은 매출 항목은 그대로 둡니다.`))) return;
    try {
      await saveRevenueCatalog(revenueCatalog.filter((x) => x.id !== c.id));
    } catch (err) {
      console.error(err);
      toast('목록 제외 실패', 'error', 0);
    }
  }
  // 목록에서 골라 이 달 매출에 넣는다 — 이름·단가가 채워진 채로 생긴다
  async function pickRevenueCatalog(c) {
    setRevPicker(false);
    const price = Number(c.unitPrice) || 0;
    await handleAddFinance(
      'revenue',
      c.name,
      isOnceProject ? { unitPrice: price, amount: price, quantity: 1 } : { unitPrice: price },
    );
  }

  // 단발 프로젝트 매출 — 금액을 그대로 저장한다 (단가·댓수 계산을 거치지 않는다)
  function updateFinanceAmount(id, value) {
    setFinanceBuf((b) => {
      const cur = { ...b[id] };
      cur.amount = Number(String(value).replace(/[,\s]/g, '')) || 0;
      cur.unitPrice = cur.amount; // 단가 칸에도 같은 값을 둬 두 곳이 어긋나지 않게
      cur.quantity = 1;
      scheduleFinanceSave(id, cur);
      return { ...b, [id]: cur };
    });
  }

  // 매출 마감행 추가/삭제/수정
  function addClosingRow(id) {
    if (needUnlock()) return;
    setFinanceBuf((b) => {
      const cur = { ...b[id] };
      const closings = Array.isArray(cur.closings) ? [...cur.closings] : [];
      // 보고 있는 달 안의 날짜로 — 지난 달을 마감하면 오늘(다른 달) 날짜가 들어갔다 (2026-10-15 점검)
      const today = new Date();
      const inMonth = today.getFullYear() === y && today.getMonth() + 1 === m;
      const dd = String(inMonth ? today.getDate() : 1).padStart(2, '0');
      closings.push({ id: `c-${Date.now()}`, date: `${y}-${String(m).padStart(2, '0')}-${dd}`, count: 0, units: '' });
      cur.closings = closings;
      scheduleFinanceSave(id, cur);
      return { ...b, [id]: cur };
    });
  }
  function removeClosingRow(id, idx) {
    setFinanceBuf((b) => {
      const cur = { ...b[id] };
      const closings = Array.isArray(cur.closings) ? [...cur.closings] : [];
      closings.splice(idx, 1);
      cur.closings = closings;
      const totalQty = revenueQty(closings);
      cur.quantity = totalQty;
      cur.amount = (Number(cur.unitPrice) || 0) * totalQty;
      scheduleFinanceSave(id, cur);
      return { ...b, [id]: cur };
    });
  }
  function updateClosingRow(id, idx, field, value) {
    setFinanceBuf((b) => {
      const cur = { ...b[id] };
      const closings = Array.isArray(cur.closings) ? [...cur.closings] : [];
      const row = { ...(closings[idx] || {}) };
      row[field] = value;
      // units 필드에서 자동으로 count 도출 (콤마/공백 구분)
      if (field === 'units') row.count = unitsCount(value);
      closings[idx] = row;
      cur.closings = closings;
      const totalQty = revenueQty(closings);
      cur.quantity = totalQty;
      cur.amount = (Number(cur.unitPrice) || 0) * totalQty;
      scheduleFinanceSave(id, cur);
      return { ...b, [id]: cur };
    });
  }
  // 지출·매출 한 줄의 저장 칸 — 자동 저장과 «손 뗄 때 저장»이 같은 칸을 보낸다. 전에는 손 뗄 때 저장이
  // 4칸만 보내 1대당 단가·호기가 저장되지 않았고, 저장 금액과 화면 금액이 어긋났다 (2026-10-15 점검).
  // 양산 매출은 금액·댓수를 보낼 때 한 셈(revenueQty)으로 다시 맞춘다.
  function financePayload(cur) {
    const closings = cur.closings || [];
    const isRevenueQty = cur.type === 'revenue' && !isOnceProject && closings.length > 0;
    const quantity = isRevenueQty ? revenueQty(closings) : cur.quantity || 0;
    return {
      description: cur.description,
      amount: isRevenueQty ? (Number(cur.unitPrice) || 0) * quantity : cur.amount,
      note: cur.note,
      date: cur.date || '',
      unitPrice: cur.unitPrice || 0,
      quantity,
      closings,
      checked: cur.checked || false,
    };
  }
  function scheduleFinanceSave(id, cur) {
    if (timersRef.current['fin_' + id]) clearTimeout(timersRef.current['fin_' + id]);
    timersRef.current['fin_' + id] = setTimeout(async () => {
      setSavingCount((c) => c + 1);
      try {
        await updateFinanceItem(id, financePayload(cur));
        setLastSavedAt(new Date());
        setSaveError(null);
        setDirtyFinances((s) => {
          const n = new Set(s);
          n.delete(id);
          return n;
        });
      } catch (err) {
        setSaveError(err.message || '저장 실패');
      } finally {
        setSavingCount((c) => Math.max(0, c - 1));
      }
      delete timersRef.current['fin_' + id];
    }, AUTO_SAVE_DELAY_MS);
  }

  function flushFinance(id) {
    const key = 'fin_' + id;
    const cur = financeBuf[id];

    // 아직 안 나간 자동 저장이 있으면 앞당겨 보낸다
    if (timersRef.current[key]) {
      clearTimeout(timersRef.current[key]);
      delete timersRef.current[key];
      if (cur) {
        setSavingCount((c) => c + 1);
        updateFinanceItem(id, financePayload(cur))
          .then(() => {
            setLastSavedAt(new Date());
            setSaveError(null);
            setDirtyFinances((s) => {
              const n = new Set(s);
              n.delete(id);
              return n;
            });
          })
          .catch((err) => setSaveError(err.message))
          .finally(() => setSavingCount((c) => Math.max(0, c - 1)));
      }
    }

    // 묶음 다시 가르기 — 칸에서 손을 뗀 지금이 유일하게 안전한 때다.
    // 자동 저장은 타이핑 도중에도 일어나므로 그때 재배치하면 입력칸이 또 사라진다.
    // 저장이 이미 끝난 줄도 여기서 제자리를 찾아가야 하므로 타이머 유무와 무관하게 한다.
    if (cur) {
      setFinances((prev) => prev.map((f) => (f.id === id ? { ...f, ...cur } : f)));
      // 옮겨 간 묶음이 접혀 있으면 방금 적은 줄이 사라져 보인다 — 함께 펼쳐 준다
      const desc = (cur.description || '').trim() || '지출';
      setOpenExpenseGroups((prev) => new Set([...prev, desc]));
    }
  }

  // 지출/매출 항목 하나를 휴지통으로 — deletePickedExpense·deletePickedRevenue가 항목마다 호출한다
  async function trashFinance(id) {
    const key = 'fin_' + id;
    if (timersRef.current[key]) {
      clearTimeout(timersRef.current[key]);
      delete timersRef.current[key];
    }
    const cur = financeBuf[id] || {};
    // 휴지통 경유 소프트 삭제 (복원 가능) — 기존 즉시 영구삭제 대체
    await trashGeneric('siteFinances', id, { title: cur.description || '지출/매출 항목' }, userProfile?.name || '');
  }

  // 고른 지출 항목을 한꺼번에
  async function deletePickedExpense() {
    const ids = [...pickExpense];
    if (ids.length === 0) return;
    if (!(await confirm(`고른 지출 항목 ${ids.length}건을 삭제할까요?`))) return;
    try {
      for (const id of ids) await trashFinance(id);
      setPickExpense(new Set());
      await loadAll({ silent: true });
    } catch {
      toast('삭제 실패. 다시 시도해 주세요', 'error');
    }
  }

  // 고른 매출 항목을 한꺼번에
  async function deletePickedRevenue() {
    const ids = [...pickRevenue];
    if (ids.length === 0) return;
    if (!(await confirm(`고른 매출 항목 ${ids.length}건을 삭제할까요?`))) return;
    try {
      for (const id of ids) await trashFinance(id);
      setPickRevenue(new Set());
      await loadAll({ silent: true });
    } catch {
      toast('삭제 실패. 다시 시도해 주세요', 'error');
    }
  }

  if (loading) return <Skeleton.Rows count={6} />;
  if (!site) return <div>프로젝트 없음</div>;
  if (!isAdmin && !(site.managerIds || []).includes(userProfile?.uid)) {
    return (
      <div className="card">
        <div className="card-body">
          <p>접근 권한 없음</p>
          {/* (2026-09-05 뒤로가기 표준) */}
          <button type="button" className="btn btn-sm btn-outline" onClick={back}>
            <Icon name="chevronLeft" className="btn-ic" />
            프로젝트
          </button>
        </div>
      </div>
    );
  }

  const employeeTotal = Object.values(editBuf).reduce(
    (s, it) => s + (it.itemType === 'employee' ? Number(it.amount) || 0 : 0),
    0,
  );
  const freelancerTotal = Object.values(editBuf).reduce(
    (s, it) => s + (it.itemType !== 'employee' ? Number(it.amount) || 0 : 0),
    0,
  );
  const itemCount = items.length;

  const revenueItems = finances.filter((f) => f.type === 'revenue');
  const expenseItems = finances.filter((f) => f.type === 'expense');
  const isOvertimeDesc = (desc) => {
    const d = (desc || '').trim();
    return d === '잔업' || d.startsWith('잔업 -') || d.startsWith('잔업-');
  };
  // 잔업 여부도 「저장된 값」으로 가른다. 편집 버퍼로 가르면 항목명에 「잔업」을 치는 순간
  // 그 줄이 지출 목록에서 잔업 칸으로 옮겨 가 입력칸이 사라진다 — 묶음과 같은 함정이다.
  const isOvertimeFinance = (f) => isOvertimeDesc(f.description);
  // 단발 프로젝트인가 — 아래 매출 합이 쓰므로 그보다 먼저 둔다. 뒤에 두면 렌더 중 「초기화 전 접근」으로
  // 매출이 있는 공수표가 통째로 깨졌다 (2026-10-15 v171.8 → v171.9 핫픽스)
  const isOnceProject = site?.projectType === 'once';
  // 매출 합 — 카드와 같은 셈. 저장된 amount 는 옛 일부 저장으로 어긋난 줄이 있었다 (2026-10-15 점검)
  const totalRevenue = revenueItems.reduce((s, f) => s + revenueAmount(financeBuf[f.id] || f, isOnceProject), 0);
  const ownExpense = expenseItems
    .filter((f) => canViewSalary || !isOvertimeFinance(f))
    .reduce((s, f) => s + (Number(financeBuf[f.id]?.amount) || 0), 0);
  const mirroredExpenseSum = mirroredFinances
    .filter((f) => canViewSalary || !isOvertimeDesc(f.description))
    .reduce((s, f) => s + (Number(f.amount) || 0), 0);
  const mirroredLaborSum = canViewSalary ? mirroredLabor : 0;
  const totalExpense = ownExpense + mirroredExpenseSum + mirroredLaborSum + purchaseCost.total;
  const hideRevenue = !!site?.hideRevenue;
  // 단발 프로젝트(projectType: 'once')는 호기·댓수 개념이 없어 「1대당 × 댓수」가 맞지 않는다.
  // 금액을 직접 적게 하고 호기 줄은 감춘다. 프로젝트 만들 때 이미 고른 값을 그대로 쓴다.
  const effectiveRevenue = hideRevenue ? 0 : totalRevenue;
  const netTotal = effectiveRevenue - totalExpense - freelancerTotal - (canViewSalary ? employeeTotal : 0);

  let saveStatus;
  if (saveError) {
    saveStatus = (
      <span className="save-status save-status-error">
        <Icon name="alert" size={14} /> 저장 실패
      </span>
    );
  } else if (savingCount > 0) {
    saveStatus = (
      <span className="save-status save-status-saving">
        <Icon name="clock" size={14} /> 저장 중
      </span>
    );
  } else if (lastSavedAt) {
    const t = lastSavedAt;
    const hh = String(t.getHours()).padStart(2, '0');
    const mm = String(t.getMinutes()).padStart(2, '0');
    saveStatus = (
      <span className="save-status save-status-saved">
        <Icon name="check" size={14} /> {hh}:{mm} 저장됨
      </span>
    );
  } else {
    saveStatus = null;
  }

  return (
    <div className="site-closing-page">
      {/* 공수표 탭 필터 — 상위 도메인 탭은 항상 page-header 위 (2026-09-05 대표님 UI 기준안) */}
      {items.length > 0 &&
        (() => {
          const cnt = (types) => items.filter((i) => types.includes(i.itemType || 'freelancer')).length;
          const tabs = [
            { key: 'all', label: '전체', count: items.length },
            { key: 'employee', label: '직원', count: cnt(['employee']) },
            { key: 'freelancer', label: '프리랜서', count: cnt(['freelancer']) },
            { key: 'daily', label: '일용직', count: cnt(['daily']) },
            { key: 'vendor', label: '업체(공수)', count: cnt(['vendor']) },
            { key: 'vendor_case', label: '업체(프로젝트)', count: cnt(['vendor_case']) },
          ];
          return (
            <div
              className="tab-nav closing-tab-nav"
              style={{ overflowX: 'auto', flexWrap: 'nowrap', WebkitOverflowScrolling: 'touch' }}
            >
              {tabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className={`tab-nav-item ${closingTab === t.key ? 'active' : ''}`}
                  style={{ flexShrink: 0 }}
                  onClick={() => setClosingTab(t.key)}
                >
                  {t.label}
                  {t.count > 0 && <span style={{ opacity: 0.55, marginLeft: 3, fontSize: '0.85em' }}>{t.count}</span>}
                </button>
              ))}
            </div>
          );
        })()}
      <div
        className="page-header"
        style={{
          flexWrap: 'wrap',
          alignItems: isXSmall ? 'stretch' : 'center',
          gap: 6,
          ...(isXSmall ? { flexDirection: 'column' } : {}),
        }}
      >
        {/* (2026-09-05 뒤로가기 표준) */}
        <button type="button" className="btn btn-sm btn-outline" onClick={back}>
          <Icon name="chevronLeft" className="btn-ic" />
          프로젝트
        </button>
        <h2 style={{ minWidth: 0, wordBreak: 'break-word', overflowWrap: 'break-word' }} title={site.name}>
          {site.name}
        </h2>
        <span
          className="closing-period-select closing-period-select-responsive"
          style={{
            display: 'flex',
            gap: 4,
            alignItems: 'center',
            flexShrink: 0,
            ...(isXSmall ? { width: '100%', justifyContent: 'space-between' } : {}),
          }}
        >
          <Select
            value={y}
            onChange={(v) => navigate(`/sites/${siteId}/${v}/${m}`)}
            options={[2024, 2025, 2026, 2027, 2028].map((yy) => ({ value: yy, label: `${yy}년` }))}
            ariaLabel="연도 선택"
          />
          <Select
            value={m}
            onChange={(v) => navigate(`/sites/${siteId}/${y}/${v}`)}
            options={Array.from({ length: 12 }, (_, i) => i + 1).map((mm) => ({ value: mm, label: `${mm}월` }))}
            ariaLabel="월 선택"
          />
        </span>
        <div className="page-actions">
          {canEdit && saveStatus}
          {canEdit && items.length > 0 && (
            <button
              className="btn btn-outline btn-sm"
              onClick={handleClearItems}
              disabled={clearing || !editMode}
              title={editMode ? undefined : '고칠 권한이 없습니다'}
            >
              {clearing ? '삭제 중...' : '공수표 초기화'}
            </button>
          )}
          {canEdit && (
            <button
              className="btn btn-outline btn-sm"
              onClick={handleCopyPrevMonth}
              disabled={copying}
              title={items.length > 0 ? '전월 명단 중 이번 달에 없는 사람만 복사합니다' : undefined}
            >
              {copying ? '복사 중...' : '전월 복사'}
            </button>
          )}
          {canEdit && (
            <button className="btn btn-outline btn-sm" onClick={() => setTrashOpen(true)}>
              <Icon name="trash" className="btn-ic" />
              휴지통
            </button>
          )}
          {canEditSite(site) && !isCompleted && (
            <button className="btn btn-danger btn-sm" onClick={handleCloseProject}>
              <Icon name="check" className="btn-ic" />
              프로젝트 마감
            </button>
          )}
        </div>
      </div>

      <TrashModal
        isOpen={trashOpen}
        onClose={() => setTrashOpen(false)}
        types={['siteClosingItems', 'siteFinances']}
        title="공수표 휴지통"
        onChange={() => loadAll({ silent: true })}
      />

      {isCompleted && (
        <div className="alert alert-warning" style={{ marginBottom: 12 }}>
          완료된 프로젝트입니다. 수정이 불가합니다.
        </div>
      )}

      <div className="closing-summary">
        <div className="closing-summary-item">
          <span className="label">팀</span>
          <strong>{site.team || '-'}</strong>
        </div>
        <div className="closing-summary-item">
          <span className="label">담당</span>
          <strong
            title={managerNames()}
            className="u-wrap"
            style={{
              wordBreak: 'break-word',
              whiteSpace: 'normal',
              overflowWrap: 'break-word',
              minWidth: 0,
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
          >
            {managerNames()}
          </strong>
        </div>
        <div className="closing-summary-item">
          <span className="label">항목</span>
          <strong>{itemCount}건</strong>
        </div>
        {canViewSalary && !hideRevenue && (
          <div className="closing-summary-item">
            <span className="label">매출</span>
            <strong style={{ color: 'var(--primary, #002050)', fontVariantNumeric: 'tabular-nums' }}>
              {totalRevenue.toLocaleString()}원
            </strong>
          </div>
        )}
        {canViewSalary && (
          <div className="closing-summary-item">
            <span className="label">지출</span>
            <strong style={{ color: 'var(--primary, #002050)', fontVariantNumeric: 'tabular-nums' }}>
              {totalExpense.toLocaleString()}원
            </strong>
          </div>
        )}
        {canViewSalary && (
          <div className="closing-summary-item closing-summary-total closing-summary-secondary">
            <span className="label">외주 합계</span>
            <strong>{freelancerTotal.toLocaleString()}원</strong>
          </div>
        )}
        {canViewSalary && (
          <div className="closing-summary-item closing-summary-total closing-summary-secondary">
            <span className="label">직원 합계</span>
            <strong>{employeeTotal.toLocaleString()}원</strong>
          </div>
        )}
        {canViewSalary && !hideRevenue && (
          <div className="closing-summary-item closing-summary-net">
            <span className="label">합계</span>
            <strong style={{ color: 'var(--primary, #002050)', fontVariantNumeric: 'tabular-nums' }}>
              {netTotal >= 0 ? '+' : ''}
              {netTotal.toLocaleString()}원
            </strong>
          </div>
        )}
      </div>

      {/* 매출 섹션 (hideRevenue 프로젝트는 숨김) */}
      {!hideRevenue && (
        <div className="finance-section">
          <div className="finance-section-header" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h3
              className="finance-title finance-revenue"
              style={{ fontSize: 'clamp(13px, 3.5vw, 16px)', margin: 0, lineHeight: '36px' }}
            >
              매출
            </h3>
            {canEdit && (
              <div className="finance-actions">
                <button className="btn btn-sm btn-outline" style={{ height: 36 }} onClick={() => setRevPicker(true)}>
                  <Icon name="plus" className="btn-ic" />
                  추가
                </button>
              </div>
            )}
          </div>
          {editMode && pickRevenue.size > 0 && (
            <div className="sel-bar">
              <span className="sel-count">
                <strong>{pickRevenue.size}</strong>건 선택
              </span>
              <button type="button" className="btn btn-sm btn-danger" onClick={deletePickedRevenue}>
                <Icon name="trash" className="btn-ic" />
                선택 삭제
              </button>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setPickRevenue(new Set())}>
                선택 해제
              </button>
            </div>
          )}
          {revenueItems.length === 0 ? (
            <p className="text-muted text-sm" style={{ padding: '8px 0' }}>
              매출 항목 없음
            </p>
          ) : (
            <div className="revenue-list">
              {revenueItems.map((f) => {
                const buf = financeBuf[f.id] || f;
                const closings = Array.isArray(buf.closings) ? buf.closings : [];
                // 댓수·매출액은 저장·합계·총마감과 같은 셈(domain/revenueQty) (2026-10-15 점검)
                const totalQty = revenueQty(closings);
                const totalAmount = revenueAmount(buf, isOnceProject);
                return (
                  <div className={`revenue-card${pickRevenue.has(f.id) ? ' is-checked' : ''}`} key={f.id}>
                    <div className="revenue-card-head revenue-card-head-responsive">
                      {canEdit && editMode && (
                        <input
                          type="checkbox"
                          className="sel-check"
                          checked={pickRevenue.has(f.id)}
                          onChange={() => toggleRevenuePick(f.id)}
                          aria-label="삭제할 매출 항목 고르기"
                        />
                      )}
                      <input
                        className="revenue-desc"
                        value={buf.description || ''}
                        placeholder="항목명 (예: A설비)"
                        title={buf.description || ''}
                        onChange={(e) => updateFinanceField(f.id, 'description', e.target.value)}
                        onBlur={() => flushFinance(f.id)}
                        disabled={!canEdit || !editMode}
                        title={canEdit && !editMode ? '고칠 권한이 없습니다' : undefined}
                      />
                      <div className="revenue-unitprice">
                        <span className="label">{isOnceProject ? '금액' : '1대당'}</span>
                        <MoneyInput
                          className="revenue-unitprice-input"
                          value={(isOnceProject ? buf.amount : buf.unitPrice) || 0}
                          onChange={(e) =>
                            isOnceProject
                              ? updateFinanceAmount(f.id, e.target.value)
                              : updateFinanceUnitPrice(f.id, e.target.value)
                          }
                          onBlur={() => flushFinance(f.id)}
                          disabled={!canEdit || !editMode}
                        />
                        <span className="label">원</span>
                      </div>
                      {/* 행별 삭제는 뺐다 — 「잠금」 풀고 체크 → 선택 삭제 (2026-09-04 대표님 「잠금」 통일) */}
                    </div>

                    {!isOnceProject && (
                      <div className="revenue-rows">
                        <div className="revenue-row revenue-row-head">
                          <span>마감일자</span>
                          <span>호기</span>
                          <span className="revenue-row-qty-head">댓수</span>
                          <span></span>
                        </div>
                        {closings.length === 0 && <div className="revenue-row-empty">마감 일자를 추가해주세요.</div>}
                        {closings.map((c, idx) => (
                          <div className="revenue-row" key={c.id || idx}>
                            <input
                              type="date"
                              value={c.date || ''}
                              onChange={(e) => updateClosingRow(f.id, idx, 'date', e.target.value)}
                              onBlur={() => flushFinance(f.id)}
                              disabled={!canEdit || !editMode}
                              title={canEdit && !editMode ? '고칠 권한이 없습니다' : undefined}
                            />
                            <input
                              type="text"
                              value={c.units || ''}
                              onChange={(e) => updateClosingRow(f.id, idx, 'units', e.target.value)}
                              onBlur={() => flushFinance(f.id)}
                              disabled={!canEdit || !editMode}
                              placeholder="예: 1호기, 2호기 (콤마로 구분 → 자동 카운트)"
                              title={canEdit && !editMode ? '고칠 권한이 없습니다' : undefined}
                            />
                            {/* 이 마감 줄이 몇 대인지 — 쉼표를 세지 않아도 보이게 (2026-10-26 대표님 「보기 좋게」) */}
                            <span className="revenue-row-qty">{revenueQty([c])}대</span>
                            {/* 이 줄 삭제는 「잠금」 풀렸을 때만 — 실수로 누르는 일이 많았다 (2026-09-04 대표님) */}
                            {canEdit && editMode && (
                              <button
                                type="button"
                                className="icon-btn icon-btn--sm icon-btn--danger"
                                onClick={() => removeClosingRow(f.id, idx)}
                                aria-label="이 마감 줄 삭제"
                                title="이 마감 줄 삭제"
                              >
                                <Icon name="trash" />
                              </button>
                            )}
                          </div>
                        ))}
                        {canEdit && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline revenue-add-row"
                            onClick={() => addClosingRow(f.id)}
                          >
                            <Icon name="plus" className="btn-ic" />
                            마감 추가
                          </button>
                        )}
                      </div>
                    )}

                    <div className="revenue-card-foot">
                      {!isOnceProject && (
                        <div className="foot-field">
                          <span className="label">총 댓수</span>
                          <strong>{totalQty}대</strong>
                        </div>
                      )}
                      <div className="foot-field">
                        <span className="label">매출</span>
                        <strong style={{ color: 'var(--success)' }}>{totalAmount.toLocaleString()}원</strong>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 지출 섹션 */}
      <div className="finance-section">
        <div className="finance-section-header" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <h3
            className="finance-title finance-expense"
            style={{ fontSize: 'clamp(13px, 3.5vw, 16px)', margin: 0, lineHeight: '36px' }}
          >
            지출
          </h3>
          {canEdit && (
            <div className="finance-actions">
              <button
                className="btn btn-sm btn-outline"
                style={{ height: 36 }}
                onClick={() => handleAddFinance('expense')}
              >
                <Icon name="plus" className="btn-ic" />
                추가
              </button>
              <button
                className="btn btn-sm btn-outline"
                style={{ height: 36 }}
                onClick={() => handleAddFinance('expense', '식대')}
              >
                <Icon name="plus" className="btn-ic" />
                식대
              </button>
              <button className="btn btn-sm btn-outline" onClick={() => handleAddFinance('expense', '교통비')}>
                <Icon name="plus" className="btn-ic" />
                교통비
              </button>
              <button className="btn btn-sm btn-outline" onClick={() => handleAddFinance('expense', '자재비')}>
                <Icon name="plus" className="btn-ic" />
                자재비
              </button>
              <button className="btn btn-sm btn-outline" onClick={() => handleAddFinance('expense', '운송비')}>
                <Icon name="plus" className="btn-ic" />
                운송비
              </button>
            </div>
          )}
        </div>
        {editMode && pickExpense.size > 0 && (
          <div className="sel-bar">
            <span className="sel-count">
              <strong>{pickExpense.size}</strong>건 선택
            </span>
            <button type="button" className="btn btn-sm btn-danger" onClick={deletePickedExpense}>
              <Icon name="trash" className="btn-ic" />
              선택 삭제
            </button>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => setPickExpense(new Set())}>
              선택 해제
            </button>
          </div>
        )}
        {expenseItems.length === 0 &&
        mirroredFinances.length === 0 &&
        mirroredLaborSum === 0 &&
        purchaseCost.total === 0 ? (
          <p className="text-muted text-sm" style={{ padding: '8px 0' }}>
            지출 항목 없음
          </p>
        ) : (
          <div className="finance-list">
            {/* 비잔업 지출 — 2단으로 접는다.
                바깥은 항목명(자재비·식대…), 안쪽은 비고가 같은 것끼리.
                비고가 제각각인 줄은 안쪽에서 낱개로 그대로 놓인다. */}
            {(() => {
              const rows = expenseItems.filter((f) => !isOvertimeFinance(f));
              const chipMap = { 식대: 'meal', 교통비: 'transport', 자재비: 'material', 운송비: 'shipping' };
              // 묶음은 「저장된 값」으로 가른다. 편집 중인 버퍼로 가르면 한 글자 칠 때마다
              // 그 줄이 다른 묶음으로 튀어 나가고, 새 묶음은 접힌 채라 입력칸이 사라진다 —
              // 포커스가 끊겨 두 글자째부터 안 들어갔다 (2026-08-28 대표님 「1 텍스밖에 입력이 안됨」).
              const byDesc = new Map();
              for (const f of rows) {
                const desc = (f.description || '').trim() || '지출';
                if (!byDesc.has(desc)) byDesc.set(desc, []);
                byDesc.get(desc).push(f);
              }
              const amountOf = (f) => Number((financeBuf[f.id] || f).amount) || 0;

              return [...byDesc.entries()].map(([desc, list]) => {
                const outerOpen = openExpenseGroups.has(desc);
                const outerSum = list.reduce((s2, f) => s2 + amountOf(f), 0);
                const chipKey = chipMap[desc];

                // 안쪽 — 비고가 같은 것끼리 묶고, 한 건뿐이면 낱개로 둔다
                const byNote = new Map();
                for (const f of list) {
                  const note = (f.note || '').trim(); // 바깥과 같은 이유로 저장된 값
                  const k = note || `__single__${f.id}`;
                  if (!byNote.has(k)) byNote.set(k, []);
                  byNote.get(k).push(f);
                }

                return (
                  <div className={`expense-group ${outerOpen ? 'is-open' : ''}`} key={desc}>
                    <button
                      type="button"
                      className="expense-group-head"
                      onClick={() => toggleExpenseGroup(desc)}
                      aria-expanded={outerOpen}
                    >
                      <span className="expense-group-chev">
                        <Icon name={outerOpen ? 'chevronUp' : 'chevronDown'} />
                      </span>
                      <span className={`expense-tag ${chipKey ? `expense-chip-${chipKey}` : 'expense-chip-default'}`}>
                        {desc}
                      </span>
                      <span className="expense-group-count">{list.length}건</span>
                      <span className="expense-group-sum">{outerSum.toLocaleString()}원</span>
                    </button>
                    {outerOpen && (
                      <div className="expense-group-body">
                        {[...byNote.entries()].map(([noteKey, arr]) => {
                          if (arr.length === 1) return renderExpenseCard(arr[0]);
                          const innerKey = `${desc}|${noteKey}`;
                          const innerOpen = openExpenseGroups.has(innerKey);
                          const innerSum = arr.reduce((s2, f) => s2 + amountOf(f), 0);
                          return (
                            <div className="expense-group expense-group-inner" key={innerKey}>
                              <button
                                type="button"
                                className="expense-group-head"
                                onClick={() => toggleExpenseGroup(innerKey)}
                                aria-expanded={innerOpen}
                              >
                                <span className="expense-group-chev">
                                  <Icon name={innerOpen ? 'chevronUp' : 'chevronDown'} />
                                </span>
                                <strong className="expense-group-name">{noteKey}</strong>
                                <span className="expense-group-count">{arr.length}건</span>
                                <span className="expense-group-sum">{innerSum.toLocaleString()}원</span>
                              </button>
                              {innerOpen && (
                                <div className="expense-group-body">{arr.map((f) => renderExpenseCard(f))}</div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              });
            })()}
            {/* 잔업 항목은 한 줄로 합산 + 상세 모달 */}
            {canViewSalary &&
              (() => {
                const ownOvertimeItems = expenseItems.filter((f) => isOvertimeFinance(f));
                if (ownOvertimeItems.length === 0) return null;
                const sum = ownOvertimeItems.reduce(
                  (s, f) => s + (Number(financeBuf[f.id]?.amount ?? f.amount) || 0),
                  0,
                );
                return (
                  <div
                    className="expense-card expense-card-overtime expense-card-readonly"
                    key="local-overtime-summary"
                  >
                    <span className="expense-tag expense-chip-overtime">잔업</span>
                    <span className="expense-input-desc expense-readonly-text">
                      잔업 합계 ({ownOvertimeItems.length}건)
                    </span>
                    <MoneyInput className="expense-input-amount" value={sum} onChange={() => {}} disabled />
                    <span className="expense-won">원</span>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      onClick={() => setShowOvertimeDetail(true)}
                    >
                      상세 보기
                    </button>
                  </div>
                );
              })()}
            {/* 발주 자재비 — 이 프로젝트로 잡힌 발주 중 그 달 입고분 (읽기 전용) */}
            {purchaseCost.total > 0 && (
              <div className="expense-card expense-card-readonly" key="purchase-cost">
                <span className="expense-tag expense-chip-material">자재비</span>
                <span className="expense-input-desc expense-readonly-text">
                  발주 입고 {purchaseCost.count}건 · {purchaseCost.rows.map((r) => r.title).join(', ')}
                </span>
                <MoneyInput className="expense-input-amount" value={purchaseCost.total} onChange={() => {}} disabled />
                <span className="expense-won">원</span>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => navigate('/admin/purchase')}
                  title="구매·발주 현황으로 이동"
                >
                  발주 보기
                </button>
              </div>
            )}

            {/* 합산 대상 프로젝트의 비잔업 지출 (카테고리별 합산, 읽기 전용) */}
            {(() => {
              const nonOvertimeItems = mirroredFinances.filter((f) => !isOvertimeDesc(f.description));
              if (nonOvertimeItems.length === 0) return null;
              const chipMap = { 식대: 'meal', 교통비: 'transport', 자재비: 'material', 운송비: 'shipping' };
              // description 단위로 그룹핑
              const groups = new Map();
              for (const f of nonOvertimeItems) {
                const desc = (f.description || '').trim() || '지출';
                if (!groups.has(desc)) groups.set(desc, { items: [], sum: 0, sources: new Set() });
                const g = groups.get(desc);
                g.items.push(f);
                g.sum += Number(f.amount) || 0;
                if (f._sourceName) g.sources.add(f._sourceName);
              }
              return [...groups.entries()].map(([desc, g]) => {
                const chipKey = chipMap[desc];
                const sourceNames = [...g.sources].join(', ');
                return (
                  <div
                    className={`expense-card expense-card-readonly expense-card-mirror ${chipKey ? `expense-card-${chipKey}` : ''}`}
                    key={`mirror-group-${desc}`}
                  >
                    <span className={`expense-tag ${chipKey ? `expense-chip-${chipKey}` : 'expense-chip-default'}`}>
                      {desc}
                    </span>
                    <span className="expense-input-desc expense-readonly-text">
                      합산 프로젝트 {desc} 합계 ({g.items.length}건)
                    </span>
                    <MoneyInput className="expense-input-amount" value={g.sum} onChange={() => {}} disabled />
                    <span className="expense-won">원</span>
                    <span className="expense-readonly-badge" title={`${sourceNames} 프로젝트의 ${desc}`}>
                      <Icon name="chevronRight" size={13} /> {sourceNames}
                    </span>
                  </div>
                );
              });
            })()}
            {/* 합산 대상 프로젝트의 잔업 내역 합산 (읽기 전용, 급여 열람 권한자만) */}
            {canViewSalary &&
              (() => {
                const overtimeItems = mirroredFinances.filter((f) => isOvertimeDesc(f.description));
                if (overtimeItems.length === 0) return null;
                const sum = overtimeItems.reduce((s, f) => s + (Number(f.amount) || 0), 0);
                const sourceNames = [...new Set(overtimeItems.map((f) => f._sourceName))].join(', ');
                return (
                  <div
                    className="expense-card expense-card-readonly expense-card-mirror expense-card-overtime"
                    key="mirror-overtime-total"
                  >
                    <span className="expense-tag expense-chip-overtime">잔업</span>
                    <span className="expense-input-desc expense-readonly-text">
                      합산 프로젝트 잔업 합계 ({overtimeItems.length}건)
                    </span>
                    <MoneyInput className="expense-input-amount" value={sum} onChange={() => {}} disabled />
                    <span className="expense-won">원</span>
                    <span className="expense-readonly-badge" title={`${sourceNames} 프로젝트의 잔업`}>
                      <Icon name="chevronRight" size={13} /> {sourceNames}
                    </span>
                  </div>
                );
              })()}
            {/* 합산 대상 프로젝트의 인건비 (읽기 전용, 급여 열람 권한자만) */}
            {canViewSalary &&
              mirroredLaborSum > 0 &&
              (() => {
                const laborSourceNames =
                  [...new Set((mirroredFinances || []).map((f) => f._sourceName).filter(Boolean))].join(', ') ||
                  '합산 합계';
                return (
                  <div className="expense-card expense-card-readonly expense-card-mirror" key="mirror-labor-total">
                    <span className="expense-tag expense-chip-default">인건비</span>
                    <span className="expense-input-desc expense-readonly-text">합산 프로젝트 인건비 합계</span>
                    <MoneyInput
                      className="expense-input-amount"
                      value={mirroredLaborSum}
                      onChange={() => {}}
                      disabled
                    />
                    <span className="expense-won">원</span>
                    <span className="expense-readonly-badge" title={`${laborSourceNames} 프로젝트의 인건비`}>
                      <Icon name="chevronRight" size={13} /> {laborSourceNames}
                    </span>
                  </div>
                );
              })()}
          </div>
        )}
      </div>

      {/* 공수표 섹션 */}
      <div className="finance-section-header" style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
        <h3 className="finance-title" style={{ fontSize: 'clamp(13px, 3.5vw, 16px)', margin: 0, lineHeight: '36px' }}>
          공수표
        </h3>
        {canEdit && (
          <div className="finance-actions">
            <button className="btn btn-sm btn-outline closing-add-btn" onClick={() => setShowEmployeeSelect(true)}>
              <Icon name="plus" className="btn-ic" />
              직원
            </button>
            <button
              className="btn btn-sm btn-outline closing-add-btn"
              onClick={() => openFreelancerPicker('freelancer')}
            >
              <Icon name="plus" className="btn-ic" />
              프리랜서
            </button>
            <button className="btn btn-sm btn-outline closing-add-btn" onClick={() => openFreelancerPicker('daily')}>
              <Icon name="plus" className="btn-ic" />
              일용직
            </button>
            <button className="btn btn-sm btn-outline closing-add-btn" onClick={() => openVendorPicker('vendor')}>
              <Icon name="plus" className="btn-ic" />
              업체(공수)
            </button>
            <button className="btn btn-sm btn-outline closing-add-btn" onClick={() => openVendorPicker('vendor_case')}>
              <Icon name="plus" className="btn-ic" />
              업체(프로젝트)
            </button>
          </div>
        )}
      </div>
      {/* 외주관리 연동 datalist */}
      <datalist id="closing-freelancer-list">
        {freelancers.map((f) => (
          <option key={f.id} value={f.name}>
            {f.vendor ? `${f.vendor}` : ''}
            {canViewSalary && f.dailyRate ? `${f.vendor ? ' · ' : ''}${Number(f.dailyRate).toLocaleString()}원` : ''}
          </option>
        ))}
      </datalist>
      <datalist id="closing-vendor-list">
        {vendors.map((v) => (
          <option key={v.id} value={v.name}>
            {v.representative || ''}
          </option>
        ))}
      </datalist>
      <datalist id="closing-vendor-project-list">
        {vendors.flatMap((v) =>
          (v.projects || []).map((p) => (
            <option key={`${v.id}-${p.name}`} value={p.name}>
              {v.name}
              {canViewSalary && p.unitPrice > 0 ? ` · 건당 ${Number(p.unitPrice).toLocaleString()}원` : ''}
            </option>
          )),
        )}
      </datalist>

      {(() => {
        const rank = (t) => {
          if (t === 'employee') return 0;
          if (t === 'daily') return 1;
          if (t === 'vendor') return 2;
          if (t === 'vendor_case') return 3;
          return 4;
        };
        const sorted = [...items].sort((a, b) => {
          const aR = rank(a.itemType);
          const bR = rank(b.itemType);
          return aR !== bR ? aR - bR : (a.order || 0) - (b.order || 0);
        });
        const filtered = sorted.filter((it) => {
          if (closingTab === 'all') return true;
          const t = it.itemType || 'freelancer';
          return t === closingTab;
        });

        if (items.length === 0)
          return (
            <div className="card">
              <div className="card-body empty-state">항목 없음{canEdit && '. 우측 상단 "항목 추가"로 등록'}</div>
            </div>
          );
        if (filtered.length === 0)
          return (
            <div className="card">
              <div className="card-body empty-state">이 유형 항목 없음</div>
            </div>
          );

        // 매트릭스용 분리 — 업체(프로젝트)는 건당이라 표에서 제외(아래 카드로)
        const dayItems = filtered.filter((it) => (it.itemType || 'freelancer') !== 'vendor_case');
        const caseItems = filtered.filter((it) => (it.itemType || 'freelancer') === 'vendor_case');
        const cardsToRender = viewMode === 'matrix' ? caseItems : filtered;
        const mxDays = Array.from({ length: daysInMonth(y, m) }, (_, i) => i + 1);
        const nowD = new Date();
        const mxThisMonth = nowD.getFullYear() === y && nowD.getMonth() + 1 === m;
        const mxToday = nowD.getDate();
        const DOW = ['일', '월', '화', '수', '목', '금', '토'];
        const TYPE_SHORT = { employee: '직원', freelancer: '프리', daily: '일용', vendor: '업체' };
        const renderMxCell = (it, buf, cardType, d) => {
          const isDaily = cardType === 'daily';
          const isEmployee = cardType === 'employee';
          const v = buf.dailyQuantities?.[d];
          const hasValue = v !== undefined && v !== null && v !== '';
          const dow = new Date(y, m - 1, d).getDay();
          const isSunday = dow === 0;
          const isSaturday = dow === 6;
          const dayIso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
          const isHoliday = holidaySet.has(dayIso);
          const isEmpRest = isEmployee && (isSaturday || isSunday || isHoliday);
          const showAttendance = isEmpRest && !!siteOvertimeDays[buf.detail]?.has(d);
          const leaveType = isEmployee ? leaveDays[buf.detail]?.[d] : undefined;
          const isOnLeave = !!leaveType;
          const isFullLeave = isOnLeave && leaveWorkFraction(leaveType) === 0;
          const isCSMode = !!site?.isCS;
          const csSiteName = isCSMode ? buf.dailySites?.[d] || '' : '';
          const isToday = mxThisMonth && d === mxToday;
          const maxV = isDaily
            ? '24'
            : leaveType === 'half_am' || leaveType === 'half_pm'
              ? '0.5'
              : QUARTER_LEAVE_TYPES.includes(leaveType)
                ? '0.75'
                : '1';
          let inner = null;
          if (isEmpRest) {
            inner = showAttendance ? <span className="mx-att">출</span> : null;
          } else if (isFullLeave) {
            inner = <span className="mx-lv">{leaveBadgeLabel(leaveType)}</span>;
          } else if (isCSMode) {
            inner = (
              <button
                type="button"
                className="mx-cs"
                onClick={() => canEdit && editMode && openCsCellModal(it.id, d)}
                disabled={!canEdit || !editMode}
                title={
                  canEdit && !editMode
                    ? '고칠 권한이 없습니다'
                    : csSiteName
                      ? `${csSiteName} · ${v ?? ''}공수`
                      : '탭하여 공수·현장 입력'
                }
              >
                {hasValue ? v : '+'}
              </button>
            );
          } else {
            inner = (
              <input
                type="number"
                step={isDaily ? '0.5' : '0.25'}
                min="0"
                max={maxV}
                value={v ?? ''}
                onChange={(e) => updateDay(it.id, d, e.target.value)}
                onBlur={() => flushRow(it.id)}
                disabled={!canEdit || !editMode}
                title={
                  canEdit && !editMode ? '고칠 권한이 없습니다' : isOnLeave ? leaveBadgeLabel(leaveType) : undefined
                }
              />
            );
          }
          const isHalf = isOnLeave && !isFullLeave;
          return (
            <td
              key={d}
              title={isHalf ? leaveBadgeLabel(leaveType) : undefined}
              className={`mx-dc ${hasValue ? 'has' : ''} ${isSaturday ? 'sat' : ''} ${isSunday ? 'sun' : ''} ${isHoliday ? 'hol' : ''} ${isEmpRest && !showAttendance ? 'rest' : ''} ${isOnLeave ? `on-leave leave-${leaveType}` : ''} ${isHalf ? 'half' : ''} ${isToday ? 'today' : ''}`}
            >
              {inner}
            </td>
          );
        };
        const renderMxRow = (it) => {
          const buf = editBuf[it.id] || it;
          const cardType = it.itemType || buf.itemType || 'freelancer';
          const isEmployee = cardType === 'employee';
          const isVendor = cardType === 'vendor';
          // 업체(공수)도 이름 칸엔 개인 이름(detail) — 업체명은 우측 토글로
          const nameField = 'detail';
          // 모달에서 선택해 저장된 이름은 수정 불가 — 카드 뷰와 동일 잠금 (업체명은 읽기전용 텍스트)
          const detailLocked = isEmployee || (isVendor && !!(buf.detail || '').trim());
          return (
            <tr key={it.id} className={`mx-row mx-row-${cardType}${pickClosing.has(it.id) ? ' is-checked' : ''}`}>
              <td className="mx-name">
                <div className="mx-name-inner">
                  {canEdit && editMode && (
                    <input
                      type="checkbox"
                      className="sel-check"
                      checked={pickClosing.has(it.id)}
                      onChange={() => toggleClosingPick(it.id)}
                      aria-label="삭제할 항목 고르기"
                    />
                  )}
                  <span className={`mx-type mx-type-${cardType}`}>{TYPE_SHORT[cardType] || ''}</span>
                  <input
                    className="mx-name-input"
                    value={buf[nameField] || ''}
                    placeholder="이름"
                    onChange={(e) => updateField(it.id, nameField, e.target.value)}
                    onBlur={() => flushRow(it.id)}
                    disabled={!canEdit || !editMode}
                    readOnly={detailLocked}
                    title={canEdit && !editMode ? '고칠 권한이 없습니다' : buf[nameField] || ''}
                  />
                  {isVendor && (buf.vendor || '').trim() && (
                    <span className="mx-vendor-label" title={buf.vendor}>
                      {buf.vendor}
                    </span>
                  )}
                  {canEdit && isEmployee && site?.projectType === 'recurring' && (
                    <button
                      type="button"
                      className={`mx-auto ${buf.autofillDisabled ? 'off' : ''}`}
                      onClick={() => toggleEmployeeAutofill(it.id)}
                      disabled={!editMode}
                      title={
                        !editMode
                          ? '고칠 권한이 없습니다'
                          : buf.autofillDisabled
                            ? '자동채움 꺼짐. 켜기'
                            : '자동채움 켜짐. 끄기'
                      }
                    >
                      {buf.autofillDisabled ? 'OFF' : 'ON'}
                    </button>
                  )}
                  {/* 행별 삭제는 뺐다 — 「잠금」 풀고 체크 → 선택 삭제 (2026-09-04 대표님 「잠금」 통일) */}
                </div>
              </td>
              <td className="mx-qty">{Number(buf.quantity || 0)}</td>
              {canViewSalary && (
                <td className="mx-price">
                  <MoneyInput
                    value={buf.unitPrice || 0}
                    onChange={(e) => updateField(it.id, 'unitPrice', e.target.value)}
                    onBlur={() => flushRow(it.id)}
                    disabled={!canEdit || !editMode || cardType === 'employee'}
                  />
                </td>
              )}
              {canViewSalary && <td className="mx-amt">{Number(buf.amount || 0).toLocaleString()}</td>}
              {mxDays.map((d) => renderMxCell(it, buf, cardType, d))}
            </tr>
          );
        };
        return (
          <>
            {editMode && pickClosing.size > 0 && (
              <div className="sel-bar">
                <span className="sel-count">
                  <strong>{pickClosing.size}</strong>건 선택
                </span>
                <button type="button" className="btn btn-sm btn-danger" onClick={deletePickedClosing}>
                  <Icon name="trash" className="btn-ic" />
                  선택 삭제
                </button>
                <button type="button" className="btn btn-sm btn-outline" onClick={() => setPickClosing(new Set())}>
                  선택 해제
                </button>
              </div>
            )}
            <div className="closing-cards-toolbar">
              {/* 표/카드 전환 — 공용 ViewSwitch (2026-09-05 대표님 UI 기준안) */}
              <ViewSwitch
                className="closing-view-switch"
                options={[
                  { value: 'matrix', label: '표' },
                  { value: 'card', label: '카드' },
                ]}
                value={viewMode}
                onChange={setViewMode}
                ariaLabel="공수표 보기"
              />
              {viewMode === 'card' && (
                <button
                  type="button"
                  className="closing-expand-all"
                  onClick={() => {
                    if (allExpanded) {
                      // 전체 접기 — 작성중(이름 없는) 행은 펼침 유지
                      const keep = new Set();
                      items.forEach((it) => {
                        if (!(it.detail || '').trim() && !(it.vendor || '').trim()) keep.add(it.id);
                      });
                      setExpandedRows(keep);
                      setAllExpanded(false);
                    } else {
                      setAllExpanded(true);
                    }
                  }}
                >
                  <Icon name="chevronDown" size={14} className={allExpanded ? 'is-open' : ''} />
                  {allExpanded ? '전체 접기' : '전체 펼치기'}
                </button>
              )}
            </div>

            {viewMode === 'matrix' && dayItems.length > 0 && (
              <div className="closing-matrix-wrap">
                <table className="closing-matrix">
                  <thead>
                    <tr>
                      <th scope="col" className="mx-name">
                        이름
                      </th>
                      <th scope="col" className="mx-qty">
                        공수
                      </th>
                      {canViewSalary && (
                        <th scope="col" className="mx-price">
                          단가
                        </th>
                      )}
                      {canViewSalary && (
                        <th scope="col" className="mx-amt">
                          금액
                        </th>
                      )}
                      {mxDays.map((d) => {
                        const dow = new Date(y, m - 1, d).getDay();
                        const dayIso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                        const isToday = mxThisMonth && d === mxToday;
                        return (
                          <th
                            scope="col"
                            key={d}
                            className={`mx-dh ${dow === 6 ? 'sat' : ''} ${dow === 0 ? 'sun' : ''} ${holidaySet.has(dayIso) ? 'hol' : ''} ${isToday ? 'today' : ''}`}
                            title={holidayNameMap[dayIso] || undefined}
                          >
                            <span className="mx-dn">{d}</span>
                            <span className="mx-dw">{DOW[dow]}</span>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>{dayItems.map((it) => renderMxRow(it))}</tbody>
                  {dayItems.length > 0 && (
                    <tfoot>
                      <tr className="mx-foot">
                        <td className="mx-name">합계</td>
                        <td className="mx-qty">
                          {dayItems.reduce((s2, it) => s2 + (Number(it.quantity) || 0), 0).toLocaleString()}
                        </td>
                        {canViewSalary && <td className="mx-price" />}
                        {canViewSalary && (
                          <td className="mx-amt">
                            {dayItems.reduce((s2, it) => s2 + (Number(it.amount) || 0), 0).toLocaleString()}
                          </td>
                        )}
                        <td className="mx-foot-rest" colSpan={mxDays.length} />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}

            <div className="closing-cards">
              {cardsToRender.map((it) => {
                const buf = editBuf[it.id] || it;
                const cardType = it.itemType || buf.itemType || 'freelancer';
                const isDaily = cardType === 'daily';
                const isVendorCase = cardType === 'vendor_case';
                const isVendor = cardType === 'vendor'; // 업체(공수) — 이름 앞, 업체명 우측 토글
                const unitLabel = isDaily ? '시간' : isVendorCase ? '대' : '일';
                const priceLabel = isDaily ? '시급' : isVendorCase ? '1대당' : '단가';
                // 모달 전용 생성 유형은 과거 데이터도 파생 잠금.
                // - employee: 항상 모달 → 업체/이름 둘 다 잠금
                // - vendor / vendor_case: 업체는 항상 모달 → 업체 잠금. 이름은 값 있을 때만(모달 선택) 잠금.
                // - freelancer / daily: 직접 입력 경로 있음 → 플래그만 사용
                const isEmployee = cardType === 'employee';
                const isVendorType = cardType === 'vendor' || cardType === 'vendor_case';
                const vendorLocked = !!buf.vendorLocked || isEmployee || (isVendorType && !!(buf.vendor || '').trim());
                const detailLocked = !!buf.detailLocked || isEmployee || (isVendorType && !!(buf.detail || '').trim());

                // ── 접힘 요약(미니 스트립 + 예외칩) 계산 ──
                // 직원=차감식(풀출근 자동, 예외 강조) / 프리랜서·일용직·업체=적산식(일한 날만) / 업체PJ=건당
                const hasName = !!(buf.detail || '').trim() || !!(buf.vendor || '').trim();
                // 업체(프로젝트) 카드는 납기/호기 상세를 항상 펼침 고정 — 접기 없음 (대표님 지시)
                const rowExpanded = allExpanded || expandedRows.has(it.id) || isVendorCase;
                const nameKey = buf.detail;
                const dq = buf.dailyQuantities || {};
                const stripDays = daysInMonth(y, m);
                let workCnt = 0;
                let leaveFullCnt = 0;
                let leaveHalfCnt = 0;
                let overCnt = 0;
                const stripSegs = [];
                if (!isVendorCase) {
                  for (let d = 1; d <= stripDays; d++) {
                    const dow = new Date(y, m - 1, d).getDay();
                    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                    const isHol = holidaySet.has(iso);
                    const isWknd = dow === 0 || dow === 6;
                    const rawV = dq[d];
                    const hasV = rawV !== undefined && rawV !== null && rawV !== '' && Number(rawV) > 0;
                    const lvType = isEmployee ? leaveDays[nameKey]?.[d] : undefined;
                    const hasOver = isEmployee && (isWknd || isHol) && !!siteOvertimeDays[nameKey]?.has(d);
                    let seg;
                    if (lvType && leaveWorkFraction(lvType) <= 0) {
                      seg = 'leave';
                      leaveFullCnt += 1;
                    } else if (lvType) {
                      seg = 'half';
                      leaveHalfCnt += 1;
                      if (hasV) workCnt += 1;
                    } else if (hasOver) {
                      seg = 'over';
                      overCnt += 1;
                    } else if (hasV) {
                      seg = 'work';
                      workCnt += 1;
                    } else if (isWknd || isHol) {
                      seg = 'rest';
                    } else {
                      seg = rawV === 0 || rawV === '0' ? 'zero' : 'empty';
                    }
                    stripSegs.push(seg);
                  }
                }
                return (
                  <div
                    className={`closing-card closing-card-${cardType}${pickClosing.has(it.id) ? ' is-checked' : ''}`}
                    key={it.id}
                  >
                    <div className="closing-card-head">
                      {canEdit && editMode && (
                        <input
                          type="checkbox"
                          className="sel-check"
                          checked={pickClosing.has(it.id)}
                          onChange={() => toggleClosingPick(it.id)}
                          aria-label="삭제할 항목 고르기"
                        />
                      )}
                      <span className="closing-no">#{buf.no || '-'}</span>
                      {/* 업체(공수)는 업체명을 앞이 아니라 우측 토글로 — 이름을 다른 항목과 같은 첫 칸에 */}
                      {!isVendor && (
                        <input
                          className="closing-vendor"
                          value={buf.vendor || ''}
                          placeholder="업체명"
                          list={!vendorLocked && cardType !== 'employee' ? 'closing-vendor-list' : undefined}
                          onChange={(e) => updateField(it.id, 'vendor', e.target.value)}
                          onBlur={() => flushRow(it.id)}
                          disabled={!canEdit || !editMode}
                          readOnly={vendorLocked}
                          title={
                            canEdit && !editMode
                              ? '고칠 권한이 없습니다'
                              : vendorLocked
                                ? `${buf.vendor || ''}${buf.vendor ? ' · ' : ''}모달에서 선택된 값은 수정 불가 (삭제 후 재추가)`
                                : buf.vendor || undefined
                          }
                        />
                      )}
                      <input
                        className="closing-name"
                        value={buf.detail || ''}
                        placeholder={cardType === 'vendor_case' ? '프로젝트명' : '이름'}
                        list={
                          detailLocked
                            ? undefined
                            : cardType === 'vendor_case'
                              ? 'closing-vendor-project-list'
                              : cardType !== 'employee'
                                ? 'closing-freelancer-list'
                                : undefined
                        }
                        onChange={(e) => updateField(it.id, 'detail', e.target.value)}
                        onBlur={() => flushRow(it.id)}
                        disabled={!canEdit || !editMode}
                        readOnly={detailLocked}
                        title={
                          canEdit && !editMode
                            ? '고칠 권한이 없습니다'
                            : detailLocked
                              ? `${buf.detail || ''}${buf.detail ? ' · ' : ''}모달에서 선택된 값은 수정 불가 (삭제 후 재추가)`
                              : buf.detail || undefined
                        }
                      />
                      {/* 업체(공수): 업체명은 모달 선택값 — 읽기전용 텍스트로 표시 */}
                      {isVendor && (buf.vendor || '').trim() && (
                        <span className="closing-vendor-label" title={buf.vendor}>
                          {buf.vendor}
                        </span>
                      )}
                      {canEdit && isEmployee && site?.projectType === 'recurring' && (
                        <button
                          type="button"
                          className={`closing-autofill-btn ${buf.autofillDisabled ? 'is-disabled' : ''}`}
                          onClick={() => toggleEmployeeAutofill(it.id)}
                          disabled={!editMode}
                          title={
                            !editMode
                              ? '고칠 권한이 없습니다'
                              : buf.autofillDisabled
                                ? '자동 채움 꺼짐. 클릭해서 켜기'
                                : '자동 채움 켜짐. 클릭해서 끄기'
                          }
                        >
                          {buf.autofillDisabled ? '자동 OFF' : '자동 ON'}
                        </button>
                      )}
                      {hasName && !isVendorCase && (
                        <button
                          type="button"
                          className={`closing-collapse-toggle ${rowExpanded ? 'is-open' : ''}`}
                          onClick={() => toggleRow(it.id)}
                          aria-label={rowExpanded ? '접기' : '펼치기'}
                          title={rowExpanded ? '접기' : '펼쳐서 편집'}
                        >
                          <Icon name="chevronDown" size={16} />
                        </button>
                      )}
                      {/* 행별 삭제는 뺐다 — 「잠금」 풀고 체크 → 선택 삭제 (2026-09-04 대표님 「잠금」 통일) */}
                    </div>

                    {!rowExpanded && (
                      <button
                        type="button"
                        className="closing-collapsed"
                        onClick={() => toggleRow(it.id)}
                        title="펼쳐서 편집"
                      >
                        {!isVendorCase && (
                          <div className="closing-strip" aria-hidden="true">
                            {stripSegs.map((seg, i) => (
                              <span key={i} className={`cstrip-seg cstrip-${seg}`} />
                            ))}
                          </div>
                        )}
                        <div className="closing-collapsed-chips">
                          {isVendorCase ? (
                            <span className="cc-chip cc-work">
                              {Array.isArray(buf.closings) ? buf.closings.length : 0}건 · {Number(buf.quantity || 0)}대
                            </span>
                          ) : (
                            <>
                              <span className="cc-chip cc-work">
                                근무 {workCnt}
                                {unitLabel}
                              </span>
                              {leaveFullCnt > 0 && <span className="cc-chip cc-leave">연차 {leaveFullCnt}</span>}
                              {leaveHalfCnt > 0 && <span className="cc-chip cc-leave">반차 {leaveHalfCnt}</span>}
                              {overCnt > 0 && <span className="cc-chip cc-over">잔업 {overCnt}</span>}
                            </>
                          )}
                        </div>
                      </button>
                    )}

                    {rowExpanded &&
                      (isVendorCase
                        ? (() => {
                            const closings = Array.isArray(buf.closings) ? buf.closings : [];
                            return (
                              <div className="vendor-case-rows">
                                <div className="vendor-case-row vendor-case-row-head">
                                  <span>납기일</span>
                                  <span>호기</span>
                                  <span className="vendor-case-count-head">댓수</span>
                                  <span></span>
                                </div>
                                {closings.length === 0 && (
                                  <div className="vendor-case-row-empty">납기일 행을 추가해주세요.</div>
                                )}
                                {closings.map((c, idx) => (
                                  <div className="vendor-case-row" key={c.id || idx}>
                                    <input
                                      type="date"
                                      value={c.date || ''}
                                      onChange={(e) => updateRowClosing(it.id, idx, 'date', e.target.value)}
                                      onBlur={() => flushRow(it.id)}
                                      disabled={!canEdit || !editMode}
                                      title={canEdit && !editMode ? '고칠 권한이 없습니다' : undefined}
                                    />
                                    <input
                                      type="text"
                                      value={c.units || ''}
                                      onChange={(e) => updateRowClosing(it.id, idx, 'units', e.target.value)}
                                      onBlur={() => flushRow(it.id)}
                                      disabled={!canEdit || !editMode}
                                      placeholder="예: 1호기, 2호기 (콤마 구분 → 자동 카운트)"
                                      title={canEdit && !editMode ? '고칠 권한이 없습니다' : undefined}
                                    />
                                    <span className="vendor-case-count">{Number(c.count) || 0}대</span>
                                    {/* 이 줄 삭제는 「잠금」 풀렸을 때만 — 실수로 누르는 일이 많았다 (2026-09-04 대표님) */}
                                    {canEdit && editMode && (
                                      <button
                                        type="button"
                                        className="icon-btn icon-btn--sm icon-btn--danger"
                                        onClick={() => removeRowClosing(it.id, idx)}
                                        aria-label="이 호기 줄 삭제"
                                        title="이 호기 줄 삭제"
                                      >
                                        <Icon name="trash" />
                                      </button>
                                    )}
                                  </div>
                                ))}
                                {canEdit && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline vendor-case-add-row"
                                    onClick={() => addRowClosing(it.id)}
                                  >
                                    + 납기 추가
                                  </button>
                                )}
                              </div>
                            );
                          })()
                        : (() => {
                            // 캘린더 형식 생성
                            const firstDow = new Date(y, m - 1, 1).getDay(); // 0=일
                            const totalDays = daysInMonth(y, m);
                            const weeks = [];
                            let week = new Array(firstDow).fill(null);
                            for (let d = 1; d <= totalDays; d++) {
                              week.push(d);
                              if (week.length === 7) {
                                weeks.push(week);
                                week = [];
                              }
                            }
                            if (week.length > 0) {
                              while (week.length < 7) week.push(null);
                              weeks.push(week);
                            }
                            return (
                              <div className="day-calendar">
                                <div className="day-calendar-header">
                                  {['일', '월', '화', '수', '목', '금', '토'].map((dn, i) => (
                                    <div
                                      key={dn}
                                      className={`day-calendar-dow ${i === 0 ? 'sunday' : ''} ${i === 6 ? 'saturday' : ''}`}
                                    >
                                      {dn}
                                    </div>
                                  ))}
                                </div>
                                {weeks.map((wk, wi) => (
                                  <div className="day-calendar-row" key={wi}>
                                    {wk.map((d, di) => {
                                      if (d === null) return <div className="day-cal-cell day-cal-empty" key={di} />;
                                      const v = buf.dailyQuantities?.[d];
                                      const hasValue = v !== undefined && v !== null && v !== '';
                                      const isSunday = di === 0;
                                      const isSaturday = di === 6;
                                      const isEmployee = cardType === 'employee';
                                      const dayIso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                                      const isHoliday = holidaySet.has(dayIso);
                                      // 직원 공수표: 토/일/공휴일 = 입력 차단 (잔업 별도 등록 영역)
                                      const isEmpRest = isEmployee && (isSaturday || isSunday || isHoliday);
                                      // 휴무일에 잔업 신청 있으면 자동으로 "출근" 표시
                                      const hasSiteOvertime = isEmployee && siteOvertimeDays[buf.detail]?.has(d);
                                      const showAttendance = isEmpRest && hasSiteOvertime;
                                      const leaveType = isEmployee ? leaveDays[buf.detail]?.[d] : undefined;
                                      const isOnLeave = !!leaveType;
                                      const workFraction = leaveWorkFraction(leaveType);
                                      const isFullLeave = isOnLeave && workFraction === 0;
                                      const leaveCls = isOnLeave ? `leave-${leaveType}` : '';
                                      // CS 프로젝트: 셀 탭 → 모달로 공수+현장명 입력
                                      const isCSMode = !!site?.isCS && !isVendorCase;
                                      const csSiteName = isCSMode ? buf.dailySites?.[d] || '' : '';
                                      return (
                                        <div
                                          className={`day-cal-cell ${hasValue ? 'has-value' : ''} ${isSunday ? 'sunday' : ''} ${isSaturday ? 'saturday' : ''} ${isHoliday ? 'is-holiday' : ''} ${isOnLeave ? 'on-leave' : ''} ${leaveCls} ${isEmpRest ? 'is-emp-rest' : ''} ${isCSMode ? 'is-cs-cell' : ''}`}
                                          key={di}
                                        >
                                          <label>{d}</label>
                                          {isEmpRest ? (
                                            showAttendance ? (
                                              <div
                                                className="emp-rest-attendance"
                                                title="잔업 신청에 따라 자동 출근 표시"
                                              >
                                                출근
                                              </div>
                                            ) : (
                                              <div
                                                className="emp-rest-blocked"
                                                title="휴무일은 잔업 신청 시 자동 출근 표시"
                                              />
                                            )
                                          ) : isFullLeave ? (
                                            <div
                                              className={`leave-badge-input leave-badge-${leaveType}`}
                                              title={`${leaveBadgeLabel(leaveType)} (근무 ${workFraction})`}
                                            >
                                              {leaveBadgeLabel(leaveType)}
                                            </div>
                                          ) : isCSMode ? (
                                            <button
                                              type="button"
                                              className={`cs-cell-btn ${hasValue ? 'has-value' : ''}`}
                                              onClick={() => canEdit && editMode && openCsCellModal(it.id, d)}
                                              disabled={!canEdit || !editMode}
                                              title={
                                                canEdit && !editMode
                                                  ? '고칠 권한이 없습니다'
                                                  : canEdit
                                                    ? '탭하여 공수·현장 입력'
                                                    : csSiteName
                                                      ? `${csSiteName} · ${v}공수`
                                                      : ''
                                              }
                                            >
                                              <span className="cs-cell-qty">{hasValue ? v : '+'}</span>
                                              {csSiteName && <span className="cs-cell-site">{csSiteName}</span>}
                                            </button>
                                          ) : (
                                            <div className="day-cal-input-wrap">
                                              <input
                                                type="number"
                                                style={{
                                                  textAlign: 'center',
                                                  fontVariantNumeric: 'tabular-nums',
                                                  minHeight: 32,
                                                  outline: 'none',
                                                }}
                                                step={isDaily ? '0.5' : isVendorCase ? '1' : '0.25'}
                                                min="0"
                                                max={
                                                  isDaily
                                                    ? '24'
                                                    : isVendorCase
                                                      ? '99'
                                                      : // 직원 휴가일 최대값: 반차 0.5 / 반반차 0.75 / 그 외 1
                                                        leaveType === 'half_am' || leaveType === 'half_pm'
                                                        ? '0.5'
                                                        : QUARTER_LEAVE_TYPES.includes(leaveType)
                                                          ? '0.75'
                                                          : '1'
                                                }
                                                value={v ?? ''}
                                                onChange={(e) => updateDay(it.id, d, e.target.value)}
                                                onBlur={() => flushRow(it.id)}
                                                disabled={!canEdit || !editMode}
                                                title={
                                                  canEdit && !editMode
                                                    ? '고칠 권한이 없습니다'
                                                    : isOnLeave
                                                      ? `${leaveBadgeLabel(leaveType)} (근무 ${workFraction})`
                                                      : isDaily
                                                        ? '시간 입력'
                                                        : isVendorCase
                                                          ? '납품 건수'
                                                          : ''
                                                }
                                              />
                                              {isOnLeave && (
                                                <span className={`leave-badge-tag leave-badge-${leaveType}`}>
                                                  {leaveBadgeLabel(leaveType)}
                                                </span>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                ))}
                              </div>
                            );
                          })())}

                    <div className="closing-card-foot">
                      <div className="foot-field">
                        <span className="label">수량</span>
                        <strong>
                          {Number(buf.quantity || 0)}
                          {unitLabel}
                        </strong>
                      </div>
                      {canViewSalary && (
                        <>
                          <div className="foot-field">
                            <span className="label">{priceLabel}</span>
                            <MoneyInput
                              className="closing-price"
                              value={buf.unitPrice || 0}
                              onChange={(e) => updateField(it.id, 'unitPrice', e.target.value)}
                              onBlur={() => flushRow(it.id)}
                              disabled={!canEdit || !editMode || cardType === 'employee'}
                            />
                          </div>
                          <div className="foot-field closing-amount">
                            <span className="label">금액</span>
                            <strong>{Number(buf.amount || 0).toLocaleString()}원</strong>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        );
      })()}

      {/* CS 셀 입력 모달 — 공수 + 현장명 */}
      {csCellModal &&
        (() => {
          const buf = editBuf[csCellModal.itemId];
          const personName = buf?.detail || '담당자';
          const dayIso = `${y}-${String(m).padStart(2, '0')}-${String(csCellModal.day).padStart(2, '0')}`;
          // 이번 달 이미 방문한 현장 목록 — 자동완성 후보
          const visitedSites = Array.from(new Set(items.flatMap((it) => Object.values(it.dailySites || {}))))
            .filter((s) => s && s.trim())
            .sort();
          return (
            <Modal
              isOpen={!!csCellModal}
              onClose={() => setCsCellModal(null)}
              title={`${m}/${csCellModal.day} 공수 입력 — ${personName}`}
            >
              <div className="cs-cell-modal-body" style={{ maxWidth: '100%', boxSizing: 'border-box' }}>
                <div className="form-group" style={{ maxWidth: '100%' }}>
                  <label>현장명</label>
                  <input
                    aria-label="현장명"
                    type="text"
                    value={csCellModal.siteName}
                    onChange={(e) => setCsCellModal({ ...csCellModal, siteName: e.target.value })}
                    placeholder="예: 삼성 SDS 본사"
                    list="cs-cell-visited-sites"
                    autoFocus
                  />
                  <datalist id="cs-cell-visited-sites">
                    {visitedSites.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                  <p className="field-hint" style={{ marginTop: 4 }}>
                    이번 달 방문한 현장명을 추천합니다.
                  </p>
                </div>
                <div className="form-group">
                  <label>공수 ({dayIso})</label>
                  <div className="cs-cell-modal-qty-row">
                    {[0.25, 0.5, 0.75, 1].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`btn btn-sm ${Number(csCellModal.qty) === preset ? 'btn-primary' : 'btn-outline'}`}
                        onClick={() => setCsCellModal({ ...csCellModal, qty: preset })}
                      >
                        {preset}
                      </button>
                    ))}
                    <input
                      type="number"
                      step="0.25"
                      min="0"
                      max="1"
                      value={csCellModal.qty}
                      onChange={(e) => setCsCellModal({ ...csCellModal, qty: e.target.value })}
                      placeholder="직접 입력"
                    />
                  </div>
                </div>
                {/* 취소 → 확인 순서 (2026-09-05 대표님 UI 기준안) */}
                <div className="modal-actions" style={{ flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ whiteSpace: 'nowrap', minWidth: 60 }}
                    onClick={() => setCsCellModal(null)}
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ whiteSpace: 'nowrap', minWidth: 60 }}
                    onClick={() => setCsCellModal({ ...csCellModal, qty: '', siteName: '' })}
                    title="이 날 입력 비우기"
                  >
                    비우기
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ whiteSpace: 'nowrap', minWidth: 60 }}
                    onClick={saveCsCellModal}
                  >
                    저장
                  </button>
                </div>
              </div>
            </Modal>
          );
        })()}

      {/* 1일 공수 1 초과 경고 모달 */}
      {overflowAlert &&
        (() => {
          const ratio = Math.min(100, Math.round(overflowAlert.otherTotal * 100));
          return (
            <Modal isOpen={!!overflowAlert} onClose={() => setOverflowAlert(null)} title="1일 공수 한도(1) 초과">
              <div className="overflow-alert-body">
                <div className="overflow-alert-headline">
                  <span className="overflow-alert-who">{overflowAlert.name}</span>
                  <span className="overflow-alert-when">
                    {m}/{overflowAlert.day}
                  </span>
                </div>

                <div className="overflow-alert-meter">
                  <div className="overflow-alert-meter-bar">
                    <span style={{ width: `${ratio}%` }} />
                  </div>
                  <div className="overflow-alert-meter-label">
                    다른 프로젝트 합계 <strong>{overflowAlert.otherTotal}</strong> · 남은 가능량{' '}
                    <strong className="text-danger">{overflowAlert.allowed}</strong>
                  </div>
                </div>

                {overflowAlert.sources.length > 0 && (
                  <ul className="overflow-alert-list">
                    {overflowAlert.sources.map((s, i) => (
                      <li key={i}>
                        <span>{s.siteName}</span>
                        <strong>{s.qty}</strong>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="overflow-alert-note">
                  잔업은 신청한 프로젝트에 집계됩니다. 1일 공수는 다른 프로젝트와 나눠 입력하세요.
                </div>

                <div className="modal-actions">
                  <button type="button" className="btn btn-primary" onClick={() => setOverflowAlert(null)}>
                    확인
                  </button>
                </div>
              </div>
            </Modal>
          );
        })()}

      {/* 잔업 상세 모달 */}
      {showOvertimeDetail &&
        (() => {
          const ownOvertimeItems = expenseItems
            .filter((f) => isOvertimeFinance(f))
            .sort((a, b) => (a.description || '').localeCompare(b.description || ''));
          const sum = ownOvertimeItems.reduce((s, f) => s + (Number(financeBuf[f.id]?.amount ?? f.amount) || 0), 0);
          return (
            <Modal
              isOpen={showOvertimeDetail}
              onClose={() => setShowOvertimeDetail(false)}
              title={`잔업 내역 (${ownOvertimeItems.length}건 · ${sum.toLocaleString()}원)`}
            >
              {ownOvertimeItems.length === 0 ? (
                <p className="empty-state">잔업 없음</p>
              ) : (
                <div className="overtime-detail-list">
                  {ownOvertimeItems.map((f) => {
                    const desc = (f.description || '').replace(/^잔업\s*-\s*/, '');
                    return (
                      <div className="overtime-detail-row" key={f.id}>
                        <div className="overtime-detail-info">
                          <strong>{desc}</strong>
                          <span className="overtime-detail-amount">{Number(f.amount || 0).toLocaleString()}원</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Modal>
          );
        })()}

      {/* 매출 추가 — 이 프로젝트의 매출 목록에서 고른다 (2026-10-14). 업체(프로젝트) 고르기와 같은 시트 */}
      {revPicker && (
        <Modal isOpen onClose={() => setRevPicker(false)} title={`매출 추가 — ${site?.name || ''}`}>
          {/* 위: 저장된 목록에서 고르기 · 아래: 새 항목 저장 — 두 구역을 제목으로 가른다 (2026-10-14 「디자인 다듬어줘」) */}
          <div className="rev-cat-head">
            저장된 목록
            {revenueCatalog.length > 0 && <em>{revenueCatalog.length}개</em>}
          </div>
          {revenueCatalog.length === 0 ? (
            <p className="rev-cat-empty">저장된 항목 없음. 자주 쓰는 매출 항목을 아래에서 저장해 두세요.</p>
          ) : (
            <ul className="vendor-picker-list">
              {revenueCatalog.map((c) => {
                const already = revenueItems.some((f) => (f.description || '').trim() === c.name);
                return (
                  <li key={c.id} className="rev-cat-row" style={already ? { opacity: 0.4 } : undefined}>
                    <button
                      type="button"
                      onClick={() => pickRevenueCatalog(c)}
                      disabled={already}
                      style={already ? { cursor: 'default' } : undefined}
                    >
                      <strong>{c.name}</strong>
                      <span>
                        {already
                          ? '이미 등록됨'
                          : canViewSalary
                            ? Number(c.unitPrice) > 0
                              ? `${isOnceProject ? '금액' : '1대당'} ${Number(c.unitPrice).toLocaleString()}원`
                              : '단가 미입력'
                            : ''}
                      </span>
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        className="rev-cat-del"
                        onClick={() => removeRevenueCatalog(c)}
                        aria-label={`${c.name} 목록에서 빼기`}
                        title="목록에서 빼기"
                      >
                        <Icon name="close" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {canEdit && (
            <form className="rev-cat-add" onSubmit={addRevenueCatalog}>
              <div className="rev-cat-head">목록에 새로 저장</div>
              <div className="rev-cat-fields">
                <div className="form-group">
                  <label htmlFor="rev-cat-name">항목명</label>
                  <input
                    id="rev-cat-name"
                    value={revNewName}
                    onChange={(e) => setRevNewName(e.target.value)}
                    placeholder="예: S/D BOX"
                    autoComplete="off"
                  />
                </div>
                {canViewSalary && (
                  <div className="form-group rev-cat-price">
                    <label htmlFor="rev-cat-price">{isOnceProject ? '금액' : '1대당 단가'}</label>
                    <div className="rev-cat-money">
                      <MoneyInput
                        value={Number(revNewPrice) || 0}
                        onChange={(e) => setRevNewPrice(String(e.target.value).replace(/[^0-9]/g, ''))}
                        placeholder="0"
                      />
                      <span>원</span>
                    </div>
                  </div>
                )}
                <button type="submit" className="btn btn-outline rev-cat-save">
                  <Icon name="plus" className="btn-ic" />
                  저장
                </button>
              </div>
            </form>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                setRevPicker(false);
                handleAddFinance('revenue');
              }}
            >
              목록 없이 추가
            </button>
          </div>
        </Modal>
      )}

      {/* 업체(공수/프로젝트) 추가 — 2단계 선택 모달 */}
      {vendorPickerMode &&
        (() => {
          const modalTitle =
            vendorPickerStep === 'vendor'
              ? vendorPickerMode === 'vendor'
                ? '업체 선택 (공수)'
                : '업체 선택 (프로젝트)'
              : vendorPickerStep === 'member'
                ? `직원 선택 — ${pickedVendor?.name || ''}`
                : `프로젝트 선택 — ${pickedVendor?.name || ''}`;
          const vendorMembers = pickedVendor
            ? freelancers.filter((f) => (f.vendor || '').trim() === pickedVendor.name.trim())
            : [];
          const targetDate = `${y}-${String(m).padStart(2, '0')}-01`;
          return (
            <Modal isOpen={!!vendorPickerMode} onClose={resetVendorPicker} title={modalTitle}>
              {vendorPickerStep === 'vendor' &&
                (vendors.length === 0 ? (
                  <p className="empty-state">업체 없음. 외주관리에서 먼저 등록하세요.</p>
                ) : (
                  <ul className="vendor-picker-list">
                    {vendors.map((v) => (
                      <li key={v.id}>
                        <button type="button" onClick={() => handlePickVendor(v)}>
                          <strong>{v.name}</strong>
                          <span>
                            {canViewSalary &&
                              vendorPickerMode === 'vendor' &&
                              v.dailyRate > 0 &&
                              `공수 ${Number(v.dailyRate).toLocaleString()}원`}
                            {canViewSalary &&
                              vendorPickerMode === 'vendor_case' &&
                              v.caseRate > 0 &&
                              `건당 ${Number(v.caseRate).toLocaleString()}원`}
                            {v.representative &&
                              `${canViewSalary && (v.dailyRate > 0 || v.caseRate > 0) ? ' · ' : ''}${v.representative}`}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ))}

              {vendorPickerStep === 'member' &&
                (vendorMembers.length === 0 ? (
                  <>
                    <p className="empty-state">소속 직원 없음</p>
                    <div className="modal-actions">
                      <button type="button" className="btn btn-outline" onClick={() => setVendorPickerStep('vendor')}>
                        이전
                      </button>
                      <button type="button" className="btn btn-primary" onClick={handleAddVendorMember}>
                        직원 추가
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <ul className="vendor-picker-list">
                      {vendorMembers.map((f) => {
                        const rate = getRateForDate(f, targetDate);
                        const already = items.some(
                          (it) =>
                            it.itemType === 'vendor' &&
                            (it.vendor || '') === (pickedVendor?.name || '') &&
                            (it.detail || '') === f.name,
                        );
                        return (
                          <li key={f.id} style={already ? { opacity: 0.4 } : undefined}>
                            <button
                              type="button"
                              onClick={() => handlePickMember(f)}
                              disabled={already}
                              style={already ? { cursor: 'default' } : undefined}
                            >
                              <strong>{f.name}</strong>
                              <span>
                                {already
                                  ? '이미 등록됨'
                                  : canViewSalary
                                    ? rate > 0
                                      ? `공수 ${rate.toLocaleString()}원`
                                      : '단가 미입력'
                                    : ''}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    <div className="modal-actions">
                      <button type="button" className="btn btn-outline" onClick={() => setVendorPickerStep('vendor')}>
                        이전
                      </button>
                      <button type="button" className="btn btn-outline" onClick={handleAddVendorMember}>
                        직원 추가
                      </button>
                    </div>
                  </>
                ))}

              {vendorPickerStep === 'project' &&
                ((pickedVendor?.projects || []).length === 0 ? (
                  <>
                    <p className="empty-state">등록된 프로젝트 없음</p>
                    <div className="modal-actions">
                      <button type="button" className="btn btn-outline" onClick={() => setVendorPickerStep('vendor')}>
                        이전
                      </button>
                      <button type="button" className="btn btn-primary" onClick={handlePickProjectBlank}>
                        프로젝트 없이 추가
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <ul className="vendor-picker-list">
                      {pickedVendor.projects.map((p) => {
                        const already = items.some(
                          (it) =>
                            it.itemType === 'vendor_case' &&
                            (it.vendor || '') === (pickedVendor?.name || '') &&
                            (it.detail || '') === p.name,
                        );
                        return (
                          <li key={p.name} style={already ? { opacity: 0.4 } : undefined}>
                            <button
                              type="button"
                              onClick={() => handlePickProject(p)}
                              disabled={already}
                              style={already ? { cursor: 'default' } : undefined}
                            >
                              <strong>{p.name}</strong>
                              <span>
                                {already
                                  ? '이미 등록됨'
                                  : canViewSalary
                                    ? p.unitPrice > 0
                                      ? `건당 ${Number(p.unitPrice).toLocaleString()}원`
                                      : '단가 미입력'
                                    : ''}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    <div className="modal-actions">
                      <button type="button" className="btn btn-outline" onClick={() => setVendorPickerStep('vendor')}>
                        이전
                      </button>
                      <button type="button" className="btn btn-outline" onClick={handlePickProjectBlank}>
                        프로젝트 없이 추가
                      </button>
                    </div>
                  </>
                ))}
            </Modal>
          );
        })()}

      {/* 프리랜서/일용직 선택 모달 */}
      {freelancerPickerMode &&
        (() => {
          const isDaily = freelancerPickerMode === 'daily';
          const title = isDaily ? '일용직 선택' : '프리랜서 선택';
          // 업체 소속이 아닌 개인 인력 + workerType 매칭 (undefined는 freelancer로 간주)
          const pool = freelancers.filter((f) => {
            if ((f.vendor || '').trim()) return false;
            const wt = f.workerType || 'freelancer';
            return isDaily ? wt === 'daily' : wt === 'freelancer';
          });
          const currentDetails = new Set(
            items.filter((it) => it.itemType === freelancerPickerMode).map((it) => (it.detail || '').trim()),
          );
          const available = pool.filter((f) => !currentDetails.has((f.name || '').trim()));
          const already = pool.filter((f) => currentDetails.has((f.name || '').trim()));
          const targetDate = `${y}-${String(m).padStart(2, '0')}-01`;
          return (
            <Modal isOpen={!!freelancerPickerMode} onClose={() => setFreelancerPickerMode(null)} title={title}>
              {pool.length === 0 ? (
                <>
                  <p className="empty-state">{isDaily ? '일용직' : '프리랜서'} 없음</p>
                  <div className="modal-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => openDirectInput(freelancerPickerMode)}
                    >
                      직접 입력으로 추가
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <ul className="vendor-picker-list">
                    {available.map((f) => {
                      const rate = getRateForDate(f, targetDate);
                      return (
                        <li key={f.id}>
                          <button type="button" onClick={() => handlePickFreelancer(f, freelancerPickerMode)}>
                            <strong>{f.name}</strong>
                            <span>
                              {canViewSalary
                                ? rate > 0
                                  ? `${isDaily ? '시급' : '공수'} ${rate.toLocaleString()}원`
                                  : '단가 미입력'
                                : ''}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                    {already.length > 0 && available.length === 0 && (
                      <li
                        style={{
                          listStyle: 'none',
                          padding: '12px',
                          color: 'var(--text-secondary)',
                          fontSize: 13,
                          textAlign: 'center',
                        }}
                      >
                        {isDaily ? '일용직' : '프리랜서'} 모두 등록됨
                      </li>
                    )}
                    {already.map((f) => (
                      <li key={f.id} style={{ opacity: 0.4 }}>
                        <button type="button" disabled style={{ cursor: 'default' }}>
                          <strong>{f.name}</strong>
                          <span>이미 등록됨</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="modal-actions">
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => openDirectInput(freelancerPickerMode)}
                    >
                      직접 입력으로 추가
                    </button>
                  </div>
                </>
              )}
            </Modal>
          );
        })()}

      {/* 프리랜서/일용직 직접 입력 모달 */}
      {directInputModal &&
        (() => {
          const isDaily = directInputModal.type === 'daily';
          const isVendor = directInputModal.type === 'vendor';
          const title = isVendor
            ? `직원 추가 — ${directInputModal.vendor}`
            : `${isDaily ? '일용직' : '프리랜서'} 직접 입력`;
          return (
            <Modal isOpen={!!directInputModal} onClose={() => setDirectInputModal(null)} title={title}>
              <div className="direct-input-form" style={{ maxWidth: '100%', boxSizing: 'border-box' }}>
                <label className="direct-input-row">
                  <span className="direct-input-label">
                    이름 <em>*</em>
                  </span>
                  <input
                    type="text"
                    className="direct-input-text"
                    value={directInputModal.name}
                    onChange={(e) => setDirectInputModal({ ...directInputModal, name: e.target.value })}
                    placeholder={isVendor ? '직원 이름' : `${isDaily ? '일용직' : '프리랜서'} 이름`}
                    autoFocus
                  />
                </label>
                {!isVendor && (
                  <label className="direct-input-row">
                    <span className="direct-input-label">소속 업체</span>
                    <input
                      type="text"
                      className="direct-input-text"
                      value={directInputModal.vendor}
                      onChange={(e) => setDirectInputModal({ ...directInputModal, vendor: e.target.value })}
                      placeholder="없으면 비워두세요"
                    />
                  </label>
                )}
                {canViewSalary && !isVendor && (
                  <label className="direct-input-row">
                    <span className="direct-input-label">{isDaily ? '시급/일급' : '공수 단가'}</span>
                    <MoneyInput
                      className="direct-input-text"
                      value={directInputModal.dailyRate}
                      onChange={(e) =>
                        setDirectInputModal({ ...directInputModal, dailyRate: Number(e.target.value) || 0 })
                      }
                    />
                  </label>
                )}
                <p className="direct-input-hint">
                  {isVendor
                    ? `외주관리에 ${directInputModal.vendor} 직원으로 등록 · 단가는 관리자 입력`
                    : '외주관리에 없는 이름은 자동 등록'}
                </p>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-outline" onClick={() => setDirectInputModal(null)}>
                  취소
                </button>
                <button type="button" className="btn btn-primary" onClick={submitDirectInput}>
                  추가
                </button>
              </div>
            </Modal>
          );
        })()}

      {/* 직원 선택 모달 */}
      {showEmployeeSelect &&
        canEdit &&
        (() => {
          const currentNames = new Set(items.filter((it) => it.itemType === 'employee').map((it) => it.detail));
          // 퇴사자는 앞으로 인건비를 얹을 대상이 아니다 (이미 얹힌 항목은 그대로 남는다)
          const allWithCost = Object.values(userMap).filter((u) => u.fixedCost && u.isActive !== false);
          const unassigned = allWithCost.filter((u) => !assignedNames.has(u.name) && !currentNames.has(u.name));
          const assignedElsewhere = allWithCost.filter((u) => assignedNames.has(u.name) && !currentNames.has(u.name));
          const alreadyHere = allWithCost.filter((u) => currentNames.has(u.name));

          async function handleAddAllUnassigned() {
            if (unassigned.length === 0) return;
            if (!(await confirm(`미배정 인원 ${unassigned.length}명을 일괄 추가하시겠습니까?`))) return;
            setAddingAll(true);
            try {
              let seq = 0;
              for (const u of unassigned) {
                await handleAddEmployee(u, { seq, reload: false });
                seq += 1;
              }
              await loadAll({ silent: true });
              setShowEmployeeSelect(false);
            } finally {
              setAddingAll(false);
            }
          }

          return (
            <Modal isOpen={showEmployeeSelect} onClose={() => setShowEmployeeSelect(false)} title="직원 선택">
              {allWithCost.length === 0 ? (
                <p className="empty-state">고정비용 등록 직원 없음. 직원 관리에서 설정하세요.</p>
              ) : (
                <div className="employee-picker">
                  {unassigned.length > 0 && (
                    <>
                      <div className="employee-picker-group-head employee-picker-group-head--unassigned">
                        <span>미배정 인원 ({unassigned.length}명)</span>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={handleAddAllUnassigned}
                          disabled={addingAll}
                        >
                          {addingAll ? '추가 중...' : '일괄 추가'}
                        </button>
                      </div>
                      <ul className="vendor-picker-list">
                        {unassigned.map((u) => (
                          <li key={u.uid}>
                            <button type="button" onClick={() => handleAddEmployee(u)}>
                              <strong>{u.name}</strong>
                              <span>
                                {u.position || ''}
                                {canViewSalary ? ` · 월 ${Number(u.fixedCost).toLocaleString()}원` : ''}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {assignedElsewhere.length > 0 && (
                    <>
                      <div className="employee-picker-group-head employee-picker-group-head--assigned">
                        <span>다른 프로젝트 배정 ({assignedElsewhere.length}명)</span>
                      </div>
                      <ul className="vendor-picker-list">
                        {assignedElsewhere.map((u) => (
                          <li key={u.uid} style={{ opacity: 0.6 }}>
                            <button
                              type="button"
                              onClick={() => {
                                const others = otherSitesEmployeeItems[u.name] || [];
                                if (others.length === 0) {
                                  handleAddEmployee(u);
                                  return;
                                }
                                setDupAddModal({ user: u, others });
                              }}
                            >
                              <strong>
                                {u.name} <span className="dup-warn-badge">중복</span>
                              </strong>
                              <span>
                                {u.position || ''}
                                {canViewSalary ? ` · 월 ${Number(u.fixedCost).toLocaleString()}원` : ''}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {alreadyHere.length > 0 && (
                    <>
                      <div className="employee-picker-group-head employee-picker-group-head--done">
                        <span>이미 등록됨 ({alreadyHere.length}명)</span>
                      </div>
                      <ul className="vendor-picker-list">
                        {alreadyHere.map((u) => (
                          <li key={u.uid} style={{ opacity: 0.4 }}>
                            <button type="button" disabled style={{ cursor: 'default' }}>
                              <strong>{u.name}</strong>
                              <span>{u.position || ''}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {unassigned.length === 0 && assignedElsewhere.length === 0 && alreadyHere.length > 0 && (
                    <p className="empty-state">직원 모두 등록됨</p>
                  )}
                </div>
              )}
            </Modal>
          );
        })()}

      {/* 중복 배정 직원 추가 확인 — 기존 프로젝트 자동채움 끄기 선택 */}
      {dupAddModal && (
        <Modal isOpen={!!dupAddModal} onClose={() => setDupAddModal(null)} title="이미 배정된 직원">
          <div className="dup-add-modal">
            <p>
              <strong>{dupAddModal.user.name}</strong> 직원은 이번 달 다른 프로젝트에 배정돼 있습니다.
            </p>
            <ul className="dup-add-list">
              {dupAddModal.others.map((o) => (
                <li key={o.id}>
                  <span className="dup-add-site">{o.siteName}</span>
                  <span className="dup-add-qty">{o.total}공수</span>
                </li>
              ))}
            </ul>
            <p className="dup-add-note">
              직원의 하루 공수 합은 최대 <strong>1</strong>. 같은 날 중복되면 먼저 입력된 현장이 우선이고, 이 현장은
              남는 만큼만 입력합니다.
            </p>
            <p className="dup-add-note">
              "기존 자동채움 끄고 추가"를 선택하면 위 프로젝트의 <strong>자동채움만 끄고 기존 입력값은 유지</strong>
              합니다.
            </p>
            {/* 취소 → 확인 순서 (2026-09-05 대표님 UI 기준안) */}
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={() => setDupAddModal(null)}>
                취소
              </button>
              <button type="button" className="btn btn-outline" onClick={() => confirmDupAdd(false)}>
                그냥 추가
              </button>
              <button type="button" className="btn btn-primary" onClick={() => confirmDupAdd(true)}>
                기존 자동채움 끄고 추가
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
