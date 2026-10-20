import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtShort } from '../../utils/dateUtils';
import { Navigate, useNavigate } from 'react-router-dom';
import { getBomProjects, getBomBySite } from '../../services/bomService';
import { rowsForPanel } from '../../domain/panelBom';
import { subscribeAllMaterials } from '../../services/panelMaterialsService';
import { panelShortageBySupply } from '../../domain/paidSets';
import Icon from '../../components/common/Icon';
import ProjectName from '../../components/common/ProjectName';
import TrashModal from '../../components/common/TrashModal';
import ViewSwitch from '../../components/common/ViewSwitch';
import { useAuth } from '../../contexts/useAuth';
import { useDialog } from '../../components/common/useDialog';
import { useEditLock } from '../../contexts/useEditLock';
import { canProduction, isDefectOnly, canEnterProduction } from '../../utils/workspace';
import { monthlyCounts, monthLabel, basisLabel } from '../../domain/monthlyLoad';
import { subscribePanels, addPanel, trashPanel } from '../../services/productionService';
import { backfillNcrFromPanels } from '../../services/qualityRecordService';
import ProductionPanelModal from './ProductionPanelModal';
import ShipPhotoModal from './ShipPhotoModal';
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
import { subscribeWorkers } from '../../services/workerService';
import { activeWorkers, waitingChecks, defectStatsByWorker, STAGE_TEXT } from '../../domain/workers';
import WorkerPicker from '../../components/production/WorkerPicker';
import WorkerRosterModal from '../../components/production/WorkerRosterModal';
import WorkerTasks from '../../components/production/WorkerTasks';
import CheckQueueModal from '../../components/production/CheckQueueModal';
import DefectBoard from '../../components/production/DefectBoard';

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

