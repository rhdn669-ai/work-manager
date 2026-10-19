import { Fragment, memo, useState, useEffect, useRef, useMemo } from 'react';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  TouchSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import Icon from '../../components/common/Icon';
import ProjectName from '../../components/common/ProjectName';
import { useDialog } from '../../components/common/useDialog';
import { getBomBySite } from '../../services/bomService';
import { getPanelMaterials } from '../../services/panelMaterialsService';
import { variantChangePlan } from '../../domain/variantShift';
import { bulkWritePanels, updatePanel, savePanelOrder, trashPanel } from '../../services/productionService';
import { misorderedIds } from '../../domain/panelOrder';
import { moveMany, applyVisibleOrder } from '../../domain/moveMany';
import { makeBomLink, defaultBomProjectId, variantOptionsFor, variantLabelOf } from '../../domain/panelBom';
import {
  MATRIX_BOXES,
  MATERIAL_ONLY_BOXES,
  JAIP,
  JAIP_GROUPS,
  GIGU_MAKERS,
  OVERALL_CFG,
  getDday,
  boxMat,
  boxMatDate,
  boxDoneDate,
  boxDefectDate,
  boxHasDefect,
  boxDefectResolved,
  deriveBoxStatus,
  MP_DEFECT_ITEMS,
  mpSubDefects,
  mpSubResolved,
  shipPhotoCount,
  AFTER_TURNON,
  AFTER_TURNON_KEYS,
  emptyPanel,
  dirLocked,
  matOut,
  isLiteBox,
  noMatOut,
} from '../../domain/production';
import { splitPasted, mapPastedValues } from '../../utils/pasteColumn';
import { getToday } from '../../utils/dateUtils';

// 엑셀식 가로 매트릭스 — 호기(행) × BOX(그룹: 판금·하네스·사급·도급·불량·상태).
// BOX 상태는 하위(자재입고4·불량)에서 자동 산출. 셀 직접 입력. MP 하위 상세는 상세모달.
const mmdd = (d) => (d ? String(d).slice(5) : '');
// 정/역 인라인 토글 순서 (빈값 → 정 → 역 → 빈값)
const DIR_CYCLE = ['', '정', '역'];
const POINTER_OPTS = { activationConstraint: { distance: 6 } };
const TOUCH_OPTS = { activationConstraint: { delay: 250, tolerance: 6 } };
const KEY_OPTS = { coordinateGetter: sortableKeyboardCoordinates };
// 이 폭 이하(태블릿 가로·세로, 폰)는 표를 자르지 않고 페이지 스크롤 — CSS 의 같은 값과 맞춘다
const PAGE_SCROLL_MQ = '(max-width: 1180px)';
// 한국 날짜 — toISOString 은 UTC 라 00~09시 체크가 전날로 찍혔다 (2026-10-16)
const todayStr = () => getToday();

// 글자 칸 — 표 «밖»에 둔다.
//
// 컴포넌트 함수 안에서 정의하면 부모가 다시 그릴 때마다 새 타입이 되고, React 는
// 그것을 다른 컴포넌트로 보아 입력칸을 통째로 새로 만든다. 그 순간 커서가 날아가
// 한 번 눌러서는 글을 못 쓰고 두 번 눌러야 했다
// (2026-09-03 대표님 「한번 클릭에 바로 입력칸이 안뜸」).
function TextCell({ saved, className, placeholder, onCommit, onPaste }) {
  const [v, setV] = useState(saved);
  // 저장된 값이 밖에서 바뀌면 편집 버퍼를 맞춘다. effect 로 하면 한 번 더 그려지므로
  // 렌더 도중 견주어 바로 맞춘다 (React 가 권하는 방식).
  const [seen, setSeen] = useState(saved);
  if (saved !== seen) {
    setSeen(saved);
    setV(saved);
  }
  return (
    <input
      className={className}
      value={v}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        if (v !== saved) onCommit(v);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setV(saved);
      }}
      onPaste={onPaste}
    />
  );
}

// ── 아래 넷은 표 컴포넌트 밖에 둔 칸들. 최신 핸들러는 api(고정 객체)로 받는다 ──

// 눌러서 값을 돌리는 칸(정역·기구제작). 화면을 먼저 바꾸고 저장은 뒤에서.
function CycleCell({ api, p, field, options, rowIndex, className, title, render, locked = false }) {
  const saved = p[field] || '';
  const [v, setV] = useState(saved);
  const [seen, setSeen] = useState(saved);
  if (saved !== seen) {
    setSeen(saved);
    setV(saved);
  }
  const canEdit = api.canEditCells && !locked; // locked — 값이 다른 데서 정해지는 칸(번호로 정하는 정역)
  const next = () => {
    if (!canEdit) return;
    const nv = options[(options.indexOf(v) + 1) % options.length];
    setV(nv);
    api.setField(p, { [field]: nv });
  };
  return (
    <td
      className={className}
      style={{ cursor: canEdit ? 'pointer' : 'default' }}
      onClick={next}
      tabIndex={canEdit ? 0 : -1}
      onPaste={(e) => api.pasteColumn(e, field, rowIndex)}
      title={title}
    >
      {render(v)}
    </td>
  );
}

// 글자 칸 — 치는 동안은 화면만, 칸을 벗어날 때 한 번 저장
function Txt({ api, p, field, rowIndex, className }) {
  return (
    <TextCell
      saved={p[field] || ''}
      className={className}
      placeholder={field === '프로젝트' ? '프로젝트' : undefined}
      onCommit={(v) => api.setField(p, { [field]: v })}
      onPaste={(e) => api.pasteColumn(e, field, rowIndex)}
    />
  );
}

// 날짜 칸 (납기·턴온·후속 일정)
function Dt({ api, p, field, row }) {
  return (
    <DateCell
      value={p[field] || ''}
      cellCls={`mx-cell mx-date${api.fillCls(field, row)}`}
      canEdit={api.canEditCells}
      onEnter={() => api.fillEnter(row)}
      onChange={(e) => api.setField(p, { [field]: e.target.value })}
      onPaste={(e) => api.pasteColumn(e, field, row)}
      onFillStart={(e) => api.startFill(e, field, p[field] || '', row)}
      display={mmdd(p[field])}
    />
  );
}

// 일정 항목별 입고일 — p.자재입고일[itemKey]. D-day 로 색: 미도달·도달·초과
function Ipgo({ api, p, itemKey, row }) {
  const cur = (p.자재입고일 || {})[itemKey] || '';
  const dd = cur ? getDday(cur) : null;
  const statusCls = dd === null ? '' : dd < 0 ? ' ipgo-over' : dd === 0 ? ' ipgo-due' : ' ipgo-before';
  const field = `자재입고일:${itemKey}`;
  return (
    <DateCell
      value={cur}
      cellCls={`mx-cell mx-date${statusCls}${api.fillCls(field, row)}`}
      canEdit={api.canEditCells}
      onEnter={() => api.fillEnter(row)}
      onChange={(e) => api.setField(p, { 자재입고일: { ...(p.자재입고일 || {}), [itemKey]: e.target.value } })}
      onPaste={(e) =>
        api.pasteColumn(e, field, row, (target, value) => ({
          자재입고일: { ...(target.자재입고일 || {}), [itemKey]: value },
        }))
      }
      onFillStart={(e) => api.startFill(e, field, cur, row)}
      display={mmdd(cur)}
    />
  );
}

