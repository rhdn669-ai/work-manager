import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtShort } from '../../utils/dateUtils';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { getBomProjects, getBomBySite } from '../../services/bomService';
import { rowsForPanel, rowsForVariant } from '../../domain/panelBom';
import { subscribeAllMaterials } from '../../services/panelMaterialsService';
import { panelShortageBySupply, shortByBox, sheetShortByGroup } from '../../domain/paidSets';
import Icon from '../../components/common/Icon';
import ProjectName from '../../components/common/ProjectName';
import TrashModal from '../../components/common/TrashModal';
import ViewSwitch from '../../components/common/ViewSwitch';
import { useAuth } from '../../contexts/useAuth';
import { useDialog } from '../../components/common/useDialog';
import { useEditLock } from '../../contexts/useEditLock';
import { canProduction, isDefectOnly, canEnterProduction } from '../../utils/workspace';
import { subscribePanels, addPanel, trashPanel } from '../../services/productionService';
import { backfillNcrFromPanels } from '../../services/qualityRecordService';
import ProductionPanelModal from './ProductionPanelModal';
import ShipPhotoModal from './ShipPhotoModal';
import BoxSummaryModal from './BoxSummaryModal';
import ScheduleSyncModal from './ScheduleSyncModal';
import ProductionMatrix from './ProductionMatrix';
import {
  BUPMOK,
  JAIP,
  COMPANIES,
  TASK_CFG,
  TASK_LABEL,
  OVERALL_CFG,
  OVERALL_ORDER,
  getDday,
  emptyPanel,
  napgiColorOf,
  unresolvedDefectParts,
  jaipRollup,
} from '../../domain/production';
import '../../styles/production.css';
import '../../styles/workers.css';
import { subscribeBoxOwners, subscribeWorkers } from '../../services/workerService';
import { activeWorkers } from '../../domain/workers';
import WorkerPicker from '../../components/production/WorkerPicker';
import WorkerTasks from '../../components/production/WorkerTasks';
import OutShortList from '../../components/production/OutShortList';
import { useOutShort } from '../../utils/useOutShort';
import { outFlags, outShortFor } from '../../domain/outShort';
import StageFlow from '../../components/production/StageFlow';
import MaterialStageMatrix, { MatFlow } from './MaterialStageMatrix';
import CompanyTabs from '../../components/production/CompanyTabs';
import { useProdCompany } from '../../utils/prodCompany';

/* ── 공용 조각 (legacy 이식) ── */
function DdayBadge({ date, os }) {
  if (os === '출고숨김') return <span className="badge badge-sm dd-hide">숨김</span>;
  if (os === '출고완료') return <span className="badge badge-sm dd-done">출고</span>;
  if (!date) return <span className="dd-none">-</span>;
  const d = getDday(date);
  const cls = d < 0 ? 'dd-over' : d <= 3 ? 'dd-urgent' : d <= 7 ? 'dd-soon' : 'dd-ok';
  return <span className={`badge badge-sm ${cls}`}>{d < 0 ? `D+${-d}` : d === 0 ? 'D-Day' : `D-${d}`}</span>;
}
function Prog({ val, hasIssue }) {
  const fill = hasIssue ? 'var(--danger)' : val === 100 ? 'var(--success)' : 'var(--primary)';
  return (
    <div className="prog-cell">
      <div className="prog-track">
        <div className="prog-fill" style={{ width: `${val}%`, background: fill }} />
      </div>
      <b style={{ color: fill }}>{val}%</b>
    </div>
  );
}
function Dots({ panel }) {
  const states = BUPMOK.map((b) => (panel.부품상태 || {})[b] || '대기');
  return (
    <div className="parts-mini">
      {states.map((s, i) => (
        <i
          key={i}
          title={`${BUPMOK[i]}: ${TASK_LABEL[s] || s}`}
          style={{ background: (TASK_CFG[s] || TASK_CFG['대기']).dot }}
        />
      ))}
    </div>
  );
}
function JaipDots({ panel }) {
  const st = jaipRollup(panel);
  const n = JAIP.filter((k) => st[k]).length;
  return (
    <div className="jaip-dots">
      {JAIP.map((k) => (
        <i key={k} title={k} className={st[k] ? 'on' : ''} />
      ))}
      <b className={n === JAIP.length ? 'full' : ''}>
        {n}/{JAIP.length}
      </b>
    </div>
  );
}
function OverallBadge({ status }) {
  const c = OVERALL_CFG[status] || OVERALL_CFG['대기중'];
  return (
    <span className="badge" style={{ background: c.bg, color: c.fg }}>
      <span className="dot" style={{ background: c.fg }} />
      {status}
    </span>
  );
}
const mmdd = (d) => (d ? fmtShort(d).slice(-5) : '-'); // 앱 공통 짧은 표기 10.20