// 「불량 목록」 — 확인 대기와 지금 등록된 불량을 모아 본다 (2026-09-28 대표님)
const VIEWS = ['현황', '불량 목록', '불량현황', '통계'];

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
  useEffect(() => (matReady ? subscribeAllMaterials(setMaterials) : undefined), [matReady]);
  useEffect(() => {
    getBomProjects()
      .then((list) => setBomProjects(list || []))
      .catch(() => setBomProjects([]));
  }, []);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState('현황');
  const [q, setQ] = useState('');
  const [company, setCompany] = useState(COMPANIES[0]); // 메티스 · 디에이치 (전체 탭 없음 — 대표님 지시)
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
  const [rosterOpen, setRosterOpen] = useState(false);
  const [checkOpen, setCheckOpen] = useState(false);
  // 명단에 없는 이름으로 남아 있으면(예전에 손으로 적은 이름 · 삭제) 다시 고르게 한다
  const sharedOk = !!sharedWorker && (roster === null || workers.some((w) => w.name === sharedWorker));
  // 검수자 확인을 기다리는 조치 수 — 머리 줄 「확인 대기 N」
  const waitCount = useMemo(() => waitingChecks(panels).length, [panels]);
  // 명단에 없는 이름(삭제했거나 명단 전에 손으로 적은 이름) — 불량현황에서 «볼 사람이 없는 불량»을 알린다
  const rosterNames = useMemo(() => new Set(workers.map((w) => w.name)), [workers]);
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

  /* ── 통계 파생 ── */
  const stats = useMemo(() => {
    const target = panels.filter((p) => !p.회사 || p.회사 === company);
    const byStatus = Object.fromEntries(OVERALL_ORDER.map((s) => [s, 0]));
    let urgent = 0;
    for (const p of target) {
      byStatus[p.overallStatus] = (byStatus[p.overallStatus] || 0) + 1;
      const d = getDday(p.납기);
      // 「긴급」은 목록 필터와 같은 기준(D-7) — 두 곳 숫자가 달랐다 (2026-09-28 점검)
      if (d <= 7 && p.overallStatus !== '출고완료' && p.overallStatus !== '출고숨김') urgent++;
    }
    const active = target.filter((p) => p.overallStatus !== '출고완료' && p.overallStatus !== '출고숨김').length;
    return { byStatus, urgent, active, total: target.length };
  }, [panels, company]);

  // 불량현황 — 불량마다 붙은 작업자 몫으로 센다(없는 옛 불량만 BOX 작업자 몫) — domain/workers
  const workerStats = useMemo(
    () =>
      defectStatsByWorker(
        panels.filter((p) => !p.회사 || p.회사 === company),
        BUPMOK,
      ),
    [panels, company],
  );
  const maxRate = Math.max(...workerStats.map((s) => s.rate || 0), 1);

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
    }
    return { shortByPanel, paid, free, short: paid + free, unassigned };
  }, [companyPanels, bomRowsByProject, materials]);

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
  if (defectOnly) {
    return (
      <div className="pr-page">
        <WorkerTasks
          panels={panels}
          worker={sharedWorker}
          onSwitch={switchWorker}
          onMaterials={() => navigate(`/production/materials?company=${encodeURIComponent(company)}&tab=check`)}
        />
      </div>
    );
  }

  // 머리 줄의 덜 쓰는 버튼 — 권한자·관리자만. 폰에서는 「더보기」로 접힌다
  const secondary = [
    // 생산 권한자도 작업자를 넣고 뺀다 (2026-09-28 대표님 「생산 권한준 사람들 작업자 추가 가능하게」)
    canEdit && { key: 'roster', icon: 'users', label: '작업자 명단', onClick: () => setRosterOpen(true) },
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
          {/* 다른 화면으로 가는 버튼은 툴바가 아니라 머리 줄 (2026-09-05 대표님 UI 기준안) */}
          <button
            type="button"
            className={`btn btn-sm btn-outline mat-status-btn${matStatus.short > 0 ? ' has-short' : ''}`}
            onClick={() =>
              navigate(
                // 자재 화면은 늘 「호기 체크」로 연다 — 부족 집계는 그 안에서 눌러 본다
                // (2026-09-08 대표님 「첫 화면이 부족 집계가 아니라 호기 체크로」)
                `/production/materials?company=${encodeURIComponent(company)}&tab=check`,
              )
            }
            title={
              matStatus.short > 0
                ? `도급 ${matStatus.paid}줄 · 사급 ${matStatus.free}줄 부족 — 부족 집계로`
                : '부족 없음 — 호기 자재 체크로'
            }
          >
            <Icon name="archive" className="btn-ic" />
            자재 현황
            {matStatus.paid > 0 && <span className="mat-badge is-short">도급 {matStatus.paid}</span>}
            {matStatus.free > 0 && <span className="mat-badge is-free">사급 {matStatus.free}</span>}
            {matStatus.short === 0 && (
              <span className="mat-badge is-ok">
                <Icon name="check" />
              </span>
            )}
            {matStatus.unassigned > 0 && <span className="mat-badge is-wait">미배정 {matStatus.unassigned}</span>}
          </button>
          {/* 작업자가 조치를 끝내고 올린 불량 — 검수자가 사진 보고 확인·다시 (2026-09-28 대표님) */}
          <button
            type="button"
            className={`btn btn-sm btn-outline cq-open${waitCount > 0 ? ' has-wait' : ''}`}
            onClick={() => setCheckOpen(true)}
          >
            <Icon name="clock" className="btn-ic" />
            확인 대기
            {waitCount > 0 && <span className="cq-count">{waitCount}</span>}
          </button>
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
      <div className="company-tabs">
        {COMPANIES.map((c) => (
          <button key={c} className={`company-tab ${company === c ? 'on' : ''}`} onClick={() => setCompany(c)}>
            {c}
            <b>{panels.filter((p) => (p.회사 || '') === c).length}</b>
          </button>
        ))}
        <ViewSwitch
          className="company-tabs-right pr-views"
          options={VIEWS.map((v) => ({ value: v, label: v }))}
          value={view}
          onChange={setView}
          ariaLabel="보기"
        />
      </div>

      {/* 월별 대수 — 회사마다 세는 날이 다르다(메티스=출하, 디에이치=I/O CHECK).
          달은 25일에 끊는다: 26일에 나가는 판넬은 다음 달 몫이다. */}
      {monthlyCounts(panels, company).length > 0 && (
        <div className="pr-month-load">
          <span className="pr-month-load-title">
            월별 대수<em>{basisLabel(company)} 기준 · 25일 마감</em>
          </span>
          {monthlyCounts(panels, company).map(({ month, count }) => (
            <span key={month} className="pr-month-chip">
              {monthLabel(month)}
              <b>{count}</b>
            </span>
          ))}
        </div>
      )}

      {view === '현황' && (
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
          </div>

          {loading ? (
            <div className="empty">불러오는 중…</div>
          ) : filtered.length === 0 ? (
            <div className="empty">
              <Icon name="list" className="empty-ic" />
              <div>표시할 호기가 없습니다</div>
            </div>
          ) : (
            <>
              <ProductionMatrix
                panels={filtered}
                canEdit={canEdit}
                canDefect={allowed}
                company={company}
                checkerName={workerName}
                onOpen={openModal}
                onRemove={handleRemove}
                onMaterials={(id) =>
                  navigate(`/production/materials?tab=check&panel=${id}&company=${encodeURIComponent(company)}`)
                }
                orderPool={panels.filter((p) => !p.회사 || p.회사 === company)}
                bomProjects={bomProjects}
                editMode={editMode}
                shortByPanel={matStatus.shortByPanel}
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

      {view === '불량 목록' && (
        <DefectBoard
          panels={companyPanels}
          checker={workerName}
          onOpen={(d) => openModal(d.panel.id, 'defect', d.box, d.item.하위)}
          emptyNote="불량을 등록하면 여기에 모입니다."
          canDelete={canEdit && allowed}
        />
      )}

      {view === '불량현황' && (
        <div className="ws-view">
          <div className="summary-grid">
            <SummaryCard label="작업자" value={workerStats.length} tone="primary" />
            <SummaryCard label="총 불량" value={workerStats.reduce((a, s) => a + s.total, 0)} tone="warning" />
            <SummaryCard label="남은 조치" value={workerStats.reduce((a, s) => a + s.open, 0)} tone="danger" />
          </div>
          {workerStats.length === 0 ? (
            <div className="empty">
              <Icon name="list" className="empty-ic" />
              <div>아직 집계할 불량이 없습니다</div>
              <div className="empty-sub">불량을 등록할 때 작업자를 고르면 여기에 모입니다</div>
            </div>
          ) : (
            workerStats.map((s) => {
              const level =
                s.rate === null ? 'none' : s.rate >= 50 ? 'high' : s.rate >= 25 ? 'mid' : s.rate > 0 ? 'low' : 'zero';
              return (
                <section className="card ws-card" key={s.name}>
                  <div className="ws-head">
                    <div className="ws-title">
                      <b>{s.name}</b>
                      <span className="ws-chip">담당 BOX {s.담당}</span>
                      {s.open > 0 && <span className="ws-chip is-open">남은 조치 {s.open}</span>}
                      {/* 명단에서 뺀 사람에게 남은 불량 — 작업자 화면에서 볼 사람이 없다 (D7) */}
                      {roster !== null && s.open > 0 && !rosterNames.has(s.name) && (
                        <span className="ws-chip is-left">명단에 없음 · 다른 작업자로 넘겨 주세요</span>
                      )}
                      <span className={`ws-rate is-${level}`}>
                        {s.rate === null ? '맡은 BOX 없음' : `불량률 ${s.rate}%`}
                      </span>
                    </div>
                    {s.byType.length > 0 && (
                      <div className="worker-types">
                        {s.byType.map(([t, n]) => (
                          <span key={t} className={`worker-type ${t === '유형 미지정' ? 'is-none' : ''}`}>
                            {t}
                            <b>{n}</b>
                          </span>
                        ))}
                      </div>
                    )}
                    {s.rate !== null && (
                      <div className="prog-track ws-bar">
                        <div
                          className={`ws-bar-fill is-${level}`}
                          style={{ width: `${Math.max((s.rate / maxRate) * 100, 2)}%` }}
                        />
                      </div>
                    )}
                  </div>
                  {s.items.length > 0 && (
                    <ul className="ws-items">
                      {s.items.map((d, i) => (
                        <li key={i}>
                          <span className={`defect-stage is-${d.stage}`}>{STAGE_TEXT[d.stage]}</span>
                          <span className={`worker-type sm ${d.유형 ? '' : 'is-none'}`}>{d.유형 || '유형 미지정'}</span>
                          <span className="ws-where">
                            {d.proj} · {d.box} · {d.round}차
                          </span>
                          <span className="ws-desc">{d.내용}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })
          )}
        </div>
      )}

      {view === '통계' && (
        <div className="ws-view">
          <div className="summary-grid">
            <SummaryCard label="전체 호기" value={stats.total} tone="primary" />
            <SummaryCard label="진행 중" value={stats.active} tone="progress" />
            <SummaryCard label="긴급(D-7)" value={stats.urgent} tone="danger" />
          </div>
          <section className="card st-card">
            <h3 className="st-title">종합상태 분포</h3>
            <div className="st-rows">
              {OVERALL_ORDER.map((s) => {
                const n = stats.byStatus[s] || 0;
                const pct = stats.total ? Math.round((n / stats.total) * 100) : 0;
                const c = OVERALL_CFG[s];
                return (
                  <div key={s} className="st-row">
                    <span className="st-label">{s}</span>
                    <div className="prog-track st-bar">
                      <div className="st-bar-fill" style={{ width: `${pct}%`, background: c.fg }} />
                    </div>
                    <b className="st-num">{n}</b>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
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
      {openPanel && openMode !== 'ship' && (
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
      <WorkerRosterModal
        isOpen={rosterOpen}
        onClose={() => setRosterOpen(false)}
        roster={roster || []}
        panels={panels}
      />
      <CheckQueueModal
        isOpen={checkOpen}
        onClose={() => setCheckOpen(false)}
        panels={panels}
        checker={workerName}
        onOpen={(d) => {
          // 창 위에 창을 쌓지 않는다 — 확인 대기를 닫고 그 판넬 불량 창을 연다
          setCheckOpen(false);
          openModal(d.panel.id, 'defect', d.box, d.item.하위);
        }}
      />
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

// 요약 숫자 카드 — 색은 뜻으로만(주 = 네이비 · 진행 = 파랑 · 주의 = 노랑 · 위험 = 빨강). 오렌지는 안 쓴다
function SummaryCard({ label, value, tone = 'primary' }) {
  return (
    <div className={`card summary-card is-${tone}`}>
      <div className="summary-label">{label}</div>
      <div className="summary-value">{value}</div>
    </div>
  );
}