// 끌 수 있는 행 — 손잡이(# 칸)만 잡힌다. 칸 안의 입력·클릭은 그대로 둔다.
// 납기가 바뀔 예정이라 줄을 미리 옮겨 두는 용도 (2026-09-03 대표님 「순서 이동」).
function SortableTr({ id, disabled, className, children }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled,
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : undefined,
    position: isDragging ? 'relative' : undefined,
    zIndex: isDragging ? 5 : undefined,
  };
  return (
    <tr ref={setNodeRef} style={style} className={className}>
      {children({ handleProps: { ...attributes, ...listeners, ref: setActivatorNodeRef } })}
    </tr>
  );
}

// 날짜 칸 — 같은 이유로 밖에 둔다. 안에 있으면 달력을 열자마자 다시 그려져 닫힌다.
function DateCell({ value, cellCls, canEdit, onEnter, onChange, onPaste, onFillStart, display }) {
  return (
    <td className={cellCls} onMouseEnter={onEnter}>
      {canEdit ? (
        <>
          <input type="date" className="mx-date-input" value={value} onChange={onChange} onPaste={onPaste} />
          <span className="cell-fill" title="드래그하여 아래로 채우기" onMouseDown={onFillStart} />
        </>
      ) : (
        display
      )}
    </td>
  );
}