// 불량 목록·불량현황은 「불량」 메뉴로, 자재는 「자재」 메뉴로 옮겼다 — 생산현황은 일정·진행만
// (2026-10-20 대표님 「본인 업무 별로 분리」, docs/specs/2026-10-20-생산메뉴-분리-명세.md)
// 「자재」 — 호기 × BOX 자재 단계 (2026-10-30 대표님 「생산현황 안에서 자재 현황 탭」)
const VIEWS = ['현황', '자재']; // 「통계」는 뺐다 (2026-10-30 대표님 「통계 삭제」)

export default function ProductionPage() {
  const { userProfile, isAdmin } = useAuth();
  const { confirm } = useDialog();
  const navigate = useNavigate();
  const [panels, setPanels] = useState([]);
  // BOM 프로젝트(타입 목록) — 표의 「자재」 칸에서 타입을 고른다 (2026-09-03 대표님)
  const [bomProjects, setBomProjects] = useState([]);
  // 자재 현황 배지 — 호기별 도급 부족 줄 수·미배정 호기 수 (2026-09-05 대표님 「자재 현황으로 직관적인 버튼」)
  const [materials, setMaterials] = useState({}); // { panelId: { box: items } }
  const [bomRowsByProject, setBomRowsByProject] = useState({});
  // 배지에 쓰는 자재 기록·BOM 은 «표를 그린 뒤에» 읽는다 — 첫 화면이 늦게 뜨던 원인
  const [matReady, setMatReady] = useState(false);
  useEffect(() => {
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 400));
    const id = idle(() => setMatReady(true), { timeout: 1500 });
    return () => (window.cancelIdleCallback || clearTimeout)(id);
  }, []);
  const [matLoaded, setMatLoaded] = useState(false);
  useEffect(
    () =>
      matReady
        ? subscribeAllMaterials((m) => {
            setMaterials(m);
            setMatLoaded(true);
          })
        : undefined,
    [matReady],
  );
  useEffect(() => {
    getBomProjects()
      .then((list) => setBomProjects(list || []))
      .catch(() => setBomProjects([]));
  }, []);
  const [loading, setLoading] = useState(true);
  // 보기(현황·자재·통계)는 주소에 싣는다 — 자재 칸을 눌러 자재 체크로 갔다가 뒤로 오면 보던 탭 그대로
  // (2026-10-30 대표님 「자재 칸으로 이동해서 뒤로가기 하면 현황페이지로 넘어가버림」)
  const [viewSp, setViewSp] = useSearchParams();
  const view = VIEWS.includes(viewSp.get('view')) ? viewSp.get('view') : '현황';
  const setView = (v) =>
    setViewSp(
      (prev) => {
        const n = new URLSearchParams(prev);
        if (v === '현황') n.delete('view');
        else n.set('view', v);
        return n;
      },
      { replace: true },
    );
  const [q, setQ] = useState('');
  // 메티스 · 디에이치 — 불량·자재 메뉴와 고른 회사를 함께 기억한다 (2026-10-20)
  const [company, setCompany] = useProdCompany();
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [hideShipped, setHideShipped] = useState(true);
  // 모바일 카드용 선택 삭제 — 데스크탑 표(ProductionMatrix)는 자체 선택을 갖고 있어 별개로 둔다
  // (2026-09-04 대표님 「잠금」 통일)
  const [pick, setPick] = useState(() => new Set());
  // 순서 이동·선택 삭제 잠금 — 기본은 잠김, 화면을 나가면 다시 잠긴다 (2026-09-03 대표님
  // 「실수로 옮겨버리는 경우가 많아서」)
  const editMode = useEditLock({ onLock: () => setPick(new Set()) });
  const [openId, setOpenId] = useState(null);
  const [openMode, setOpenMode] = useState('info'); // 'info'(기본정보) | 'defect'(부품 불량) | 'ship'(출고사진)
  const [openPart, setOpenPart] = useState(null); // defect 모드일 때 대상 BOX
  const [openSub, setOpenSub] = useState(''); // MP 하위 항목 칸에서 열었으면 그 항목(PLC…) — 새 불량의 기본값
  const [showImport, setShowImport] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);

  // 편집 권한과 불량 권한을 나눈다 —
  //   canEdit  : 자재 입고·일정·판넬 추가/삭제까지 (생산·품질 권한자)
  //   canDefect: 불량 확인·조치만 (현장 공용 아이디도 포함)
  const defectOnly = isDefectOnly(userProfile);
  // 공용 아이디는 여러 사람이 함께 쓴다. 계정 이름("공용아이디")으로 남기면 누가 했는지 알 수 없어,
  // 쓰는 사람 이름을 한 번 받아 이 브라우저에 기억해 둔다 (2026-08-22 대표님).
  const [sharedWorker, setSharedWorker] = useState(() => sessionStorage.getItem('wmSharedWorker') || '');
  const workerName = defectOnly ? sharedWorker : userProfile?.name || '';
  function saveWorker(name) {
    const v = String(name || '').trim();
    if (!v) return;
    sessionStorage.setItem('wmSharedWorker', v);
    setSharedWorker(v);
  }
  function switchWorker() {
    sessionStorage.removeItem('wmSharedWorker');
    setSharedWorker('');
  }
  // 작업자 명단 — 공용 아이디 이름 고르기·불량에 작업자 붙이기가 모두 이 목록을 쓴다 (2026-09-28 대표님)
  const [roster, setRoster] = useState(null); // null = 아직 안 옴
  useEffect(() => subscribeWorkers(setRoster), []);
  const workers = useMemo(() => activeWorkers(roster || []), [roster]);
  // 명단에 없는 이름으로 남아 있으면(예전에 손으로 적은 이름 · 삭제) 다시 고르게 한다
  const sharedOk = !!sharedWorker && (roster === null || workers.some((w) => w.name === sharedWorker));
  const allowed = canEnterProduction(userProfile); // 화면에 들어올 수 있는가
  const canEdit = canProduction(userProfile); // 표를 고칠 수 있는가
  const backfilled = useRef(false);
  useEffect(() => {
    if (!allowed) return undefined;
    const unsub = subscribePanels((rows) => {
      setPanels(rows);
      setLoading(false);
      // 연동을 붙이기 전부터 쌓여 있던 불량도 품질보증 부적합 실적에 올린다(최초 1회).
      // 값이 같으면 쓰지 않으므로 두 번째부터는 읽기만 하고 끝난다. 동시 등록 충돌을 피해 관리자에서만.
      if (isAdmin && !backfilled.current) {
        backfilled.current = true;
        backfillNcrFromPanels().catch((e) => console.error('[quality] 소급 연동 실패:', e));
      }
    });
    return unsub;
  }, [allowed, isAdmin]);

  const allNapgi = useMemo(() => [...new Set(panels.map((p) => p.납기).filter(Boolean))], [panels]);

  const filtered = useMemo(() => {
    return panels.filter((p) => {
      const shipped = p.overallStatus === '출고완료' || p.overallStatus === '출고숨김';
      // 회사 미지정 판넬은 어느 탭에서든 표시(유실 방지) — 지정되면 해당 탭에만
      if (p.회사 && p.회사 !== company) return false;
      if (hideShipped && shipped) return false;
      if (urgentOnly && (getDday(p.납기) > 7 || shipped)) return false;
      if (q) {
        const hay = `${p.프로젝트} ${p.호기} ${p.자재} ${p.기구제작} ${p.비고 || ''} ${p.정역}`.toLowerCase();
        if (!hay.includes(q.toLowerCase())) return false;
      }
      return true;
    });
  }, [panels, q, company, urgentOnly, hideShipped]);

  const openPanel = openId ? panels.find((p) => p.id === openId) : null;

  // 칸별 컨텍스트 모달 진입 — 프로젝트 칸→기본정보, 불량 칸→그 부품 불량
  const openModal = (id, mode = 'info', part = null, sub = '') => {
    setOpenId(id);
    setOpenMode(mode);
    setOpenPart(part);
    setOpenSub(sub || '');
  };

  // 표에 빈 줄만 하나 늘린다 — 모달을 띄우지 않는다 (2026-08-12 대표님, 엑셀처럼).
  // 이름·호기는 표에서 바로 쳐 넣으면 된다.
  async function handleAdd() {
    await addPanel(emptyPanel({ 회사: company }));
  }

  async function handleRemove(e, p) {
    e.stopPropagation();
    const name = `${p.프로젝트 || '이 호기'}${p.호기 ? ` · ${p.호기}` : ''}`;
    if (
      !(await confirm({
        title: '호기 삭제',
        message: `"${name}"을(를) 삭제할까요?\n삭제해도 휴지통에서 복원할 수 있습니다.`,
      }))
    )
      return;
    await trashPanel(p, userProfile?.name || '');
    if (openId === p.id) setOpenId(null);
  }

  function togglePick(id) {
    setPick((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // 모바일 카드에서 고른 호기을 한꺼번에 휴지통으로 (2026-09-04 대표님 「잠금」 통일 — 카드별 삭제 버튼 폐지)
  async function deletePickedMobile() {
    const targets = filtered.filter((p) => pick.has(p.id));
    if (targets.length === 0) return;
    if (
      !(await confirm({
        title: '호기 삭제',
        message: `고른 호기 ${targets.length}대를 삭제할까요?\n삭제해도 휴지통에서 복원할 수 있습니다.`,
      }))
    )
      return;
    for (const p of targets) {
      await trashPanel(p, userProfile?.name || '');
    }
    setPick(new Set());
  }

  // 이 회사 호기가 쓰는 BOM 줄 — 프로젝트마다 한 번
  const companyPanels = useMemo(() => panels.filter((p) => !p.회사 || p.회사 === company), [panels, company]);
  useEffect(() => {
    if (!matReady) return undefined;
    const ids = [...new Set(companyPanels.map((p) => p.bomLink?.projectId).filter(Boolean))].filter(
      (id) => !(id in bomRowsByProject),
    );
    if (ids.length === 0) return undefined;
    let alive = true;
    Promise.all(ids.map((id) => getBomBySite(id).then((rows) => [id, rows || []]))).then((pairs) => {
      if (alive) setBomRowsByProject((prev) => ({ ...prev, ...Object.fromEntries(pairs) }));
    });
    return () => {
      alive = false;
    };
  }, [matReady, companyPanels, bomRowsByProject]);
  // 도급·사급을 따로 센다 (2026-09-05 대표님 「여기도 사급 도급 표시가 필요」)
  const matStatus = useMemo(() => {
    const shortByPanel = {};
    const shortBox = {};
    const outFlag = {}; // 자재 칸 「종결」·「현장 요청」 (2026-11-13)
    const sheet = {};
    let paid = 0;
    let free = 0;
    let unassigned = 0;
    for (const p of companyPanels) {
      const pid = p.bomLink?.projectId;
      if (!pid || p.출고완료 || p.강제종결) continue;
      const rows = rowsForPanel(bomRowsByProject[pid] || [], p);
      const s = panelShortageBySupply(rows, materials[p.id] || {});
      // 배정 안 한 호기의 도급은 「미배정」으로 센다 — 부족이 아니다
      const paidShort = p.paidSet ? s.paid.short : 0;
      if (!p.paidSet) unassigned += 1;
      paid += paidShort;
      free += s.free.short;
      if (paidShort > 0 || s.free.short > 0) shortByPanel[p.id] = { paid: paidShort, free: s.free.short };
      outFlag[p.id] = outFlags(
        rowsForVariant(bomRowsByProject[pid] || [], p.bomLink?.variantKey || ''),
        materials[p.id] || {},
        p,
      );
      shortBox[p.id] = shortByBox(rows, materials[p.id] || {}, !!p.paidSet); // 자재 탭 BOX 칸 빨간 숫자
      sheet[p.id] = sheetShortByGroup(rows, materials[p.id] || {}, p); // 자재 탭 판금 두 칸
    }
    return { shortByPanel, shortBox, outFlag, sheet, paid, free, short: paid + free, unassigned };
  }, [companyPanels, bomRowsByProject, materials]);

  // 공용 아이디만 센다 — 다른 사람은 BOM 을 더 읽지 않는다. 기록이 오기 전엔 null(부족 0 으로 안 보이게)
  const noPanels = useMemo(() => [], []);
  const outShort = useOutShort(defectOnly ? panels : noPanels, matLoaded ? materials : null);
  // 내가 맡은 BOX 만 — 호기 BOX 작업자, 비어 있으면 BOX 고정 담당. 담당 없는 BOX 는 안 보인다 (2026-11-13 대표님)
  const [boxOwners, setBoxOwners] = useState({});
  useEffect(() => (defectOnly ? subscribeBoxOwners(setBoxOwners) : undefined), [defectOnly]);
  const myShort = useMemo(
    () => outShortFor(outShort.list, sharedWorker, boxOwners),
    [outShort.list, sharedWorker, boxOwners],
  );

  if (userProfile && !allowed) return <Navigate to="/dashboard" replace />;

  // 공용 아이디 — 먼저 «누구인지» 명단에서 고른다. 이름 없이 조치하면 기록에 「공용아이디」만 남아
  // 누가 했는지 알 수 없다. 손으로 적던 것을 명단 버튼으로 바꿨다 (2026-09-28 대표님
  // 「작업자가 공용아이디 로그인 할때도 본인 이름을 선택해서 로그인」).
  if (defectOnly && !sharedOk) {
    return (
      <div className="pr-page">
        <div className="wk-login">
          <div className="wk-login-head">
            <span className="wk-login-mark" aria-hidden="true">
              <Icon name="users" />
            </span>
            <h2>작업자 선택</h2>
            <p>본인 이름을 선택하면 담당 불량을 확인할 수 있습니다.</p>
          </div>
          {roster === null ? (
            <p className="wk-loading">명단을 불러오는 중…</p>
          ) : (
            <WorkerPicker
              workers={workers}
              onPick={saveWorker}
              emptyHint="작업자 명단이 비어 있습니다. 관리자에게 이름을 넣어 달라고 해 주세요."
            />
          )}
        </div>
      </div>
    );
  }

  // 작업자 화면 — 내 불량만, 할 일 카드 (2026-09-28 대표님 「해당 하는 불량만 볼수있게」)
  // 「출고 부족 자재」 화면은 주소(?screen=short)에 싣는다 — 뒤로가기가 홈으로 온다
  if (defectOnly) {
    return (
      <div className="pr-page">
        {viewSp.get('screen') === 'short' ? (
          <OutShortList
            list={myShort}
            ready={outShort.ready}
            worker={sharedWorker}
            onHome={() => navigate('/production')}
          />
        ) : (
          <WorkerTasks
            panels={panels}
            worker={sharedWorker}
            onSwitch={switchWorker}
            onShort={() => navigate('/production?screen=short')}
            shortCount={myShort.length}
          />
        )}
      </div>
    );
  }

  // 머리 줄의 덜 쓰는 버튼 — 권한자·관리자만. 폰에서는 「더보기」로 접힌다
  const secondary = [
    // 권한자는 적고 고칠 수 있고, 지우는 것만 관리자 (2026-08-12 대표님 — 관리자·권한자 2단계)
    isAdmin && { key: 'trash', icon: 'trash', label: '휴지통', onClick: () => setTrashOpen(true) },
    // 설비호기·판넬납기·턴온 목록(붙여넣기·사진)과 비교해 새 호기·날짜·순서를 맞춘다 (2026-09-28 대표님)
    canEdit && { key: 'import', icon: 'calendar', label: '일정 가져오기', onClick: () => setShowImport(true) },
  ].filter(Boolean);

  return (
    <div className="pr-page">
      <div className="page-header">
        <h2>생산현황</h2>
        <div className="page-actions">
          {/* 자주 안 쓰는 셋 — PC·태블릿은 그대로 한 줄, 폰은 「더보기」 하나로 접는다.
              버튼이 여섯이 되어 폰에서 두세 줄로 쌓이고 표가 한참 아래서 시작했다 (2026-09-28 점검) */}
          {secondary.length > 0 && (
            <>
              <span className="pr-actions-wide">
                {secondary.map((a) => (
                  <button key={a.key} type="button" className="btn btn-sm btn-outline" onClick={a.onClick}>
                    <Icon name={a.icon} className="btn-ic" />
                    {a.label}
                  </button>
                ))}
              </span>
              <details className="pr-more">
                <summary className="btn btn-sm btn-outline">더보기</summary>
                <div className="pr-more-menu" role="menu">
                  {secondary.map((a) => (
                    <button
                      key={a.key}
                      type="button"
                      role="menuitem"
                      onClick={(e) => {
                        e.currentTarget.closest('details')?.removeAttribute('open');
                        a.onClick();
                      }}
                    >
                      <Icon name={a.icon} className="btn-ic" />
                      {a.label}
                    </button>
                  ))}
                </div>
              </details>
            </>
          )}
          {/* 현장 공용 아이디(불량 조치 전용)는 표를 늘리거나 지우지 않는다 */}
          {canEdit && (
            <button className="btn btn-primary btn-sm" onClick={handleAdd}>
              <Icon name="plus" className="btn-ic" />
              호기 추가
            </button>
          )}
        </div>
      </div>

      {/* 회사 탭 — 메티스 · 디에이치 */}
      <CompanyTabs
        value={company}
        onChange={setCompany}
        counts={Object.fromEntries(COMPANIES.map((c) => [c, panels.filter((p) => (p.회사 || '') === c).length]))}
      >
        <ViewSwitch
          className="company-tabs-right pr-views"
          options={VIEWS.map((v) => ({ value: v, label: v }))}
          value={view}
          onChange={setView}
          ariaLabel="보기"
        />
      </CompanyTabs>

      {(view === '현황' || view === '자재') && (
        <>
          <div className="board-toolbar">
            <div className="search-box">
              <Icon name="search" />
              <input placeholder="프로젝트·호기·자재·납입처 검색" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            {/* 켜고 끄는 필터 — 세그먼트와 다른 부품 (2026-09-05 대표님 UI 기준안) */}
            <button
              type="button"
              className={`filter-chip${urgentOnly ? ' on' : ''}`}
              onClick={() => setUrgentOnly((v) => !v)}
            >
              긴급 D-7
            </button>
            <button
              type="button"
              className={`filter-chip${hideShipped ? ' on' : ''}`}
              onClick={() => setHideShipped((v) => !v)}
            >
              출고·종결 숨김
            </button>
            {/* 현장(LOCAL·MP·ROBOT)은 자재 탭으로 옮겨 현황 흐름은 한 줄 — 자재 탭은 자재 흐름 */}
            {view === '자재' ? <MatFlow /> : <StageFlow company={company} />}
          </div>

          {loading ? (
            <div className="empty">불러오는 중…</div>
          ) : filtered.length === 0 ? (
            <div className="empty">
              <Icon name="list" className="empty-ic" />
              <div>표시할 호기가 없습니다</div>
            </div>
          ) : view === '자재' ? (
            <MaterialStageMatrix
              panels={filtered}
              company={company}
              materials={materials}
              shortBox={matStatus.shortBox}
              outFlag={matStatus.outFlag}
              sheet={matStatus.sheet}
              onMaterials={(id, box) =>
                navigate(
                  `/production/materials?tab=check&panel=${id}&company=${encodeURIComponent(company)}&box=${encodeURIComponent(box)}`,
                )
              }
              onSheet={(id) =>
                navigate(
                  `/production/materials?tab=check&panel=${id}&company=${encodeURIComponent(company)}&sup=${encodeURIComponent('판금')}`,
                )
              }
            />
          ) : (
            <>
              <ProductionMatrix
                panels={filtered}
                canEdit={canEdit}
                company={company}
                checkerName={workerName}
                onOpen={openModal}
                onRemove={handleRemove}
                onMaterials={(id, box) =>
                  navigate(
                    `/production/materials?tab=check&panel=${id}&company=${encodeURIComponent(company)}${
                      box ? `&box=${encodeURIComponent(box)}` : ''
                    }`,
                  )
                }
                orderPool={panels.filter((p) => !p.회사 || p.회사 === company)}
                bomProjects={bomProjects}
                editMode={editMode}
                shortBox={matStatus.shortBox}
                materials={materials}
              />

              {/* 모바일 카드 */}
              {isAdmin && editMode && pick.size > 0 && (
                <div className="sel-bar">
                  <span className="sel-count">
                    <strong>{pick.size}</strong>대 골랐습니다
                  </span>
                  <button type="button" className="btn btn-sm btn-danger" onClick={deletePickedMobile}>
                    <Icon name="trash" className="btn-ic" />
                    선택 삭제
                  </button>
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => setPick(new Set())}>
                    선택 해제
                  </button>
                </div>
              )}
              <div className="board-cards">
                {filtered.map((p) => {
                  const nc = napgiColorOf(allNapgi, p.납기 || '');
                  const d1 = unresolvedDefectParts(p, 1);
                  const d2 = unresolvedDefectParts(p, 2);
                  return (
                    <div
                      key={p.id}
                      className={`card pcard${editMode && pick.has(p.id) ? ' is-checked' : ''}`}
                      style={{ borderLeft: `4px solid ${d1.length || d2.length ? 'var(--danger)' : nc}` }}
                      onClick={() => openModal(p.id, 'info')}
                    >
                      <div className="pcard-top">
                        {/* 잠금 풀고 체크 → 선택 삭제 (2026-09-04 대표님 「잠금」 통일) */}
                        {isAdmin && editMode && (
                          <input
                            type="checkbox"
                            className="sel-check"
                            checked={pick.has(p.id)}
                            onChange={() => togglePick(p.id)}
                            onClick={(e) => e.stopPropagation()}
                            aria-label="삭제할 호기 고르기"
                          />
                        )}
                        <div className="grow">
                          <div className="proj-name">
                            <ProjectName name={p.프로젝트} />
                            {p.bomLink?.projectId && (
                              <button
                                type="button"
                                className="mx-mat-btn"
                                title="구성품 입고 체크 (BOM)"
                                aria-label="구성품 입고 체크"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigate(
                                    `/production/materials?tab=check&panel=${p.id}&company=${encodeURIComponent(company)}`,
                                  );
                                }}
                              >
                                <Icon name="list" />
                              </button>
                            )}
                          </div>
                          <div className="proj-sub">
                            {p.호기 || '호기 미정'} · {p.정역 || '-'} · {p.자재 || '-'}
                          </div>
                        </div>
                        <OverallBadge status={p.overallStatus} />
                      </div>
                      {(d1.length > 0 || d2.length > 0) && (
                        <div className="defect-tags is-spaced">
                          {d1.length > 0 && (
                            <span className="dtag d1">
                              <Icon name="alert" className="btn-ic" />
                              1차 {d1.join(', ')}
                            </span>
                          )}
                          {d2.length > 0 && (
                            <span className="dtag d2">
                              <Icon name="alert" className="btn-ic" />
                              2차 {d2.join(', ')}
                            </span>
                          )}
                        </div>
                      )}
                      <Prog val={p.progress} hasIssue={Object.values(p.부품상태 || {}).some((s) => s === '문제')} />
                      <div className="pcard-parts">
                        <Dots panel={p} />
                        <JaipDots panel={p} />
                      </div>
                      <div className="pcard-foot">
                        <span>
                          납기 <b style={{ color: nc }}>{mmdd(p.납기)}</b>
                        </span>
                        <DdayBadge date={p.납기} os={p.overallStatus} />
                        {/* 카드별 삭제 버튼 폐지 — 잠금 풀고 체크 → 선택 삭제 (2026-09-04 대표님 「잠금」 통일) */}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}

      {/* 출고사진 — 표의 「출고사진」 칸을 누르면 그 박스 다섯 면을 등록·확인한다 */}
      {openPanel && openMode === 'ship' && (
        <ShipPhotoModal
          panel={openPanel}
          box={openPart}
          canEdit={allowed}
          checkerName={workerName}
          onClose={() => setOpenId(null)}
        />
      )}
      {/* BOX 요약 — 표의 BOX 단계 칸을 누르면 (2026-10-20 생산 메뉴 분리) */}
      {openPanel && openMode === 'box' && (
        <BoxSummaryModal
          panel={openPanel}
          box={openPart}
          matItems={materials[openPanel.id]?.[openPart]}
          canEdit={canEdit}
          checkerName={workerName}
          onClose={() => setOpenId(null)}
          onShip={() => setOpenMode('ship')}
        />
      )}
      {openPanel && openMode !== 'ship' && openMode !== 'box' && (
        <ProductionPanelModal
          panel={openPanel}
          panels={panels}
          mode={openMode}
          part={openPart}
          sub={openSub}
          canEdit={canEdit}
          canDefect={allowed}
          checkerName={workerName}
          workers={workers}
          onClose={() => setOpenId(null)}
        />
      )}
      {showImport && (
        <ScheduleSyncModal
          company={company}
          panels={companyPanels}
          bomProjects={bomProjects}
          onClose={() => setShowImport(false)}
        />
      )}
      <TrashModal
        isOpen={trashOpen}
        onClose={() => setTrashOpen(false)}
        types={['productionPanels']}
        title="생산현황 휴지통"
      />
    </div>
  );
}
