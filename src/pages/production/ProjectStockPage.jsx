import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Icon from '../../components/common/Icon';
import Modal from '../../components/common/Modal';
import Select from '../../components/common/Select';
import RangeSelect from '../../components/common/RangeSelect';
import ViewSwitch from '../../components/common/ViewSwitch';
import GroupImportModal from './GroupImportModal';
import { useAuth } from '../../contexts/useAuth';
import { useDialog } from '../../components/common/useDialog';
import { subscribePanels, bulkWritePanels } from '../../services/productionService';
import { subscribeAllMaterials } from '../../services/panelMaterialsService';
import { subscribeFreeStock } from '../../services/freeStockService';
import { subscribeStock, setGroupMemo } from '../../services/stockService';
import MemoCell from '../../components/common/MemoCell';
import { subscribePaidSetSettings } from '../../services/paidSetService';
import { subscribePurchaseItems } from '../../services/purchaseService';
import { ledgerOn } from '../../domain/stockLedger';
import { getBomBySite, getBomProjectById } from '../../services/bomService';
import {
  receiveProjectStock,
  cancelProjectStock,
  runDistribution,
  undoDistribution,
} from '../../services/projectStockService';
import { rowsForPanel, defaultBomProjectId } from '../../domain/panelBom';
import { variantForType } from '../../domain/scheduleSync';
import { projectGroupsOf } from '../../domain/projectGroup';
import {
  groupItems,
  groupItemsByBox,
  periodIn,
  groupTally,
  groupAvail,
  groupLeft,
  distributePlan,
  distributionsOf,
  boxShortOf,
  boxNeedOf,
  pickOf,
  isMadeGroupRow,
} from '../../domain/projectStock';
import { MATRIX_BOXES } from '../../domain/production';
import { isMade } from '../../domain/itemKind';

// 이 화면 BOX 차례 — 준비작업을 LOCAL 앞에 (2026-11-06 대표님 「준비작업 로컬 위치 변경」)
const BOX_ORDER = ['준비작업', 'LOCAL', ...MATRIX_BOXES.filter((b) => b !== '준비작업' && b !== 'LOCAL')];
import { useArrived } from '../../utils/useArrived';
import { useFillHeight } from '../../utils/useFillHeight';
import { isFinePointer } from '../../utils/finePointer';
import { exportXlsx } from '../../utils/exportXlsx';
import { getToday, fmtShort, fmtLong, formatDate } from '../../utils/dateUtils';