export default function ProductionMatrix({
  panels,
  canEdit,
  canDefect = canEdit,
  onOpen,
  onRemove,
  onMaterials,
  company,
  orderPool = null, // 회사 전체 목록(정렬된) — 검색 중 옮겨도 숨은 줄 자리를 지키려고
  bomProjects = [], // BOM 프로젝트(타입 목록) — 「자재」 칸에서 타입을 고른다
  checkerName = '', // 종결 등 기록에 남길 이름
  editMode = false, // 「순서·삭제」 토글 — 켜야만 끌기 손잡이·고르기 체크박스가 나온다
  shortByPanel = {}, // { panelId: 도급 부족 줄 수 } — 구성품 버튼에 빨간 숫자 (2026-09-05 대표님)
}) {
  const { toast, confirm } = useDialog();

  // ── 끌어서 순서 이동 ──
  // 실수로 줄을 옮기는 일이 잦아, 토글을 켠 동안만 끌 수 있다 (2026-09-03 대표님).
  const canDrag = canEdit && Array.isArray(orderPool) && editMode;
  // 줄 고르기 — 토글을 켠 동안만. 끄면 고른 것도 비운다.
  const selectable = canEdit && editMode;
  // 칸 수정(클릭 순환·날짜·입고·자재 타입)도 잠금을 푼 동안만 — 실수로 눌러 적히는 일이 있었다
  // (2026-09-04 대표님 「칸 수정도 잠그기로 했지 않나」). 작업 열(상세·종결)은 잠금과 무관.
  const canEditCells = canEdit && editMode;
  const [sel, setSel] = useState(() => new Set());
  useEffect(() => {
    if (!editMode) setSel(new Set());
  }, [editMode]);
  const toggleCheck = (id) => {
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };
  // 고른 줄 — 지금 표에 보이는 것만 (검색·필터로 사라진 줄은 세지 않는다)
  const picked = useMemo(() => panels.filter((p) => sel.has(p.id)), [panels, sel]);
  const [removing, setRemoving] = useState(false);
  async function removePicked() {
    if (picked.length === 0 || removing) return;
    if (
      !(await confirm({
        title: '호기 삭제',
        message: `고른 호기 ${picked.length}대를 삭제할까요?\n삭제해도 휴지통에서 복원할 수 있습니다.`,
      }))
    )
      return;
    setRemoving(true);
    try {
      for (const p of picked) await trashPanel(p, checkerName);
      setSel(new Set());
      toast(`호기 ${picked.length}대를 휴지통으로 보냈습니다`);
    } catch (err) {
      console.error(err);
      toast('삭제 중 오류가 발생했습니다', 'error', 0);
    } finally {
      setRemoving(false);
    }
  }
  // 센서 옵션은 파일 최상위 상수 — 렌더마다 새 객체를 주면 dnd-kit 이 줄 전체를 다시 그린다
  const dndSensors = useSensors(
    useSensor(PointerSensor, POINTER_OPTS),
    useSensor(TouchSensor, TOUCH_OPTS),
    useSensor(KeyboardSensor, KEY_OPTS),
  );
  // 줄 id 목록 — 순서가 그대로면 같은 배열을 유지한다. 스냅샷마다 새 배열을 주면 dnd-kit 이
  // 모든 줄을 다시 그려 memo 가 무의미해진다.
  const idsKey = panels.map((p) => p.id).join('|');
  const rowIds = useMemo(() => idsKey.split('|').filter(Boolean), [idsKey]);
  // 납기 날짜 차례와 어긋난 줄 — 잠그지 않고 색으로만 알린다
  const misordered = useMemo(() => misorderedIds(panels), [panels]);
  async function handleDragEnd({ active, over }) {
    if (!canDrag || !over || active.id === over.id) return;
    // 체크한 줄 중 하나를 끌면 체크한 줄 전부가 같이 간다 (2026-09-04 대표님)
    const nextVisible = moveMany(rowIds, sel, active.id, over.id);
    const next = applyVisibleOrder(
      orderPool.map((p) => p.id),
      rowIds,
      nextVisible,
    );
    try {
      await savePanelOrder(next);
    } catch (err) {
      console.error(err);
      toast('순서 저장에 실패했습니다', 'error', 0);
    }
  }
  const setField = (p, patch) => {
    if (!canEditCells) return;
    updatePanel(p.id, patch).catch((e) => {
      console.error(e);
      toast('저장에 실패했습니다. 다시 시도해 주세요.', 'error', 0);
    });
  };

  // ---- 엑셀식 날짜 채우기 (모서리 점을 잡고 아래로 끌면 같은 날짜가 채워진다) ----
  // 같은 날 잡힌 일정을 호기마다 하나씩 고르는 일이 잦아, 구매 품목표와 같은 방식으로 맞춘다.
  const [fill, setFill] = useState(null); // { field, value, start, end }

  // 화면에 보이는 행만 그린다.
  // 192대를 다 그리면 칸이 14,592개·입력칸 3,456개가 되어 탭 하나 누르는 데 3.4초가 걸렸다.
  // 위아래로 여유 몇 줄을 더 그려 두어 스크롤 중에 빈 칸이 보이지 않게 한다.
  const ROW_H = 53; // 행 높이(고정) — 이 값이 어긋나면 스크롤이 튄다
  const OVERSCAN = 6;
  const HEAD_H = 104; // 머리 3줄(36+36+32)이 sticky 로 덮는 높이
  const wrapRef = useRef(null);
  const measureRef = useRef(null);
  // 보이는 줄 범위만 상태로 둔다 — 스크롤마다 top 을 저장하면 범위가 그대로여도 표 전체가 다시 그려졌다
  const [win, setWin] = useState({ first: 0, last: OVERSCAN * 2 });
  const winRef = useRef(win);
  const lenRef = useRef(panels.length);
  lenRef.current = panels.length;
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    let raf = 0;
    // PC: 표 높이를 화면 남는 만큼으로 맞춰 표 안에서 스크롤한다(머리 3줄 고정·스크롤바가 늘 손 닿는 곳).
    // 태블릿·폰: 상단이 화면의 반을 먹어 표가 반 토막 나므로(2026-09-03 대표님) 자르지 않고
    // 다 펼쳐 페이지 전체를 스크롤한다. 보이는 줄만 그리는 계산도 페이지 스크롤 기준으로 바꾼다.
    const pageMode = () => window.matchMedia(PAGE_SCROLL_MQ).matches;
    const fit = () => {
      if (pageMode()) {
        el.style.maxHeight = 'none';
        return;
      }
      const top = el.getBoundingClientRect().top;
      el.style.maxHeight = `${Math.max(280, Math.round(window.innerHeight - top - 16))}px`;
    };
    const measure = () => {
      raf = 0;
      fit();
      let top;
      let height;
      if (pageMode()) {
        top = Math.max(0, -el.getBoundingClientRect().top);
        height = window.innerHeight || 900;
      } else {
        top = el.scrollTop;
        height = el.clientHeight || 900;
      }
      const first = Math.max(0, Math.floor((top - HEAD_H) / ROW_H) - OVERSCAN);
      const last = Math.min(lenRef.current, Math.ceil((top + height) / ROW_H) + OVERSCAN);
      if (first !== winRef.current.first || last !== winRef.current.last) {
        winRef.current = { first, last };
        setWin(winRef.current);
      }
    };
    measureRef.current = measure;
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    // 배너가 닫히는 등 위쪽 높이가 바뀌면 다시 맞춘다
    const ro = new ResizeObserver(onScroll);
    ro.observe(document.body);
    return () => {
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  // 줄 수가 바뀌면(검색·필터) 범위를 다시 잰다
  useEffect(() => {
    measureRef.current?.();
  }, [panels.length]);

  function startFill(e, field, value, startIndex) {
    e.preventDefault();
    e.stopPropagation();
    setFill({ field, value, start: startIndex, end: startIndex });
  }
  function fillEnter(idx) {
    setFill((f) => (f ? { ...f, end: idx } : f));
  }
  // 끌고 지나간 칸에만 색을 준다 — 행 전체가 아니라 그 열만
  function fillCls(field, row) {
    if (!fill || fill.field !== field) return '';
    const lo = Math.min(fill.start, fill.end);
    const hi = Math.max(fill.start, fill.end);
    return row >= lo && row <= hi ? ' cell-fill-on' : '';
  }

  useEffect(() => {
    if (!fill) return undefined;
    const done = () => {
      const lo = Math.min(fill.start, fill.end);
      const hi = Math.max(fill.start, fill.end);
      setFill(null);
      if (hi === lo) return; // 끌지 않고 클릭만 한 경우
      const [base, key] = fill.field.split(':');
      for (let i = lo; i <= hi; i++) {
        const p = panels[i];
        if (!p) continue;
        if (key) setField(p, { 자재입고일: { ...(p.자재입고일 || {}), [key]: fill.value } });
        else setField(p, { [base]: fill.value });
      }
    };
    window.addEventListener('mouseup', done);
    return () => window.removeEventListener('mouseup', done);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fill, panels]);

  // 「자재」 칸 = BOM 타입(형번) 고르기 — 모달이 아니라 표에서 (2026-09-03 대표님 「해당 위치 자재에서」).
  // 누르면 빈값 → 타입1 → 타입2 → 빈값 으로 돈다. 고르면 자재 글자와 BOM 연결(타입)이 같이 저장되고,
  // 아직 BOM 을 안 붙인 호기는 회사 기본 프로젝트(가장 많이 쓰는 것)로 붙는다.
  const defaultProjectId = useMemo(
    () => defaultBomProjectId(orderPool || panels, bomProjects, company),
    [orderPool, panels, bomProjects, company],
  );
  const pickVariant = async (p) => {
    if (!canEditCells) return;
    const { project, options } = variantOptionsFor(p, bomProjects, defaultProjectId);
    if (!project || options.length === 0) return;
    const curKey = p.bomLink?.variantKey || '';
    const keys = ['', ...options.map((o) => o.key)];
    const nextKey = keys[(keys.indexOf(curKey) + 1) % keys.length];
    const v = options.find((o) => o.key === nextKey) || null;
    // 타입을 바꾸면 그 타입 전용 줄이 화면에서 사라진다. 체크가 남아 있으면 통에서 가져온 몫이
    // 어느 집계에도 안 잡혀 조용히 증발하므로, 무엇이 사라지는지 먼저 알린다. 수량은 건드리지
    // 않고 자재 체크 화면에 보라 띠로 남는다 (2026-09-17 대표님 「그대로 두고 보라색 표시만」).
    // 필요한 자료는 «누를 때만» 읽는다 — 표에 상시 구독을 더하면 무거워진다.
    try {
      const [rows, mats] = await Promise.all([getBomBySite(project.id), getPanelMaterials(p.id)]);
      const plan = variantChangePlan(rows, curKey, nextKey, (r) => mats?.[r.box]?.[r.id]?.qty || 0);
      if (plan.leaving.length > 0) {
        const cur = options.find((o) => o.key === curKey)?.label || '타입 없음';
        const next = v ? v.label : '타입 없음';
        const list = plan.leaving
          .slice(0, 5)
          .map((x) => `· ${x.row.name || x.row.drawingNo} ${x.got}개 (${x.row.box})`)
          .join('\n');
        const more = plan.leaving.length > 5 ? `\n… 그 밖 ${plan.leaving.length - 5}줄` : '';
        const ok = await confirm(
          `${p.프로젝트 || '이 호기'} 의 타입을 「${cur}」 → 「${next}」 로 바꿉니다.\n\n` +
            `체크된 줄 ${plan.leaving.length}개(합 ${plan.leavingQty}개)가 지금 타입에서 빠집니다:\n${list}${more}\n\n` +
            `수량은 그대로 두고 자재 체크 화면에 보라색으로 표시됩니다. ` +
            `거기서 「취소」로 재고 통에 돌려주거나 「빼기 → 다른 호기로 빼기」로 넘기세요.\n\n계속할까요?`,
        );
        if (!ok) return;
      }
    } catch (err) {
      console.error('[타입 변경] 영향 확인 실패', err);
      // 확인을 못 해도 바꾸는 것 자체는 막지 않는다 — 다만 알린다
      toast('바뀌는 줄을 확인하지 못했습니다 — 자재 체크 화면에서 보라색 줄을 확인해 주세요', 'error');
    }
    setField(p, {
      자재: v ? v.label : '',
      bomLink: makeBomLink({
        projectId: project.id,
        projectName: project.name,
        variantKey: v ? v.key : '',
        variantLabel: v ? v.label : '',
      }),
    });
  };

  // 강제 종결 — 앞 공정이 안 끝났어도 출고완료로 닫는다 (2026-09-03 대표님). 다시 누르면 해제.
  const forceClose = async (p) => {
    if (!canEditCells) return;
    const closing = !p.출고완료;
    if (
      closing &&
      !(await confirm(
        `${p.프로젝트 || '이 호기'} 를 진행과 무관하게 종결(출고완료)하시겠습니까? 목록에서 「출고 숨김」 대상이 됩니다.`,
      ))
    )
      return;
    setField(p, {
      출고완료: closing,
      출고완료일: closing ? todayStr() : '',
      출고완료자: closing ? checkerName : '',
      강제종결: closing ? { at: todayStr(), by: checkerName } : null,
    });
  };
  // 기구제작 인라인 토글 (회사별 선택지 순환, 빈값 포함)
  const gigusOf = (p) => GIGU_MAKERS[p.회사] || [...GIGU_MAKERS['메티스'], ...GIGU_MAKERS['디에이치']];

  // BOX 자재입고 항목 토글 → 박스입고 + 체크일자 갱신 + 박스 상태 자동 산출
  const toggleBoxMat = async (p, box, k) => {
    if (!canEditCells) return;
    // 도급 자재는 손으로 켜지 않는다 — 발주서 입고·도급 배정이 채운다. 손으로 켜면 자재 체크 화면이
    // 계산값으로 도로 덮어써서 「켰는데 꺼져 있다」가 생겼다 (2026-09-05 대표님 안 B 0단계)
    if (k === '자재_도급') {
      toast('도급 자재는 「도급 배정」에서 자동으로 채워집니다', 'error');
      return;
    }
    const cur = boxMat(p, box);
    const on = !cur[k];
    // 켜진 칸을 지우기 전에 한 번 묻는다 — 자재 체크가 자동으로 찍은 날짜가 스치는 손에 지워졌고,
    // 다시 켜지면 그날 날짜로 새로 찍혀 원래 완료일이 사라졌다
    // (2026-10-16 대표님 「일정 자동등록인데 누르면 지워져버림」)
    if (!on) {
      const d = boxMatDate(p, box)[k];
      const label = k.replace('_', ' ');
      const ok = await confirm({
        title: '기록 지우기',
        message: `${p.프로젝트 || '이 호기'} ${box} 「${label}」${d ? ` ${mmdd(d)}` : ''} 기록을 지울까요?`,
      });
      if (!ok) return;
    }
    const nextMat = { ...cur, [k]: on };
    const nextBoxIn = { ...(p.박스입고 || {}), [box]: nextMat };
    const curDate = boxMatDate(p, box);
    const nextBoxDate = { ...(p.박스입고일자 || {}), [box]: { ...curDate, [k]: on ? todayStr() : '' } };
    const st = deriveBoxStatus(p, box, p.검수, nextMat);
    setField(p, {
      박스입고: nextBoxIn,
      박스입고일자: nextBoxDate,
      부품상태: { ...(p.부품상태 || {}), [box]: st },
    });
  };

  // 자재 출고 — 자재 현황 BOX 화면의 [자재 출고]와 같은 기록. 표에서도 바로 찍고 지운다 (2026-10-20 대표님).
  // 모자란 종류 수(short)는 자재 현황이 센다 — 표에서 찍으면 그 화면을 열 때 채워진다.
  const toggleMatOut = async (p, box) => {
    if (!canEditCells || noMatOut(p, box)) return;
    const cur = matOut(p, box);
    if (cur) {
      const ok = await confirm({
        title: '기록 지우기',
        message: `${p.프로젝트 || '이 호기'} ${box} 「자재 출고」 ${mmdd(cur.at)} 기록을 지울까요?`,
      });
      if (!ok) return;
    }
    setField(p, {
      자재출고: { ...(p.자재출고 || {}), [box]: cur ? null : { at: todayStr(), by: checkerName || '' } },
    });
  };

  // 엑셀에서 한 열을 긁어 붙여넣기 — 누른 칸부터 아래로 채운다.
  // 줄이 표의 행보다 많으면 그만큼 판넬을 새로 만들어 이어 붙인다 (2026-08-12 대표님).
  // 날짜로 다룰 열인지 — 나머지(프로젝트·호기·자재)는 글자 그대로 넣는다
  const isDateField = (f) => f === '납기' || f === '턴온' || f === '자재입고' || AFTER_TURNON_KEYS.includes(f);

  const pasteColumn = async (e, field, startRow, toPatch) => {
    if (!canEditCells) return;
    const text = e.clipboardData?.getData('text/plain') || '';
    const lines = splitPasted(text);
    if (lines.length <= 1) return; // 한 줄이면 평소대로 그 칸에만 붙는다
    e.preventDefault();

    const values = mapPastedValues(lines, { type: isDateField(field) ? 'date' : 'text' });
    if (values.length === 0) {
      toast('붙여넣은 내용에서 넣을 값을 찾지 못했습니다', 'error');
      return;
    }

    // 기존 행에 덮을 것과, 모자라 새로 만들 것을 갈라 담아 한 번에 쓴다.
    // 줄마다 저장하면 왕복도 그만큼이고 표가 매번 다시 그려져 굼뜨다.
    const updates = [];
    const creates = [];
    const createdIndex = new Map(); // 붙여넣기 줄 → creates 안 자리
    for (const { index, value } of values) {
      const row = panels[startRow + index];
      const patch = toPatch ? toPatch(row || emptyPanel({ 회사: company }), value) : { [field]: value };
      if (field === '정역' && dirLocked(row)) continue; // 번호로 정해지는 호기는 붙여넣어도 그대로
      if (row?.id) {
        updates.push({ id: row.id, patch });
      } else {
        const at = startRow + index - panels.length;
        if (createdIndex.has(at)) {
          Object.assign(creates[createdIndex.get(at)], patch);
        } else {
          createdIndex.set(at, creates.length);
          creates.push(emptyPanel({ 회사: company, ...patch }));
        }
      }
    }
    try {
      await bulkWritePanels({ creates, updates });
      const n = updates.length + creates.length;
      toast(
        `${isDateField(field) ? field : field} ${n}개 행에 붙여넣었습니다` +
          (creates.length ? ` (호기 ${creates.length}대 추가)` : ''),
      );
    } catch (err) {
      console.error(err);
      toast('붙여넣기 저장 중 오류가 발생했습니다', 'error', 0);
    }
  };

  // 칸 컴포넌트는 전부 파일 최상위에 있다(아래). 여기서는 최신 핸들러를 담은 «고정된» api 객체만 넘긴다.
  // 표 안에서 컴포넌트를 만들면 저장(스냅샷) 한 번마다 칸 1,700개가 전부 새로 만들어져
  // 태블릿에서 클릭 한 번에 1.2~1.7초가 걸렸다 (2026-09-03 실측).
  const apiRef = useRef(null);
  apiRef.current = {
    canEditCells,
    setField,
    pasteColumn,
    fillEnter,
    startFill,
    fillCls,
    toggleBoxMat,
    toggleMatOut,
    company,
    forceClose,
    pickVariant,
    gigusOf,
    onOpen,
    onRemove,
    onMaterials,
    toggleCheck,
    canEdit,
  };
  const api = useMemo(() => {
    const call =
      (k) =>
      (...args) =>
        apiRef.current[k] && apiRef.current[k](...args);
    return {
      setField: call('setField'),
      pasteColumn: call('pasteColumn'),
      fillEnter: call('fillEnter'),
      startFill: call('startFill'),
      fillCls: call('fillCls'),
      toggleBoxMat: call('toggleBoxMat'),
      toggleMatOut: call('toggleMatOut'),
      forceClose: call('forceClose'),
      pickVariant: call('pickVariant'),
      gigusOf: call('gigusOf'),
      onOpen: call('onOpen'),
      onRemove: call('onRemove'),
      onMaterials: call('onMaterials'),
      toggleCheck: call('toggleCheck'),
      get canEdit() {
        return apiRef.current.canEdit;
      },
      get canEditCells() {
        return apiRef.current.canEditCells;
      },
      get company() {
        return apiRef.current.company;
      },
    };
  }, []);
  // 날짜 채우기 드래그 — 범위에 든 줄만 다시 그리게 줄마다 「지금 채우는 열」을 넘긴다
  const fillFieldFor = (idx) => {
    if (!fill) return '';
    const lo = Math.min(fill.start, fill.end);
    const hi = Math.max(fill.start, fill.end);
    return idx >= lo && idx <= hi ? fill.field : '';
  };

  return (
    <DndContext sensors={dndSensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      {/* 고른 것 처리 바 — 켜져 있고 고른 줄이 있을 때만 표 위에 나온다 */}
      {selectable && picked.length > 0 && (
        <div className="sel-bar">
          <span className="sel-count">
            <strong>{picked.length}</strong>건 골랐습니다
          </span>
          <button type="button" className="btn btn-sm btn-danger" onClick={removePicked} disabled={removing}>
            <Icon name="trash" className="btn-ic" />
            선택 삭제
          </button>
          <button type="button" className="btn btn-sm btn-outline" onClick={() => setSel(new Set())}>
            선택 해제
          </button>
        </div>
      )}
      <div className={`mx-wrap card${editMode ? '' : ' editmode-off'}`} ref={wrapRef}>
        <table className="mx-table">
          <thead>
            {/* 1행: BOX 그룹 (non-MP는 leaf 5 + 불량 + 상태 = 7칸) */}
            <tr className="mx-group-row">
              <th scope="col" className="mx-sticky" colSpan={6}>
                기본
              </th>
              {MATRIX_BOXES.map((b) => (
                <th
                  scope="col"
                  key={b}
                  colSpan={
                    MATERIAL_ONLY_BOXES.includes(b)
                      ? 1
                      : isLiteBox(company, b)
                        ? JAIP.length + 1 // 자재 + 자재 출고만 (메티스 ROBOT·MP)
                        : b === 'MP'
                          ? JAIP.length + 1 + MP_DEFECT_ITEMS.length + 1
                          : JAIP.length + 1 + 3
                  }
                >
                  {b}
                </th>
              ))}
              <th scope="col" colSpan={2 + AFTER_TURNON.length}>
                일정
              </th>
              <th scope="col" colSpan={canEdit ? 3 : 2}>
                판정
              </th>
            </tr>
            {/* 2행: 자재 그룹(판금·하네스·자재) + 불량·상태 — 하위 없는 칸은 rowSpan 2 */}
            <tr className="mx-sub-row">
              {/* (2026-09-05 No 열 표준) */}
              <th scope="col" className="mx-sticky col-no" rowSpan={2}>
                No
              </th>
              <th scope="col" className="mx-sticky mx-c1" rowSpan={2}>
                프로젝트
              </th>
              <th scope="col" rowSpan={2}>
                정역
              </th>
              <th scope="col" rowSpan={2}>
                자재
              </th>
              <th scope="col" rowSpan={2}>
                CHUCK
              </th>
              <th scope="col" rowSpan={2}>
                기구
              </th>
              {MATRIX_BOXES.map((b) =>
                MATERIAL_ONLY_BOXES.includes(b) ? (
                  // 준비작업·LOCAL — 자재 사급 한 칸만. 두 칸이 나란히 「자재 사급 · 자재 사급」으로 읽혀
                  // 어느 BOX 것인지 위에 작게 적는다 (2026-09-28 점검)
                  <th scope="col" key={b} className="mx-sub-th mx-box-start" rowSpan={2}>
                    <span className="mx-sub-owner">{b === '준비작업' ? '준비' : b}</span>
                    자재 사급
                  </th>
                ) : (
                  <Fragment key={b}>
                    {JAIP_GROUPS.map((g, gi) =>
                      g.leaves.length === 1 ? (
                        <th
                          scope="col"
                          key={g.key}
                          className={`mx-sub-th ${gi === 0 ? 'mx-box-start' : 'mx-grp-start'}`}
                          rowSpan={2}
                        >
                          {g.label}
                        </th>
                      ) : (
                        <th
                          scope="col"
                          key={g.key}
                          className={`mx-sub-th ${gi === 0 ? 'mx-box-start' : 'mx-grp-start'}`}
                          colSpan={g.leaves.length + (g.key === '자재' ? 1 : 0)}
                        >
                          {g.label}
                        </th>
                      ),
                    )}
                    {/* MP 불량은 항목마다 칸을 둔다 — 창 안에서 항목을 고르지 않고 그 칸을 눌러 바로 등록
                      (2026-10-16 대표님 「Mp 항목선택은 안에서 하지말고 이전처럼 밖으로 빼서 항목마다 눌러서 불량등록」) */}
                    {isLiteBox(company, b) ? null : b === 'MP' ? (
                      MP_DEFECT_ITEMS.map((k, ki) => (
                        <th
                          scope="col"
                          key={k}
                          className={`mx-sub-th mx-mpitem-th${ki === 0 ? ' mx-grp-start' : ''}`}
                          rowSpan={2}
                        >
                          {k}
                        </th>
                      ))
                    ) : (
                      <th scope="col" className="mx-sub-th mx-grp-start" rowSpan={2}>
                        불량
                      </th>
                    )}
                    {!isLiteBox(company, b) && (
                      <th scope="col" className="mx-sub-th" rowSpan={2}>
                        상태
                      </th>
                    )}
                    {/* 내보내기 전 다섯 면을 찍어 남긴다 (2026-08-22 대표님).
                      「출고사진」 네 글자가 54px 을 넘어 옆 칸과 겹쳐 이 칸만 넓게 잡는다.
                      MP 는 실물 BOX 가 아니라 출고사진이 없다 (2026-10-15 대표님) */}
                    {b !== 'MP' && !isLiteBox(company, b) && (
                      <th scope="col" className="mx-sub-th mx-ship-th" rowSpan={2}>
                        출고사진
                      </th>
                    )}
                  </Fragment>
                ),
              )}
              {/* 자재 납기(발주)와 헷갈려 「판넬납기」로 부른다 — 저장 필드명은 납기 그대로 */}
              <th scope="col" rowSpan={2}>
                판넬납기
              </th>
              <th scope="col" rowSpan={2}>
                턴온
              </th>
              {/* 턴온 뒤 마무리 일정 — 조정부터 출하까지 현장 흐름 순서 (2026-08-12 대표님) */}
              {AFTER_TURNON.map((f) => (
                <th scope="col" key={f.key} rowSpan={2}>
                  {f.label}
                </th>
              ))}
              <th scope="col" rowSpan={2}>
                진행
              </th>
              <th scope="col" rowSpan={2}>
                상태
              </th>
              {canEdit && (
                <th scope="col" rowSpan={2}>
                  작업
                </th>
              )}
            </tr>
            {/* 3행: 하네스·자재 하위 leaf — MP 도 같은 칸 (2026-10-15) */}
            <tr className="mx-sub-row mx-leaf-row">
              {MATRIX_BOXES.map((b) => (
                <Fragment key={b}>
                  {MATERIAL_ONLY_BOXES.includes(b)
                    ? null
                    : JAIP_GROUPS.filter((g) => g.leaves.length > 1).flatMap((g, gi) => [
                        ...g.leaves.map((l, li) => (
                          <th
                            scope="col"
                            key={`${b}-${l.key}`}
                            className={`mx-sub-th${gi === 0 && li === 0 ? ' mx-grp-start' : ''}`}
                          >
                            {l.label}
                          </th>
                        )),
                        // 「자재」 묶음 끝에 「출고」 — 위 묶음 이름과 이어 「자재 출고」로 읽힌다.
                        // 「출고사진」과 떨어뜨리려 자재 안에 둔다 (검토 3종 2026-10-20)
                        ...(g.key === '자재'
                          ? [
                              <th scope="col" key={`${b}-matout`} className="mx-sub-th">
                                출고
                              </th>,
                            ]
                          : []),
                      ])}
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            <SortableContext items={rowIds} strategy={verticalListSortingStrategy}>
              {win.first > 0 && <tr style={{ height: win.first * ROW_H }} aria-hidden="true" />}
              {panels.slice(win.first, win.last).map((p, i) => {
                const idx = win.first + i;
                return (
                  <MatrixRow
                    key={p.id}
                    p={p}
                    idx={idx}
                    mis={misordered.has(p.id)}
                    canDrag={canDrag}
                    selectable={selectable}
                    checked={sel.has(p.id)}
                    canEdit={canEdit}
                    canEditCells={canEditCells}
                    canDefect={canDefect}
                    hasMaterials={!!onMaterials}
                    shortN={shortByPanel[p.id] || null}
                    bomProjects={bomProjects}
                    defaultProjectId={defaultProjectId}
                    fillField={fillFieldFor(idx)}
                    api={api}
                  />
                );
              })}
              {win.last < panels.length && (
                <tr style={{ height: (panels.length - win.last) * ROW_H }} aria-hidden="true" />
              )}
            </SortableContext>
          </tbody>
        </table>
      </div>
    </DndContext>
  );
}

// 한 줄 — 바뀐 줄만 다시 그린다(memo). 판넬 객체는 구독 쪽에서 바뀐 문서만 새로 만들어 주므로
// 다른 줄은 같은 객체가 그대로 와서 건너뛴다.
const MatrixRow = memo(function MatrixRow({
  p,
  idx,
  mis,
  canDrag,
  selectable, // 줄 고르기 체크박스를 보일지
  checked, // 이 줄을 골랐는지 (Set 이 아니라 참·거짓만 넘겨 memo 를 지킨다)
  canEdit, // 작업 열(상세·종결)
  canEditCells, // 칸 수정 — 잠금을 푼 동안만
  canDefect,
  hasMaterials,
  shortN = null, // { paid, free } — 도급·사급 부족 줄 수
  bomProjects,
  defaultProjectId,
  fillField, // 날짜 채우기 드래그 범위에 든 줄이면 그 열 이름 — 아니면 ''
  api,
}) {
  void fillField; // 값 자체는 안 쓰고, 바뀔 때 다시 그리게 하는 신호
  const oc = OVERALL_CFG[p.overallStatus] || OVERALL_CFG['대기중'];
  const dd = getDday(p.납기);
  const isDone = p.overallStatus === '출고완료' || p.overallStatus === '출고숨김';
  const urg = dd >= 0 && dd <= 3 && !isDone;
  const od = dd < 0 && !isDone;
  return (
    <SortableTr
      key={p.id}
      id={p.id}
      disabled={!canDrag}
      className={`${od ? 'mx-od' : urg ? 'mx-urg' : ''}${mis ? ' mx-misorder' : ''}${checked ? ' is-checked' : ''}`}
    >
      {({ handleProps }) => (
        <>
          <td className="mx-sticky col-no" title={mis ? '납기 날짜 차례와 다릅니다' : undefined}>
            <span className="mx-no-wrap">
              {canDrag && (
                <button
                  type="button"
                  className="mx-drag"
                  title="끌어서 순서 이동"
                  aria-label="끌어서 순서 이동"
                  {...handleProps}
                />
              )}
              {/* 골라서 한 번에 지우기 — 「순서·삭제」를 켠 동안만 */}
              {selectable && (
                <input
                  type="checkbox"
                  className="sel-check"
                  checked={checked}
                  onChange={() => api.toggleCheck(p.id)}
                  aria-label={`${p.프로젝트 || '이 호기'} 고르기`}
                />
              )}
              {idx + 1}
            </span>
          </td>
          {/* 엑셀처럼 표에서 바로 고친다 — 모달을 거치지 않는다 (2026-08-12 대표님).
        프로젝트명(YS-TEPS1026033) 한 칸만 둔다 — 칸을 쪼개면 이름이 잘린다. */}
          <td className="mx-sticky mx-c1 mx-proj">
            <div className="mx-proj-wrap">
              {canEditCells ? (
                <Txt api={api} p={p} field="프로젝트" rowIndex={idx} className="mx-proj-input" />
              ) : (
                <ProjectName name={p.프로젝트} className="mx-proj-name" />
              )}
              {/* 구성품 입고 체크 — BOX 마다 두지 않고 호기당 하나 (2026-09-03 대표님
            「개별로 두지말고 프로젝트 명 칸 옆에」). BOM 을 연결한 호기만 */}
              {hasMaterials && p.bomLink?.projectId && (
                <button
                  type="button"
                  className={`mx-mat-btn${shortN ? ' has-short' : ''}`}
                  title={
                    shortN
                      ? `도급 ${shortN.paid}줄 · 사급 ${shortN.free}줄 부족 — 구성품 입고 체크`
                      : '구성품 입고 체크 (BOM)'
                  }
                  aria-label="구성품 입고 체크"
                  onClick={(e) => {
                    e.stopPropagation();
                    api.onMaterials(p.id);
                  }}
                >
                  <Icon name="list" />
                  {/* 도급(빨강)·사급(주황)을 따로 (2026-09-05 대표님) */}
                  {shortN && (
                    <b className="mx-mat-short">
                      {shortN.paid > 0 && <span className="is-paid">{shortN.paid}</span>}
                      {shortN.free > 0 && <span className="is-free">{shortN.free}</span>}
                    </b>
                  )}
                </button>
              )}
            </div>
          </td>
          <CycleCell
            api={api}
            p={p}
            field="정역"
            options={DIR_CYCLE}
            rowIndex={idx}
            className="mx-cell mx-dir"
            locked={dirLocked(p)}
            title={
              dirLocked(p) ? '호기 번호 홀짝으로 정해집니다 (짝수 정 · 홀수 역)' : '클릭: 정 / 역 전환 · 붙여넣기 가능'
            }
            render={(v) =>
              v ? (
                <span className={`dir-badge ${v === '정' ? 'jung' : 'yeok'}`}>{v}</span>
              ) : (
                <span className="mx-cell-empty">·</span>
              )
            }
          />
          {(() => {
            const { options } = variantOptionsFor(p, bomProjects, defaultProjectId);
            const label = variantLabelOf(p);
            const linked = !!p.bomLink?.variantKey;
            // 타입 목록이 없는 회사(BOM 미등록)는 예전처럼 글자로 적는다
            if (options.length === 0)
              return (
                <td className="mx-cell mx-jaje">
                  {canEditCells ? (
                    <Txt api={api} p={p} field="자재" rowIndex={idx} className="mx-text-input" />
                  ) : (
                    p.자재 || ''
                  )}
                </td>
              );
            return (
              <td
                className="mx-cell mx-jaje mx-variant"
                style={{ cursor: canEditCells ? 'pointer' : 'default' }}
                onClick={() => api.pickVariant(p)}
                tabIndex={canEditCells ? 0 : -1}
                title={`클릭: 타입 전환 (${options.map((o) => o.label).join(' → ')} → 빈값)`}
              >
                {label ? (
                  <span className={`mx-variant-badge${linked ? '' : ' is-text'}`}>{label}</span>
                ) : (
                  <span className="mx-cell-empty">·</span>
                )}
              </td>
            );
          })()}
          <td className="mx-cell mx-chuck">
            {canEditCells ? (
              <Txt api={api} p={p} field="CHUCK" rowIndex={idx} className="mx-text-input" />
            ) : (
              p.CHUCK || ''
            )}
          </td>
          <CycleCell
            api={api}
            p={p}
            field="기구제작"
            options={['', ...api.gigusOf(p)]}
            rowIndex={idx}
            className="mx-cell mx-gigu"
            title="클릭: 기구제작 선택 · 붙여넣기 가능"
            render={(v) => (v ? <span className="mx-gigu-badge">{v}</span> : <span className="mx-cell-empty">·</span>)}
          />
          {MATRIX_BOXES.map((b) => {
            if (MATERIAL_ONLY_BOXES.includes(b)) {
              // 준비작업·LOCAL — 자재 사급 한 칸 (2026-09-05 대표님)
              const on = !!boxMat(p, b).자재_사급;
              const dt = boxMatDate(p, b).자재_사급;
              return (
                <td
                  key={b}
                  className="mx-cell mx-boxmat mx-box-start"
                  style={{ cursor: canEditCells ? 'pointer' : 'default' }}
                  onClick={() => api.toggleBoxMat(p, b, '자재_사급')}
                  title={`${b} 자재 사급`}
                >
                  {on ? <span className="mx-tag is-done">{mmdd(dt) || <Icon name="check" />}</span> : ''}
                </td>
              );
            }
            const mat = boxMat(p, b);
            const matDate = boxMatDate(p, b);
            const defect = boxHasDefect(p.검수, b);
            const defectDone = !defect && boxDefectResolved(p.검수, b);
            const st = deriveBoxStatus(p, b);

            return (
              <BoxGroup
                key={b}
                mat={mat}
                matDate={matDate}
                defect={defect}
                defectDone={defectDone}
                defectDate={boxDefectDate(p.검수, b)}
                doneDate={boxDoneDate(p, b)}
                st={st}
                canEdit={canEditCells}
                onMat={(k) => api.toggleBoxMat(p, b, k)}
                lite={isLiteBox(api.company, b)}
                out={matOut(p, b)}
                outOff={noMatOut(p, b)}
                onOut={() => api.toggleMatOut(p, b)}
                canDefect={canDefect}
                onDefect={() => api.onOpen(p.id, 'defect', b)}
                noShip={b === 'MP'}
                mpItems={b === 'MP' ? { open: mpSubDefects(p.검수), done: mpSubResolved(p.검수) } : null}
                onItemDefect={(k) => api.onOpen(p.id, 'defect', b, k)}
                shipCount={shipPhotoCount(p, b)}
                onShip={() => api.onOpen(p.id, 'ship', b)}
              />
            );
          })}
          <Dt api={api} row={idx} p={p} field="납기" />
          <Dt api={api} row={idx} p={p} field="턴온" />
          {AFTER_TURNON.map((f) => (
            <Dt api={api} row={idx} key={f.key} p={p} field={f.key} />
          ))}
          <td className="mx-cell mx-prog">
            <div className="mx-prog-wrap">
              <div className="mx-prog-track">
                <div
                  className={`mx-prog-fill${p.progress >= 100 ? ' is-done' : ''}`}
                  style={{ width: `${Math.min(100, Number(p.progress) || 0)}%` }}
                />
              </div>
              <span className="mx-prog-num">{p.progress}%</span>
            </div>
          </td>
          <td className="mx-cell">
            <span className="badge badge-sm" style={{ background: oc.bg, color: oc.fg }}>
              {p.overallStatus}
            </span>
          </td>
          {canEdit && (
            <td className="mx-cell mx-actions">
              {/* PC 표에는 기본정보(BOM 연결·비고·일정)를 여는 길이 불량·출고 칸뿐이었다.
            상세를 바로 여는 버튼을 둔다 (2026-09-03 대표님 「호기별 자재」 ②) */}
              <button
                type="button"
                className={`btn btn-sm ${p.출고완료 ? 'btn-outline' : 'btn-outline mx-close-btn'}`}
                onClick={() => api.forceClose(p)}
                title={p.출고완료 ? '종결(출고완료)을 해제' : '앞 공정과 무관하게 종결(출고완료)'}
              >
                {p.출고완료 ? '종결 해제' : '종결'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => api.onOpen(p.id, 'info')}
                title="기본정보 · BOM 연결"
              >
                상세
              </button>
              {/* 행별 삭제 버튼은 뺐다 — 삭제는 「순서·삭제」 켜고 체크 → 선택 삭제 (2026-09-04 대표님) */}
            </td>
          )}
        </>
      )}
    </SortableTr>
  );
});

// 불량 칸 — 모든 BOX 가 같은 한 벌을 쓴다(MP 포함, 2026-09-28 대표님 「Mp에 불량등록이 안됨」)
function DefectCell({ defect, defectDone, defectDate, canDefect, onDefect }) {
  return (
    <td
      className="mx-cell mx-boxdefect mx-dcell mx-grp-start"
      style={{ cursor: 'pointer' }}
      onClick={canDefect ? onDefect : undefined}
      title={
        defect ? '미해결 불량 (클릭: 상세)' : defectDone ? '불량 처리완료 (클릭: 상세)' : '불량 기록/사진 (클릭: 상세)'
      }
    >
      {defect ? (
        <span className="mx-tag is-defect">{mmdd(defectDate) || <Icon name="close" />}</span>
      ) : defectDone ? (
        <span className="mx-tag is-done">
          <Icon name="check" />
        </span>
      ) : (
        ''
      )}
    </td>
  );
}

// 자재 출고 — 초록: 다 챙겨 나감 · 주황 「·3」: 3종 모자란 채로 나감(자재 현황에서 체크하면 다시 센다).
// 메티스 짝수 호기의 ROBOT·MP 는 자재 출고가 없어 빈칸으로 둔다 (2026-10-20 대표님)
function MatOutCell({ out, off, canEdit, onOut }) {
  if (off) return <td className="mx-cell mx-boxmat mx-dcell mx-matout is-off" title="이 호기는 자재 출고 없음" />;
  const short = out?.short > 0 ? out.short : 0;
  return (
    <td
      className="mx-cell mx-boxmat mx-dcell mx-matout"
      style={{ cursor: canEdit ? 'pointer' : 'default' }}
      onClick={onOut}
      title={
        out
          ? `자재 출고 ${out.at}${out.by ? ` · ${out.by}` : ''}${short ? ` — ${short}종 모자란 채로 나감` : ''}`
          : '자재 출고'
      }
    >
      {out ? (
        <span className={`mx-tag ${short ? 'is-short' : 'is-done'}`}>
          {mmdd(out.at)}
          {/* 54px 칸에 「10-20 ·3」은 넘친다 — 모자란 수는 꼬리표 위 작은 숫자로 */}
          {short ? <b className="mx-short-n">{short}</b> : null}
        </span>
      ) : (
        ''
      )}
    </td>
  );
}

// 각 자재 그룹의 첫 leaf = 그룹 경계(좌측 구분선)
const GRP_START = new Set(JAIP_GROUPS.map((g) => g.leaves[0].key));

// BOX 하위: 판금 · 하네스{사급·제작} · 자재{사급·도급} · 불량 · 상태 — 체크 시 일자(MM-DD)
function BoxGroup({
  canDefect,
  mat,
  matDate,
  defect,
  defectDone,
  defectDate,
  doneDate,
  st,
  canEdit,
  onMat,
  onDefect,
  shipCount,
  onShip,
  noShip,
  mpItems,
  onItemDefect,
  lite,
  out,
  outOff,
  onOut,
}) {
  return (
    <>
      {JAIP.map((k, ki) => {
        const on = !!mat[k];
        return (
          <td
            key={k}
            // BOX가 바뀌는 첫 칸은 굵게, BOX 안의 자재 그룹 경계는 얇게 — 두 단계로 구분한다
            className={`mx-cell mx-boxmat mx-dcell${ki === 0 ? ' mx-box-start' : GRP_START.has(k) ? ' mx-grp-start' : ''}`}
            style={{ cursor: canEdit ? 'pointer' : 'default' }}
            onClick={() => onMat(k)}
            title={k}
          >
            {on ? <span className="mx-tag is-done">{mmdd(matDate[k]) || <Icon name="check" />}</span> : ''}
          </td>
        );
      })}
      <MatOutCell out={out} off={outOff} canEdit={canEdit} onOut={onOut} />
      {/* 메티스 ROBOT·MP 는 자재까지만 — 불량·상태·출고사진 칸이 없다 (2026-10-20 대표님) */}
      {lite ? null : mpItems ? (
        MP_DEFECT_ITEMS.map((k, ki) => {
          const open = k in mpItems.open;
          const done = !open && mpItems.done.has(k);
          return (
            <td
              key={k}
              className={`mx-cell mx-boxdefect mx-dcell${ki === 0 ? ' mx-grp-start' : ''}`}
              style={{ cursor: canDefect ? 'pointer' : 'default' }}
              onClick={canDefect ? () => onItemDefect(k) : undefined}
              title={`MP · ${k} — ${open ? '미해결 불량' : done ? '불량 처리완료' : '불량 등록'} (클릭)`}
            >
              {open ? (
                <span className="mx-tag is-defect">{mmdd(mpItems.open[k]) || <Icon name="close" />}</span>
              ) : done ? (
                <span className="mx-tag is-done">
                  <Icon name="check" />
                </span>
              ) : (
                ''
              )}
            </td>
          );
        })
      ) : (
        <DefectCell
          defect={defect}
          defectDone={defectDone}
          defectDate={defectDate}
          canDefect={canDefect}
          onDefect={onDefect}
        />
      )}
      {!lite && (
        <td className="mx-cell mx-boxstate mx-dcell" title={st}>
          {st === '완료' ? (
            <span className="mx-tag is-done">{mmdd(doneDate) || <Icon name="check" />}</span>
          ) : st === '문제' ? (
            <span className="mx-tag is-defect">{mmdd(defectDate) || <Icon name="close" />}</span>
          ) : st === '진행중' ? (
            <span className="mx-tag is-progress">진행</span>
          ) : (
            ''
          )}
        </td>
      )}
      {!noShip && !lite && (
        <td
          className="mx-cell mx-boxship mx-dcell"
          style={{ cursor: 'pointer' }}
          onClick={onShip}
          title={
            shipCount > 0 ? `출고사진 ${shipCount}/5 (클릭: 보기·등록)` : '출고사진 등록 (전면·후면·좌측·우측·상부)'
          }
        >
          {shipCount > 0 ? (
            <span className="mx-tag is-done mx-ship-count">{shipCount}/5</span>
          ) : (
            <Icon name="image" className="mx-ship-empty" />
          )}
        </td>
      )}
    </>
  );
}
