import { Fragment, useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Icon from '../../components/common/Icon';
import { useFillHeight } from '../../utils/useFillHeight';
import { useArrived } from '../../utils/useArrived';
import ViewSwitch from '../../components/common/ViewSwitch';
import ReceiptChip from '../../components/common/ReceiptChip';
import MemoCell from '../../components/common/MemoCell';
import Modal from '../../components/common/Modal';
import Select from '../../components/common/Select';
import IopnDocBrand from '../../components/admin/IopnDocBrand';
import { useAuth } from '../../contexts/useAuth';
import { useDialog } from '../../components/common/useDialog';
import { useEditLock } from '../../contexts/useEditLock';
import { subscribePanels, updatePanel } from '../../services/productionService';
import { getBomProjectById, getBomBySite, bomItemsForVariant } from '../../services/bomService';
import { strayRows } from '../../domain/variantShift';
import { subscribePurchaseItems } from '../../services/purchaseService';
import {
  subscribeStock,
  takeStock,
  returnStock,
  getStockQty,
  getStockSplit,
  noteDirectIntake,
} from '../../services/stockService';
import { ledgerOn, stockKindOf } from '../../domain/stockLedger';
import {
  setReceived,
  getPanelMaterials,
  setSkipped,
  setNote,
  setRowTallies,
} from '../../services/panelMaterialsService';
import { subscribeReceivedFor, subscribePaidSetSettings } from '../../services/paidSetService';
import { subscribeAllMaterials } from '../../services/panelMaterialsService';
import { consumedByItem } from '../../domain/paidSets';
import {
  CHECKABLE_BOXES,
  hasBomLink,
  bomRowsForBox,
  isOutOfScope,
  isGrayForPanel,
  isHiddenForPanel,
  isMatStarted,
  panelUsesRow,
  panelNeedOf,
} from '../../domain/panelBom';
import {
  OUT_WHYS,
  OUT_WHYS_STRAY,
  OUT_WHYS_OVER,
  IN_WHYS,
  WHY_WHYS,
  TYPE_CHANGE,
  needsMate,
  rowSummary,
  shortPanel,
  whyLabel,
} from '../../domain/matLog';
import { writeMatLog, resetMatRow } from '../../services/matLogService';
import { undoPlan } from '../../domain/matUndo';
import { isDiff, outShortByBox as outShortByBoxOf } from '../../domain/outShort';
import { receivedQty, shortageOf, rowDone, boxKindComplete, boxSummary, isSkipped } from '../../domain/panelMaterials';
import { shortageSummary, unitShort } from '../../domain/shortagePrint';
import { stockMoves } from '../../domain/stockSync';
import { planBulkIn } from '../../domain/bulkIn';
import { MADE, MADE_TYPE, isMade, inKindTab } from '../../domain/itemKind';
import { localStamp } from '../../utils/printText';
import { getToday, fmtShort } from '../../utils/dateUtils';
import {
  matOut,
  noMatOut,
  noMatCheck,
  sheetOut,
  sheetGroupOf,
  SHEET_WITH_BOX,
  SHEET_GROUPS,
  SHEET_GROUP_HINT,
} from '../../domain/production';

// 호기 자재 체크 — 이 호기, 이 BOX 의 BOM 구성품이 몇 개 들어왔는지
// (2026-09-03 대표님 「호기별로 자재 사급 도급 리스트 … 구성품 체크 수량」).
//
// 기록은 호기마다 따로(panelMaterials). 같은 BOM 을 여러 호기가 쓰므로 BOM 에 적으면
// 섞인다. 구성품이 전부 차면 생산현황의 「자재 도급 / 자재 사급」 칸이 저절로 켜진다.
// embedded: 자재 허브(MaterialsHubPage) 탭 안에서 그릴 때 — 뒤로 버튼·큰 제목 없이 (2026-09-05 안 B 2단계)
// 보고 있던 자리 — 호기를 바꾸면 이 화면은 key={panelId} 로 «통째로 다시» 만들어져서
// 화면 안에 담아 두면 같이 지워진다. 그래서 화면 밖(모듈)에 둔다 (2026-09-16 대표님).
const keepScroll = { top: 0, left: 0, win: 0 };

export default function PanelMaterialsPage({
  embedded = false,
  panelId: panelIdProp = '',
  printSlot = null,
  hideBtn = null,
} = {}) {
  const params = useParams();
  const panelId = panelIdProp || params.panelId;
  const [sp, setSp] = useSearchParams();
  // 주소에 담는 값들 — 화면 안에 담으면 호기를 바꿀 때(key={panelId}) 기본값으로 돌아간다.
  // 아래쪽 어디서든 쓰이므로 «맨 위»에 둔다 (2026-09-16: 아래에 두었다가 선언 전 참조로 화면이 안 떴다)
  const putParam = (k, v) => putParams({ [k]: v });
  const putParams = (kv) => {
    const q = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(kv)) q.set(k, v);
    setSp(q, { replace: true });
  };
  const supTab = sp.get('sup') || ''; // 'paid' | 'free' | MADE — 도급 줄이 없으면 아래에서 사급으로
  const setSupplyTab = (v) => putParam('sup', v);
  const rowView = sp.get('view') || 'all'; // 'all' | 'short' | 'done'
  // 「안셈」 줄은 기본으로 감춘다 — 우리가 수량을 안 세는 줄이라 체크 목록에서는 군더더기다.
  // 필요하면 「숨김 보기」로 꺼내 본다 (2026-09-22 대표님 「기본적으로 안셈은 숨김 처리하고
  // 필터에 숨김 보기 버튼을 넣는게 나을거같은데 없음은 아예 안보이는게 맞고」)
  const showGray = sp.get('gray') === '1';
  const setRowView = (v) => putParam('view', v);
  const toggleGray = () => putParam('gray', showGray ? '' : '1');
  const navigate = useNavigate();
  const { userProfile } = useAuth();
  const { toast, confirm } = useDialog();

  const [loadedPanels, setLoadedPanels] = useState(false);
  // 전체 호기 — 같은 구독에서 함께 받는다 (아래 「판넬」 구독 참고)
  const [allPanels, setAllPanels] = useState([]);
  // 이 호기 — 전체 호기에서 고른다. 호기를 넘겨도 구독을 다시 걸지 않는다
  // (2026-11-03 대표님 「호기넘길때 움찔거리며 생기는 딜레이없애줘」 — 예전엔 key={panelId} 로 화면을 통째로
  //  다시 만들어 모든 구독을 새로 받는 동안 「불러오는 중…」이 떴다가 표가 다시 그려졌다)
  const panel = useMemo(() => allPanels.find((p) => p.id === panelId) || null, [allPanels, panelId]);
  const [project, setProject] = useState(null);
  const [bomRows, setBomRows] = useState([]);
  const [bomFor, setBomFor] = useState(''); // 어느 프로젝트의 BOM 을 받아 뒀는지
  const { take, has } = useArrived(); // 어느 구독이 첫 값을 줬는지
  const [master, setMaster] = useState([]);
  // 전 호기 입고 기록 — 이 호기 기록(received)도 여기서 꺼낸다. 따로 구독하면 호기를 넘길 때마다
  // 같은 표를 다시 받아야 해 그 사이 화면이 비었다 (2026-11-03)
  const [allMaterials, setAllMaterials] = useState({});
  useEffect(() => subscribeAllMaterials(take('allMaterials', setAllMaterials)), [take]);
  const received = useMemo(() => allMaterials[panelId] || {}, [allMaterials, panelId]); // { [box]: { [bomItemId]: {qty,at,by} } }
  // 누르는 «즉시» 보여 줄 값 — 서버 왕복(0.3초×4)을 기다리지 않는다. 서버 일이 끝나면 지운다
  // (2026-09-18 대표님 「입고체크되는 반응이 너무 느린데」)
  const [optimistic, setOptimistic] = useState({});
  // 갈래는 주소에 둔다 — 호기를 바꾸면 이 화면이 통째로 새로 만들어져(key={panelId}) 화면 안에
  // 담아 두면 늘 도급으로 돌아갔다 (2026-09-16 대표님 「사급을 보다가 넘기면 도급으로 넘어감」)
  const [draft, setDraft] = useState({}); // 입력 중인 개수 { [bomItemId]: '3' }
  // 숫자를 직접 적는 칸은 «길게 누를 때»만 연다 — 100번 중 96번은 필요 수량 그대로 들어오기 때문
  // (2026-09-08 대표님 「자동 채우기 버튼으로, 한 번 더 누르면 수량 입력」 → 실측 후 A안 확정)
  const [typing, setTyping] = useState(null); // 지금 숫자를 적고 있는 줄 id
  const pressRef = useRef({ timer: 0, long: false });
  // 표 상자를 화면 아래까지 늘려 그 안에서 스크롤 — 머리줄·도번 열을 붙여 두기 위해 (2026-09-08 대표님)
  const fillRef = useFillHeight();
  // 호기를 바꿔도 «보고 있던 자리»를 그대로 둔다 — 같은 BOX 를 여러 호기에서 잇달아 보는 일이
  // 많은데 매번 맨 위로 튀어 다시 찾아 내려가야 했다 (2026-09-16 대표님 「내가 보고있는 화면
  // 위치 그대로 다른호기 눌러도 유지좀 되게해줘」).
  const boxRef = useRef(null);
  const scrollRef = useCallback(
    (node) => {
      // 화면이 사라지는 순간(node=null) 자리를 담는다 — 스크롤 이벤트만 믿으면 놓치는 때가 있다
      if (!node && boxRef.current) {
        keepScroll.top = boxRef.current.scrollTop;
        keepScroll.left = boxRef.current.scrollLeft;
        keepScroll.win = window.scrollY;
      }
      boxRef.current = node;
      fillRef(node);
    },
    [fillRef],
  );

  // ── 판넬 ──
  // 한 번만 구독하고 «이 호기»와 «전체»를 같이 받는다. 「가져온 호기」를 넣으며 아래쪽에
  // subscribePanels 를 하나 더 걸었더니 같은 표를 두 번씩 읽고 두 번씩 셈해 화면이 무거워졌다
  // (2026-09-16 대표님 「어플이 갑자기 느려짐」).
  useEffect(() => {
    const unsub = subscribePanels(
      take('allPanels', (rows) => {
        setAllPanels(rows);
        setLoadedPanels(true);
      }),
    );
    return unsub;
  }, [take]);

  const link = panel?.bomLink || null;
  // 도급 줄이 하나도 없는 호기(디에이치 등)는 도급 탭을 뺀다 (2026-11-06 대표님 「디에이치는 도급이 없으니
  // 도급 품이 없을때는 탭 삭제」). BOX 하나가 0/0 인 것은 그대로 보인다 — 호기 전체에 없을 때만.
  // BOM 을 받기 전에는 있다고 본다(탭이 깜빡이지 않게)
  const hasPaid =
    bomFor !== link?.projectId || bomItemsForVariant(bomRows, link?.variantKey || '').some((r) => inKindTab(r, 'paid'));
  const supplyTab = supTab && !(supTab === 'paid' && !hasPaid) ? supTab : hasPaid ? 'paid' : 'free';

  // ── BOM (연결된 프로젝트) ──
  useEffect(() => {
    // 연결이 없으면 아래 「연결 없음」 화면이 나가므로 여기서 상태를 비울 일이 없다
    if (!link?.projectId) return undefined;
    let alive = true;
    Promise.all([getBomProjectById(link.projectId), getBomBySite(link.projectId)])
      .then(([p, rows]) => {
        if (!alive) return;
        setProject(p || null);
        setBomRows(rows || []);
        setBomFor(link.projectId);
      })
      .catch(() => {
        if (alive) toast('BOM 불러오기 실패', 'error');
      });
    return () => {
      alive = false;
    };
  }, [link?.projectId, toast]);

  // ── 품목 마스터 (코드·품명·규격·도번은 여기서 읽는다) ──
  useEffect(() => subscribePurchaseItems(take('master', setMaster)), [take]);
  // 사급 재고 — 호기를 정하지 않고 들어온 고객사 물건 (2026-09-10 대표님)
  const [freeStock, setFreeStock] = useState({});
  const [paidStock, setPaidStock] = useState({}); // 회사 도급 통 — 부족분을 여기서 끌어온다
  const company = panel?.회사 || '';
  // 설정 — 옛 현장 발주서(siteId)와 「굳히기」 플래그(stockLedger). 아래 여러 곳이 보므로 먼저 둔다
  const [settings, setSettings] = useState({});
  useEffect(() => subscribePaidSetSettings(take('settings', setSettings)), [take]);
  useEffect(() => {
    if (!company) return undefined;
    return subscribeStock('free', company, take('freeStock', setFreeStock));
  }, [company, take]);
  useEffect(() => {
    if (!company) return undefined;
    return subscribeStock('paid', company, take('paidStock', setPaidStock));
  }, [company, take]);
  const masterMap = useMemo(() => Object.fromEntries(master.map((m) => [m.id, m])), [master]);

  // ── 갈래: 도급 · 사급 · 판금 — BOM 줄에 담긴 자리가 곧 구분이다 (2026-09-12 대표님) ──
  const inTab = useCallback((r) => inKindTab(r, supplyTab === MADE ? 'made' : supplyTab), [supplyTab]);

  // 서버 값이 내가 보여 준 값과 같아지면 낙관적 표시를 거둔다 (BOX 이름엔 「:」가 없다).
  // 열쇠는 「호기|BOX:줄」 — 호기를 안 넣었더니 옆 호기 같은 줄에 방금 체크한 값이 잔상으로 남았다
  // (2026-11-03 대표님 「옆호기에서 체크한 잔상이 남네」)
  useEffect(() => {
    setOptimistic((o) => {
      const keys = Object.keys(o);
      if (keys.length === 0) return o;
      const next = { ...o };
      let changed = false;
      for (const k of keys) {
        const bar = k.indexOf('|');
        const at = k.indexOf(':', bar);
        const mats = allMaterials[k.slice(0, bar)] || {};
        const srv = receivedQty(mats[k.slice(bar + 1, at)] || {}, k.slice(at + 1));
        if (srv === o[k]) {
          delete next[k];
          changed = true;
        }
      }
      return changed ? next : o;
    });
  }, [allMaterials]);

  // ── BOX ──
  // 품목 정보를 붙인 BOM 줄 — 갈래(전장/가공)는 품목 코드로 가리므로 먼저 붙여야 한다
  const bomRowsFull = useMemo(
    () =>
      bomRows.map((r) => {
        const m = r.itemId ? masterMap[r.itemId] : null;
        return {
          ...r,
          code: m?.code || r.code || '',
          name: m?.name || r.name || '',
          spec: m?.spec || r.spec || '',
          drawingNo: m?.drawingNo || r.drawingNo || '',
          category: m?.category || r.category || '', // 분류 — 현장 표에도 보이게 (2026-09-23 대표님)
        };
      }),
    [bomRows, masterMap],
  );

  const boxesWithRows = useMemo(() => {
    const forVariant = bomItemsForVariant(bomRowsFull, link?.variantKey || '');
    // 메티스 짝수(정)는 ROBOT·MP·LOCAL 을 세지 않는다 — 탭·전체 표에서 뺀다. 준비작업(LAN)은 남긴다
    // (2026-10-30 대표님 「메티스정방향 로봇 엠피 로컬은 빼도되겠다」)
    return CHECKABLE_BOXES.filter((b) => !(panel && noMatCheck(panel, b)) && bomRowsForBox(forVariant, b).length > 0);
  }, [bomRowsFull, link?.variantKey, panel]);
  // 판금이 있는 BOX — 체크 안 하는 BOX(메티스 정방향 ROBOT·MP)도 판금은 받으니 넣는다
  // (2026-11-02 대표님 「정방향 판금 수량이 사라진게 있네 판금 안에 수량은 원복」)
  const sheetBoxes = useMemo(() => {
    const forVariant = bomItemsForVariant(bomRowsFull, link?.variantKey || '');
    return CHECKABLE_BOXES.filter((b) => bomRowsForBox(forVariant, b).some(isMade));
  }, [bomRowsFull, link?.variantKey]);
  // 「전체」 — 모든 BOX 줄을 한 표에 BOX 구분줄과 함께 늘어놓는다. 저장은 줄마다 제 BOX 로 간다
  // (2026-09-16 대표님 「준비작업 앞에 박스 전체 필터 하나만 걸어줘」)
  // 검색어 — 표를 거르는 열쇠. boxList 가 먼저 쓰므로 여기서 선언한다 (TDZ 주의).
  // 주소(URL)에 싣는다 — 호기를 바꿔도 검색이 그대로 남는다. 탭·BOX 와 같은 방식
  // (2026-09-17 대표님 「검색한 입력내용 그대로 다른호기눌러도 유지되게」)
  const q = sp.get('q') || '';
  const setQ = (v) => {
    const n = new URLSearchParams(sp);
    if (String(v || '').trim()) n.set('q', v);
    else n.delete('q');
    setSp(n, { replace: true });
  };
  // 입력칸은 주소에 «직결»하지 않는다. 글자마다 주소를 바꾸면 화면이 다시 그려지는 사이에
  // 한글 조합(IME)이 끊겨 「키스위치」가 「ㅋ키킷스승우위읯치」로 찍혔다 (2026-09-21 대표님).
  // 칸은 제 값을 갖고, 손이 멈추면(150ms) 주소로 옮긴다. 주소가 밖에서 바뀌면(뒤로 가기 등) 칸이 따라간다.
  const [qDraft, setQDraft] = useState(q);
  const qPushed = useRef(q);
  useEffect(() => {
    if (q !== qPushed.current) {
      qPushed.current = q;
      setQDraft(q);
    }
  }, [q]);
  useEffect(() => {
    if (qDraft === qPushed.current) return undefined;
    const t = setTimeout(() => {
      qPushed.current = qDraft;
      setQ(qDraft);
    }, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qDraft]);
  const searching = !!q.trim();
  const ALL_BOXES = '전체';
  // 처음 열면 「전체」 — BOX 를 고르기 전에 호기 전체가 한눈에 (2026-09-16 대표님 「첫 호기체크 화면은 박스 전체 보이게」)
  // 숨긴 BOX(메티스 짝수의 ROBOT·MP·LOCAL)를 고른 채 들어오면 「전체」로
  const box = sp.get('box') && !(panel && noMatCheck(panel, sp.get('box'))) ? sp.get('box') : ALL_BOXES;
  const allBoxes = box === ALL_BOXES;
  // 검색은 «고른 BOX 안에서» — 「전체」면 호기 전체에서 찾는다. 예전엔 검색하면 BOX 를 가리지 않아
  // (2026-09-17 「재고통처럼 바로 리스트」) BOX 를 골라 놓고 찾아도 전체로 돌아갔다
  // (2026-09-28 대표님 「해당 박스필터를 놓고검색했을때 안뜨고 전체로돌아감」 → 「고른 BOX 안에서만」).
  // 고른 BOX 에 없으면 다른 BOX 에 몇 줄 있는지 알린다(hitOtherBox).
  // 「판금」 칩 — 전체 BOX 의 판금 줄 (2026-10-30 대표님)
  const sheetView = allBoxes && supplyTab === MADE;
  const boxList = sheetView ? sheetBoxes : allBoxes ? boxesWithRows : [box];
  // 주소의 다른 값(고른 호기·탭)은 그대로 두고 box 만 바꾼다 —
  // 예전엔 통째로 갈아 끼워 BOX 를 누르면 첫 호기로 튀었다 (2026-09-05 대표님)
  const setBox = (b) => putParam('box', b);

  // ── 이 BOX 의 구성품 (타입 → BOX 순으로 거른다) ──
  const rows = useMemo(() => {
    const forVariant = bomItemsForVariant(bomRowsFull, link?.variantKey || '');
    // 「그 방향엔 아예 안 들어감」으로 정해 둔 줄은 목록에서 뺀다 — 체크가 남아 있어도 뺀다
    // (2026-09-22 대표님 「없음 은 숨겨도 됨」). 처음에는 «체크가 남았으면 남긴다»로 두었는데,
    // 그러면 「없음」으로 정해도 화면에서 회색으로 계속 보여 뜻이 안 통했다
    // (대표님 「없음인데 회색으로 처리되고있는거같은데?」).
    // ※ 주의 — 아래 stray(보라 띠)는 «타입» 밖인 줄만 잡고 방향은 안 본다. 그래서 「없음」으로
    //   정한 줄에 체크가 남아 있으면 그 수량은 화면 어디에도 안 보인다. 「없음」으로 바꿀 때
    //   남은 체크를 먼저 정리해야 한다 (사급 통에서 가져온 몫이면 통도 함께 되돌린다).
    const mine = boxList.flatMap((b) =>
      bomRowsForBox(forVariant, b)
        .filter((r) => !isHiddenForPanel(r, panel))
        .filter((r) => showGray || !isGrayForPanel(r, panel))
        .map((r) => ({ ...r, _box: b })),
    );
    // 타입이 바뀌어 «지금 타입 밖»이 됐는데 체크는 남아 있는 줄 — 숨기면 통에서 가져온 몫이
    // 어느 집계에도 안 잡혀 조용히 증발한다. 보라 띠로 계속 보여 정리할 수 있게 한다
    // (2026-09-17 대표님 「초과·부족 수량은 보라색 띠로 표시」).
    const seen = new Set(mine.map((r) => `${r._box}:${r.id}`));
    const stray = boxList.flatMap((b) =>
      strayRows(bomRowsForBox(bomRowsFull, b), link?.variantKey || '', (r) => received[b]?.[r.id]?.qty || 0)
        .map((r) => ({ ...r, _box: b, _stray: true }))
        .filter((r) => !seen.has(`${r._box}:${r.id}`)),
    );
    return [...mine, ...stray];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bomRowsFull, link?.variantKey, box, boxesWithRows, sheetBoxes, sheetView, received, panel, showGray]);
  // 지금 감춰 둔 「안셈」 줄이 몇 개인가 — 단추에 적어 «뭔가 빠져 있다»를 알린다
  const grayCount = useMemo(() => {
    if (!panel) return 0;
    const forVariant = bomItemsForVariant(bomRowsFull, link?.variantKey || '');
    return boxList.reduce((n, b) => n + bomRowsForBox(forVariant, b).filter((r) => isGrayForPanel(r, panel)).length, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bomRowsFull, link?.variantKey, box, boxesWithRows, sheetBoxes, sheetView, panel]);
  const boxOf = (r) => r?._box || box;
  // 줄 기록은 «그 줄이 속한 BOX» 에서 읽는다. 「전체」에서 BOX 들을 한 사전으로 합쳤더니,
  // 같은 품목이 두 BOX 에 쓰이면 뒤 BOX 가 이겨 앞 BOX 의 수량·통 누계가 화면에서 사라졌다
  // (2026-09-16 야간 조사 S23). rec 는 «지금 고른 BOX» 용으로 남기고, 줄마다 recOf(r) 를 쓴다.
  const rec = received[box] || {};
  const recOf = (r) => received[boxOf(r)] || rec;
  const optKey = (r) => `${panelId}|${boxOf(r)}:${r.id}`;
  /** 화면에 보일 입고 수량 — 방금 누른 값이 있으면 그것, 없으면 저장된 값 */
  const shownQty = (r) => {
    const k = optKey(r);
    return k in optimistic ? optimistic[k] : receivedQty(recOf(r), r.id);
  };
  /** 필요 수량보다 몇 개 넘게 체크돼 있나 — BOM 수량이 나중에 줄면 생긴다 (0 이면 정상) */
  const overOf = (r) => {
    const need = Number(r?.qty) || 0;
    if (need <= 0) return 0; // 수량 미정인 줄은 넘침을 따지지 않는다
    return Math.max(0, shownQty(r) - need);
  };
  const setOpt = (r, v) => setOptimistic((o) => ({ ...o, [optKey(r)]: v }));
  const clearOpt = (r) =>
    setOptimistic((o) => {
      if (!(optKey(r) in o)) return o;
      const n = { ...o };
      delete n[optKey(r)];
      return n;
    });
  // 이 호기 방향(정·역)에 안 해당하는 줄 — 표에는 회색으로 두고 셈에서는 뺀다
  // (2026-09-15 대표님 「Bom에 정을 표시한것만 생산현황 호기 자재리스트에 회색처리」)
  const inScope = useCallback((r) => !isOutOfScope(r, panel), [panel]);
  // 세트를 배정한 호기의 도급 수량은 세트가 정한다 — 손으로 못 고친다 (2026-09-03 대표님
  // 「도급 세트 배정하면 이 페이지는 수동으로 입력하는 게 안 되어야」). 사급은 그대로 손 체크.
  // 도급은 «항상» 읽기 전용 — 우리가 사서 넣는 자재라 「도급 세트」 배정으로만 채운다
  // (2026-09-03 대표님 「도급은 발주서에 체크하는 방식 … 개별로 체크하게 되어 있는데?」). 사급만 손 체크.
  // 잠금 — 사급 개수도 실수로 고쳐지지 않게 (2026-09-05 대표님 「잠금이 왜 없지」).
  // 도급은 잠금과 무관하게 «항상» 읽기 전용(발주 입고가 채운다).
  const editMode = useEditLock();
  // 도급도 사급처럼 손으로 체크한다 — 호기에서 세트를 실제로 만들면서 세는 것이 실물과 맞는다
  // (2026-09-12 대표님 「호기수마다 실제로 세트를 만들면서 수량체크가 되어야할거겉은데」).
  // 도급 재고는 «발주 입고 + 손으로 적은 몫 − 호기에 들어간 양»이라, 여기서 체크만 하면
  // 재고가 저절로 줄고 지우면 저절로 돌아온다 — 재고를 따로 건드릴 일이 없다.
  const locked = !editMode;
  // BOX 마다 이 탭(도급/사급)의 부족 줄 수 — 탭 오른쪽 배지로 보여 어느 BOX 가 모자란지 한눈에
  // (2026-09-05 대표님 「부족 떠있는 위치 확인이 안 되니 박스 우측에 부족 수량」)
  const shortByBox = useMemo(() => {
    // 형제 셈들과 같은 bomRowsFull(품명·도번 보강판)을 쓴다 — 혼자 원본 bomRows 를 읽으면서
    // 의존성만 bomRowsFull 이라 갱신이 어긋날 수 있었다 (2026-09-16 야간 조사 R9)
    const forVariant = bomItemsForVariant(bomRowsFull, link?.variantKey || '');
    const out = {};
    for (const b of CHECKABLE_BOXES) {
      const list = bomRowsForBox(forVariant, b).filter(inTab);
      const got = received[b] || {};
      out[b] = list.filter(
        (r) => inScope(r) && !isSkipped(got, r.id) && shortageOf(r.qty, receivedQty(got, r.id)) > 0,
      ).length;
    }
    return out;
  }, [bomRowsFull, link?.variantKey, received, inTab, inScope]);

  // 자재 출고 때 모자란 종류 수 — 도급·사급만 센다(탭과 무관). 판금은 묶음째 따로 나간다(sheetShort).
  // 줄이 없는 BOX 는 세지 않는다 (2026-10-30 대표님 「박스눌렀을때 출고랑 판금 눌렀을때 출고 묶음」)
  // 셈은 domain/outShort 한 곳에 — 공용 아이디 「출고 부족 자재」 화면과 같은 숫자가 나온다 (2026-11-13)
  const outShortByBox = useMemo(
    () => outShortByBoxOf(bomItemsForVariant(bomRowsFull, link?.variantKey || ''), received, panel),
    [bomRowsFull, link?.variantKey, received, panel],
  );
  // 판금 묶음(로컬·박스)마다 판금 줄 수·모자란 줄 수 — 체크 안 하는 BOX(메티스 정방향 ROBOT·MP)의 판금도 센다
  const sheetShort = useMemo(() => {
    const forVariant = bomItemsForVariant(bomRowsFull, link?.variantKey || '');
    const out = {};
    for (const b of sheetBoxes) {
      const got = received[b] || {};
      const gk = sheetGroupOf(b, panel);
      for (const r of bomRowsForBox(forVariant, b)) {
        if (!isMade(r) || !gk || !inScope(r) || isSkipped(got, r.id)) continue;
        const g = (out[gk] ||= { total: 0, short: 0 });
        g.total += 1;
        if (shortageOf(r.qty, receivedQty(got, r.id)) > 0) g.short += 1;
      }
    }
    return out;
  }, [bomRowsFull, link?.variantKey, received, inScope, sheetBoxes, panel]);
  const sheetOuts = panel ? SHEET_GROUPS.map((g) => [g, sheetOut(panel, g)]).filter(([, o]) => o) : [];
  const sheetShortN = SHEET_GROUPS.reduce((a, g) => a + (sheetShort[g]?.short || 0), 0);

  // 완료 / 부족만 보기 (2026-09-05 대표님 「완료 부족 토글」)
  // 보기(전체·부족·완료)도 같은 까닭으로 주소에 둔다
  // 도번·품명·규격으로 찾기 — 이 호기 «전체»에서 찾고, 고르면 그 BOX·갈래 탭으로 옮겨 간다
  // (2026-09-15 대표님 「전체리스트중에 검색 되고 해당 위치에 맞게 탭 움직이는걸로」)
  // 줄에서 한 일을 적는 창 — kind 'out'(줄임) | 'in'(채움) | 'why'(0 인 줄 까닭)
  // (2026-09-15 대표님 「없는 이유가 남아야하고 그걸 채우면 어떻게 채웠는지가 남아야」)
  const [logForm, setLogForm] = useState(null);
  const [logSaving, setLogSaving] = useState(false);
  // 「취소」 창 — { row, plan, mode: 'all' | 'move', mate }
  const [undoForm, setUndoForm] = useState(null);
  const [undoSaving, setUndoSaving] = useState(false);
  // 보라 줄(지금 타입에 없는 줄)은 「타입 변경」·「가져감」만 — 미입고·제외는 뜻이 안 맞는다
  // (2026-09-17 대표님 「보라 줄에서만」)
  // 넘치게 체크된 줄에는 「수량 줄어듦」을 준다 — 「미입고」로 빼면 부족 집계에 잡혀 뜻이 어긋난다
  const whyList = (k, r = null) =>
    k === 'out'
      ? r?._stray
        ? OUT_WHYS_STRAY
        : overOf(r) > 0
          ? OUT_WHYS_OVER
          : OUT_WHYS
      : k === 'in'
        ? IN_WHYS
        : WHY_WHYS;
  const openLog = (r, kind, n = 1) => {
    // 잠겨 있으면 창을 열지 않는다 — 수량 칸은 막아 두고 이 창만 열려 있어 잠금이 반쪽이었다
    // (2026-09-16 야간 조사 L1)
    if (locked) return toast('고칠 권한이 없습니다', 'error');
    setLogForm({ row: r, kind, why: whyList(kind, r)[0], n: String(n), mate: '', note: recOf(r)[r.id]?.note || '' });
  };
  const panelName = (p) => `${p?.프로젝트 || ''}${p?.호기 ? ` ${p.호기}` : ''}`.trim() || p?.id || '';
  const nameOfId = (id) => panelName(allPanels.find((x) => x.id === id));
  const shortOfId = (id) => shortPanel(nameOfId(id));
  // 상대 호기 목록 — 창을 열 때 셈한다. 여기서 바로 allPanels 를 읽으면 그 선언보다 위라 TDZ 다
  // (2026-09-15 「Cannot access before initialization」)
  // 「취소」 — 줄을 처음 상태로. 다른 호기에서 가져온 것이면 «다른 호기로 바꾸기»도 고를 수 있다
  const openUndo = (r) => {
    if (locked) return toast('고칠 권한이 없습니다', 'error');
    const plan = undoPlan(recOf(r)[r.id] || {});
    setUndoForm({ row: r, plan, mode: 'all', mate: '' });
  };
  async function submitUndo(e) {
    e.preventDefault();
    const f = undoForm;
    if (!f) return;
    if (f.mode === 'move' && !f.mate) return toast('바꿀 호기를 골라 주세요', 'error');
    setUndoSaving(true);
    try {
      await resetMatRow(panel, boxOf(f.row), f.row, {
        by: by(),
        stockKind: stockKindOf(f.row),
        useStock: ledger(f.row),
      });
      if (f.mode === 'move') {
        // 되돌린 뒤 곧바로 새 호기에서 가져온 것으로 — 양쪽 수량·기록이 그 길로 다시 잡힌다
        await writeMatLog(panel, boxOf(f.row), f.row, {
          kind: 'in',
          why: '가져옴',
          n: Math.max(1, f.plan.tookFromMates || 1),
          mate: f.mate,
          by: by(),
          note: '',
          stockKind: stockKindOf(f.row),
          useStock: ledger(f.row),
        });
      }
      setUndoForm(null);
      toast(f.mode === 'move' ? '다른 호기에서 가져온 것으로 변경' : '처음 상태로 복원', 'success');
    } catch (err) {
      console.error(err);
      toast(err?.message || '복원 실패', 'error', 0);
    } finally {
      setUndoSaving(false);
    }
  }
  async function submitLog(e) {
    e.preventDefault();
    const f = logForm;
    if (!f) return;
    // 대여는 돌려받을 곳을 알아야 한다 — 비고 없이는 안 받는다 (2026-10-06 인터뷰)
    if (f.kind === 'out' && f.why === '대여' && !String(f.note || '').trim())
      return toast('어디에 빌려줬는지 비고에 적어 주세요', 'error');
    setLogSaving(true);
    try {
      await writeMatLog(panel, boxOf(f.row), f.row, {
        kind: f.kind,
        why: f.why,
        n: Math.max(1, Number(f.n) || 1),
        mate: f.mate,
        by: by(),
        note: f.note,
        stockKind: stockKindOf(f.row),
        // 굳히기 전 도급·판금은 통을 안 건드린다 — 남음이 두 번 깎인다 (2026-09-16 조사 S3)
        useStock: ledger(f.row),
        // 가져간 앞 호기는 필요 수량까지만 늘린다 — 이미 채운 호기면 기록만
        mateCap: Number(f.row.qty) || null,
      });
      // 「제외」를 고르면 그 줄을 이 호기 셈에서 뺀다 — 기록은 위에 남고 줄은 회색이 된다
      if ((f.kind === 'why' || f.kind === 'out') && f.why === '제외') await toggleSkip(f.row, true);
      // 창의 비고가 곧 줄 비고 — «덮어쓴다». 이어 붙였더니 「미입고 · 미입고로 차용중 · ㅊ」처럼
      // 쌓이기만 하고 고칠 수가 없었다 (2026-09-16 대표님 「비고내용이 수정이 안되고 자꾸 쌓이네」)
      const memo = String(f.note || '').trim();
      if (memo !== String(recOf(f.row)[f.row.id]?.note || '').trim()) await saveNote(f.row, memo);
      setLogForm(null);
      toast('기록됨', 'success');
    } catch (err) {
      console.error(err);
      toast(err?.message || '기록 실패', 'error', 0);
    } finally {
      setLogSaving(false);
    }
  }
  const hit = (r) => {
    const kw = q.trim().toLowerCase();
    if (!kw) return false;
    return [r.drawingNo, r.name, r.spec, r.code].some((v) =>
      String(v || '')
        .toLowerCase()
        .includes(kw),
    );
  };
  // 이 호기의 모든 BOX·모든 갈래에서 찾은 줄 — 지금 보고 있는 자리가 맨 위
  // 검색어가 있으면 그 줄만 — 아래로 펼치는 목록 대신 표 자체가 걸러진다 (2026-09-17 대표님).
  // 글자판이 화면 절반을 먹는 태블릿에서 펼침 목록은 그 위에 끼어 세 줄밖에 안 보였다.
  const hitElsewhere = searching ? rows.filter((r) => hit(r) && !inTab(r)).length : 0;
  // 고른 BOX 밖에서 찾은 줄 수 — 이 BOX 에 없을 때 「다른 BOX 에 N줄」로 알린다 (2026-09-28)
  const hitOtherBox =
    searching && !allBoxes
      ? (() => {
          const forVariant = bomItemsForVariant(bomRowsFull, link?.variantKey || '');
          return boxesWithRows
            .filter((b) => b !== box)
            .reduce(
              (n, b) =>
                n +
                bomRowsForBox(forVariant, b)
                  .filter((r) => !isHiddenForPanel(r, panel))
                  .filter((r) => showGray || !isGrayForPanel(r, panel))
                  .filter(hit).length,
              0,
            );
        })()
      : 0;
  const shown = rows.filter(inTab).filter((r) => {
    if (searching && !hit(r)) return false;
    if (rowView === 'all') return true;
    const done = rowDone(r, recOf(r));
    return rowView === 'done' ? done : !done;
  });
  // 줄이 실제로 그려졌는지 알려 주는 열쇠 — 이것이 바뀐 뒤에 자리를 되돌린다
  const shownKey = `${shown.length}:${box}:${supplyTab}:${q}`;
  // 자리를 계속 기억해 둔다 — 호기가 바뀌면 상자가 새로 그려지므로 «바뀌기 전»에 담아야 한다
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const note = () => {
      keepScroll.top = el.scrollTop;
      keepScroll.left = el.scrollLeft;
      keepScroll.win = window.scrollY;
    };
    el.addEventListener('scroll', note, { passive: true });
    window.addEventListener('scroll', note, { passive: true });
    return () => {
      el.removeEventListener('scroll', note);
      window.removeEventListener('scroll', note);
    };
  }, [panelId, shownKey]);
  const isMadeRow = useCallback((r) => isMade(r), []);
  // 새 호기의 줄이 그려지면 기억해 둔 자리로 되돌린다.
  // 줄은 구독으로 «나중에» 도착하므로 한 번만 시도하면 그때는 표가 비어 있어 0 으로 끝난다.
  // 그래서 자리가 잡힐 때까지 몇 번 나눠 시도한다 (2026-09-16 대표님).
  useEffect(() => {
    const { top, left, win } = keepScroll;
    if (!top && !left && !win) return undefined;
    const timers = [];
    const put = () => {
      const el = boxRef.current;
      if (!el) return false;
      const max = el.scrollHeight - el.clientHeight;
      if (max <= 0) return false; // 아직 줄이 안 그려졌다
      el.scrollTop = Math.min(top, max);
      el.scrollLeft = left;
      if (win) window.scrollTo({ top: win });
      return Math.abs(el.scrollTop - Math.min(top, max)) < 2;
    };
    if (!put()) for (const ms of [60, 150, 320, 600, 1000]) timers.push(setTimeout(put, ms));
    return () => timers.forEach(clearTimeout);
  }, [panelId]);

  // 검색어가 바뀌면 걸러진 첫 줄부터 보이게 맨 위로
  useEffect(() => {
    if (searching && boxRef.current) boxRef.current.scrollTop = 0;
  }, [q, searching]);

  const summary = useMemo(
    () => boxSummary(rows.filter(inScope), recOf, isMadeRow),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, received, box, isMadeRow, inScope],
  );
  // 줄이 없는 탭도 그대로 보여 준다 — 예전에는 줄 있는 쪽으로 저절로 옮겨 갔는데,
  // 그러면 「이 BOX 에는 도급이 없다」를 확인할 길이 없었다
  // (2026-09-12 대표님 「도급0/0이어도 눌러지게 해줘 다른박스 비어있는걸 못보니까」).
  // 덤으로, 줄·요약·탭이 서로를 참조하던 고리도 사라졌다.
  // 「기록」 열은 비어 있어도 늘 세운다. 전에는 기록이 하나도 없으면 열을 뺐는데, 한 줄을
  // 체크하는 순간 열이 생기면서 표 전체의 칸 폭이 밀려 방금 누르려던 단추가 옆으로 도망갔다
  // (2026-09-18 대표님 「입고를 체크하면 칸 위치가 바뀌는데 기록칸을 기본으로 넣어줘」).
  // 오른쪽이 조금 비는 것보다, 누르는 자리가 안 움직이는 쪽이 낫다 — 2026-09-05 「우측 공백 X」를 뒤집는다.
  // 비고 — 호기·줄마다 메모. 잠금을 풀어야 적는다 (2026-09-05 대표님 「비고란도 하나 만들어줘」).
  // 표에는 글자만 보이고, 누르면 창이 열린다 (MemoCell, 2026-09-18 대표님 「비고는 입력할때 모달로」)
  const saveNote = async (r, v) => {
    try {
      await setNote(panelId, boxOf(r), r.id, v);
    } catch {
      toast('비고 저장 실패', 'error');
    }
  };

  // ── ④ 연동: 이 BOX 의 도급/사급이 전부 차면 생산현황 자재 칸을 켠다, 하나라도 빠지면 끈다 ──
  useEffect(() => {
    if (!panel || rows.length === 0) return;
    // 기록이 하나도 없는 BOX 는 건드리지 않는다 — BOM 만 연결하고 페이지를 연 것만으로
    // 손으로 켜 둔 자재 칸이 「0개 입고」로 꺼지던 문제 (2026-09-03 대표님 「자재 칸 보호」)
    if (!boxList.some((b) => Object.keys(received[b] || {}).length)) return;
    // 이 호기에 수량을 하나라도 적기 전에는 판정하지 않는다 — 방향이 안 맞아 줄이 다 빠진 BOX 가
    // 「다 들어옴」으로 켜지면 안 된다 (2026-09-15 대표님 「하나라도 체크가 시작 되었을때 시작」)
    if (!isMatStarted(received)) return;
    const today = getToday(); // 한국 날짜 — UTC 면 00~09시가 전날로 찍혔다 (2026-10-16)
    const 박스입고 = { ...(panel.박스입고 || {}) };
    const 박스입고일자 = { ...(panel.박스입고일자 || {}) };
    let changed = false;
    // BOX 마다 따로 판정한다 — 「전체」에서도 줄은 제 BOX 로 셈한다
    for (const b of boxList) {
      const scoped = rows.filter((r) => boxOf(r) === b).filter(inScope); // 방향이 안 맞는 줄은 셈에 없다
      if (scoped.length === 0) continue;
      const recB = received[b] || {};
      if (Object.keys(recB).length === 0) continue;
      const cur = 박스입고[b] || {};
      const nextPaid = boxKindComplete(scoped, recB, 'paid', isMadeRow);
      const nextFree = boxKindComplete(scoped, recB, 'free', isMadeRow);
      // 판금도 같은 방식으로 생산현황의 「판금」 칸과 그 입고일에 이어 준다
      // (2026-09-12 대표님 「생산현황에 판금 입고일이랑 연동되면 됨」)
      const nextMade = boxKindComplete(scoped, recB, 'made', isMadeRow);
      const hasMadeRow = scoped.some(isMadeRow);
      if (!!cur.자재_도급 === nextPaid && !!cur.자재_사급 === nextFree && (!hasMadeRow || !!cur.판금 === nextMade))
        continue; // 그대로면 쓰지 않는다
      const curDate = 박스입고일자[b] || {};
      박스입고[b] = { ...cur, 자재_도급: nextPaid, 자재_사급: nextFree, ...(hasMadeRow ? { 판금: nextMade } : {}) };
      // 완료가 풀려도 «입고일자»는 지우지 않는다. 전에는 빈칸으로 덮어써서, BOM 수량을
      // 한 번 올리는 것만으로 몇 달 전에 찍힌 자재 입고일이 조용히 사라졌다. 다시 채우면
      // 그날이 아니라 «그때» 날짜로 새로 찍혀 실제 완료일을 영영 알 수 없게 된다
      // (2026-09-18 대표님 「A B 전부 ㄱㄱ」). 손으로 끄는 것(생산현황 칸)은 예전 그대로 지운다.
      박스입고일자[b] = {
        ...curDate,
        자재_도급: curDate.자재_도급 || (nextPaid ? today : ''),
        자재_사급: curDate.자재_사급 || (nextFree ? today : ''),
        ...(hasMadeRow ? { 판금: curDate.판금 || (nextMade ? today : '') } : {}),
      };
      changed = true;
    }
    if (!changed) return;
    updatePanel(panel.id, { 박스입고, 박스입고일자 }).catch(() => toast('자재 칸 갱신 실패', 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, rows, rec, received, box, toast, isMadeRow, inScope]);

  // ── 자재 출고 (2026-10-20 대표님) ──
  // 창고에서 이 BOX 자재를 작업자에게 내준 날. 생산현황 표의 「자재 출고」 칸과 같은 기록이다.
  // 모두 체크해야 누를 수 있게 막지 않는다 — 모자란 채로 먼저 내보내는 일이 흔해서, 막으면 기록을 안 남기게 된다.
  // 대신 그때 모자란 종류 수를 함께 적고, 이 화면에서 체크가 바뀌면 다시 센다 → 다 차면 표에서 초록이 된다.
  const toggleMatOut = async (b) => {
    if (!panel || noMatOut(panel, b)) return;
    const cur = matOut(panel, b);
    if (cur) {
      const ok = await confirm({
        title: '자재 출고 취소',
        message: `${b} 자재 출고(${fmtShort(cur.at)}) 기록을 지울까요?`,
      });
      if (!ok) return;
    }
    const next = cur ? null : { at: getToday(), by: by(), short: outShortByBox[b] || 0 };
    const map = { ...(panel.자재출고 || {}), [b]: next };
    updatePanel(panel.id, { 자재출고: map, 자재출고완료: allOutDate(map) }).catch(() =>
      toast('자재 출고 저장 실패', 'error', 0),
    );
  };
  // ── 판금 출고 — 묶음(로컬·박스)째 (2026-10-30 대표님 「판금 눌렀을때 출고 묶음」) ──
  const toggleSheetOut = async (g) => {
    if (!panel) return;
    const cur = sheetOut(panel, g);
    if (cur) {
      const ok = await confirm({
        title: '판금 출고 취소',
        message: `${g} 판금 출고(${fmtShort(cur.at)}) 기록을 지울까요?`,
      });
      if (!ok) return;
    }
    const next = cur ? null : { at: getToday(), by: by(), short: sheetShort[g]?.short || 0 };
    updatePanel(panel.id, { 판금출고: { ...(panel.판금출고 || {}), [g]: next } }).catch(() =>
      toast('판금 출고 저장 실패', 'error', 0),
    );
  };
  // 출고 날짜 고치기 — 자재 출고(BOX)·판금 출고(묶음) 칩을 누르면 (2026-11-27 대표님 「이 날짜도 수정 가능하게 해줘」)
  const [outDateDlg, setOutDateDlg] = useState(null); // { kind: 'mat' | 'sheet', key, date }
  const saveOutDate = () => {
    const { kind: k, key, date } = outDateDlg;
    setOutDateDlg(null);
    if (!panel || !date) return;
    if (k === 'mat') {
      const cur = matOut(panel, key);
      if (!cur || cur.at === date) return;
      const map = { ...(panel.자재출고 || {}), [key]: { ...cur, at: date } };
      updatePanel(panel.id, { 자재출고: map, 자재출고완료: allOutDate(map) })
        .then(() => toast(`${key} 자재 출고일 ${fmtShort(date)}`, 'success'))
        .catch(() => toast('출고일 저장 실패', 'error', 0));
    } else {
      const cur = sheetOut(panel, key);
      if (!cur || cur.at === date) return;
      updatePanel(panel.id, { 판금출고: { ...(panel.판금출고 || {}), [key]: { ...cur, at: date } } })
        .then(() => toast(`${key} 판금 출고일 ${fmtShort(date)}`, 'success'))
        .catch(() => toast('출고일 저장 실패', 'error', 0));
    }
  };
  // 체크가 바뀌면 나간 묶음의 모자란 줄 수를 다시 맞춘다 — BOX 자재 출고와 같은 방식
  useEffect(() => {
    if (!panel?.판금출고 || rows.length === 0) return;
    if (!boxList.some((b) => Object.keys(received[b] || {}).length)) return;
    const next = { ...panel.판금출고 };
    let changed = false;
    for (const [g, o] of Object.entries(panel.판금출고)) {
      const n = sheetShort[g]?.short;
      if (!o || n === undefined || o.short === n) continue;
      next[g] = { ...o, short: n };
      changed = true;
    }
    if (changed) updatePanel(panel.id, { 판금출고: next }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, sheetShort, rows.length]);
  // 이 호기에서 자재 출고할 BOX(BOM 에 줄이 있고, 메티스 짝수의 ROBOT·MP·LOCAL·준비작업은 빼고)가 다 나갔으면
  // 그날 — 호기 자재 체크 목록에서 숨기는 기준 (2026-10-20 대표님 「자재 출고 전체 완료 되면 자재체크 화면에서는 숨김」)
  const allOutDate = (map) => {
    const need = Object.keys(outShortByBox).filter((b) => !noMatOut(panel, b));
    if (need.length === 0 || !need.every((b) => map[b])) return null;
    return need
      .map((b) => map[b].at)
      .sort()
      .slice(-1)[0];
  };
  // 예전에 다 나간 호기도 한 번 열면 표시가 맞춰진다. BOM 이 아직 안 왔으면 판정하지 않는다
  useEffect(() => {
    if (!panel || bomRowsFull.length === 0 || Object.keys(outShortByBox).length === 0) return;
    const d = allOutDate(panel.자재출고 || {});
    if ((panel.자재출고완료 || null) !== d) updatePanel(panel.id, { 자재출고완료: d }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, outShortByBox, bomRowsFull.length]);
  // 체크가 바뀌면 출고된 BOX 의 «모자란 종류 수»를 다시 맞춘다. BOM·체크 기록이 아직 안 왔으면 세지 않는다
  // (빈 값으로 세면 0 이 되어 다 챙긴 것처럼 초록이 된다)
  useEffect(() => {
    if (!panel?.자재출고 || rows.length === 0) return;
    if (!boxList.some((b) => Object.keys(received[b] || {}).length)) return;
    const next = { ...panel.자재출고 };
    let changed = false;
    for (const [b, o] of Object.entries(panel.자재출고)) {
      if (!o || !(b in outShortByBox) || o.short === outShortByBox[b]) continue;
      next[b] = { ...o, short: outShortByBox[b] };
      changed = true;
    }
    if (changed) updatePanel(panel.id, { 자재출고: next }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, outShortByBox, rows.length]);

  // ── 개수 저장 ──
  // 한 번 누르면 필요 수량만큼 채우고, 채워진 것을 다시 누르면 0 으로 되돌린다.
  // 저장 뒤 몇 초 동안 「되돌리기」를 띄운다 — 한 번 누르기로 바뀌면서 잘못 누를 일이 생겼다 (2026-09-08 대표님)
  const undoable = (message, restore) =>
    toast({ message, type: 'success', duration: 6000, action: { label: '되돌리기', onClick: restore } });
  // 태블릿에서 글자판이 올라오면 화면이 절반으로 줄어 적고 있는 칸이 가려진다.
  // 칸에 들어가는 순간 그 줄을 표 가운데로 올려 둔다 (2026-09-14 대표님 「비고입력할때 칸이 안보이고」).
  const keepInView = (el) => {
    if (!el) return;
    // 글자판이 올라오면 보이는 자리가 반으로 준다. 그 «보이는 자리» 안에 적는 칸이 오도록
    // 두 단계로 굴린다 — ① 창을 굴려 표 상자를 화면 머리(고정 헤더 바로 밑)까지 올리고,
    // ② 상자 안에서 그 줄을 보이는 높이의 1/3 자리에 둔다.
    // 전에는 ②만 했다. 그런데 글자판이 서면 위쪽에 남는 자리가 제목·탭·요약 줄로 다 차서
    // 상자 자체가 글자판 밑으로 내려가 있었다 — 상자 안에서 아무리 굴려도 안 보였다
    // (2026-09-14 대표님 「아직 입력하는 칸이 키보드에 가려져 안보임」 태블릿 사진).
    const 굴리기 = () => {
      try {
        const box = el.closest('.pmat-scroll');
        const row = el.closest('tr');
        if (!box || !row) return el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        // 보이는 높이 — 글자판이 가린 만큼 뺀 값. 창 크기가 줄지 않는 브라우저도 이건 맞게 준다
        const 보임 = window.visualViewport?.height || window.innerHeight;
        const 헤더 = document.querySelector('.header')?.getBoundingClientRect().bottom || 0;
        // ① 창 — 상자 위 테두리를 헤더 바로 밑으로
        const 상자위 = box.getBoundingClientRect().top;
        const 창이동 = 상자위 - 헤더 - 8;
        if (Math.abs(창이동) > 4) window.scrollBy({ top: 창이동, behavior: 'smooth' });
        // ② 상자 — 줄을 «보이는» 상자 높이의 1/3 자리에
        const 상자보임 = Math.max(120, Math.min(box.clientHeight, 보임 - (헤더 + 8)));
        const 머리 = box.querySelector('thead')?.offsetHeight || 0;
        box.scrollTo({ top: Math.max(0, row.offsetTop - 머리 - 상자보임 / 3), behavior: 'smooth' });
      } catch {
        /* 오래된 브라우저는 그냥 둔다 */
      }
    };
    // 글자판이 다 선 뒤에 재야 자리가 맞는다 — 기기마다 올라오는 속도가 달라 두 번 잰다
    setTimeout(굴리기, 300);
    setTimeout(굴리기, 800);
  };

  const by = () => userProfile?.name || '';
  // 되돌리기는 «되돌린 양만큼» 재고도 되돌려야 한다.
  // 호기 수량만 되돌리고 통을 그대로 두면, 통에서 빠진 것이 사라진 채로 남는다 (2026-09-11).
  const restoreOne = (r, prevQty, appliedQty) => async () => {
    try {
      // quiet 라 부족 알림이 안 뜬다 — 반쪽만 되돌아갔으면 여기서 알린다 (2026-09-16 조사 S19)
      const { after } = await applyQty(r, appliedQty, prevQty, { quiet: true });
      if (after !== Number(prevQty)) {
        toast(`${r.name} 재고 부족. ${after}개까지만 복원`, 'error', 0);
      }
    } catch {
      toast('복원 실패', 'error', 0);
    }
  };

  // ── 호기에 있는 자재는 전부 통을 거친 것 ──
  //
  // 규칙 (2026-09-15 설계 「재고를 통 실값 하나로」, 대표님 「통에 없으면 안채워짐으로 가자 전부」):
  //   · 수량을 늘리면 통에 있는 만큼까지만 적힌다. 5 를 적었는데 통에 3 이면 3 만 들어가고
  //     「재고에 2개 부족」을 알린다 — 먼저 재고 화면에서 입고한 뒤 다시 적는다.
  //   · 줄이면 통에서 꺼냈던 만큼 돌아간다(옛 줄에 통을 안 거친 몫이 섞여 있으면 그만큼은 안 간다
  //     — domain/stockSync 가 fromStock 으로 가른다).
  // 이 규칙은 통이 실값인 갈래에만 켜진다: 사급은 늘, 도급·판금은 굳힌 뒤(ledgerOn).
  // 그 전의 도급·판금은 예전대로 통을 안 건드린다.
  const ledger = (r) => !!company && !!r?.itemId && ledgerOn(settings, company, stockKindOf(r));
  // 「재고 없이 입고」 — 켜 둔 동안 사급 줄은 통을 거치지 않고 판금처럼 바로 체크된다.
  // 늘릴 때 통에서 꺼내지 않지만 «통에서 온 몫»에는 올려 둔다 — 줄이면 통에서 가져온 것과 똑같이
  // 통으로 들어간다 (2026-10-15 대표님 「통에 수량 입력 없이 바로 입고 체크」 · 「빼면 재고통 가는것」)
  const [noStock, setNoStock] = useState(false);
  // 호기가 바뀌면 이 호기에만 걸린 손대던 값을 비운다 — 화면을 다시 만들지 않으므로 직접 (2026-11-03)
  const [seenPanel, setSeenPanel] = useState(panelId);
  if (seenPanel !== panelId) {
    setSeenPanel(panelId);
    setDraft({});
    setTyping(null);
    setLogForm(null);
    setUndoForm(null);
    setNoStock(false); // 「재고 없이 입고」는 호기마다 새로 켠다 — 예전처럼
  }
  const noStockRef = useRef(false);
  noStockRef.current = noStock;
  // 판금도 통이 실값이면 같은 단추로 (2026-11-18 대표님 「디에이치 판넬 재고없이 입고버튼 생성」 — 판금 통을 실값으로 켠 뒤
  // 통이 비면 판금 체크가 막혔다)
  // on — 누른 그 순간의 「재고 없이 입고」 값. 저장은 서버를 한 번 읽은 뒤에 돌아서, 그새 다음 호기로 넘어가면
  // 단추가 꺼져 통(당사 몫까지)에서 꺼내 버렸다 (2026-11-30 대표님 「빨리 넘어가면 당사것을 자동으로 사용」)
  const skipTake = (r, on = noStockRef.current) => on && ['free', 'made'].includes(stockKindOf(r));
  const madeLedger = !!company && ledgerOn(settings, company, 'made');

  // 줄마다 한 번에 하나씩 — 빨리 누르면 앞 저장이 화면에 오기 전에 다음 클릭이 «옛 값»으로 계산돼
  // 통에서 두 번 꺼내고 한 번만 돌려줬다 (2026-09-16 대표님 「빠르게 누르다보면 수량이 점점 줄어드는데」).
  // 그래서 ① 같은 줄의 저장은 줄을 세워 차례로, ② 「지금 몇 개」는 화면이 아니라 저장된 값을 읽는다.
  const rowQueue = useRef({});
  const queued = (id, fn) => {
    const prev = rowQueue.current[id] || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    rowQueue.current[id] = next;
    return next;
  };

  /** 통과 줄을 함께 맞춘다 — 늘릴 때 통에 있는 만큼까지만. { before, after } 를 돌려준다.
   *  want 는 숫자이거나, 저장된 지금 값을 받아 목표를 정하는 함수(토글용) */
  const applyQty = (r, before, want, opts = {}) => {
    const o = { noStock: noStockRef.current, ...opts }; // 누른 순간 값으로 굳힌다
    return queued(r.id, () => applyQtyNow(r, before, want, o));
  };
  // forceStock — 「전체 입고」는 「재고 없이 입고」가 켜져 있어도 늘 통에서 꺼낸다
  const applyQtyNow = async (
    r,
    before,
    want,
    { quiet = false, forceStock = false, noStock: skipOn = noStockRef.current } = {},
  ) => {
    const stored = (await getPanelMaterials(panelId))?.[boxOf(r)]?.[r.id];
    const b = Math.max(0, Number(stored?.qty ?? before) || 0);
    let after = Math.max(0, Number(typeof want === 'function' ? want(b) : want) || 0);
    const kind = stockKindOf(r);
    let split = null;
    if (ledger(r) && after > b && (forceStock || !skipTake(r, skipOn))) {
      split = await getStockSplit(kind, company, r.itemId);
      const { qty: have, ours } = split;
      if (after - b > have) {
        const short = after - b - have;
        after = b + have;
        if (!quiet) toast(`${r.name} 재고 ${short}개 부족. 재고 화면에서 입고한 뒤 다시 적어 주세요`, 'error');
      }
      // 사급은 고객사 것부터 나간다 — 그것으로 모자라 «당사» 몫까지 쓰게 되면 한 번 묻는다
      // (2026-09-15 대표님 「당사껄 사용하게되면 확인 문구 한번더」)
      const need = after - b;
      const fromOurs = kind === 'free' ? Math.max(0, need - (have - ours)) : 0;
      if (fromOurs > 0 && !quiet) {
        const ok = await confirm(`${r.name} ${fromOurs}개를 당사 재고에서 사용합니다. 계속할까요?`);
        if (!ok) return { before: b, after: b };
      }
    }
    if (after === b) return { before: b, after: b };
    await setReceived(panelId, boxOf(r), r.id, after, by());
    // 방금 읽은 줄·통 값을 넘긴다 — 같은 줄 차례 안이라 다시 읽을 까닭이 없다 (2026-10-08 느려짐)
    const synced = await syncStock(r, b, after, { stored: stored || {}, split, forceStock, noStock: skipOn });
    if (synced === false) {
      // 통을 못 맞췄으면 줄도 되돌린다 — 한쪽만 움직이면 그만큼이 장부에서 어긋난다
      await setReceived(panelId, boxOf(r), r.id, b, by());
      return { before: b, after: b };
    }
    return { before: b, after };
  };

  /** 통을 줄에 맞춘다 — 맞췄으면 true, 못 맞췄으면 false (부르는 쪽이 줄을 되돌린다) */
  const syncStock = async (r, before, after, ctx = {}) => {
    if (!ledger(r)) return true;
    const d = (Number(after) || 0) - (Number(before) || 0);
    if (d === 0) return true;
    const kind = stockKindOf(r);
    const who = by();
    const where = `${panel?.프로젝트 || ''} · ${boxOf(r)}`;
    try {
      // 통에서 온 누계는 «저장된 값»으로 — 화면 값은 되돌리기처럼 연달아 고칠 때 한 박자 늦다 (2026-09-16)
      // applyQtyNow 가 같은 차례 안에서 막 읽은 값을 쓴다 — 없으면(다른 곳에서 부를 때) 읽는다
      const stored = ctx.stored || (await getPanelMaterials(panelId))?.[boxOf(r)]?.[r.id] || {};
      const kept = Math.max(0, Number(stored.fromStock) || 0);
      const keptOurs = Math.max(0, Number(stored.fromOurs) || 0); // 그중 「우리가 댄」 몫 (사급)
      // 재고 없이 입고 — 통은 그대로 두고 «통에서 온 몫»에만 올려 둔다. 그래야 나중에 빼면
      // 통에서 가져온 것과 똑같이 통으로 들어간다 (2026-10-15 대표님 「재고없이 입고 넣은것도 빼면
      // 재고통 가는것, 통에서 가져온것과 동일하게」)
      if (d > 0 && !ctx.forceStock && skipTake(r, ctx.noStock ?? noStockRef.current)) {
        await setRowTallies(panelId, boxOf(r), r.id, { fromStock: kept + d, fromOurs: keptOurs });
        // 통 기록도 통을 거쳐 간 것과 똑같이 «들어옴 → 나감» 한 쌍 — 수량은 그대로 (2026-10-30 대표님)
        await noteDirectIntake(
          kind,
          company,
          { itemId: r.itemId, code: r.code, name: r.name, spec: r.spec, unit: r.unit, drawingNo: r.drawingNo },
          d,
          { by: who, where },
        );
        return true;
      }
      const have = d > 0 ? (ctx.split ? ctx.split.qty : await getStockQty(kind, company, r.itemId)) : 0;
      const mv = stockMoves({ before, after, have, fromStock: kept });
      if (!mv) return true;
      let fs = kept;
      let fo = keptOurs;
      if (mv.take > 0) {
        // 사급은 고객사 것부터 나간다 — 우리 몫에서 나간 만큼만 따로 적어 둔다 (2026-09-12 대표님)
        const { take, fromOurs } = await takeStock(kind, company, r.itemId, mv.take, {
          by: who,
          note: where,
          split: ctx.split,
        });
        fs += take;
        fo += fromOurs;
      }
      if (mv.giveBack > 0) {
        await returnStock(kind, company, r.itemId, mv.giveBack, {
          by: who,
          note: `${where} 되돌림`,
          tookOurs: keptOurs,
        });
        fs = Math.max(0, fs - mv.giveBack);
        if (keptOurs > 0) fo = Math.max(0, fo - Math.min(mv.giveBack, keptOurs));
      }
      // 통에서 온 몫·당사 몫을 한 번에 적는다 (전에는 따로 읽고 따로 써 네 번 오갔다)
      if (fs !== kept || fo !== keptOurs) await setRowTallies(panelId, boxOf(r), r.id, { fromStock: fs, fromOurs: fo });
      return true;
    } catch (err) {
      console.error('[재고] 맞추기 실패', err);
      toast('재고가 맞지 않아 이 줄을 복원했습니다. 재고 화면에서 확인해 주세요', 'error', 0);
      return false;
    }
  };

  // ── 전체 입고 (2026-11-30 대표님 「재고 통에 수량이 있는 품목만 적용되는 전체 입고 버튼」) ──
  // 지금 보는 BOX·갈래 탭의 줄만, 통에 있는 만큼까지. 모자란 줄은 있는 만큼만 채우고 나머지는 부족으로 남긴다.
  // 사급은 고객사 몫만 쓴다(당사 몫 x). 통이 실값인 갈래만, 안셈·방향 밖·건너뜀·보라 띠 줄은 뺀다.
  // 디에이치도 둔다 — 줄 하나씩 체크할 때와 같은 통에서 같은 규칙으로 꺼낸다 (2026-11-30 대표님 디에이치 화면 「안보이는데?」)
  const [bulkPlan, setBulkPlan] = useState(null); // { list: [{ r, before, add }], left: 남는 줄 수 }
  // 방금 한 전체 입고 — 같은 호기·BOX·갈래를 보는 동안 단추가 「전체 입고 취소」로 바뀐다
  // (2026-11-30 대표님 「다시 누르면 들어간 수량 그대로 빠지는 … 전체입고 취소 버튼으로」)
  const [lastBulk, setLastBulk] = useState(null); // { key, done: [{ r, b, after }] }
  const bulkKey = `${panelId}|${box}|${supplyTab}`;
  const bulkUndoable = lastBulk && lastBulk.key === bulkKey ? lastBulk : null;
  // 넣은 만큼만 뺀다 — 그사이 손으로 고친 줄은 그 몫을 남긴다
  const undoBulk = async (done) => {
    setLastBulk(null);
    let n = 0;
    let fail = 0;
    for (const x of done) {
      const add = x.after - x.b;
      try {
        const { before, after } = await applyQty(x.r, x.after, (cur) => Math.max(0, cur - add), { quiet: true });
        n += before - after;
        if (before - after < add) fail += 1;
      } catch {
        fail += 1;
      }
    }
    toast(
      `전체 입고 취소 · ${n}개 통으로${fail ? ` · ${fail}줄은 그사이 바뀌어 일부만` : ''}`,
      fail ? 'error' : 'success',
      0,
    );
  };
  const bulkTargets = () =>
    shown.filter(
      (r) =>
        !r._stray &&
        ledger(r) &&
        inScope(r) &&
        !isGrayForPanel(r, panel) &&
        !isSkipped(recOf(r), r.id) &&
        (Number(r.qty) || 0) > 0 &&
        shownQty(r) < (Number(r.qty) || 0),
    );
  const bulkHave = (r) => {
    if (stockKindOf(r) === 'free') {
      const all = Math.max(0, Number(freeStock[r.itemId]?.qty) || 0);
      return all - Math.min(Math.max(0, Number(freeStock[r.itemId]?.ours) || 0), all);
    }
    return Math.max(0, Number(paidStock[r.itemId]?.qty) || 0);
  };
  const openBulk = () => {
    const targets = bulkTargets();
    const have = {};
    for (const r of targets) if (r.itemId && !(r.itemId in have)) have[r.itemId] = bulkHave(r);
    const byKey = new Map(targets.map((r) => [optKey(r), r]));
    const plan = planBulkIn(
      targets.map((r) => ({ key: optKey(r), itemId: r.itemId, need: Number(r.qty) || 0, got: shownQty(r) })),
      have,
    );
    if (plan.length === 0) return toast('통에서 채울 줄 없음', 'error');
    const list = plan.map((p) => ({ r: byKey.get(p.key), before: p.before, add: p.add }));
    const full = list.filter((x) => x.before + x.add >= (Number(x.r.qty) || 0)).length;
    setBulkPlan({ list, full, left: targets.length - full });
  };
  const runBulk = () => {
    const { list } = bulkPlan;
    const key = bulkKey;
    setBulkPlan(null);
    // 모달은 닫고 뒤에서 — 결과만 알린다
    (async () => {
      const done = [];
      let lessThanPlanned = 0;
      for (const { r, before, add } of list) {
        try {
          const target = before + add;
          const { before: b, after } = await applyQty(r, before, (cur) => Math.max(cur, target), {
            quiet: true,
            forceStock: true,
          });
          if (after > b) done.push({ r, b, after });
          if (after < target) lessThanPlanned += 1;
        } catch {
          lessThanPlanned += 1;
        }
      }
      const n = done.reduce((a, x) => a + (x.after - x.b), 0);
      if (done.length) setLastBulk({ key, done });
      toast({
        message: `전체 입고 ${done.length}줄 · ${n}개${lessThanPlanned ? ` · ${lessThanPlanned}줄은 통 부족으로 덜 채움` : ''}`,
        type: done.length ? 'success' : 'error',
        duration: 0,
        action: done.length
          ? {
              label: '되돌리기',
              onClick: () => undoBulk(done),
            }
          : undefined,
      });
    })();
  };

  const toggleRow = async (r, got) => {
    const need = Number(r.qty) || 0;
    // 화면부터 바꾼다 — 서버 왕복을 기다리면 태블릿에서 1초 넘게 멍하니 있게 된다
    setOpt(r, got >= need ? 0 : need);
    try {
      // 목표는 «저장된 지금 값»으로 정한다 — 빨리 눌러도 정확히 번갈아 간다.
      // 「다 찼으면 0, 아니면 끝까지 채우기」다. 전에는 «조금이라도 들어왔으면 0»이라,
      // BOM 수량이 늘어 5/8 이 된 줄을 누르면 부족분 3 이 아니라 0 으로 비워지고 통에 5 개가
      // 반납됐다가 다시 8 개가 나가 이력이 지저분해졌다. 0 으로 되돌리는 일은 「취소」가 한다
      // (2026-09-18 대표님 「A B 전부 ㄱㄱ」).
      const { before, after: n } = await applyQty(r, got, (b) => (b >= need ? 0 : need));
      // 서버가 정한 값이 내가 보여 준 것과 다를 수 있다(재고 부족 등) — 그 값으로 맞춘다
      setOpt(r, n);
      if (n === before) return;
      undoable(n > 0 ? `${r.name} ${n}개 들어옴` : `${r.name} 0 으로`, restoreOne(r, before, n));
    } catch {
      clearOpt(r);
      toast('저장 실패. 다시 시도해 주세요', 'error', 0);
    }
  };

  // 길게 누르면 숫자 칸이 열린다 (일부만 들어온 드문 경우)
  const startPress = (r) => {
    pressRef.current.long = false;
    clearTimeout(pressRef.current.timer);
    pressRef.current.timer = setTimeout(() => {
      pressRef.current.long = true;
      setTyping(r.id);
    }, 500);
  };
  const endPress = (r, got) => {
    clearTimeout(pressRef.current.timer);
    if (pressRef.current.long) return; // 길게 눌러 숫자 칸이 열린 경우는 여기서 끝
    toggleRow(r, got);
  };
  const cancelPress = () => {
    clearTimeout(pressRef.current.timer);
  };

  const commit = async (r) => {
    const raw = draft[r.id];
    if (raw === undefined) return;
    const n = Math.max(0, Number(raw) || 0);
    setDraft((d) => {
      const nd = { ...d };
      delete nd[r.id];
      return nd;
    });
    setTyping(null);
    // 「지금 몇 개」는 저장된 값으로 — 화면 값은 한 박자 늦어, 창에 뜨는 「몇 개 줄었나」와
    // 통에 돌려줄 양이 어긋났다 (2026-09-16 야간 조사 S8. v151.1 은 applyQty 만 고쳤다)
    const stored = (await getPanelMaterials(panelId))?.[boxOf(r)]?.[r.id];
    const before = Math.max(0, Number(stored?.qty ?? receivedQty(recOf(r), r.id)) || 0);
    if (n === before) return;
    // 줄어들면 「왜 줄었나」를 묻는다 — 창에서 적으면 수량도 거기서 내려간다
    // (2026-09-15 대표님 「-수량으로 입력하게 되면 사유를 선택하고 남는 방식」)
    if (n < before) {
      setLogForm({
        row: r,
        kind: 'out',
        why: OUT_WHYS[0],
        n: String(before - n),
        mate: '',
        note: recOf(r)[r.id]?.note || '',
      });
      return;
    }
    try {
      const { before: was, after: applied } = await applyQty(r, before, n);
      if (applied === was) return;
      undoable(`${r.name} ${applied}개`, restoreOne(r, was, applied));
    } catch {
      toast('저장 실패. 다시 시도해 주세요', 'error', 0);
    }
  };
  // 이 호기에서만 줄을 일시 제외/복귀 — 기본 BOM 은 그대로 (세트 배정 호기의 도급 탭에서)
  const title = `${panel?.프로젝트 || ''}${panel?.호기 ? ` ${panel.호기}` : ''}`.trim() || '호기';
  const toggleSkip = async (r, on) => {
    try {
      await setSkipped(panelId, boxOf(r), r.id, on, userProfile?.name || '');
    } catch {
      toast('저장 실패. 다시 시도해 주세요', 'error');
    }
  };
  // 부족한 도급 줄을 창고 재고에서 (2026-09-05 대표님 「부족한 거 재고에서 땡겨오는 버튼 없나」)
  // 도급은 창고 재고(우리가 산 물건), 사급은 사급 재고(고객사 물건)를 본다
  // 도급은 그 회사 도급 통을 본다. 예전에는 창고 장부(purchaseItems.stockQty)를 봤는데,
  // 도급 재고를 회사별 통으로 옮기면서 창고가 0 이 되어 「가져오기」가 먹통이 됐다
  // (2026-09-12 대표님 「가져오기가 왜 안되지」).
  const stockOf = (r) => {
    const kind = stockKindOf(r);
    if (kind === 'free') return Math.max(0, Number(freeStock[r.itemId]?.qty) || 0);
    // 굳힌 도급·판금은 통 값 그대로 (2026-09-15 설계)
    if (ledgerOn(settings, company, kind)) return Math.max(0, Number(paidStock[r.itemId]?.qty) || 0);
    // 굳히기 전 — 손으로 적어 둔 몫 + 발주 여유 (「부족분 채우기」가 보는 것과 같은 곳).
    // 여유를 안 보던 탓에, 발주로 넉넉히 들어왔어도 누가 수동으로 적지 않았으면
    // 줄마다의 「재고에서」가 아예 안 떴다 (2026-09-12).
    const kept = Math.max(0, Number(paidStock[r.itemId]?.qty) || 0);
    const spare = Math.max(0, Number(spareByItem[r.itemId]) || 0);
    return kept + spare;
  };
  // 발주 여유 = 이 BOM 으로 들어온 입고 − 배정 호기들이 가져간 양 (부족 집계와 같은 셈)
  const siteId = settings?.[panel?.회사 || '']?.siteId || '';
  const [receivedByItem, setReceivedByItem] = useState({});
  useEffect(() => {
    if (!link?.projectId) return undefined;
    return subscribeReceivedFor({ bomProjectId: link.projectId, siteId }, take('receivedByItem', setReceivedByItem));
  }, [link?.projectId, siteId, take]);

  // ── 체크리스트 출력 ──
  // 전에는 «지금 보는 화면» 그대로 한 장만 나왔다. 호기를 여러 대 고르고 갈래(도급·사급·판금)와
  // 보기(전체·부족·완료)를 정해 한 번에 뽑는다 (2026-09-22 대표님 「호기수 묶어서 출력」).
  const [printCfg, setPrintCfg] = useState(null); // { panels:Set, kinds:Set, view, box }
  const [printJobs, setPrintJobs] = useState(null); // [{ key, panel, box, kind, rows, rec }]
  const printable = useMemo(
    () => allPanels.filter((p) => hasBomLink(p) && (!panel?.회사 || p.회사 === panel.회사)),
    [allPanels, panel?.회사],
  );
  const KIND_LABEL = { paid: '도급', free: '사급', made: MADE };
  // 한 장에 들어가는 줄 수 — 가로는 높이가 좁아 적게, 세로는 넉넉히 (실측 기준)
  const WIDE_ROWS = 24;
  const TALL_ROWS = 34;
  function openPrint() {
    const k = supplyTab === 'all' ? 'paid' : supplyTab === MADE ? 'made' : supplyTab;
    // merge: 한 장에 모아 찍기 — BOX·갈래로 종이를 나누지 않는다 (2026-09-28 대표님 「체크리스트 출력 할때
    // 한페이지에 품목 모아서 볼수있게」). 기본으로 켠다
    // 기본은 «부족 합계(발주용)» — 호기 범위에서 모자란 품목만 한 표로 (2026-09-28 대표님 「발주서를 작성 할껀데
    // 저렇게 나눠서 주면 확인하기가 힘들잖아」). 가로·세로는 선택지로 남는다
    setPrintCfg({ panels: new Set([panelId]), kinds: new Set([k]), view: rowView, box, layout: 'short', merge: true });
  }
  const togglePrintSet = (field, v) =>
    setPrintCfg((c) => {
      const next = new Set(c[field]);
      if (next.has(v)) next.delete(v);
      else next.add(v);
      return { ...c, [field]: next };
    });
  async function runPrint() {
    const cfg = printCfg;
    if (!cfg || cfg.panels.size === 0 || cfg.kinds.size === 0) {
      toast('호기와 구분을 하나 이상 골라 주세요', 'error');
      return;
    }
    const jobs = [];
    const bomCache = new Map();
    if (cfg.layout === 'short') {
      const picked = printable.filter((p) => cfg.panels.has(p.id));
      const entries = [];
      for (const p of picked) {
        const proj = p?.bomLink?.projectId;
        if (!proj) continue;
        if (!bomCache.has(proj)) bomCache.set(proj, await getBomBySite(proj).catch(() => []));
        entries.push({
          panel: p,
          rows: bomItemsForVariant(bomCache.get(proj) || [], p.bomLink?.variantKey || ''),
          mats: allMaterials[p.id] || {},
        });
      }
      const boxes = cfg.box === ALL_BOXES ? CHECKABLE_BOXES : [cfg.box];
      const rows = shortageSummary(entries, cfg.kinds, boxes);
      if (rows.length === 0) {
        toast('부족한 자재 없음', 'success');
        return;
      }
      const total = rows.reduce(
        (t, r) => ({ items: t.items + 1, need: t.need + r.need, got: t.got + r.got, lack: t.lack + r.lack }),
        { items: 0, need: 0, got: 0, lack: 0 },
      );
      for (let i = 0; i < rows.length; i += TALL_ROWS)
        jobs.push({
          key: `s|${i}`,
          short: true,
          total,
          panels: picked,
          kinds: cfg.kinds,
          rows: rows.slice(i, i + TALL_ROWS),
          start: i,
        });
      setPrintCfg(null);
      setPrintJobs(jobs);
      return;
    }
    // 한 장에 호기를 칸으로 — 품목이 줄, 호기가 칸. 종이 한 장으로 여러 대를 훑는다
    // (2026-09-22 대표님 「가로 출력으로 포함하는 각 호기 수량 체크하게」)
    if (cfg.layout === 'wide') {
      const picked = printable.filter((p) => cfg.panels.has(p.id));
      for (const p of picked) {
        const proj = p?.bomLink?.projectId;
        if (proj && !bomCache.has(proj)) bomCache.set(proj, await getBomBySite(proj).catch(() => []));
      }
      // BOX 로 장을 나누지 않는다 — 자재별 «총량»이 한눈에 들어와야 한다
      // (2026-09-22 대표님 「박스별 구분 필요없고」). 여러 BOX 에 흩어진 같은 품목은 더한다.
      const boxes = cfg.box === ALL_BOXES ? CHECKABLE_BOXES : [cfg.box];
      // 모아 찍기면 고른 갈래를 한 표로 — 줄마다 갈래 표시. 아니면 갈래마다 따로(예전)
      const kindGroups = cfg.merge
        ? [['paid', 'free', 'made'].filter((k) => cfg.kinds.has(k))]
        : ['paid', 'free', 'made'].filter((k) => cfg.kinds.has(k)).map((k) => [k]);
      for (const group of kindGroups) {
        if (group.length === 0) continue;
        const kind = group.length === 1 ? group[0] : 'mix';
        const map = new Map();
        for (const p of picked) {
          const forVariant = bomItemsForVariant(bomCache.get(p.bomLink?.projectId) || [], p.bomLink?.variantKey || '');
          for (const b of boxes) {
            const rc = (allMaterials[p.id] || {})[b] || {};
            for (const r of bomRowsForBox(forVariant, b)) {
              const rk = group.find((k) => inKindTab(r, k));
              if (isOutOfScope(r, p) || !rk) continue;
              const done = rowDone(r, rc);
              if (cfg.view === 'done' && !done) continue;
              if (cfg.view === 'short' && done) continue;
              const key = `${rk}|${r.itemId || `${r.name}|${r.spec}`}`;
              if (!map.has(key))
                map.set(key, { key, name: r.name, drawingNo: r.drawingNo, spec: r.spec, kind: rk, per: {} });
              const cell = map.get(key).per[p.id] || { need: 0, got: 0 };
              cell.need += Number(r.qty) || 0;
              cell.got += receivedQty(rc, r.id);
              map.get(key).per[p.id] = cell;
            }
          }
        }
        const kOrder = { paid: 0, free: 1, made: 2 };
        const rows = [...map.values()].sort(
          (x, y) => kOrder[x.kind] - kOrder[y.kind] || String(x.name).localeCompare(String(y.name)),
        );
        if (rows.length === 0) continue;
        // 한 장에 들어갈 만큼씩 끊는다 — 안 끊으면 넘치는 줄이 종이 밖으로 잘린다
        for (let i = 0; i < rows.length; i += WIDE_ROWS)
          jobs.push({
            key: `w|${kind}|${i}`,
            wide: true,
            kind,
            kinds: group,
            panels: picked,
            rows: rows.slice(i, i + WIDE_ROWS),
          });
      }
      if (jobs.length === 0) {
        toast('고른 조건에 나올 줄이 없습니다', 'error');
        return;
      }
      setPrintCfg(null);
      setPrintJobs(jobs);
      return;
    }
    for (const pid of cfg.panels) {
      const p = printable.find((x) => x.id === pid);
      const proj = p?.bomLink?.projectId;
      if (!proj) continue;
      if (!bomCache.has(proj)) bomCache.set(proj, await getBomBySite(proj).catch(() => []));
      const forVariant = bomItemsForVariant(bomCache.get(proj) || [], p.bomLink.variantKey || '');
      const mats = allMaterials[p.id] || {};
      const boxes = cfg.box === ALL_BOXES ? CHECKABLE_BOXES : [cfg.box];
      // 모아 찍기 — 호기 한 대의 모든 BOX·갈래를 한 표로(줄마다 BOX·갈래). 예전엔 BOX·갈래마다 한 장씩이라
      // 호기 한 대에 종이가 여러 장 나갔다
      if (cfg.merge) {
        const all = [];
        for (const b of boxes) {
          const rc = mats[b] || {};
          for (const r of bomRowsForBox(forVariant, b)) {
            if (isOutOfScope(r, p)) continue;
            const rk = ['paid', 'free', 'made'].find((k) => cfg.kinds.has(k) && inKindTab(r, k));
            if (!rk) continue;
            if (cfg.view !== 'all') {
              const done = rowDone(r, rc);
              if (cfg.view === 'done' ? !done : done) continue;
            }
            all.push({ ...r, _box: b, _kind: rk, _rec: rc });
          }
        }
        for (let i = 0; i < all.length; i += TALL_ROWS)
          jobs.push({
            key: `${p.id}|merged|${i}`,
            panel: p,
            box: '전체',
            kind: 'mix',
            kinds: ['paid', 'free', 'made'].filter((k) => cfg.kinds.has(k)),
            merged: true,
            rows: all.slice(i, i + TALL_ROWS),
          });
        continue;
      }
      for (const b of boxes) {
        const inBox = bomRowsForBox(forVariant, b).filter((r) => !isOutOfScope(r, p));
        for (const kind of ['paid', 'free', 'made']) {
          if (!cfg.kinds.has(kind)) continue;
          const rc = mats[b] || {};
          const list = inBox
            .filter((r) => inKindTab(r, kind))
            .filter((r) => {
              if (cfg.view === 'all') return true;
              const done = rowDone(r, rc);
              return cfg.view === 'done' ? done : !done;
            });
          if (list.length === 0) continue;
          for (let i = 0; i < list.length; i += TALL_ROWS)
            jobs.push({
              key: `${p.id}|${b}|${kind}|${i}`,
              panel: p,
              box: b,
              kind,
              rows: list.slice(i, i + TALL_ROWS),
              rec: rc,
            });
        }
      }
    }
    if (jobs.length === 0) {
      toast('고른 조건에 나올 줄이 없습니다', 'error');
      return;
    }
    setPrintCfg(null);
    setPrintJobs(jobs);
  }
  // 종이에 그려진 «뒤»에 인쇄를 부른다 — 바로 부르면 빈 장이 나간다
  useEffect(() => {
    if (!printJobs) return undefined;
    // 가로 장은 용지도 가로로 — @page 는 클래스로 못 바꿔서 인쇄 직전에 넣었다 뺀다
    const wide = printJobs.some((j) => j.wide);
    let st = null;
    if (wide) {
      st = document.createElement('style');
      st.textContent = '@page { size: A4 landscape; margin: 8mm; }';
      document.head.appendChild(st);
    }
    const t = setTimeout(() => {
      window.print();
      setPrintJobs(null);
      if (st) st.remove();
    }, 120);
    return () => {
      clearTimeout(t);
      if (st) st.remove();
    };
  }, [printJobs]);
  // 상대 호기 목록.
  // 「가져온 호기」는 두 가지로 좁힌다 —
  //   ① 그 자재를 «실제로 가진» 호기만. 없는 호기에서 가져올 수는 없다
  //      (2026-09-16 대표님 「가져오기는 해당 자재가 배정된 호기만 뜨는걸로하자」)
  //   ② 목록에서 «내 뒤»에 있는 호기만. 앞 호기는 이미 채워 나가는 중이라 빼 오면 안 된다
  //      (2026-09-16 대표님 「더 앞에 리스트에 위치해있는 호기수에선 가져오면안되는데」)
  // 「가져간 호기」는 거꾸로 «내 앞»에 있는 호기만 — 내 것을 빼 간 쪽은 늘 앞 호기다
  // (2026-09-16 대표님 「ㅇㅇ그게 이치에맞지」). 뒤 호기가 내 걸 가져갈 일은 없다.
  // 끝난 호기는 언제나 뺀다 (2026-09-15 대표님 「끝난호기는 미포함」).
  // dir: 'later' 가져온 호기 · 'earlier' 가져간 호기 · null 가리지 않음
  // 끝난(출고된) 호기는 「가져온 호기」에서만 뺀다 — 나간 호기에서 가져올 수는 없다 (2026-09-15 대표님
  // 「끝난호기는 미포함」). 「가져간 호기」에는 띄운다 — 출고된 앞호기가 뒷호기 자재를 가져가 나가는 일이
  // 실제로 있고, 숨기면 상대를 못 골라 비고에만 남았다 (2026-10-02 대표님 289 → 209(출고완료) 「띄운다」)
  const isShipped = (p) => p.overallStatus === '출고완료' || p.overallStatus === '출고숨김';
  const mateList = (row = null, dir = null) => {
    // 출고된 호기도 넣는다 — 출고 뒤에도 남은 자재를 가져다 쓴다. 이름 뒤에 「— 출고됨」이 붙는다
    // (2026-10-23 대표님 「출고완료 된 호기것도 가져갈수잇게 해줘」)
    const mates = allPanels.filter((p) => (!p.회사 || p.회사 === company) && p.bomLink?.projectId === link?.projectId);
    const myAt = mates.findIndex((p) => p.id === panelId);
    return mates
      .filter((p, i) => {
        if (p.id === panelId) return false;
        if (!dir || myAt < 0) return true;
        // 내 것을 가져간 쪽은 앞 호기. 다만 «그 자재를 쓰는» 호기여야 한다 — 안 쓰는 호기에 수량이
        // 생기면 화면엔 안 보이는 유령 수량이 된다. 처음엔 «같은 타입»으로 막았는데 너무 넓게 막혔다:
        // 공통 자재(variantKeys 가 빈 줄)는 타입이 달라도 함께 쓰므로 뜨는 게 맞다
        // (2026-09-17 대표님 「209 호기 120AA 한개 … 467호기에서 왜 리스트가안뜨냐」)
        if (dir === 'earlier') {
          if (i >= myAt) return false;
          if (!row) return true;
          // 그 호기 타입·방향이 안 쓰는 줄이면 뺀다 — 타입별 수량 0·반대 방향 전용 줄까지
          // (2026-11-02 대표님 「필요없는호기도 목록에뜨네」)
          if (!panelUsesRow(row, p)) return false;
          // 이미 다 채운 호기·그 호기에서 「제외」한 줄도 뺀다 — 줄 까닭이 없다
          // (2026-09-17 대표님 「앞 호기에 입고 수량이 다찬건 리스트에 안뜨게해」).
          // 10/1 에 «이미 채움 · 기록만»으로 띄웠다가 10/02 대표님 「이미 채워진 호기는 목록안뜨게」로 되돌림
          const rec = allMaterials[p.id]?.[boxOf(row)]?.[row.id];
          if (rec?.skip) return false;
          const need = panelNeedOf(row, p);
          return need <= 0 || (Number(rec?.qty) || 0) < need;
        }
        if (i < myAt) return false; // 앞 호기에서는 안 가져온다
        if (!row) return true;
        // 그 호기에 «입고로 잡혀 있는» 줄만 — 수량이 있어도 그 호기 타입이 안 쓰는 줄(보라 줄)이나
        // 「제외」한 줄은 입고가 아니다 (2026-10-06 대표님 「뒷호기중에 입고로 잡혀있는 품목의 호기만뜨게」)
        if (!panelUsesRow(row, p)) return false;
        const rec = allMaterials[p.id]?.[boxOf(row)]?.[row.id];
        return !rec?.skip && (Number(rec?.qty) || 0) > 0;
      })
      .map((p) => ({ value: p.id, label: isShipped(p) ? `${panelName(p)} (출고됨)` : panelName(p) }));
  };
  // 「가져간 호기」 목록에서 앞 호기가 왜 빠졌는지 — 목록이 비면 이유를 한 줄로 보여 준다
  // (2026-10-02 대표님 「289 174b 빼기에 209가 안뜸」 — 화면이 무엇을 보고 뺐는지 드러나게)
  const earlierSkipped = (row) => {
    const mates = allPanels.filter((p) => (!p.회사 || p.회사 === company) && p.bomLink?.projectId === link?.projectId);
    const myAt = mates.findIndex((p) => p.id === panelId);
    if (myAt <= 0 || !row) return null;
    let full = 0;
    let type = 0;
    for (const p of mates.slice(0, myAt)) {
      const rec = allMaterials[p.id]?.[boxOf(row)]?.[row.id];
      if (!panelUsesRow(row, p) || rec?.skip) type += 1;
      else if (panelNeedOf(row, p) > 0 && (Number(rec?.qty) || 0) >= panelNeedOf(row, p)) full += 1;
    }
    return { total: myAt, full, type };
  };
  const spareByItem = useMemo(() => {
    if (!link?.projectId) return {};
    const assigned = allPanels.filter((p) => p.paidSet && p.bomLink?.projectId === link.projectId);
    const consumed = consumedByItem(
      bomRows,
      assigned.map((p) => allMaterials[p.id] || {}),
    );
    const out = {};
    for (const [itemId, q] of Object.entries(receivedByItem)) out[itemId] = q - (consumed[itemId] || 0);
    return out;
  }, [link?.projectId, allPanels, bomRows, allMaterials, receivedByItem]);

  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/production', { replace: true }));

  if (!loadedPanels)
    return (
      <div className="page">
        <p className="text-muted">불러오는 중…</p>
      </div>
    );
  if (!panel)
    return (
      <div className="page">
        <p className="text-muted">호기 없음</p>
        {/* (2026-09-05 뒤로가기 표준) */}
        <button type="button" className="btn btn-sm btn-outline" onClick={back}>
          <Icon name="chevronLeft" className="btn-ic" />
          생산현황
        </button>
      </div>
    );
  if (!hasBomLink(panel))
    return (
      <div className="page">
        <h2 className="page-title pmat-title">{title}</h2>
        <p className="text-muted">연결된 BOM 없음. 생산현황 상세에서 BOM 프로젝트와 타입을 먼저 골라 주세요.</p>
        {/* (2026-09-05 뒤로가기 표준) · BOM 없는 호기도 숨기고 풀 수 있게 「이 호기 숨김」 (2026-11-09 대표님 —
            v187.8 에 단추를 윗줄로 옮기며 이 화면에서 빠졌다) */}
        <div className="pmat-nobom-actions">
          <button type="button" className="btn btn-sm btn-outline" onClick={back}>
            <Icon name="chevronLeft" className="btn-ic" />
            생산현황
          </button>
          {hideBtn}
        </div>
      </div>
    );

  // 다 받기 전엔 그리지 않는다 — 입고 기록이 오기 전에 그리면 요약이 「0/14」로 떴다가
  // 「14/14」로 튀고, 「재고 N」도 나중에 붙는다 (2026-09-14 대표님 잔상 조사)
  const ready =
    bomFor === link.projectId &&
    has('master', 'settings', 'receivedByItem', 'allMaterials', 'allPanels') &&
    (!company || has('freeStock', 'paidStock'));
  if (!ready)
    return (
      <div className="page">
        <p className="text-muted">불러오는 중…</p>
      </div>
    );

  // 제목 줄과 BOX 탭 줄이 번갈아 쓰는 조각 — 한 번만 적어 둔다
  const bomLabel = (
    <span className="pmat-link">
      BOM <strong>{link.projectName || project?.name || ''}</strong>
      {link.variantLabel ? (
        <span className="pmat-variant">{link.variantLabel}</span>
      ) : (
        <span className="pmat-variant is-common">공통</span>
      )}
    </span>
  );
  const printBtn = (
    <button type="button" className="btn btn-sm btn-outline" onClick={openPrint}>
      <Icon name="doc" className="btn-ic" />
      체크리스트 출력
    </button>
  );

  const docNo = `MAT${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
  const stamp = localStamp();

  return (
    <div className="page pmat-page">
      {/* ── 화면 ── */}
      {/* 허브 안에서는 제목 줄을 따로 두지 않는다 — 어느 호기인지는 위 칩 줄이, 어느 BOX 인지는
        바로 아래 탭이 이미 말해 준다 (2026-09-22 대표님 「아래 리스트 더 많이 보이게」).
        BOM 이름·타입은 칩이 이미 말해 주어 뺐고, 「체크리스트 출력」은 허브 맨 윗줄로 올렸다 —
        BOX 탭 줄 오른쪽에 두면 태블릿에서 넘쳐 줄이 하나 더 생겼다 (2026-10-16 대표님 「표시한곳 없애고
        출력버튼 위로 올려서 한줄 공간 확보」) */}
      {embedded && printSlot && createPortal(printBtn, printSlot)}
      {!embedded && (
        <div className="page-header no-print">
          <div>
            <button type="button" className="btn btn-sm btn-outline" onClick={back}>
              <Icon name="chevronLeft" className="btn-ic" />
              생산현황
            </button>
            {/* 제목과 BOM 정보를 한 줄로 — 표 볼 자리를 넓힌다 (2026-09-08 대표님 「상단이 너무 많이 차지」) */}
            <h2 className="page-title pmat-title">
              {title} <span className="pmat-title-sub">· {box} 자재 체크</span>
              {bomLabel}
            </h2>
          </div>
          <div className="page-actions">{printBtn}</div>
        </div>
      )}

      {/* BOX 탭 — 이 BOM 에 줄이 있는 BOX 만. 오른쪽 끝에 보기(전체·부족·완료) */}
      <div className="pmat-boxes no-print">
        {/* BOX 칩 — 하나씩 떨어진 칩, 자재 출고 날짜는 이름 앞에 (2026-10-20 대표님 「전체를 한 테두리로
            두지말고 출고 일자로 앞에 표기」). 넘치면 줄을 바꾸지 않고 옆으로 민다 */}
        <div className="pmat-box-chips" role="tablist" aria-label="BOX">
          {[
            ALL_BOXES,
            ...(boxesWithRows.length ? boxesWithRows : CHECKABLE_BOXES.filter((b) => !(panel && noMatCheck(panel, b)))),
          ]
            // 칩 차례만 준비작업 → LOCAL (판금 칩 옆에 LOCAL) — 2026-11-02 대표님 「준비작업 로컬 위치 변경」
            // LOCAL 을 맨 뒤로 빼서 다시 붙인다 — 다른 BOX 차례는 그대로
            .filter((b) => b !== 'LOCAL')
            .concat(boxesWithRows.includes('LOCAL') || !boxesWithRows.length ? ['LOCAL'] : [])
            .map((b) => {
              const all = b === ALL_BOXES;
              const o = !all && panel ? matOut(panel, b) : null;
              const n = all ? boxesWithRows.reduce((a2, x) => a2 + (shortByBox[x] || 0), 0) : shortByBox[b] || 0;
              return (
                <button
                  key={b}
                  type="button"
                  role="tab"
                  aria-selected={box === b && !sheetView}
                  className={`pmat-box-chip${box === b && !sheetView ? ' on' : ''}`}
                  // 판금 보기에서 BOX 를 누르면 그 BOX 의 도급으로 — BOX 는 도급·사급 출고 자리다
                  onClick={() => (sheetView ? putParams({ box: b, sup: 'paid' }) : box !== b && setBox(b))}
                >
                  {o && (
                    <span
                      className={`pmat-box-out${o.short > 0 ? ' is-short' : ''}`}
                      title={`자재 출고${o.short > 0 ? ` — ${o.short}종 모자람` : ''}`}
                    >
                      {fmtShort(o.at)}
                    </span>
                  )}
                  {/* 「BOX」는 뺀다 — 날짜가 앞에 붙으면 10개가 한 줄에 안 들었다 (P/W · H/T 상 · L/D …) */}
                  <span className="pmat-box-name" title={b}>
                    {b.replace(' BOX', '')}
                  </span>
                  {n > 0 && <span className="pmat-box-n">{n}</span>}
                </button>
              );
            })}
          {/* 판금 — 맨 오른쪽 (2026-11-02 대표님 「여기도 맨우측으로」). 모든 BOX 의 판금 줄을 한 표로 보고, 묶음(로컬·박스)째 출고한다
              (2026-10-30 대표님 「앞에 판금 탭」 · 「판금 눌렀을때 출고 묶음」) */}
          {SHEET_GROUPS.some((g) => sheetShort[g]) && (
            <button
              type="button"
              role="tab"
              aria-selected={sheetView}
              className={`pmat-box-chip${sheetView ? ' on' : ''}${sheetOuts.length > 1 ? ' has-outs2' : ''}`}
              onClick={() => !sheetView && putParams({ box: ALL_BOXES, sup: MADE })}
            >
              {/* 나간 묶음마다 「로 10.30」「박 10.29」 — BOX 칩과 같은 꼴, 모자란 채 나갔으면 빨강
                  (2026-11-02 대표님 「판금은 출고날짜 안찍히나?」 → A안) */}
              {sheetOuts.length > 0 && (
                <span className="pmat-box-outs">
                  {sheetOuts.map(([g, o]) => (
                    <span
                      key={g}
                      className={`pmat-box-out${o.short > 0 ? ' is-short' : ''}`}
                      title={`${SHEET_GROUP_HINT[g]} 출고${o.short > 0 ? ` — ${o.short}줄 모자람` : ''}`}
                    >
                      {g[0]} {fmtShort(o.at)}
                    </span>
                  ))}
                </span>
              )}
              <span className="pmat-box-name">{MADE}</span>
              {sheetShortN > 0 && <span className="pmat-box-n">{sheetShortN}</span>}
            </button>
          )}
        </div>
        {/* 전체 입고 — BOX 칩 줄 오른쪽 끝(액션은 우측). 아래 갈래 줄은 1340px에서 꽉 차 50px 넘쳤다 (2026-11-30) */}
        {!locked &&
          panel &&
          company &&
          (supplyTab === 'free' || ledgerOn(settings, company, supplyTab === MADE ? 'made' : 'paid')) &&
          (bulkUndoable ? (
            <button
              type="button"
              className="btn btn-sm btn-outline pmat-bulk-btn is-undo"
              onClick={async () => {
                const n = bulkUndoable.done.reduce((a, x) => a + (x.after - x.b), 0);
                if (!(await confirm(`방금 넣은 ${bulkUndoable.done.length}줄 · ${n}개를 빼서 통으로 돌립니다.`)))
                  return;
                undoBulk(bulkUndoable.done);
              }}
              title="방금 한 전체 입고를 그대로 뺀다"
            >
              <Icon name="close" className="btn-ic" />
              전체 입고 취소
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-outline pmat-bulk-btn"
              onClick={openBulk}
              title="지금 보는 줄을 재고 통에 있는 만큼 한 번에 입고"
            >
              <Icon name="check" className="btn-ic" />
              전체 입고
            </button>
          ))}
      </div>

      {/* 타입을 안 정한 호기는 M7H·T5391 전용 자재를 «둘 다» 보게 된다 — 같은 품목이 두 줄로
        보여 수량이 부풀어 읽힌다. 체크는 막지 않고 알리기만 한다
        (2026-09-17 대표님 「경고만 표시」) */}
      {!link?.variantKey && boxesWithRows.length > 0 && (
        <p className="pmat-novariant no-print">
          이 호기는 <strong>타입(형번) 미정</strong>. 타입 전용 자재가 모두 보여 같은 품목이 두 줄로 나올 수 있습니다.
          생산현황에서 타입을 먼저 정해 주세요.
        </p>
      )}

      {/* 도급 / 사급 탭 + 진행 */}
      <div className="pmat-kinds no-print">
        <ViewSwitch
          options={[
            hasPaid && {
              value: 'paid',
              label: '도급',
              count: (
                <span className={summary.paid.done < summary.paid.total ? 'is-short' : ''}>
                  {summary.paid.done}/{summary.paid.total}
                </span>
              ),
            },
            {
              value: 'free',
              label: '사급',
              count: (
                <span className={summary.free.done < summary.free.total ? 'is-short' : ''}>
                  {summary.free.done}/{summary.free.total}
                </span>
              ),
            },
            // 판금은 도급·사급과 나란한 네 번째 구분 — 줄이 아직 없어도 늘 보인다
            // (2026-09-12 대표님 「여기도 도급 사급 옆에 판금 들어가야지」)
            {
              value: MADE,
              label: MADE,
              count: (
                <span className={summary.made.done < summary.made.total ? 'is-short' : ''}>
                  {summary.made.done}/{summary.made.total}
                </span>
              ),
            },
          ].filter(Boolean)}
          value={supplyTab}
          onChange={setSupplyTab}
          ariaLabel="도급 사급 구분"
        />
        {/* 안내는 잠겨 있을 때만 — 잠금을 풀면 그 자리를 「전부 비움·전부 들어옴」이 쓴다.
            둘을 함께 두면 줄이 하나 늘어 표가 그만큼 짧아졌다
            (2026-09-12 대표님 「잠금해제를하면 리스트가 다시작아짐」). */}
        {supplyTab === 'paid' && locked && (
          <span
            className="pmat-hint pmat-hint-paid"
            title="발주서 입고분이 도급 재고에 쌓이고, 세트 체크한 만큼 빠짐"
            aria-label="도급 재고 설명"
          >
            ⓘ
          </span>
        )}
        <div className="pmat-search-wrap">
          <input
            className="fstock-search pmat-search"
            value={qDraft}
            onChange={(e) => setQDraft(e.target.value)}
            placeholder="찾기 (도번·품명·규격)"
            aria-label="자재 찾기"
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
        {/* 「재고 없이 입고」·「이 호기 숨김」은 전체·부족·완료 옆으로 (2026-11-06 대표님 「이 버튼 … 위로 이동」「이것도 그 옆으로」) */}
        {(supplyTab === 'free' || (supplyTab === MADE && madeLedger)) && (
          <button
            type="button"
            className={`btn btn-sm ${noStock ? 'btn-primary' : 'btn-outline'}`}
            aria-pressed={noStock}
            onClick={() => setNoStock((v) => !v)}
            title={
              noStock
                ? `켜짐. 줄을 누르면 ${supplyTab === MADE ? MADE : '사급'} 재고 없이 바로 입고`
                : `켜면 ${supplyTab === MADE ? MADE : '사급'} 재고가 없어도 바로 입고 체크`
            }
          >
            <Icon name="check" className="btn-ic" />
            재고 없이 입고{noStock ? ' 켜짐' : ''}
          </button>
        )}
        {hideBtn}
        {/* 「안셈」 줄 꺼내 보기 — 기본은 감춰 둔다. 몇 줄이 감춰져 있는지 함께 보여 준다
            (2026-09-22 대표님 「필터에 숨김 보기 버튼을」) */}
        {(grayCount > 0 || showGray) && (
          <button
            type="button"
            className={`filter-chip pmat-gray-toggle${showGray ? ' on' : ''}`}
            onClick={toggleGray}
            aria-pressed={showGray}
            title="안셈 줄. 쓰지만 수량은 세지 않는 자재"
          >
            {showGray ? `안셈 ${grayCount} 보는 중` : `안셈 ${grayCount} 숨김`}
          </button>
        )}
        {/* 「전부 비움·전부 들어옴」은 없앴다 — 줄마다 «왜 없나 / 어떻게 채웠나»를 남기는 방향과
            어긋나고, 한 번에 밀면 사유가 통째로 비게 된다 (2026-09-15 대표님) */}
        {/* 자재 출고 — BOX 하나를 볼 때만, 이 줄 맨 오른쪽(액션은 우측). BOX 탭 줄에 두면 태블릿(1340px)에서
            한 줄을 따로 먹어 표가 밀렸다 (2026-10-20 교육자료 캡처 중 발견) */}
        {panel && sheetView && (
          <div className="pmat-out">
            {SHEET_GROUPS.filter((g) => sheetShort[g] || sheetOut(panel, g)).map((g) => {
              const o = sheetOut(panel, g);
              const n = sheetShort[g]?.short || 0;
              return o ? (
                <span key={g} className="pmat-out">
                  <button
                    type="button"
                    className={`btn btn-sm btn-outline pmat-out-done${o.short > 0 ? ' is-short' : ''}`}
                    onClick={() => setOutDateDlg({ kind: 'sheet', key: g, date: o.at })}
                    title={`${SHEET_GROUP_HINT[g]} — ${o.by ? `${o.by} 출고` : '출고'}${o.short > 0 ? ` · ${o.short}줄 모자란 채로 나감` : ''} · 눌러서 날짜 고치기`}
                  >
                    <Icon name="check" />
                    {g} {fmtShort(o.at)} 출고
                    {o.short > 0 && <b className="pmat-out-n">{o.short}</b>}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline pmat-out-cancel"
                    onClick={() => toggleSheetOut(g)}
                    aria-label={`${g} 판금 출고 취소`}
                    title={`${g} 판금 출고 취소`}
                  >
                    <Icon name="close" />
                  </button>
                </span>
              ) : (
                <button
                  key={g}
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => toggleSheetOut(g)}
                  title={`${SHEET_GROUP_HINT[g]}${n > 0 ? ` — 아직 ${n}줄 모자랍니다` : ''}`}
                >
                  <Icon name="check" className="btn-ic" />
                  {g} 판금 출고
                </button>
              );
            })}
          </div>
        )}
        {panel && box !== ALL_BOXES && box in outShortByBox && !noMatOut(panel, box) && (
          <div className="pmat-out">
            {matOut(panel, box) ? (
              <>
                {/* 나간 뒤에는 짧게 — 「10.20 출고」 + 모자란 종류 수 + 취소(×). 이 줄은 태블릿에서 꽉 차서
                    긴 문구를 두면 [출고 취소]가 잘렸다 (2026-10-20 실측) */}
                <button
                  type="button"
                  className={`btn btn-sm btn-outline pmat-out-done${matOut(panel, box).short > 0 ? ' is-short' : ''}`}
                  onClick={() => setOutDateDlg({ kind: 'mat', key: box, date: matOut(panel, box).at })}
                  title={`${matOut(panel, box).by ? `${matOut(panel, box).by} 출고` : '자재 출고'}${
                    matOut(panel, box).short > 0 ? ` — ${matOut(panel, box).short}종 모자란 채로 나감` : ''
                  } · 눌러서 날짜 고치기`}
                >
                  <Icon name="check" />
                  {fmtShort(matOut(panel, box).at)} 출고
                  {matOut(panel, box).short > 0 && <b className="pmat-out-n">{matOut(panel, box).short}</b>}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline pmat-out-cancel"
                  onClick={() => toggleMatOut(box)}
                  aria-label="자재 출고 취소"
                  title="자재 출고 취소"
                >
                  <Icon name="close" />
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => toggleMatOut(box)}
                title={outShortByBox[box] > 0 ? `아직 ${outShortByBox[box]}종 모자랍니다` : undefined}
              >
                <Icon name="check" className="btn-ic" />
                자재 출고{SHEET_WITH_BOX.includes(box) ? ' (판금 포함)' : ''}
              </button>
            )}
          </div>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="purchase-empty no-print">
          {searching
            ? `${allBoxes ? '' : `${box} 에 `}「${q.trim()}」에 맞는 자재 없음.${hitElsewhere ? ` 다른 구분(도급·사급·판금)에 ${hitElsewhere}줄 있음.` : ''}${hitOtherBox ? ` 다른 BOX 에 ${hitOtherBox}줄 있음. 전체에서 찾아 보세요.` : ''}`
            : rowView === 'short'
              ? '부족한 줄 없음'
              : rowView === 'done'
                ? '완료된 줄 없음'
                : `이 BOX 에 ${supplyTab === MADE ? MADE : supplyTab === 'free' ? '사급' : '도급'} 구성품 없음`}
        </p>
      ) : (
        <div className="table-scroll-x pmat-scroll no-print" ref={scrollRef}>
          <table className="table pmat-table no-fit">
            {/* 도급·사급 탭이 같은 폭이 되도록 열 폭을 고정한다. 규격은 남는 자리를 채워
                오른쪽에 빈 공간이 남지 않는다 (2026-09-05 대표님) */}
            <colgroup>
              {/* 코드 열은 뺐다 — 현장에서는 도번·품명으로 찾는다 (2026-09-08 대표님) */}
              {/* 1340px 태블릿에서 도번(6715-000911)·상태(고객사 0 · 당사 0)가 잘렸다 — 도번·상태를
                  늘리고 품명·기록을 줄인다. 규격은 남는 자리라 두 줄이 될 수 있다 (2026-09-17 대표님) */}
              {/* 작업 칸 — 단추가 최대 4개(취소·빼기·입고·수정). 실측 4개 = 190px 라 196px 로 잡는다.
                  「가」(큰 글자)는 안 쓰는 기준이므로 고정 px 로 둔다
                  (2026-09-17 대표님 「입고버튼 조건 은보이게 칸을좀더 늘려」) */}
              {/* 분류 열 추가 — 규격 옆 9%. 긴 값(「히터하 밑판(SMPS,부스바)고정」)은 잘리지 않고 두 줄로.
                  자리는 상태 15→12 · 도번 12.5→11.5 · 기록 6→5 · 비고 5.5→5 에서 받았다
                  (2026-09-23 대표님 「생산현황 품목리스트에도 분류 표시 · 태블릿에서 잘 보이게 · 짤리지 않고」) */}
              {/* 1340px 태블릿 + 사이드바 + 호기 목록이면 표가 870px 안팎 — 예전 배분으로는 규격이 52px 로 눌려
                  글자가 한두 자씩 세로로 쪼개졌다. 품명·분류·필요·입고·기록을 덜어 규격에 준다 (2026-10-20 실측) */}
              {/* 분류 5→9% · 도번 11.5→10.5% — 「P/W BOX 메인」「앞커버 무경(모자)」가 세 줄로 쪼개졌다 (2026-11-06 대표님 「분류 칸 더 크게 분배」) */}
              {['44px', '10.5%', '9%', null, '9%', '5%', '7%', '11%', '6%', '6%', '196px'].map((w, i) => (
                <col key={i} style={w ? { width: w } : undefined} />
              ))}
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
                <th scope="col" className="pmat-num">
                  필요
                </th>
                <th scope="col" className="pmat-num">
                  입고
                </th>
                <th scope="col">상태</th>
                <th scope="col">기록</th>
                <th scope="col">비고</th>
                {/* 제외/포함은 사급·도급, 배정 전후 가리지 않고 항상. 작업 열이라 맨 오른쪽·좁게
                    (2026-09-05 대표님 「폭을 줄이고 맨 우측으로」) */}
                <th scope="col" className="col-action pmat-act">
                  작업
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => {
                const got = shownQty(r);
                const outScope = !inScope(r); // 이 호기 방향이 아님 — 회색, 셈 없음
                const skipped = isSkipped(recOf(r), r.id);
                const short = skipped || outScope ? 0 : shortageOf(r.qty, got);
                // 다 찼나 — 저장값이 아니라 «화면에 보이는 수(got)»로. 숫자는 누르는 즉시 바뀌는데 초록은
                // 서버 저장이 끝나야 칠해져 한 박자 늦었다 (2026-11-14 대표님 「초록색 처리가 늦음」)
                const need = Number(r.qty) || 0;
                const done = outScope || need <= 0 || skipped || got >= need;
                const meta = recOf(r)[r.id];
                // 「전체」— BOX 가 바뀌는 자리에 구분줄 (재고 표와 같은 모양). 검색도 이제 고른 BOX 안에서만
                // 찾으므로 한 BOX 탭에서는 구분줄이 필요 없다 (2026-09-28)
                const newBox = allBoxes && (i === 0 || boxOf(shown[i - 1]) !== boxOf(r));
                const colCount = 11; // 분류 열 추가 (2026-09-23)
                return (
                  <Fragment key={r.id}>
                    {newBox && (
                      <tr className="fstock-boxrow">
                        <th scope="colgroup" colSpan={colCount}>
                          {boxOf(r)}
                          <em>{shown.filter((x) => boxOf(x) === boxOf(r)).length}품목</em>
                        </th>
                      </tr>
                    )}
                    <tr
                      data-row-id={r.id}
                      // 사급인데 «당사» 통에서 댄 몫이 있는 줄은 왼쪽에 파란 띠를 세운다. 상태 색(다 참·
                      // 부족·사유)은 그대로 두고 띠만 더해, 나중에 고객사에 청구할 줄을 한눈에 고른다
                      // (2026-09-18 대표님 「사급재고 당사꺼 사용한 곳은 파란색 줄표기」)
                      data-ours={recOf(r)[r.id]?.fromOurs > 0 ? '1' : undefined}
                      data-over={overOf(r) > 0 ? '1' : undefined}
                      className={
                        r._stray
                          ? 'is-stray'
                          : outScope
                            ? 'is-scope-out'
                            : skipped
                              ? 'is-skipped'
                              : // 당사 몫으로 채운 줄은 초록 대신 보라 (2026-10-08 대표님 「사급재고 당사껄 사용한건
                                // 초록색띄 말고 보라색으로 하고 당사사용 상태에 표시」)
                                recOf(r)[r.id]?.fromOurs > 0
                                ? 'is-ours'
                                : done
                                  ? 'is-done'
                                  : // 사유(미입고 말고)를 적었는데 아직 모자란 줄 — 줄 전체를 빨갛게
                                    // (2026-09-15 대표님 「사유를 입력한 수량 부족은 1번처럼 … 1줄 전체에 칠해줘」)
                                    (recOf(r)[r.id]?.log || []).some((l) => !(l.kind === 'why' && l.why === '미입고'))
                                    ? 'is-flagged'
                                    : short > 0 && got > 0
                                      ? 'is-partial'
                                      : ''
                      }
                    >
                      <td className="col-no">{i + 1}</td>
                      <td className="pmat-drawing">{r.drawingNo}</td>
                      {/* 긴 이름만 줄바꿈 — 코드·도번·기록은 한 줄로 (2026-09-05 대표님) */}
                      <td className="u-wrap">
                        {r.name}
                        {/* 현장 작업자가 «기록은 받았는데 실물이 없다»고 표시한 줄 — 이 줄 수량을 고치면 저절로 풀린다
                            (2026-11-13 대표님 「내가 체크해서 보낸게 실물은 없는 문제」) */}
                        {(() => {
                          const o = matOut(panel, boxOf(r));
                          const d = o?.다름?.[r.id];
                          return d && isDiff(o, r.id, receivedQty(recOf(r), r.id)) ? (
                            <span className="pmat-field-diff">
                              현장 미입고 · {d.by} {fmtShort(d.at)}
                            </span>
                          ) : null;
                        })()}
                      </td>
                      <td className="pmat-spec u-wrap" title={r.spec}>
                        {r.spec}
                      </td>
                      <td className="pmat-cat u-wrap" title={r.category || ''}>
                        {r.category || ''}
                      </td>
                      <td className="pmat-num">{Number(r.qty) || 0}</td>
                      <td className="pmat-num">
                        {outScope ? (
                          <span
                            className="pmat-locked-qty"
                            title={`${panel?.정역 || ''}방향 호기에는 쓰지 않는 자재 — BOM 에서 정·역을 가렸습니다`}
                          >
                            —
                          </span>
                        ) : locked ? (
                          <span
                            className={`pmat-locked-qty pmat-got${
                              skipped
                                ? ' is-skip'
                                : recOf(r)[r.id]?.fromOurs > 0
                                  ? ' is-ours'
                                  : got >= (Number(r.qty) || 0)
                                    ? ' is-full'
                                    : got > 0
                                      ? ' is-partial'
                                      : ''
                            }`}
                            title={
                              (skipped ? '이 호기에서 제외' : `${got || 0} / ${Number(r.qty) || 0}`) +
                              (recOf(r)[r.id]?.fromOurs > 0 ? ` · 당사가 댄 몫 ${recOf(r)[r.id].fromOurs}개` : '') +
                              (meta?.at ? ` · ${meta.at}${meta.by ? ` · ${meta.by}` : ''}` : '')
                            }
                          >
                            {got || 0}
                          </span>
                        ) : typing === r.id ? (
                          <input
                            className="num-input pmat-input"
                            onFocus={(e) => keepInView(e.currentTarget)}
                            type="number"
                            min="0"
                            inputMode="numeric"
                            autoFocus
                            value={draft[r.id] !== undefined ? draft[r.id] : got || ''}
                            placeholder="0"
                            onChange={(e) => setDraft((d) => ({ ...d, [r.id]: e.target.value }))}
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
                            className={`pmat-qty-btn${got > 0 ? ' is-filled' : ''}`}
                            onPointerDown={() => startPress(r)}
                            onPointerUp={() => endPress(r, got)}
                            onPointerLeave={cancelPress}
                            onPointerCancel={cancelPress}
                            onContextMenu={(e) => e.preventDefault()}
                            title={
                              got > 0
                                ? '누르면 0 으로 되돌립니다 · 길게 누르면 수량을 적습니다'
                                : `누르면 ${Number(r.qty) || 0}개(필요 수량)로 채웁니다 · 길게 누르면 수량을 적습니다`
                            }
                            aria-label={`${r.name} 입고 수량 ${got || 0}`}
                          >
                            {got || 0}
                          </button>
                        )}
                      </td>
                      {/* 「부족」 열도 없앴다 — 필요·입고 수량에서 바로 읽히고, 모자란 줄은 입고 수량이
                        주황·회색으로 보인다 (2026-09-15 대표님 「둘다」). 재고는 상태 칸으로 옮겼다 */}
                      <td className="pmat-state">
                        {/* BOM 수량이 줄어 넘치게 체크된 줄 — 그냥 두면 초과분이 어느 집계에도 안 잡혀
                          실물이 장부에서 증발한다. 「빼기 → 수량 줄어듦」으로 통에 돌려준다
                          (2026-09-18 대표님 「A B 전부 ㄱㄱ」) */}
                        {overOf(r) > 0 && (
                          <span
                            className="pmat-over-tag"
                            title="BOM 필요 수량이 줄어 체크가 넘침. 빼기에서 수량 줄어듦을 골라 재고로 돌려주세요"
                          >
                            초과 {overOf(r)}개 · 재고로 복원
                          </span>
                        )}
                        {r._stray && (
                          <span
                            className="pmat-stray-tag"
                            title="호기 타입이 바뀌어 현재 타입에 없는 줄. 취소로 재고에 돌려주거나 빼기에서 다른 호기로 넘기세요"
                          >
                            타입 바뀜 · 지금 타입에 없는 줄
                          </span>
                        )}
                        {got < (Number(r.qty) || 0) &&
                          (ledger(r) || stockOf(r) > 0) &&
                          (stockKindOf(r) === 'free' ? (
                            // 사급은 고객사 통·우리 통을 따로 (2026-09-15 대표님 「우리것과 고객사 사급재고표시를 따로」)
                            (() => {
                              const all = Math.max(0, Number(freeStock[r.itemId]?.qty) || 0);
                              const ours = Math.min(Math.max(0, Number(freeStock[r.itemId]?.ours) || 0), all);
                              return (
                                <span className={`pmat-instock${all <= 0 ? ' is-empty' : ''}`}>
                                  {/* 디에이치도 당사 칸을 다시 둔다 (2026-11-13 대표님) */}
                                  {`고객사 ${all - ours} · 당사 ${ours}`}
                                </span>
                              );
                            })()
                          ) : (
                            <span className={`pmat-instock${stockOf(r) <= 0 ? ' is-empty' : ''}`}>
                              재고 {stockOf(r)}
                            </span>
                          ))}
                        {recOf(r)[r.id]?.fromOurs > 0 && (
                          <span className="pmat-ours-tag">당사 사용 {recOf(r)[r.id].fromOurs}</span>
                        )}
                        {/* 분실·파손 장부에 걸린 줄 — 「파손 1 · 수리 대기」 / 「207에 빌려줌 1」. 운용은
                          자재 허브의 「분실·파손」 탭에서 (2026-09-15 대표님 「글자만」) */}
                        {(() => {
                          const s = rowSummary(recOf(r)[r.id]?.log || [], shortOfId);
                          return s ? (
                            <span className="pmat-incident" title={`${s} · 자재 이력 탭 참고`}>
                              {s}
                            </span>
                          ) : null;
                        })()}
                        {/* 옛 「분실·파손」 장부의 한 줄(「…에 빌려줌 1」)은 뺐다 — 지금은 자재 이력이
                          그 자리를 쓴다 (2026-09-16 대표님 「저 빌려줌 문구 삭제」) */}
                      </td>
                      {/* 아직 기록이 없으면 빈 칸 — 열 자체는 늘 서 있어야 칸이 안 밀린다 */}
                      <td className="pmat-meta">
                        {meta?.at ? (
                          <span title={`${meta.at}${meta.by ? ` · ${meta.by}` : ''}`}>
                            {String(meta.at).length >= 10 ? fmtShort(String(meta.at).slice(0, 10)).slice(-5) : meta.at}
                          </span>
                        ) : (
                          ''
                        )}
                        {/* 「재고에서 N」은 뺐다 — 이제 채우는 길이 재고뿐이라 늘 같은 말이 된다
                          (2026-09-15 대표님 「무조건 재고에서만 채울수있는데」) */}
                      </td>
                      {/* 비고 — 호기·줄마다 한 줄 메모, 잠금을 풀어야 적는다 (2026-09-05 대표님) */}
                      <td className="pmat-note-cell">
                        <MemoCell
                          value={recOf(r)[r.id]?.note || ''}
                          readOnly={!editMode}
                          title={`${r.name} 비고`}
                          ariaLabel={`${r.name} 비고`}
                          onSave={(v) => saveNote(r, v)}
                        />
                      </td>
                      {
                        <td className="col-action pmat-act">
                          {/* 「입고」는 사연이 있는 줄에만 — 아직 손 안 댄 미입고 줄에 붙으면 평소 채우는 법
                            (수량 칸에 적기)과 겹쳐 헷갈린다 (2026-09-15 대표님 「배정 되기 전이라 미입고인것에
                            입고 버튼이 있으면 헷갈리지않을까?」). 「미입고」로만 적은 줄도 평범한 상태라 안 붙는다 */}
                          {/* 「빼기」 — 입고된 것을 다시 빼며 까닭을 남긴다. 수량 칸에서 줄여도 같은 창이 뜨지만
                            태블릿에서는 단추가 눈에 띈다 (2026-09-17 대표님 「입고가 된것도 우측에 빼기 버튼」) */}
                          {/* 「취소」 — 입고든 사유든 손댄 줄을 처음 상태(미입고·사유 없음)로.
                            (2026-09-17 대표님 「취소 하나 만들고 누르면 처음 대기상태로」) */}
                          {!outScope && (got > 0 || (recOf(r)[r.id]?.log || []).length > 0) && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline pmat-act-btn"
                              onClick={() => openUndo(r)}
                              disabled={locked}
                              title={locked ? '고칠 권한이 없습니다' : '이 줄을 처음 상태로 복원'}
                            >
                              취소
                            </button>
                          )}
                          {!outScope && !skipped && got > 0 && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline pmat-act-btn"
                              onClick={() => openLog(r, 'out', 1)}
                              disabled={locked}
                              title={locked ? '고칠 권한이 없습니다' : '입고분 빼기. 사유 선택'}
                            >
                              빼기
                            </button>
                          )}
                          {/* 「입고」는 손 안 댄 미입고 줄에만 안 붙인다 — 평소 채우는 법(수량 칸에 적기)과
                            겹쳐 헷갈리기 때문 (2026-09-15 대표님). 이미 일부라도 들어온 줄은 손댄 줄이므로
                            붙는다 (2026-09-17 대표님 「입고버튼 조건 은보이게」) */}
                          {!outScope &&
                            !skipped &&
                            got < (Number(r.qty) || 0) &&
                            (got > 0 ||
                              (recOf(r)[r.id]?.log || []).some((l) => !(l.kind === 'why' && l.why === '미입고'))) && (
                              <button
                                type="button"
                                className="btn btn-sm btn-primary pmat-act-btn"
                                onClick={() => openLog(r, 'in', Math.max(1, (Number(r.qty) || 0) - got))}
                                disabled={locked}
                                title={locked ? '고칠 권한이 없습니다' : '채운 방법을 적고 수량 올리기'}
                              >
                                입고
                              </button>
                            )}
                          {/* 사유를 아직 안 적은 줄은 「사유」, 적은 줄은 「입고」 옆에 「수정」 —
                            사유를 다시 적을 수 있게 (2026-09-16 대표님 「입고 버튼 옆에 수정 버튼」) */}
                          {!outScope && !skipped && got < (Number(r.qty) || 0) && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline pmat-act-btn"
                              onClick={() => openLog(r, 'why')}
                              disabled={locked}
                              title={
                                locked
                                  ? '고칠 권한이 없습니다'
                                  : (recOf(r)[r.id]?.log || []).some((l) => !(l.kind === 'why' && l.why === '미입고'))
                                    ? '부족 사유 다시 적기. 수량은 그대로, 이전 기록은 자재 이력에 남음'
                                    : '부족 사유만 적기. 수량은 그대로'
                              }
                            >
                              {(recOf(r)[r.id]?.log || []).some((l) => !(l.kind === 'why' && l.why === '미입고'))
                                ? '수정'
                                : '사유'}
                            </button>
                          )}
                          {/* 「제외」는 없앴다 — 까닭 없이 줄을 셈에서 빼는 것이라 「왜 없나 / 어떻게 채웠나」를
                            남기는 방향과 어긋난다 (2026-09-15 대표님 「그냥 제외 시키는건 컨셉에 안맞으니」).
                            BOM 에 안 들어가는 자재는 BOM 의 「정·역」이나 타입으로 가른다.
                            이미 제외해 둔 줄에만 「포함」을 남겨 되돌릴 수 있게 한다. */}
                          {skipped && !outScope && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline pmat-act-btn"
                              onClick={() => toggleSkip(r, false)}
                              disabled={!editMode}
                              title={editMode ? '이 호기에서 다시 넣기' : '고칠 권한이 없습니다'}
                            >
                              포함
                            </button>
                          )}
                        </td>
                      }
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ── 출력 — 종이로 대조하고 나중에 옮겨 적는 체크리스트 (대표님 「출력도 가능해야함」) ── */}
      <div className="print-form-iopn print-form-paged print-only">
        {(printJobs && printJobs.length > 0
          ? printJobs
          : [
              {
                key: 'now',
                panel,
                box,
                kind: supplyTab === 'free' ? 'free' : supplyTab === MADE ? 'made' : 'paid',
                rows: shown,
                rec: rec,
              },
            ]
        ).map((job, jn, arr) => {
          const jl = job.panel?.bomLink || {};
          const name = `${job.panel?.프로젝트 || ''}${job.panel?.호기 ? ` ${job.panel.호기}` : ''}`.trim();
          if (job.short) {
            const units = job.panels.map(unitShort);
            const multi = [...(job.kinds || [])].length > 1;
            return (
              <div className="bom-print-page pmat-print-page" key={job.key}>
                <IopnDocBrand title={`자재 부족 합계 · ${job.panels.length}대`} titleClass="bom-list-title is-long" />
                <div className="bom-print-supplier-band">
                  호기 {units.join(' · ')} —{' '}
                  {['paid', 'free', 'made']
                    .filter((k) => job.kinds.has(k))
                    .map((k) => KIND_LABEL[k])
                    .join('·')}{' '}
                  · 부족 품목만
                </div>
                <table className="iopn-items-table pmat-print-table is-short">
                  <thead>
                    <tr>
                      <th scope="col" className="c-no">
                        NO
                      </th>
                      {multi && (
                        <th scope="col" className="c-kind">
                          갈래
                        </th>
                      )}
                      <th scope="col" className="c-name">
                        품목명
                      </th>
                      <th scope="col" className="c-drawing">
                        도번
                      </th>
                      <th scope="col" className="c-spec">
                        규격
                      </th>
                      <th scope="col" className="c-qty">
                        필요
                      </th>
                      <th scope="col" className="c-qty">
                        입고
                      </th>
                      <th scope="col" className="c-qty c-lack">
                        부족
                      </th>
                      <th scope="col" className="c-where">
                        부족 호기
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {job.rows.map((r, i) => (
                      <tr key={r.key}>
                        <td className="c-no">{job.start + i + 1}</td>
                        {multi && <td className="c-kind">{KIND_LABEL[r.kind]}</td>}
                        <td className="c-name">{r.name}</td>
                        <td className="c-drawing">{r.drawingNo}</td>
                        <td className="c-spec">{r.spec}</td>
                        <td className="c-qty">{r.need}</td>
                        <td className={`c-qty${r.got ? '' : ' is-zero'}`}>{r.got || '–'}</td>
                        <td className="c-qty c-lack">{r.lack}</td>
                        <td className="c-where">
                          {r.per.map((x) => (
                            <span key={x.panelId} className="pmat-where-chip">
                              {x.unit}
                              <b>×{x.lack}</b>
                            </span>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  {/* 합계 — 발주 수량을 한눈에. 여러 장으로 나뉘면 마지막 장에만 (2026-10-07 「출력물 다듬어」) */}
                  {jn === arr.length - 1 && (
                    <tfoot>
                      <tr>
                        <td colSpan={multi ? 5 : 4} className="c-sum-label">
                          합계 · {job.total.items}품목
                        </td>
                        <td className="c-qty">{job.total.need}</td>
                        <td className="c-qty">{job.total.got || '–'}</td>
                        <td className="c-qty c-lack">{job.total.lack}</td>
                        <td className="c-where" />
                      </tr>
                    </tfoot>
                  )}
                </table>
                <div className="bom-print-footer">
                  <span>(주)아이오피엔 · 호기 자재 부족 합계 · {docNo}</span>
                  <span>출력 {stamp}</span>
                  <span>
                    페이지 {jn + 1} / {arr.length}
                  </span>
                </div>
              </div>
            );
          }
          if (job.wide) {
            const short = (p) => {
              const nm2 = `${p.프로젝트 || ''}${p.호기 ? ` ${p.호기}` : ''}`.trim();
              const m = /(\d{3})$/.exec(nm2);
              return m ? m[1] : nm2.slice(-6);
            };
            return (
              <div className="bom-print-page pmat-print-page is-wide" key={job.key}>
                {/* 제목에 무엇을·몇 대인지 박는다. 호기 이름은 표 머리에 이미 있으니 다시 늘어놓지 않는다
                  (2026-09-22 대표님 「자재 입고 현황으로 상단에 박아주고 댓수랑」) */}
                <IopnDocBrand
                  title={`자재 입고 현황 · ${(job.kinds || [job.kind]).map((k) => KIND_LABEL[k]).join('·')} · ${job.panels.length}대`}
                  titleClass="bom-list-title is-long"
                />
                <table className="iopn-items-table pmat-wide-table">
                  <thead>
                    <tr>
                      <th scope="col" className="c-no">
                        NO
                      </th>
                      <th scope="col" className="c-drawing">
                        도번
                      </th>
                      <th scope="col" className="c-spec">
                        규격
                      </th>
                      {job.panels.map((p) => (
                        <th scope="col" className="c-unit" key={p.id}>
                          {short(p)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {job.rows.map((r, i) => (
                      <tr key={r.key}>
                        <td className="c-no">{i + 1}</td>
                        <td className="c-drawing">{r.drawingNo}</td>
                        <td className="c-spec">
                          {(job.kinds || []).length > 1 && (
                            <span className="pmat-print-kind">{KIND_LABEL[r.kind]}</span>
                          )}
                          <b className="pmat-wide-name">{r.name}</b>
                          {r.spec ? ` ${r.spec}` : ''}
                        </td>
                        {job.panels.map((p) => {
                          const c = r.per[p.id];
                          if (!c)
                            return (
                              <td className="c-unit is-none" key={p.id}>
                                —
                              </td>
                            );
                          const lack = Math.max(0, c.need - c.got);
                          return (
                            <td className={`c-unit${lack > 0 ? ' is-short' : ''}`} key={p.id}>
                              {c.got}/{c.need}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="bom-print-footer">
                  <span>(주)아이오피엔 · 호기 자재 체크 · {docNo}</span>
                  <span>출력 {stamp}</span>
                  <span>
                    페이지 {jn + 1} / {arr.length}
                  </span>
                </div>
              </div>
            );
          }
          if (job.merged) {
            const multi = (job.kinds || []).length > 1;
            return (
              <div className="bom-print-page pmat-print-page" key={job.key}>
                <IopnDocBrand title={`${name} · 자재 체크`} titleClass="bom-list-title is-long" />
                <div className="bom-print-supplier-band">
                  {jl.projectName || ''}
                  {jl.variantLabel ? ` · ${jl.variantLabel}` : ' · 공통'}
                  {` — ${(job.kinds || []).map((k) => KIND_LABEL[k]).join('·')} · BOX 모아 보기 · ${job.rows.length}품목`}
                </div>
                <table className="iopn-items-table pmat-print-table is-merged">
                  <thead>
                    <tr>
                      <th scope="col" className="c-no">
                        NO
                      </th>
                      <th scope="col" className="c-box">
                        BOX
                      </th>
                      <th scope="col" className="c-name">
                        품목명
                      </th>
                      <th scope="col" className="c-drawing">
                        도번
                      </th>
                      <th scope="col" className="c-spec">
                        규격
                      </th>
                      <th scope="col" className="c-qty">
                        필요
                      </th>
                      <th scope="col" className="c-qty">
                        입고
                      </th>
                      <th scope="col" className="c-qty">
                        부족
                      </th>
                      <th scope="col" className="c-check">
                        확인
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {job.rows.map((r, i) => {
                      const got = receivedQty(r._rec, r.id);
                      const newBox = i === 0 || job.rows[i - 1]._box !== r._box;
                      return (
                        <tr key={`${r._box}|${r.id}`} className={newBox && i > 0 ? 'is-box-start' : ''}>
                          <td className="c-no">{i + 1}</td>
                          <td className="c-box">
                            {newBox ? r._box : ''}
                            {multi && <span className="pmat-print-kind">{KIND_LABEL[r._kind]}</span>}
                          </td>
                          <td className="c-name">{r.name}</td>
                          <td className="c-drawing">{r.drawingNo}</td>
                          <td className="c-spec">{r.spec}</td>
                          <td className="c-qty">{Number(r.qty) || 0}</td>
                          <td className="c-qty">{got || ''}</td>
                          <td className="c-qty">{shortageOf(r.qty, got) || ''}</td>
                          <td className="c-check"></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="bom-print-footer">
                  <span>(주)아이오피엔 · 호기 자재 체크 · {docNo}</span>
                  <span>출력 {stamp}</span>
                  <span>
                    페이지 {jn + 1} / {arr.length}
                  </span>
                </div>
              </div>
            );
          }
          return (
            <div className="bom-print-page pmat-print-page" key={job.key}>
              <IopnDocBrand title={`${name} · ${job.box} 자재 체크`} titleClass="bom-list-title is-long" />
              <div className="bom-print-supplier-band">
                {jl.projectName || ''}
                {jl.variantLabel ? ` · ${jl.variantLabel}` : ' · 공통'} — {KIND_LABEL[job.kind] || '도급'}
                {job.kind === 'free' ? ' (고객사 제공)' : ''} · {job.rows.length}품목
              </div>
              <table className="iopn-items-table pmat-print-table">
                <thead>
                  <tr>
                    <th scope="col" className="c-no">
                      NO
                    </th>
                    <th scope="col" className="c-name">
                      품목명
                    </th>
                    <th scope="col" className="c-drawing">
                      도번
                    </th>
                    <th scope="col" className="c-spec">
                      규격
                    </th>
                    <th scope="col" className="c-qty">
                      필요
                    </th>
                    <th scope="col" className="c-qty">
                      입고
                    </th>
                    <th scope="col" className="c-qty">
                      부족
                    </th>
                    <th scope="col" className="c-check">
                      확인
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {job.rows.map((r, i) => {
                    const got = receivedQty(job.rec, r.id);
                    return (
                      <tr key={r.id}>
                        <td className="c-no">{i + 1}</td>
                        <td className="c-name">{r.name}</td>
                        <td className="c-drawing">{r.drawingNo}</td>
                        <td className="c-spec">{r.spec}</td>
                        <td className="c-qty">{Number(r.qty) || 0}</td>
                        <td className="c-qty">{got || ''}</td>
                        <td className="c-qty">{shortageOf(r.qty, got) || ''}</td>
                        <td className="c-check"></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="bom-print-footer">
                <span>(주)아이오피엔 · 호기 자재 체크 · {docNo}</span>
                <span>출력 {stamp}</span>
                <span>
                  페이지 {jn + 1} / {arr.length}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* 출고일 고치기 */}
      {outDateDlg && (
        <Modal
          isOpen
          onClose={() => setOutDateDlg(null)}
          title={`${outDateDlg.key} ${outDateDlg.kind === 'sheet' ? '판금 ' : '자재 '}출고일`}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveOutDate();
            }}
          >
            <div className="form-group">
              <label htmlFor="pmat-out-date">출고일</label>
              <input
                id="pmat-out-date"
                type="date"
                required
                max={getToday()}
                value={outDateDlg.date || ''}
                onChange={(e) => setOutDateDlg((d) => ({ ...d, date: e.target.value }))}
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={() => setOutDateDlg(null)}>
                취소
              </button>
              <button type="submit" className="btn btn-primary">
                저장
              </button>
            </div>
          </form>
        </Modal>
      )}
      {/* 출력 설정 — 호기를 여러 대 묶고 갈래·보기·BOX 를 고른다 (2026-09-22 대표님) */}
      {printCfg && (
        <Modal isOpen onClose={() => setPrintCfg(null)} title="체크리스트 출력" size="lg">
          <div className="form-group">
            <label>호기 ({printCfg.panels.size}대 고름)</label>
            <div className="pmat-print-panels">
              {printable.map((p) => {
                const nm = `${p.프로젝트 || ''}${p.호기 ? ` ${p.호기}` : ''}`.trim();
                const on = printCfg.panels.has(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`filter-chip${on ? ' on' : ''}`}
                    onClick={() => togglePrintSet('panels', p.id)}
                    aria-pressed={on}
                  >
                    {nm}
                    {p.bomLink?.variantLabel ? ` · ${String(p.bomLink.variantLabel).split('/')[0].trim()}` : ''}
                  </button>
                );
              })}
            </div>
            <div className="pmat-print-all">
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => setPrintCfg((c) => ({ ...c, panels: new Set(printable.map((p) => p.id)) }))}
              >
                전체 고르기
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => setPrintCfg((c) => ({ ...c, panels: new Set([panelId]) }))}
              >
                이 호기만
              </button>
            </div>
          </div>
          <div className="form-group">
            <label>묶음 방식</label>
            <ViewSwitch
              options={[
                { value: 'short', label: '부족 합계' },
                { value: 'wide', label: '한 장에 호기 칸으로 (가로)' },
                { value: 'each', label: '호기마다 한 장 (세로)' },
              ]}
              value={printCfg.layout}
              onChange={(v) => setPrintCfg((c) => ({ ...c, layout: v }))}
              ariaLabel="묶음 방식"
            />
          </div>
          <div className="form-row">
            <div className="form-group">
              <label>갈래</label>
              <div className="pmat-print-panels">
                {['paid', 'free', 'made'].map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={`filter-chip${printCfg.kinds.has(k) ? ' on' : ''}`}
                    onClick={() => togglePrintSet('kinds', k)}
                    aria-pressed={printCfg.kinds.has(k)}
                  >
                    {KIND_LABEL[k]}
                  </button>
                ))}
              </div>
            </div>
            {printCfg.layout !== 'short' && (
              <div className="form-group">
                <label>보기</label>
                <ViewSwitch
                  options={[
                    { value: 'all', label: '전체' },
                    { value: 'short', label: '부족' },
                    { value: 'done', label: '완료' },
                  ]}
                  value={printCfg.view}
                  onChange={(v) => setPrintCfg((c) => ({ ...c, view: v }))}
                  ariaLabel="출력할 보기"
                />
              </div>
            )}
            <div className="form-group">
              <label>BOX</label>
              <Select
                value={printCfg.box}
                onChange={(v) => setPrintCfg((c) => ({ ...c, box: v }))}
                options={[{ value: ALL_BOXES, label: '전체' }, ...CHECKABLE_BOXES.map((b) => ({ value: b, label: b }))]}
                ariaLabel="출력할 BOX"
                native
              />
            </div>
          </div>
          {printCfg.layout !== 'short' && (
            <label className="pmat-print-merge">
              <input
                type="checkbox"
                checked={!!printCfg.merge}
                onChange={(e) => setPrintCfg((c) => ({ ...c, merge: e.target.checked }))}
              />
              <span>
                <b>한 장에 모아 찍기</b>
                <em>BOX·갈래로 종이를 나누지 않고 품목을 한 표에 — 줄마다 BOX·갈래 표시</em>
              </span>
            </label>
          )}
          <p className="field-hint">
            {printCfg.layout === 'short'
              ? '고른 호기의 부족 품목만 한 표로. 같은 품목은 BOX·호기를 합산하고 호기별 수량도 적습니다. 발주서 작성용.'
              : printCfg.layout === 'wide'
                ? printCfg.merge
                  ? '가로 용지, 품목은 줄 · 호기는 칸. 칸마다 입고/필요. 고른 구분을 한 표로.'
                  : '가로 용지, 품목은 줄 · 호기는 칸. 칸마다 입고/필요. 구분별로 따로 출력.'
                : printCfg.merge
                  ? '호기당 한 표. 모든 BOX·구분을 BOX 순서로. 줄이 많으면 다음 장으로.'
                  : '호기 · BOX · 구분마다 한 장씩 출력. 줄 없는 조합은 제외.'}
          </p>
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={() => setPrintCfg(null)}>
              취소
            </button>
            <button type="button" className="btn btn-primary" onClick={runPrint}>
              출력
            </button>
          </div>
        </Modal>
      )}

      {/* 줄에서 한 일을 적는 창 — 왜 줄었나 / 어떻게 채웠나 / 왜 비어 있나 (2026-09-15 대표님) */}
      {logForm && (
        <Modal
          isOpen
          onClose={() => setLogForm(null)}
          title={logForm.kind === 'in' ? '입고 기록' : logForm.kind === 'out' ? '감소 사유' : '부족 사유'}
        >
          <form onSubmit={submitLog}>
            <p className="field-hint" style={{ marginTop: 0 }}>
              <strong>{logForm.row.name || logForm.row.code}</strong>
              {logForm.row.spec ? ` · ${logForm.row.spec}` : ''} · {boxOf(logForm.row)}
            </p>
            <div className="form-group">
              <label>사유</label>
              <Select
                value={logForm.why}
                onChange={(v) => setLogForm((f) => ({ ...f, why: v, mate: needsMate(f.kind, v) ? f.mate : '' }))}
                options={whyList(logForm.kind, logForm.row).map((w) => ({
                  value: w,
                  label: whyLabel(logForm.kind, w),
                }))}
                ariaLabel="사유"
                native
              />
            </div>
            {needsMate(logForm.kind, logForm.why) && (
              <div className="form-group">
                <label>
                  {logForm.kind === 'in' ? '가져온 호기' : '받을 호기'}
                  <span className="pmat-opt"> (고르지 않아도 됩니다)</span>
                </label>
                <Select
                  value={logForm.mate}
                  onChange={(v) => setLogForm((f) => ({ ...f, mate: v }))}
                  options={[
                    { value: '', label: '호기 아님 (비고에 적기)' },
                    ...mateList(logForm.row, logForm.kind === 'in' ? 'later' : 'earlier'),
                  ]}
                  placeholder="호기 선택"
                  ariaLabel="상대 호기"
                  native
                />
                {logForm.kind !== 'in' &&
                  (() => {
                    const sk = earlierSkipped(logForm.row);
                    if (!sk || sk.full + sk.type === 0) return null;
                    return (
                      <p className="field-hint pmat-mate-skip">
                        앞 호기 {sk.total}대 중 {sk.full > 0 && `이미 채움 ${sk.full}대`}
                        {sk.full > 0 && sk.type > 0 && ' · '}
                        {sk.type > 0 && `이 자재를 안 쓰는 호기(타입·방향·제외) ${sk.type}대`}는 목록에서 제외.
                      </p>
                    );
                  })()}
                <p className="field-hint">
                  {logForm.kind === 'out'
                    ? '호기를 고르면 그 호기 줄이 그만큼 늘고 양쪽에 기록 남음'
                    : logForm.kind === 'in'
                      ? '호기를 고르면 그 호기 줄이 그만큼 줄고 부족 집계에 반영'
                      : '수량은 그대로 두고 양쪽에 기록만 남깁니다.'}{' '}
                  고객사처럼 호기가 아닌 곳이면 고르지 말고 비고에 적어 주세요.
                </p>
              </div>
            )}
            {(logForm.kind === 'why' || logForm.kind === 'out') && logForm.why === '제외' && (
              <p className="field-hint">
                이 줄을 <strong>이 호기 집계에서 제외</strong>. 회색 표시, 부족에도 안 잡힙니다. 기본 BOM 은 그대로.
                되돌리려면 포함을 누르세요.
              </p>
            )}
            {logForm.kind === 'out' && (logForm.why === '불량' || logForm.why === '대여') && (
              <p className="field-hint">
                외부 반출로 기록하고 <strong>재고에는 넣지 않습니다</strong>. 교환품이 오거나 대여분이 돌아오면 자재
                이력에서 들어옴을 체크하세요.
                {logForm.why === '대여' && ' 대여처를 비고에 적어 주세요.'}
              </p>
            )}
            {logForm.kind === 'out' && logForm.why === '미입고' && (
              <p className="field-hint">
                잘못 채움 표시한 경우. 뺀 만큼 <strong>재고로 복원</strong>됩니다.
              </p>
            )}
            {logForm.kind !== 'why' && (
              <div className="form-group">
                <label>개수</label>
                <input
                  type="number"
                  min="1"
                  inputMode="numeric"
                  value={logForm.n}
                  onChange={(e) => setLogForm((f) => ({ ...f, n: e.target.value.replace(/[^0-9]/g, '') }))}
                  aria-label="개수"
                />
              </div>
            )}
            <div className="form-group">
              <label>비고</label>
              <input
                type="text"
                value={logForm.note}
                onChange={(e) => setLogForm((f) => ({ ...f, note: e.target.value }))}
                placeholder={
                  logForm.kind === 'in'
                    ? '예) 구매처 직납'
                    : logForm.kind === 'out'
                      ? '예) 잘못 체크함 · 289호기가 먼저 씀'
                      : '예) 발주 지연 · 다른 호기에서 먼저 씀'
                }
                aria-label="비고"
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={() => setLogForm(null)}>
                취소
              </button>
              <button type="submit" className="btn btn-primary" disabled={logSaving}>
                {logSaving ? '저장 중…' : '저장'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {bulkPlan && (
        <Modal isOpen onClose={() => setBulkPlan(null)} title="전체 입고" size="md">
          <p className="field-hint">
            재고 통에서 <b>{bulkPlan.list.length}줄</b> 채움 · 다 차는 줄 {bulkPlan.full}
            {bulkPlan.left > 0 && <> · 통 부족으로 남는 줄 {bulkPlan.left}</>}
          </p>
          {/* 표 대신 두 줄 목록 — 좁은 창에서 규격 칸이 밀려 잘렸다 (2026-11-30 대표님 「모달 짤림」) */}
          <div className="pmat-bulk-list">
            <div className="pmat-bulk-row is-head">
              <span>품명 · 규격</span>
              <span className="num">필요</span>
              <span className="num">입고</span>
            </div>
            {bulkPlan.list.map(({ r, before, add }) => (
              <div className="pmat-bulk-row" key={optKey(r)}>
                <span className="pmat-bulk-name">
                  <b>{r.name}</b>
                  {r.spec && <small>{r.spec}</small>}
                </span>
                <span className="num">{Number(r.qty) || 0}</span>
                <span className={`num${before + add < (Number(r.qty) || 0) ? ' text-danger' : ''}`}>
                  {before} → {before + add}
                </span>
              </div>
            ))}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={() => setBulkPlan(null)}>
              취소
            </button>
            <button type="button" className="btn btn-primary" onClick={runBulk}>
              <Icon name="check" className="btn-ic" />
              {bulkPlan.list.length}줄 입고
            </button>
          </div>
        </Modal>
      )}

      {undoForm && (
        <Modal isOpen onClose={() => setUndoForm(null)} title="처음 상태로 되돌리기" size="md">
          <form onSubmit={submitUndo}>
            <p className="field-hint">
              <strong>{undoForm.row.name || undoForm.row.drawingNo}</strong>
              {undoForm.row.spec ? ` · ${undoForm.row.spec}` : ''} · {boxOf(undoForm.row)}
            </p>
            <p>
              입고 <b>{undoForm.plan.qty}</b>개와 기록 <b>{undoForm.plan.logs.length}</b>건을 지우고
              <strong> 미입고 · 사유 없음</strong>으로 되돌립니다.
            </p>
            <ul className="pmat-undo-list">
              {undoForm.plan.toStock > 0 && (
                <li>
                  통에서 온 <b>{undoForm.plan.toStock}</b>개는 재고 통으로 돌아갑니다
                  {undoForm.plan.tookOurs > 0 ? ` (그중 당사 몫 ${undoForm.plan.tookOurs})` : ''}
                </li>
              )}
              {undoForm.plan.toMates.map((m) => (
                <li key={m.mate}>
                  <b>{shortOfId(m.mate)}</b>호기에서 가져온 <b>{m.n}</b>개는 그 호기로 돌아갑니다
                </li>
              ))}
              {undoForm.plan.kept.map((m) => (
                <li key={`k${m.mate}`} className="is-muted">
                  이 줄에서 <b>{shortOfId(m.mate)}</b>호기로 보낸 {m.n}개는 그대로 둡니다 (실물은 그 호기에 있음)
                </li>
              ))}
            </ul>
            {undoForm.plan.toMates.length > 0 && (
              <div className="form-group">
                {/* 라디오는 이 앱이 안 쓰는 요소다 — 전역 input 규칙에 걸려 동그라미가 부푼다.
                  세그먼트(ViewSwitch)가 앱 표준 (2026-09-17 대표님 「디자인왜이러냐」) */}
                <label>어떻게 할까요</label>
                <ViewSwitch
                  options={[
                    { value: 'all', label: '전부 취소' },
                    { value: 'move', label: '다른 호기로 바꾸기' },
                  ]}
                  value={undoForm.mode}
                  onChange={(v) => setUndoForm({ ...undoForm, mode: v })}
                  ariaLabel="되돌리는 방법"
                />
                {undoForm.mode === 'move' && (
                  <Select
                    value={undoForm.mate}
                    onChange={(v) => setUndoForm({ ...undoForm, mate: v })}
                    options={[{ value: '', label: '호기 선택' }, ...mateList(undoForm.row, 'later')]}
                    placeholder="호기 선택"
                    ariaLabel="바꿀 호기"
                    native
                  />
                )}
              </div>
            )}
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={() => setUndoForm(null)}>
                닫기
              </button>
              <button type="submit" className="btn btn-primary" disabled={undoSaving}>
                {undoSaving ? '되돌리는 중…' : undoForm.mode === 'move' ? '바꾸기' : '되돌리기'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