// 프로젝트 재고 — 디에이치 사급을 프로젝트(묶음) 단위로 받고, 호기 분배는 따로 누른다
// (2026-11-05 대표님 「프로젝트단위로 입고된 수량 입력하면 분배되는 방식, 수량은 디에이치 사급재고통으로」).
// 받은 수량은 디에이치 사급 통 하나에 들어가고, 기록에 프로젝트 꼬리표가 붙는다(domain/projectStock.js).
const won = (n) => Number(n || 0).toLocaleString('ko-KR');
const when = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export default function ProjectStockPage({ company }) {
  const { userProfile } = useAuth();
  const me = userProfile?.name || '';
  const { toast, confirm } = useDialog();
  const [panels, setPanels] = useState([]);
  const [materials, setMaterials] = useState({});
  const [stock, setStock] = useState({});
  const [bomRows, setBomRows] = useState({}); // { projectId: rows }
  const { take, has } = useArrived();
  useEffect(() => subscribePanels(take('panels', setPanels)), [take]);
  useEffect(() => subscribeAllMaterials(take('materials', setMaterials)), [take]);
  useEffect(() => subscribeFreeStock(company, take('stock', setStock)), [company, take]);
  // 판금 — 기록 꼬리표로만 센다(통 수량은 안 씀). 도급과 같은 통(paidStock) (2026-11-18 대표님 「디에이치 판금도 프로젝트단위로」)
  const [madeStock, setMadeStock] = useState({});
  useEffect(() => subscribeStock('paid', company, take('made', setMadeStock)), [company, take]);
  const [sp, setSp] = useSearchParams();
  // 갈래 — 자재(사급) | 판금. 첫 화면부터 따로 본다 (2026-11-18 대표님 「프로젝트 재고에서 자재 판금 페이지 따로」 ·
  // 「한 탭, 첫 화면부터 전환」). 주소(?pk=made)에 두어 프로젝트를 골랐다 돌아와도 같은 갈래
  const kind = sp.get('pk') === 'made' ? 'made' : 'free';
  const setKind = (v) => {
    const q = new URLSearchParams(sp);
    if (v === 'made') q.set('pk', 'made');
    else q.delete('pk');
    setSp(q);
  };
  const isMadeKind = kind === 'made';
  // 판금 통이 실값(굳힘)이면 사급처럼 통 +/− · 꺼내 쓸 수 있는 수 = 프로젝트 남음과 통 실물 중 작은 쪽.
  // 아니면 기록 꼬리표로만 (2026-11-18 대표님 「사급처럼 통에 채움」)
  const [settings, setSettings] = useState({});
  useEffect(() => subscribePaidSetSettings(take('settings', setSettings)), [take]);
  const madeLedger = ledgerOn(settings, company, 'made');
  const madeAvail = (doc, g) => (madeLedger ? groupAvail(doc, g) : groupLeft(doc, g));
  // 분류 — 품목 마스터 값 (호기 자재 체크와 같은 출처)
  const [master, setMaster] = useState([]);
  useEffect(() => subscribePurchaseItems(setMaster), []);
  const masterMap = useMemo(() => Object.fromEntries(master.map((m) => [m.id, m])), [master]);
  const catOf = (r) => masterMap[r.itemId]?.category || r.category || '';
  // 도번 — 품목 마스터 우선 (BOM 줄에 도번이 빈 품목이 있다). IOPN 번호로 대신 채우지 않는다 (2026-12-04)
  const drawOf = (r) => masterMap[r.itemId]?.drawingNo || r.drawingNo || '';
  // 비고 — 프로젝트 × 품목. 그 갈래 통 문서의 groupMemo[프로젝트] (사급 → 사급 통, 판금 → 판금 통)
  const memoOf = (r) => stockOf[r.itemId]?.groupMemo?.[pick] || '';
  const saveMemo = (r, v) =>
    setGroupMemo(
      isMadeKind ? 'paid' : 'free',
      company,
      { itemId: r.itemId, code: r.code, name: r.name, spec: r.spec, unit: r.unit, drawingNo: drawOf(r) },
      pick,
      v,
      { by: me },
    ).catch(() => toast('비고 저장 실패', 'error', 0));
  const stockOf = isMadeKind ? madeStock : stock;
  const rowPick = pickOf(kind);

  const companyPanels = useMemo(() => panels.filter((p) => p.회사 === company), [panels, company]);
  const groups = useMemo(() => projectGroupsOf(companyPanels), [companyPanels]);
  const anyGroup = groups.length > 0;
  // 숨김 — 이 화면 전용 값(프로젝트재고숨김). 호기 자재 체크의 「이 호기 숨김」(자재숨김)과 따로 간다.
  // 표에서만 감추고 필요 수량·분배 셈은 그대로 (2026-11-18 대표님 「프로젝트재고에도 묶음, 개별호기 숨김」 ·
  // 답: 전용 · 화면에서만 감춤 · 「숨김 N」 칩). 11-09 「숨기는 버튼 없애고」는 공용 값이라 뺐던 것
  const [showHidden, setShowHidden] = useState(false);
  const isHid = (p) => !!p.프로젝트재고숨김;
  const seen = (p) => showHidden || !isHid(p);
  const hiddenCount = useMemo(
    () => groups.reduce((a, g) => a + g.panels.filter((p) => p.프로젝트재고숨김).length, 0),
    [groups],
  );
  const setHidden = (list, hide, label) =>
    bulkWritePanels({ updates: list.map((p) => ({ id: p.id, patch: { 프로젝트재고숨김: hide } })) })
      .then(() => toast(hide ? `${label} 숨김` : `${label} 숨김 풀림`, 'success', 0))
      .catch(() => toast('숨김 저장 실패', 'error', 0));
  // 프로젝트 묶음 붙여넣기 — 이 탭 안에서 (2026-11-05 대표님 「프로젝트 묶음은 자재 프로젝트 재고 안에서 작동하는 기능」)
  const [showGroups, setShowGroups] = useState(false);
  const groupModal = showGroups && <GroupImportModal panels={companyPanels} onClose={() => setShowGroups(false)} />;
  // 첫 화면은 «전체» — 프로젝트별 호기 줄 × BOX 칸 미입고 (2026-11-05 대표님 「첫화면은 각 박스별 미입고 수량이
  // 보이고 전체 호기가 보여야함」). 프로젝트를 고르면 품목표·입고·분배
  // 고른 프로젝트는 주소(?pg=)에 «쌓아» 둔다 — 뒤로가기가 사이드바 탭이 아니라 바로 앞 화면(전체 표)으로
  // 돌아오게 (2026-11-05 대표님 「개별 자재 이동 후 뒤로가기시에 … 바로 이전화면으로」)
  // 표 상자를 화면 아래까지 늘려 그 안에서 스크롤 — 머리줄·앞 칸이 붙어 있게 (2026-11-06 대표님 「셀 고정 해줘야함」).
  // 첫 화면 표와 품목 표는 한 번에 하나만 그려지므로 하나를 같이 쓴다
  const fillRef = useFillHeight();
  const pick = sp.get('pg') || '';
  const setPick = (v) => {
    const q = new URLSearchParams(sp);
    if (v) q.set('pg', v);
    else q.delete('pg');
    setSp(q); // replace 아님 — 기록에 쌓는다
  };
  const overview = !groups.some((g) => g.group === pick);
  const group = overview ? '' : pick;
  const cur = groups.find((g) => g.group === group) || null;

  // BOM 을 연결 안 한 호기는 회사 기본 BOM 에서 호기 「자재」 타입과 같은 타입으로 센다 — 호기 데이터는 안 바꾸고
  // 이 화면 셈에만 (2026-11-05 대표님 「왜안뜨지」 → A안: 묶음 118대가 전부 BOM 미연결이었다)
  const defaultPid = useMemo(() => defaultBomProjectId(companyPanels, [], company), [companyPanels, company]);
  const [defaultProj, setDefaultProj] = useState(null);
  useEffect(() => {
    if (!defaultPid) return undefined;
    let alive = true;
    getBomProjectById(defaultPid).then((proj) => alive && setDefaultProj(proj));
    return () => {
      alive = false;
    };
  }, [defaultPid]);
  const linkOf = (p) => {
    if (p.bomLink?.projectId) return p.bomLink;
    const v = defaultProj && variantForType(p.자재, defaultProj.variants || []);
    return v ? { projectId: defaultPid, variantKey: v.key, variantLabel: v.label, auto: true } : null;
  };

  // 이 묶음 호기들이 쓰는 BOM 을 읽어 둔다
  useEffect(() => {
    // 프로젝트 화면에서도 위 칩 줄의 «부족»을 세려고 늘 전부 읽는다 (호기들이 BOM 하나를 같이 쓴다)
    const shown = groups.flatMap((g) => g.panels);
    const ids = [...new Set(shown.map((p) => linkOf(p)?.projectId).filter(Boolean))].filter((id) => !(id in bomRows));
    if (ids.length === 0) return undefined;
    let alive = true;
    Promise.all(ids.map((id) => getBomBySite(id).then((rows) => [id, rows || []]))).then((pairs) => {
      if (alive) setBomRows((prev) => ({ ...prev, ...Object.fromEntries(pairs) }));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur, bomRows, defaultProj, overview, groups]);

  const entryOf = (p) => {
    const link = linkOf(p);
    const pid = link?.projectId;
    return {
      panel: p,
      link,
      rows: pid && bomRows[pid] ? rowsForPanel(bomRows[pid], { ...p, bomLink: link }) : null,
      mats: materials[p.id] || {},
    };
  };
  // 첫 화면 — 프로젝트마다 호기 줄 · BOX 별 미입고
  const sheet = useMemo(() => {
    // 첫 화면 표 + 프로젝트 화면 칩 줄의 부족 수 — 늘 셈한다 (2026-11-18 대표님 「프로젝트단위로 고를수있게 자재화면처럼」)
    const used = new Set();
    const usedMade = new Set();
    const projs = groups.map((g) => {
      const entries = g.panels.map(entryOf);
      // 프로젝트로 받아 아직 안 나눈 몫은 미입고에서 뺀다 — 분배하면 들어갈 자리(분배 미리보기와 같은 셈)에서
      // (2026-11-06 대표님 「입고되면 수량이 안 바뀜」)
      const avail = {};
      for (const e of entries)
        for (const r of e.rows || [])
          if (r.itemId && !(r.itemId in avail)) {
            const t = groupTally(stock[r.itemId]?.log, g.group);
            avail[r.itemId] = Math.max(0, t.in - t.out);
          }
      const given = {};
      for (const m of distributePlan(entries, avail).moves)
        given[`${m.panelId}|${m.box}`] = (given[`${m.panelId}|${m.box}`] || 0) + m.n;
      // 판금도 프로젝트로 받아 안 나눈 몫은 뺀다 (2026-11-18)
      const mavail = {};
      for (const e of entries)
        for (const r of e.rows || [])
          if (r.itemId && !(r.itemId in mavail)) mavail[r.itemId] = madeAvail(madeStock[r.itemId], g.group);
      const mgiven = {};
      for (const m of distributePlan(entries, mavail, isMadeGroupRow).moves)
        mgiven[`${m.panelId}|${m.box}`] = (mgiven[`${m.panelId}|${m.box}`] || 0) + m.n;
      const panelsOf = entries.map((e) => {
        const short = boxShortOf(e.rows, e.mats);
        if (short)
          for (const b of Object.keys(short)) short[b] = Math.max(0, short[b] - (given[`${e.panel.id}|${b}`] || 0));
        Object.keys(short || {}).forEach((b) => used.add(b));
        // 판금 — BOX 칸을 자재 | 판금 둘로 (2026-11-06 대표님 「자재,판금을 박스별 구분」)
        const made = boxShortOf(e.rows, e.mats, isMade);
        if (made)
          for (const b of Object.keys(made)) made[b] = Math.max(0, made[b] - (mgiven[`${e.panel.id}|${b}`] || 0));
        for (const b of Object.keys(made || {})) {
          used.add(b);
          usedMade.add(b);
        }
        // 칸의 «미입고/총수량» 중 총수량 — 같은 줄을 센 필요 합계
        const need = boxNeedOf(e.rows, e.mats);
        const mneed = boxNeedOf(e.rows, e.mats, isMade);
        return { ...e, short, made, need, mneed };
      });
      const sum = {};
      const msum = {};
      const nsum = {};
      const mnsum = {};
      const add = (to, from) => {
        for (const [b, n] of Object.entries(from || {})) to[b] = (to[b] || 0) + n;
      };
      for (const x of panelsOf) {
        add(sum, x.short);
        add(msum, x.made);
        add(nsum, x.need);
        add(mnsum, x.mneed);
      }
      return { group: g.group, panels: panelsOf, sum, msum, nsum, mnsum };
    });
    const boxes = [...BOX_ORDER.filter((b) => used.has(b)), ...[...used].filter((b) => !BOX_ORDER.includes(b))];
    // BOX 마다 아래 칸 — 자재(사급) 늘, 판금은 그 BOX 에 판금 줄이 있을 때만
    const cols = boxes.flatMap((b) => [
      { box: b, kind: 'free' },
      ...(usedMade.has(b) ? [{ box: b, kind: 'made' }] : []),
    ]);
    return { projs, boxes, cols, hasMade: usedMade.size > 0 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview, groups, bomRows, materials, defaultProj, stock, madeStock, madeLedger]);
  // 첫 화면은 고른 갈래의 BOX 칸만 — 호기 줄의 수는 자재면 short, 판금이면 made
  const viewCols = sheet ? sheet.cols.filter((c) => c.kind === kind) : [];
  const sumOfKind = (g) => (isMadeKind ? g.msum : g.sum);
  const needSumOfKind = (g) => (isMadeKind ? g.mnsum : g.nsum);
  const needOfKind = (x) => (isMadeKind ? x.mneed || {} : x.need || {});
  const shortOfKind = (x) => (isMadeKind ? x.made || {} : x.short);

  // 호기마다 { panel, rows(BOM 없으면 null), mats } — 차례는 JET → 순번
  const list = useMemo(
    () => (cur?.panels || []).map(entryOf),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cur, bomRows, materials, defaultProj],
  );
  const loading =
    !has('materials') ||
    !has('stock') ||
    !has('made') ||
    !has('settings') ||
    (!!defaultPid && !defaultProj) ||
    list.some((x) => x.link && !x.rows) ||
    (!!sheet && sheet.projs.some((g) => g.panels.some((x) => x.link && !x.rows)));
  const noBom = list.filter((x) => !x.link).length;

  const items = useMemo(
    () =>
      groupItems(list, rowPick).map((it) => {
        const t = groupTally(stockOf[it.itemId]?.log, group);
        return {
          ...it,
          pin: t.in,
          pout: t.out,
          left: Math.max(0, t.in - t.out),
          // 입고일 — 프로젝트로 받은 날(통 기록)과 호기 체크로 들어간 날 중 늦은 날
          inAt: [it.at, t.inAt ? formatDate(t.inAt) : ''].sort().pop() || '',
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [list, stockOf, group, kind],
  );
  // 이 프로젝트에 판금 줄이 있을 때만 「자재 | 판금」 전환을 보인다
  const hasMadeRows = list.some((x) => (x.rows || []).some(isMadeGroupRow));
  // 화면 표는 BOX 구분줄로 나눈다 (2026-11-06 대표님 「여기도 박스별로 자재 구분선」). 입고는 품목 하나에
  // 하나라, 여러 BOX 에 쓰이는 품목은 처음 BOX(생산현황 차례) 아래 한 번만 — 숫자는 품목 전체, 다른 BOX 는 이름 옆에
  // byBox — BOX 마다 그 BOX 에 쓰이는 품목 전부 (BOX 탭에서 그대로 보인다)
  const byBox = useMemo(() => {
    const byId = new Map(items.map((it) => [it.itemId, it]));
    const at = (b) => (BOX_ORDER.includes(b) ? BOX_ORDER.indexOf(b) : 99);
    const sorted = groupItemsByBox(list, rowPick).sort((a, b) => at(a.box) - at(b.box));
    const boxesOf = new Map();
    for (const g of sorted) for (const r of g.rows) boxesOf.set(r.itemId, [...(boxesOf.get(r.itemId) || []), g.box]);
    return sorted.map((g) => ({
      box: g.box,
      rows: g.rows.map((r) => ({ ...byId.get(r.itemId), also: boxesOf.get(r.itemId).filter((b) => b !== g.box) })),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, items, kind]);
  // 전체 탭 — 한 품목은 처음 BOX 아래 한 번만
  const boxGroups = useMemo(() => {
    const placed = new Set();
    return byBox
      .map((g) => ({ ...g, rows: g.rows.filter((r) => !placed.has(r.itemId) && placed.add(r.itemId)) }))
      .filter((g) => g.rows.length > 0);
  }, [byBox]);
  // BOX 탭 — 호기 자재 체크처럼 전체 · BOX 별 (2026-11-06 대표님 「자재처럼 여기도 전체, 박스별 탭 구성」)
  const [boxTab, setBoxTab] = useState('전체');
  const isShort = (r) => r.need - r.got - r.left > 0;
  const sums = useMemo(
    () => ({
      need: items.reduce((a, r) => a + r.need, 0),
      got: items.reduce((a, r) => a + r.got, 0),
      left: items.reduce((a, r) => a + r.left, 0),
      short: items.reduce((a, r) => a + Math.max(0, r.need - r.got - r.left), 0),
      shortKinds: items.filter((r) => r.need - r.got - r.left > 0).length,
    }),
    [items],
  );
  // 찾기 · 전체/부족/완료 — 호기 자재 체크와 같은 손 (2026-11-06 대표님 「검색 기능도 넣고」)
  const [q, setQ] = useState('');
  const [rowView, setRowView] = useState('all');
  const shownGroups = useMemo(() => {
    const k = q.trim().toLowerCase();
    const hit = (r) =>
      !k ||
      [drawOf(r), r.code, r.name, r.spec, catOf(r)].some((v) =>
        String(v || '')
          .toLowerCase()
          .includes(k),
      );
    const pass = (r) => {
      const short = r.need - r.got - r.left > 0;
      return rowView === 'all' || (rowView === 'short' ? short : !short);
    };
    const base = boxTab === '전체' ? boxGroups : byBox.filter((g) => g.box === boxTab);
    return base.map((g) => ({ ...g, rows: g.rows.filter((r) => hit(r) && pass(r)) })).filter((g) => g.rows.length > 0);
  }, [boxGroups, byBox, boxTab, q, rowView, masterMap]);

  // ── 입고 — 호기 자재 체크와 같은 손: 누르면 필요 수량까지 채우고, 길게 누르면 수를 적는다
  // (2026-11-06 대표님 「이번입고를 입고로 변경하고 누르면 필요수량 자동 채움 꾹 누르면 수동 입력」).
  // 입고 = 호기에 들어간 수 + 이 프로젝트 몫으로 받아 아직 안 나눈 수
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState('');
  const [typing, setTyping] = useState(null);
  const pressRef = useRef({ timer: 0, long: false });
  const coveredOf = (r) => r.got + r.left;
  const startPress = (r) => {
    pressRef.current.long = false;
    clearTimeout(pressRef.current.timer);
    pressRef.current.timer = setTimeout(() => {
      pressRef.current.long = true;
      setTyping(r.itemId);
    }, 500);
  };
  const cancelPress = () => clearTimeout(pressRef.current.timer);
  const endPress = (r) => {
    clearTimeout(pressRef.current.timer);
    if (pressRef.current.long) return; // 길게 눌러 숫자 칸이 열렸다
    const short = Math.max(0, r.need - coveredOf(r));
    if (short > 0) receive(r, short);
    // 다 찬 칸을 다시 누르면 입고 취소 — 받아 놓고 아직 안 나눈 몫만 (호기에 나눈 것은 분배 기록에서 되돌린다)
    else if (r.left > 0) cancel(r, r.left);
    else toast(`${r.name} 은 호기에 이미 나눈 수량. 취소는 아래 분배 기록에서`, 'info');
  };
  // 적은 수 = 입고 합계. 늘면 받고, 줄면 안 나눈 몫 안에서 취소한다
  const commit = (r) => {
    const raw = draft[r.itemId];
    setDraft((d) => {
      const nd = { ...d };
      delete nd[r.itemId];
      return nd;
    });
    setTyping(null);
    if (raw === undefined || raw === '') return;
    const diff = Math.max(0, Math.floor(Number(raw) || 0)) - coveredOf(r);
    if (diff > 0) receive(r, diff);
    else if (diff < 0) {
      const n = Math.min(-diff, r.left);
      if (n > 0) cancel(r, n);
      if (n < -diff) toast(`호기에 이미 나눈 ${won(-diff - n)}개는 분배 기록에서 취소해 주세요`, 'info');
    }
  };
  const cancel = async (r, n) => {
    setSaving(r.itemId);
    try {
      const { take } = await cancelProjectStock(company, group, r.itemId, Math.min(n, r.left), me, kind, madeLedger);
      toast(`${r.name} ${won(take)}개 입고 취소`, 'success');
    } catch {
      toast('입고 취소 실패', 'error', 0);
    } finally {
      setSaving('');
    }
  };
  const receive = async (r, n) => {
    setSaving(r.itemId);
    try {
      const s = stockOf[r.itemId] || {};
      await receiveProjectStock(
        company,
        group,
        {
          itemId: r.itemId,
          code: s.code || r.code,
          name: s.name || r.name,
          spec: s.spec || r.spec,
          unit: s.unit || r.unit,
          drawingNo: s.drawingNo || drawOf(r),
        },
        n,
        me,
        kind,
        madeLedger,
      );
      toast(`${r.name} ${n}개 ${group} 입고`, 'success');
    } catch {
      toast('입고 저장 실패', 'error', 0);
    } finally {
      setSaving('');
    }
  };

  // ── 분배 — 미리보기 → 확인 ──
  const [preview, setPreview] = useState(null);
  const openPreview = () => {
    const avail = {};
    for (const it of items)
      avail[it.itemId] = isMadeKind ? madeAvail(madeStock[it.itemId], group) : groupAvail(stock[it.itemId], group);
    setPreview({ ...distributePlan(list, avail, rowPick), kind });
  };
  const ctx = () => ({
    panels: Object.fromEntries(list.map((x) => [x.panel.id, x.panel])),
    rows: Object.fromEntries(list.filter((x) => x.rows).map((x) => [x.panel.id, x.rows])),
  });
  const runIt = () => {
    const moves = preview?.moves || [];
    const k = preview?.kind || 'free';
    setPreview(null); // 창은 바로 닫고 뒤에서 — 끝나면 결과만 알린다
    runDistribution(company, group, moves, me, ctx(), k, madeLedger)
      .then(({ total }) => toast(`${group} 호기에 ${won(total)}개 분배`, 'success', 0))
      .catch(() => toast('분배 실패. 아래 분배 기록을 확인해 주세요', 'error', 0));
  };

  const dists = useMemo(() => distributionsOf(stockOf, group), [stockOf, group]);
  const undo = async (d) => {
    if (!(await confirm(`${when(d.at)} 분배(${won(d.n)}개)를 취소할까요? 호기에서 빼서 재고로 돌립니다.`))) return;
    undoDistribution(company, group, d, me, ctx(), kind, madeLedger)
      .then((n) => toast(`${won(n)}개 재고로 복원`, 'success', 0))
      .catch(() => toast('복원 실패', 'error', 0));
  };

  // 엑셀 — 지금 보이는 표 그대로 (2026-11-13 대표님 「사급재고 프로젝트재고 엑셀로 내보내기」)
  // 모양은 앱 엑셀 공통(칸선·가운데 머리·왼쪽 고정)으로 (2026-12-05 엑셀 점검 A)
  const xlsx = (name, columns, rows, opt = {}) =>
    exportXlsx(`${company} 프로젝트재고 ${name} ${getToday()}`, columns, rows, {
      sheet: opt.sheet || name,
      grid: true,
      stickyCols: opt.stickyCols ?? 0,
    }).catch((err) => {
      console.error(err);
      toast('엑셀 파일 생성 실패', 'error', 0);
    });
  const lack = (need, got) => (need > 0 && got < need ? { v: got || '', alert: true } : got || '');
  const shortCell = (need, got) => (need > got ? { v: need - got, alert: true } : '');
  // 첫 화면 — 프로젝트 줄 + 호기 줄 × BOX 미입고
  const downloadOverview = () => {
    const columns = [
      { header: '프로젝트 · 호기', width: 26 },
      { header: '자재 입고예정', width: 12 },
      ...viewCols.map((c) => ({ header: c.box, width: 10, num: true })),
      { header: '합계', width: 10, num: true },
    ];
    const sumOf = (m) => Object.values(m || {}).reduce((a, n) => a + n, 0);
    const rows = [];
    for (const g of sheet.projs) {
      const vis = g.panels.filter((x) => seen(x.panel));
      if (vis.length === 0) continue;
      // 프로젝트 줄 합계도 아래에 나오는 호기만으로 — 숨긴 호기를 세면 아래 줄 합과 안 맞았다 (엑셀 점검 E)
      const gs = {};
      for (const x of vis)
        for (const [b, n] of Object.entries((x.short && shortOfKind(x)) || {})) gs[b] = (gs[b] || 0) + n;
      const hid = g.panels.length - vis.length;
      rows.push({
        group: `${g.group} (${vis.length}대${hid ? ` · 숨김 ${hid}` : ''})`,
        cells: ['', ...viewCols.map((c) => gs[c.box] || ''), sumOf(gs) || ''],
      });
      for (const x of vis) {
        const p = x.panel;
        const m = x.short ? shortOfKind(x) : null;
        rows.push([
          `  ${p.프로젝트}`,
          p.JET ? p.JET.slice(2).replace(/-/g, '.') : '',
          ...(m
            ? [...viewCols.map((c) => (c.box in m ? m[c.box] : '')), sumOf(m) || '완료']
            : [`BOM 없음 · 자재 타입 「${p.자재 || '없음'}」`]),
        ]);
      }
    }
    xlsx(isMadeKind ? '전체 판금' : '전체', columns, rows, { stickyCols: 1 });
  };
  // 프로젝트를 고른 화면 — 품목 표 (BOX 탭·찾기·전체/부족/완료가 걸린 그대로)
  // 입고일 고르기 — 「전체」 또는 그날 들어온 품목만 (2026-11-27 대표님 「자재 엑셀 출력에 입고일 선택해서 출력」)
  const [xlsxDlg, setXlsxDlg] = useState(null); // null | { from, to: 프로젝트, dFrom, dTo: 'YYYY-MM-DD' }
  // 입고일 범위 — 고른 범위가 «있는 날 전부»면 거르지 않는다 (아직 안 들어온 품목도 나간다)
  const inRange = (d, dr) => !dr || (d && d >= dr.from && d <= dr.to);
  // 아무 프로젝트의 품목 — 필요·입고(호기 체크 + 프로젝트로 받아 안 나눈 몫)·입고일·비고. 위 items 와 같은 셈
  const projItems = (g) =>
    groupItems(g.panels.map(entryOf), rowPick).map((it) => {
      const t = groupTally(stockOf[it.itemId]?.log, g.group);
      const left = Math.max(0, t.in - t.out);
      const covered = it.got + left;
      const inAt = [it.at, t.inAt ? formatDate(t.inAt) : ''].sort().pop() || '';
      return { ...it, left, inAt, covered, day: covered > 0 && inAt ? String(inAt).slice(0, 10) : '' };
    });
  const xlsxProjs = (d) => {
    const i = groups.findIndex((g) => g.group === d.from);
    const j = groups.findIndex((g) => g.group === d.to);
    return groups.slice(Math.min(i, j), Math.max(i, j) + 1);
  };
  const xlsxDays = (d) => {
    const set = new Set();
    for (const g of xlsxProjs(d)) for (const it of projItems(g)) if (it.day) set.add(it.day);
    return [...set].sort();
  };
  const dayRangeOf = (d, days) =>
    days.length && (d.dFrom !== days[0] || d.dTo !== days[days.length - 1]) ? { from: d.dFrom, to: d.dTo } : null;
  // 다른 프로젝트 하나 — 화면 「전체」 탭과 같은 꼴(BOX 구분줄 · 한 품목은 처음 BOX 아래 한 번) (엑셀 점검 F)
  const boxGroupsOf = (g) => {
    const byId = new Map(projItems(g).map((it) => [it.itemId, it]));
    const at = (b) => (BOX_ORDER.includes(b) ? BOX_ORDER.indexOf(b) : 99);
    const sorted = groupItemsByBox(g.panels.map(entryOf), rowPick).sort((x, y) => at(x.box) - at(y.box));
    const boxesOf = new Map();
    for (const bg of sorted) for (const r of bg.rows) boxesOf.set(r.itemId, [...(boxesOf.get(r.itemId) || []), bg.box]);
    const placed = new Set();
    return sorted
      .map((bg) => ({
        box: bg.box,
        rows: bg.rows
          .filter((r) => !placed.has(r.itemId) && placed.add(r.itemId))
          .map((r) => ({ ...byId.get(r.itemId), also: boxesOf.get(r.itemId).filter((b) => b !== bg.box) })),
      }))
      .filter((bg) => bg.rows.length > 0);
  };
  const downloadItems = (g, dr = null) => {
    const mine = g.group === group;
    const src = mine ? shownGroups : boxGroupsOf(g);
    const per = dr ? periodIn(g.panels.map(entryOf), stockOf, g.group, dr, rowPick) : null;
    const columns = [
      { header: 'No', width: 5, num: true },
      { header: '도번', width: 16 },
      { header: '품명', width: 24, wrap: true },
      { header: '규격', width: 30, wrap: true },
      { header: '필요', width: 7, num: true },
      { header: '입고', width: 7, num: true },
      // 고른 기간에 들어온 수 — 「입고」는 지금까지 전체 (엑셀 점검 B)
      ...(per ? [{ header: '기간 입고', width: 9, num: true }] : []),
      { header: '입고일', width: 13 },
      { header: '부족', width: 7, num: true },
      { header: '비고', width: 22, wrap: true },
    ];
    const rows = [];
    let i = 0;
    for (const bg of src) {
      const gRows = bg.rows.filter((r) => inRange(coveredOf(r) > 0 && r.inAt ? String(r.inAt).slice(0, 10) : '', dr));
      if (gRows.length === 0) continue;
      rows.push({ group: `${bg.box} · ${gRows.length}품목` });
      for (const r of gRows) {
        const got = coveredOf(r);
        i += 1;
        rows.push([
          i,
          drawOf(r),
          r.also.length ? `${r.name} (공용 BOX: ${r.also.join(' · ')})` : r.name,
          r.spec,
          r.need,
          lack(r.need, got),
          ...(per ? [per.get(r.itemId) || ''] : []),
          got > 0 ? fmtLong(r.inAt, '') : '',
          shortCell(r.need, got),
          stockOf[r.itemId]?.groupMemo?.[g.group] || '',
        ]);
      }
    }
    const name = `${g.group}${isMadeKind ? ' 판금' : ''}${dr ? ` 입고 ${fmtLong(dr.from)}~${fmtLong(dr.to)}` : ''}`;
    xlsx(mine && boxTab !== '전체' ? `${name} ${boxTab}` : name, columns, rows, { stickyCols: 3 });
  };
  // 프로젝트별 수량표 — 품목 한 줄 × 고른 프로젝트마다 필요 수량 (2026-12-05 대표님 「프로젝트 선택하면 품목별 수량
  // 사진처럼」 · 행 레이블(구매처) 뺌). 자재/판금 갈래는 지금 화면 그대로
  const downloadMatrix = (chosen, dr) => {
    const byItem = new Map();
    const pers = dr ? chosen.map((g) => periodIn(g.panels.map(entryOf), stockOf, g.group, dr, rowPick)) : null;
    chosen.forEach((g, gi) => {
      for (const it of projItems(g)) {
        const row = byItem.get(it.itemId) || {
          ...it,
          need: Array(chosen.length).fill(0),
          got: Array(chosen.length).fill(0),
          hit: false,
        };
        row.need[gi] += it.need;
        row.got[gi] += it.covered;
        if (inRange(it.day, dr)) row.hit = true;
        byItem.set(it.itemId, row);
      }
    });
    const sum = (a) => a.reduce((x, n) => x + n, 0);
    const list = [...byItem.values()]
      .filter((r) => r.hit && sum(r.need) > 0)
      .sort((x, y) => (drawOf(x) || '힣').localeCompare(drawOf(y) || '힣', 'ko'));
    // 보기 좋게 (2026-12-05 대표님 「좀더 보기좋게」) — 두 줄 머리(프로젝트 이름 아래 필요·입고), 칸선,
    // 프로젝트마다 진한 경계선, 모자란 입고는 빨강, 왼쪽 품목 칸 고정. 기간을 고르면 «기간» 칸이 붙는다 (엑셀 점검 C)
    const columns = [
      { header: 'No', width: 5, num: true },
      { header: '품목코드', width: 14 },
      { header: '품목명', width: 34 },
      { header: '필요', width: 7, num: true, group: '합계', edge: true },
      { header: '입고', width: 7, num: true, group: '합계' },
      ...(pers ? [{ header: '기간', width: 7, num: true, group: '합계' }] : []),
      { header: '부족', width: 7, num: true, group: '합계' },
      ...chosen.flatMap((g) => [
        { header: '필요', width: 7, num: true, group: g.group, edge: true },
        { header: '입고', width: 7, num: true, group: g.group },
        ...(pers ? [{ header: '기간', width: 7, num: true, group: g.group }] : []),
      ]),
    ];
    const rows = list.map((r, i) => {
      const pk = pers ? pers.map((m) => m.get(r.itemId) || 0) : [];
      return [
        i + 1,
        drawOf(r),
        r.spec && r.spec !== r.name ? `${r.name};${r.spec}` : r.name,
        sum(r.need),
        lack(sum(r.need), sum(r.got)),
        ...(pers ? [sum(pk) || ''] : []),
        shortCell(sum(r.need), sum(r.got)),
        ...r.need.flatMap((n, k) => [n || '', lack(n, r.got[k]), ...(pers ? [pk[k] || ''] : [])]),
      ];
    });
    const range = `${chosen[0].group}~${chosen[chosen.length - 1].group}`;
    const when = dr ? ` 입고 ${fmtLong(dr.from)}~${fmtLong(dr.to)}` : '';
    xlsx(`${range}${isMadeKind ? ' 판금' : ''}${when}`, columns, rows, { sheet: '프로젝트별 수량', stickyCols: 3 });
  };
  const xlsxBtn = (onClick, disabled, label = '엑셀') => (
    <button
      type="button"
      className="btn btn-outline btn-sm"
      onClick={onClick}
      disabled={disabled}
      title="현재 표를 엑셀로 내려받기"
    >
      <Icon name="download" className="btn-ic" />
      {label}
    </button>
  );

  if (!anyGroup)
    return (
      <div className="empty-state">
        <Icon name="list" />
        <p>프로젝트 묶음 없음</p>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowGroups(true)}>
          프로젝트 입력
        </button>
        {groupModal}
      </div>
    );

  const picker = (
    <Select
      value={group}
      onChange={setPick}
      ariaLabel="프로젝트"
      className="pstock-pick"
      options={[
        { value: '', label: `전체 · ${groups.reduce((a, g) => a + g.panels.length, 0)}대` },
        ...groups
          .filter((g) => g.group === group || g.panels.some(seen))
          .map((g) => ({ value: g.group, label: `${g.group} · ${g.panels.length}대` })),
      ]}
    />
  );

  // 첫 화면 칸 — 상태 색 + «미입고/총수량» (2026-11-18 대표님 「빨간숫자만 있으니 구분이 힘듬」 · 답: 상태 색 + 미입고/총수량)
  //   하나도 안 들어옴: 연한 빨강 «16» · 일부: 주황 «5/16» · 다 참: 초록 ✓ · 그 BOX 에 줄 없음: 빈 칸
  const sumAll = (m) => Object.values(m || {}).reduce((a, n) => a + n, 0);
  const stCell = (key, short, need) => {
    const n = Number(need) || 0;
    const s = Math.max(0, Number(short) || 0);
    if (!n) return <td key={key} className="col-num" />;
    const st = s === 0 ? 'is-full' : s >= n ? 'is-none' : 'is-part';
    return (
      <td key={key} className={`col-num pstock-st ${st}`} title={`미입고 ${won(s)} / 필요 ${won(n)}`}>
        {st === 'is-full' ? <Icon name="check" /> : st === 'is-none' ? won(s) : `${won(s)}/${won(n)}`}
      </td>
    );
  };

  // 자재 | 판금 — 첫 화면·프로젝트 화면 같은 자리(고르기 옆). 판금 줄이 없는 회사엔 안 띄운다
  const kindSwitch = ((overview ? sheet?.hasMade : hasMadeRows) || isMadeKind) && (
    <ViewSwitch
      options={[
        { value: 'free', label: '자재' },
        { value: 'made', label: '판금' },
      ]}
      value={kind}
      onChange={(v) => {
        setKind(v);
        setBoxTab('전체');
      }}
      ariaLabel="자재 · 판금"
    />
  );

  if (overview)
    return (
      <div className="pstock">
        <div className="pstock-head no-print">
          {picker}
          {kindSwitch}
          {hiddenCount > 0 && (
            <button
              type="button"
              className={`filter-chip${showHidden ? ' on' : ''}`}
              aria-pressed={showHidden}
              onClick={() => setShowHidden((v) => !v)}
              title={showHidden ? '숨긴 호기까지 보이는 중' : `숨긴 호기 ${hiddenCount}대를 감추는 중`}
            >
              숨김 {hiddenCount}
            </button>
          )}
          <span className="field-hint">
            BOX 별 {isMadeKind ? '판금' : '자재'} 입고 상태 · 프로젝트 줄을 누르면 품목·입고·분배
          </span>
          {/* 범례 — 칸 색·숫자 뜻 (2026-11-18 대표님 「뭐가뭔데」) */}
          <span className="pstock-legend" aria-label="칸 표시 뜻">
            <span className="pstock-lg is-none">미입고 수</span>
            <span className="pstock-lg is-part">남음/필요</span>
            <span className="pstock-lg is-full">완료</span>
          </span>
          <button type="button" className="btn btn-outline btn-sm pstock-dist" onClick={() => setShowGroups(true)}>
            프로젝트 입력
          </button>
          {xlsxBtn(downloadOverview, loading)}
        </div>
        {groupModal}
        {loading ? (
          <div className="empty-state">
            <p>불러오는 중…</p>
          </div>
        ) : (
          <div className="table-scroll-x pmat-scroll" ref={fillRef}>
            <table className="table pmat-table pstock-sheet">
              {/* 이름 · 날짜만 폭을 정하고 BOX · 합계는 남은 폭을 고르게 — 화면을 꽉 채운다 */}
              <colgroup>
                <col style={{ width: 200 }} />
                <col style={{ width: 116 }} />
                {viewCols.map((c) => (
                  <col key={c.box} />
                ))}
                <col />
                <col style={{ width: 104 }} />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">프로젝트 · 호기</th>
                  <th scope="col" className="col-center">
                    자재 입고예정
                  </th>
                  {viewCols.map((c) => (
                    <th scope="col" key={c.box} className="col-num">
                      {c.box}
                    </th>
                  ))}
                  <th scope="col" className="col-num">
                    합계
                  </th>
                  <th scope="col" className="col-action" aria-label="숨김" />
                </tr>
              </thead>
              <tbody>
                {sheet.projs.map((g) => {
                  const vis = g.panels.filter((x) => seen(x.panel));
                  if (vis.length === 0) return null;
                  const gs = sumOfKind(g);
                  const gn = needSumOfKind(g);
                  const total = Object.values(gs).reduce((a, n) => a + n, 0);
                  const raw = g.panels.map((x) => x.panel);
                  const allHid = raw.every(isHid);
                  return (
                    <Fragment key={g.group}>
                      <tr
                        className="pstock-grow"
                        onClick={() => setPick(g.group)}
                        title={`${g.group} 품목·입고·분배 보기`}
                      >
                        <td className="pstock-gname">
                          <span className="pstock-gname-in">
                            {g.group}
                            <em>{g.panels.length}대</em>
                          </span>
                        </td>
                        <td />
                        {viewCols.map(({ box: b }) => stCell(b, gs[b], gn[b]))}
                        {stCell('합계', total, sumAll(gn))}
                        <td className="col-action">
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setHidden(raw, !allHid, `${g.group} ${raw.length}대`);
                            }}
                            title={allHid ? '이 프로젝트 호기 다시 보이기' : '이 프로젝트 호기 모두 숨김'}
                          >
                            {allHid ? '숨김 풀기' : '묶음 숨김'}
                          </button>
                        </td>
                      </tr>
                      {vis.map((x) => {
                        const { panel: p, link } = x;
                        const m = x.short ? shortOfKind(x) : null;
                        const t = Object.values(m || {}).reduce((a, n) => a + n, 0);
                        return (
                          <tr key={p.id} className={`${link ? '' : 'is-nobom'}${isHid(p) ? ' is-hid' : ''}`}>
                            <td className="pstock-pname">{p.프로젝트}</td>
                            <td className="col-center">{p.JET ? p.JET.slice(2).replace(/-/g, '.') : ''}</td>
                            {m ? (
                              viewCols.map(({ box: b }) => stCell(b, m[b], needOfKind(x)[b]))
                            ) : (
                              <td colSpan={viewCols.length} className="pstock-nobom-cell">
                                BOM 없음 · 자재 타입 「{p.자재 || '없음'}」
                              </td>
                            )}
                            {m ? stCell('합계', t, sumAll(needOfKind(x))) : <td />}
                            <td className="col-action">
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                onClick={() => setHidden([p], !isHid(p), p.프로젝트)}
                                title={isHid(p) ? '이 호기 다시 보이기' : '이 호기 숨김'}
                              >
                                {isHid(p) ? '숨김 풀기' : '숨김'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );

  // 프로젝트 칩 줄 — 호기 자재 체크의 호기 칩 줄과 같은 모양. 번호·이름·대수·부족(고른 갈래).
  // 맨 앞 「전체」는 첫 화면으로. 묶음째 숨긴 프로젝트는 빼되 지금 보는 것은 남긴다
  // (2026-11-18 대표님 「수량체크하는 화면도 상단에 프로젝트단위로 고를수있게 자재화면처럼」 · 답: 번호·이름·대수·부족)
  const stripGroups = groups.filter((g) => g.group === group || g.panels.some(seen));
  // 자재 · 판금 부족을 따로 — 호기 칩의 도급·사급·판금 알약처럼 (2026-11-18 대표님 「자재, 판금 부족칩 구분 상단」)
  const shortOfGroup = (name) => {
    const g = sheet?.projs.find((x) => x.group === name);
    if (!g) return null;
    const hasMade = g.panels.some((x) => x.made && Object.keys(x.made).length > 0);
    return [['자재', sumAll(g.sum)], ...(hasMade ? [['판금', sumAll(g.msum)]] : [])];
  };
  // 마우스 PC 는 호기 자재 체크처럼 왼쪽 세로 목록, 터치 기기(태블릿)는 위쪽 칩 줄
  // (2026-11-18 대표님 「피씨는 프젝 상단말고 자재처럼 좌측」)
  const side = isFinePointer();
  const sideList = (
    <aside className="mhub-list no-print">
      <div className="mhub-list-title">프로젝트</div>
      <ul>
        <li>
          <button type="button" className="mhub-item" onClick={() => setPick('')}>
            <span className="mhub-item-no" />
            <span className="mhub-item-name pstock-chipname">전체</span>
            <span className="mhub-item-tag">{groups.reduce((a, g) => a + g.panels.length, 0)}대</span>
          </button>
        </li>
        {stripGroups.map((g, i) => {
          const s = shortOfGroup(g.group);
          return (
            <li key={g.group}>
              <button
                type="button"
                className={`mhub-item${g.group === group ? ' on' : ''}${s && s.every(([, n]) => !n) ? ' is-done' : ''}`}
                onClick={() => g.group !== group && setPick(g.group)}
                title={`${g.group} · ${g.panels.length}대`}
              >
                <span className="mhub-item-no">{i + 1}</span>
                <span className="mhub-item-name pstock-chipname">{g.group}</span>
                <span className="mhub-item-tag">{g.panels.length}대</span>
                <span className="mhub-item-states">
                  {(s || []).map(([label, n]) => (
                    <span key={label} className={`mhub-item-state ${n ? 'is-short' : 'is-ok'}`}>
                      <b>{label}</b>
                      {n ? won(n) : '완료'}
                    </span>
                  ))}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
  const sidePick = (
    <div className="mhub-pick no-print">
      <Select
        value={group}
        onChange={(v) => setPick(v)}
        options={[{ value: '', label: '전체' }, ...stripGroups.map((g) => ({ value: g.group, label: g.group }))]}
        ariaLabel="프로젝트 선택"
        native
      />
    </div>
  );
  const strip = side ? (
    <>
      {sideList}
      {sidePick}
    </>
  ) : (
    <div className="pstrip no-print">
      <div className="pstrip-fade">
        <div className="pstrip-scroll" role="tablist" aria-label="프로젝트">
          <button type="button" role="tab" aria-selected={false} className="pstrip-chip" onClick={() => setPick('')}>
            <span className="pstrip-name pstock-chipname">전체</span>
            <span className="pstrip-sub">
              <span className="pstrip-tag">{groups.reduce((a, g) => a + g.panels.length, 0)}대</span>
            </span>
          </button>
          {stripGroups.map((g, i) => {
            const s = shortOfGroup(g.group);
            return (
              <button
                key={g.group}
                type="button"
                role="tab"
                aria-selected={g.group === group}
                className={`pstrip-chip${g.group === group ? ' on' : ''}${s && s.every(([, n]) => !n) ? ' is-done' : ''}`}
                onClick={() => g.group !== group && setPick(g.group)}
                title={`${g.group} · ${g.panels.length}대`}
              >
                <span className="pstrip-no">{i + 1}</span>
                <span className="pstrip-name pstock-chipname">{g.group}</span>
                <span className="pstrip-sub">
                  <span className="pstrip-tag">{g.panels.length}대</span>
                  {(s || []).map(([label, n]) => (
                    <span
                      key={label}
                      className={`pstrip-st ${n ? 'is-short' : 'is-ok'}`}
                      title={n ? `${label} ${won(n)}개 부족` : `${label} 다 참`}
                    >
                      {label}
                      {n ? ` ${won(n)}` : ''}
                    </span>
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <div className={`pstock${side ? ' is-side' : ''}`}>
      {strip}
      <div className="pstock-head no-print">
        {kindSwitch}
        <div className="fstock-sums">
          <span className="fstock-sum">
            품목 <b>{items.length}종</b>
          </span>
          <span className="fstock-sum" title={`이 프로젝트 호기들의 ${isMadeKind ? '판금' : '사급'} 필요 합계`}>
            필요 <b>{won(sums.need)}</b>
          </span>
          <span className="fstock-sum" title="호기에 들어간 수 + 받아서 아직 안 나눈 수">
            입고 <b>{won(sums.got + sums.left)}</b>
          </span>
          <span className={`fstock-sum${sums.short ? ' pstock-warn' : ''}`} title="필요 − 입고">
            부족 <b>{won(sums.short)}</b>
            {sums.shortKinds > 0 && <em> · {sums.shortKinds}종</em>}
          </span>
          {/* 받아 놓고 아직 호기에 안 나눈 수 — 이게 있어야 「호기 분배」가 켜진다 */}
          <span className="fstock-sum" title="이 프로젝트로 받고 아직 호기에 안 나눈 수">
            분배 대기 <b>{won(sums.left)}</b>
          </span>
          {noBom > 0 && (
            <span className="fstock-sum pstock-warn" title="BOM 연결·자재 타입이 없어 필요 수량 불명. 분배에서 제외">
              BOM 미연결 <b>{noBom}대</b>
            </span>
          )}
        </div>
        <button type="button" className="btn btn-outline btn-sm pstock-dist" onClick={() => setShowGroups(true)}>
          프로젝트 입력
        </button>
        {xlsxBtn(
          () => {
            const d = { from: group, to: group };
            const days = xlsxDays(d);
            setXlsxDlg({ ...d, dFrom: days[0] || '', dTo: days[days.length - 1] || '' });
          },
          loading || shownGroups.length === 0,
        )}
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={loading || sums.left === 0}
          onClick={openPreview}
          title={sums.left === 0 ? '나눌 수량 없음. 먼저 입고를 적어 주세요' : ''}
        >
          호기 분배
        </button>
      </div>

      {groupModal}
      <p className="pstock-panels no-print">
        {list.map(({ panel: p, link }, i) => (
          <span
            key={p.id}
            className={link ? '' : 'is-nobom'}
            title={
              link
                ? link.auto
                  ? `BOM 미연결 — 자재 타입 ${p.자재}로 「${link.variantLabel}」 기준 셈`
                  : ''
                : `BOM 미연결 · 자재 타입 「${p.자재 || '없음'}」이 BOM 에 없음`
            }
          >
            {i > 0 && ' · '}
            {p.프로젝트}
          </span>
        ))}
      </p>
      {byBox.length > 0 && (
        <div className="pmat-box-chips pstock-boxtabs no-print" role="tablist" aria-label="BOX">
          {[{ box: '전체', rows: boxGroups.flatMap((g) => g.rows) }, ...byBox].map((g) => {
            const n = g.rows.filter(isShort).length;
            return (
              <button
                key={g.box}
                type="button"
                role="tab"
                aria-selected={boxTab === g.box}
                className={`pmat-box-chip${boxTab === g.box ? ' on' : ''}`}
                onClick={() => setBoxTab(g.box)}
              >
                <span className="pmat-box-name" title={g.box}>
                  {g.box.replace(' BOX', '')}
                </span>
                {n > 0 && (
                  <span className="pmat-box-n" title={`모자란 품목 ${n}종`}>
                    {n}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {/* 찾기 · 전체/부족/완료 — 호기 자재 체크와 같은 꼴 (2026-11-06 대표님 「2번 사진이랑 비슷하게 맞출수있는건 맞춰줘」) */}
      <div className="pstock-filter no-print">
        <div className="pmat-search-wrap">
          <input
            className="fstock-search pmat-search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="찾기 (도번·품명·규격)"
            aria-label="품목 찾기"
          />
        </div>
        <ViewSwitch
          className="pmat-rowview"
          options={[
            { value: 'all', label: '전체' },
            { value: 'short', label: '부족' },
            { value: 'done', label: '완료' },
          ]}
          value={rowView}
          onChange={setRowView}
          ariaLabel="줄 보기"
        />
      </div>

      {loading ? (
        <div className="empty-state">
          <p>불러오는 중…</p>
        </div>
      ) : items.length === 0 && isMadeKind ? (
        <div className="empty-state">
          <p>판금 품목 없음</p>
        </div>
      ) : items.length === 0 ? (
        <div className="empty-state">
          <p>필요 수량을 셀 BOM 없음</p>
          <span>
            자재 타입 「{[...new Set(list.map((x) => x.panel.자재 || '없음'))].join(', ')}」이 디에이치 BOM 타입에 없음.
            BOM 에 타입을 추가하거나 호기 자재 체크에서 BOM 을 연결해 주세요.
          </span>
        </div>
      ) : (
        <div className="table-scroll-x pmat-scroll" ref={fillRef}>
          <table className="table pmat-table no-fit pstock-table">
            <colgroup>
              <col style={{ width: 48 }} />
              <col style={{ width: 132 }} />
              {/* 품명은 정하고 규격이 남는 폭을 — 규격이 잘려 「…」로 나왔다 (2026-11-06 대표님 「규격 칸 늘리고」) */}
              <col style={{ width: 180 }} />
              <col />
              {/* 분류 — 호기 자재 체크처럼 규격 옆, 길면 두 줄 (2026-11-18 대표님 「여기도 분류 넣어줘 자재처럼」) */}
              <col style={{ width: 130 }} />
              <col style={{ width: 80 }} />
              <col style={{ width: 96 }} />
              {/* 입고일 — 이 프로젝트로 마지막에 받은 날 (2026-11-18 대표님 「입고날짜 칸만들고 찍어줘」) */}
              <col style={{ width: 72 }} />
              <col style={{ width: 80 }} />
              {/* 비고 — 프로젝트 × 품목 한 줄 (2026-11-18 대표님 「비고도 넣어주고」) */}
              <col style={{ width: 140 }} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className="col-no">
                  No
                </th>
                <th scope="col">도번</th>
                <th scope="col">품명</th>
                <th scope="col">규격</th>
                <th scope="col">분류</th>
                <th scope="col" className="col-num" title="이 프로젝트 호기들의 합계">
                  필요
                </th>
                <th
                  scope="col"
                  className="col-num"
                  title="호기 투입 수 + 미분배 수 · 누르면 필요 수량까지 채움 · 길게 누르면 수량 입력"
                >
                  입고
                </th>
                <th scope="col" className="col-center">
                  입고일
                </th>
                <th scope="col" className="col-num">
                  부족
                </th>
                <th scope="col">비고</th>
              </tr>
            </thead>
            <tbody>
              {shownGroups.map((g, gi) => (
                <Fragment key={g.box}>
                  <tr className="fstock-boxrow">
                    <th scope="colgroup" colSpan={10}>
                      {g.box}
                      <em>{g.rows.length}품목</em>
                    </th>
                  </tr>
                  {g.rows.map((r, j) => {
                    const i = shownGroups.slice(0, gi).reduce((n, x) => n + x.rows.length, 0) + j;
                    const got = coveredOf(r);
                    const short = Math.max(0, r.need - got);
                    return (
                      // 다 찬 줄 초록 띠 · 일부만 들어와 모자란 줄 빨강 띠. 하나도 안 온 줄(미입고)은 칠하지 않는다
                      // (2026-11-18 대표님 「체크된 항목 자재처럼 초록띠」 · 「부족 빨강처리」 → 「미입고 빨강 말고 수량 부족입고」)
                      <tr
                        key={r.itemId}
                        className={r.need > 0 ? (short === 0 ? 'is-done' : got > 0 ? 'is-lack' : '') : ''}
                      >
                        <td className="col-no">{i + 1}</td>
                        <td>{drawOf(r)}</td>
                        <td>
                          {r.name}
                          {r.also.length > 0 && <em className="pstock-also">공용 BOX: {r.also.join(' · ')}</em>}
                        </td>
                        <td>{r.spec}</td>
                        <td className="u-wrap" title={catOf(r)}>
                          {catOf(r)}
                        </td>
                        <td className="col-num">{won(r.need)}</td>
                        <td className="col-num pstock-recv">
                          {typing === r.itemId ? (
                            <input
                              className="num-input pmat-input"
                              type="number"
                              min="0"
                              inputMode="numeric"
                              autoFocus
                              value={draft[r.itemId] ?? got}
                              onChange={(e) => setDraft((d) => ({ ...d, [r.itemId]: e.target.value }))}
                              onBlur={() => commit(r)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') e.currentTarget.blur();
                                if (e.key === 'Escape') setTyping(null);
                              }}
                              aria-label={`${r.name} 입고 수량`}
                            />
                          ) : (
                            <button
                              type="button"
                              className={`pmat-qty-btn${got >= r.need && r.need > 0 ? ' is-filled' : ''}`}
                              disabled={saving === r.itemId}
                              onPointerDown={() => startPress(r)}
                              onPointerUp={() => endPress(r)}
                              onPointerLeave={cancelPress}
                              onPointerCancel={cancelPress}
                              onContextMenu={(e) => e.preventDefault()}
                              title={
                                short > 0
                                  ? `누르면 ${won(short)}개 입고해 필요 수량(${won(r.need)})까지 채움 · 길게 누르면 수량 입력`
                                  : r.left > 0
                                    ? `다시 누르면 아직 안 나눈 ${won(r.left)}개 입고 취소 · 길게 누르면 수량 입력`
                                    : '호기에 모두 분배됨 · 취소는 분배 기록에서'
                              }
                              aria-label={`${r.name} 입고 ${got}`}
                            >
                              {won(got)}
                            </button>
                          )}
                        </td>
                        <td className="col-center" title={got > 0 && r.inAt ? fmtLong(r.inAt, '') : undefined}>
                          {got > 0 ? fmtShort(r.inAt) : ''}
                        </td>
                        <td className={`col-num${short > 0 ? ' pstock-bad' : ''}`}>{short ? won(short) : ''}</td>
                        <td className="pmat-note-cell">
                          <MemoCell
                            value={memoOf(r)}
                            title={`${r.name} 비고`}
                            ariaLabel={`${r.name} 비고`}
                            onSave={(v) => saveMemo(r, v)}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
              {shownGroups.length === 0 && (
                <tr>
                  <td colSpan={10} className="pstock-empty">
                    {q.trim()
                      ? `「${q.trim()}」에 맞는 품목 없음`
                      : rowView === 'short'
                        ? '모자란 품목 없음'
                        : '완료된 품목 없음'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {dists.length > 0 && (
        <section className="pstock-log">
          <h4>분배 기록</h4>
          <ul>
            {dists.map((d) => (
              <li key={d.dist}>
                <span>
                  {when(d.at)} · {d.by || '—'} · <b>{won(d.n)}개</b> · 호기{' '}
                  {new Set(d.moves.map((m) => m.panelId)).size}대
                </span>
                {d.undone ? (
                  <em>되돌림</em>
                ) : (
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => undo(d)}>
                    되돌리기
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {xlsxDlg &&
        (() => {
          const projs = xlsxProjs(xlsxDlg);
          const days = xlsxDays(xlsxDlg);
          const dr = dayRangeOf(xlsxDlg, days);
          const single = projs.length === 1;
          const dayOpts = days.map((d) => ({ value: d, label: fmtLong(d) }));
          return (
            <Modal isOpen onClose={() => setXlsxDlg(null)} title="엑셀 출력">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setXlsxDlg(null);
                  if (single) downloadItems(projs[0], dr);
                  else downloadMatrix(projs, dr);
                }}
              >
                <div className="form-group">
                  <label>프로젝트 · {projs.length}개</label>
                  <RangeSelect
                    ariaLabel="프로젝트"
                    options={groups.map((g) => ({ value: g.group, label: `${g.group} · ${g.panels.length}대` }))}
                    from={xlsxDlg.from}
                    to={xlsxDlg.to}
                    onChange={({ from, to }) =>
                      setXlsxDlg((d) => {
                        const nd = { ...d, from, to };
                        const ds = xlsxDays(nd);
                        return { ...nd, dFrom: ds[0] || '', dTo: ds[ds.length - 1] || '' };
                      })
                    }
                  />
                </div>
                <div className="form-group">
                  <label>입고일{dr ? '' : ' · 전체'}</label>
                  {days.length ? (
                    <RangeSelect
                      ariaLabel="입고일"
                      options={dayOpts}
                      from={xlsxDlg.dFrom}
                      to={xlsxDlg.dTo}
                      onChange={({ from, to }) => setXlsxDlg((d) => ({ ...d, dFrom: from, dTo: to }))}
                    />
                  ) : (
                    <p className="field-hint">입고 기록 없음</p>
                  )}
                </div>
                <p className="field-hint">{single ? '품목 표 양식' : '프로젝트별 필요 · 입고 수량표'}</p>
                <div className="modal-actions">
                  <button type="button" className="btn btn-outline" onClick={() => setXlsxDlg(null)}>
                    취소
                  </button>
                  <button type="submit" className="btn btn-primary">
                    <Icon name="download" className="btn-ic" />
                    내려받기
                  </button>
                </div>
              </form>
            </Modal>
          );
        })()}

      {preview && (
        <Modal
          isOpen
          onClose={() => setPreview(null)}
          title={`${group} 호기 분배${preview.kind === 'made' ? ' · 판금' : ''}`}
          size="md"
        >
          <p className="field-hint">JET 일정 → 순번이 빠른 호기부터 모자란 만큼 채웁니다.</p>
          <div className="table-scroll-x">
            <table className="table pstock-preview">
              <thead>
                <tr>
                  <th>호기</th>
                  <th className="num">이번에 넣음</th>
                  <th className="num">그래도 모자람</th>
                </tr>
              </thead>
              <tbody>
                {preview.panels.map((p) => (
                  <tr key={p.panelId}>
                    <td>{p.name}</td>
                    <td className="num">{won(p.n)}</td>
                    <td className={`num${p.short > 0 ? ' pstock-short-cell' : ''}`}>{won(p.short)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.noBom.length > 0 && <p className="field-hint">BOM 미연결로 건너뜀: {preview.noBom.join(', ')}</p>}
          <p className="field-hint">
            분배 뒤 보유수량: {won(Object.values(preview.left).reduce((a, n) => a + Math.max(0, n), 0))}개
          </p>
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={() => setPreview(null)}>
              취소
            </button>
            <button type="button" className="btn btn-primary" disabled={preview.moves.length === 0} onClick={runIt}>
              {won(preview.moves.reduce((a, m) => a + m.n, 0))}개 나누기
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
