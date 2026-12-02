import PickerHead from '../../components/admin/PickerHead';
import { byBoxThenOrder } from '../../domain/boxes';
import { dirStateOf } from '../../domain/panelBom';
import { Fragment, useState, useEffect, useMemo, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { calcPaymentDue, paymentTermLabel, isPrepaidTerm, prepaidBasisOf } from '../../utils/paymentTerms';
import { buildMailHtml, cardAttachment, mailSubject as withPrefix } from '../../utils/mailTemplate';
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
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { moveMany } from '../../domain/moveMany';
import {
  getPurchaseById,
  updatePurchase,
  settlePurchase,
  settleIfFullyPaid,
  getPurchases,
  cancelSettlePurchase,
  receivePurchaseLine,
  bulkReceivePurchase,
  setPurchaseStatus,
  getSuppliers,
  subscribePurchaseItems,
  confirmPurchase,
  markSupplierSent,
  unmarkSupplierSent,
  markSupplierReplied,
  unmarkSupplierReplied,
  markPaymentRequested,
  unmarkPaymentRequested,
  setPurchaseReplied,
  getPurchaseConfig,
  releasePurchaseStock,
  deletePurchase,
} from '../../services/purchaseService';
import { getAllSites } from '../../services/siteService';
import { trashPurchase, restoreTrashItem } from '../../services/trashService';
import { getBomProjects, getBomBySite, bomItemsForVariant } from '../../services/bomService';
import { kindOf } from '../../domain/itemKind';
import { recordPurchaseIntake, resolvePurchaseTong } from '../../services/stockIntake';
import { keepReceiveFields } from '../../domain/receiveFields';
import { subscribeStock } from '../../services/stockService';
import { reservedByOthers } from '../../domain/stockReserve';
import { ledgerOn } from '../../domain/stockLedger';
import {} from '../../services/productionService';
import { useAuth } from '../../contexts/useAuth';
import { useDialog } from '../../components/common/useDialog';
import { useUndo } from '../../contexts/useUndo';
import Modal from '../../components/common/Modal';
import MoneyInput from '../../components/common/MoneyInput';
import MailSyncWarning from '../../components/admin/MailSyncWarning';
import Icon from '../../components/common/Icon';
import { useEditLock } from '../../contexts/useEditLock';
import Select from '../../components/common/Select';
import ViewSwitch from '../../components/common/ViewSwitch';
import ReceiptChip from '../../components/common/ReceiptChip';
import Skeleton from '../../components/common/Skeleton';
import { ensureProjectFolders, ensureFolder } from '../../services/fileLibraryService';
import { captureToPdfBlob, uploadPdfToLibrary, MIN_PDF_BYTES } from '../../utils/pdfExport';
import { savePoPdf, loadPoPdf, poFileKey } from '../../services/poPdfStore';
import { ensureAnonymousAuth } from '../../config/firebase';
import {
  sendTrackedMail,
  subscribeRepliesByPurchase,
  subscribeThreadsByPurchase,
} from '../../services/mailThreadService';
import { addMailLog } from '../../services/mailService';
import MailReplyList from '../../components/common/MailReplyList';
import PurchaseOrderPrintForm from '../../components/admin/PurchaseOrderPrintForm';
import {
  allRecipients,
  ccLine,
  contactsOf,
  hasChoice,
  resolveEmail,
  splitAddrs,
  supplierKey,
} from '../../domain/supplierContacts';
import { paidList, payButtonLabel, unpaidAmount } from '../../domain/payment';
import { splitLate, lateKey, monthLabel } from '../../domain/latePortion';
import { priceChangePatch, priceLogText, priceShift } from '../../domain/priceChange';
import { poFingerprint } from '../../utils/poFingerprint';
import { mergeSetLots, setLotsLabel, totalSetCount } from '../../utils/setLots';
import { mergeBomLinks, bomLinksLabel } from '../../domain/purchaseBom';
import { PO_COLS, PO_COLS_NO_DRAWBOX } from '../../domain/tableWidths';
import { getToday, fmtLong, fmtShort, fmtDateTimeDisplay } from '../../utils/dateUtils';
import { renderPoMailBody, isAutoFilledBody } from '../../utils/poMailBody';
import { subscribePoMailTemplate } from '../../services/poMailTemplateService';
import { useArrived } from '../../utils/useArrived';
import {
  PO_DEFAULTS,
  poDateStr,
  deriveSupplier,
  computeSupplierList as computeSupplierListPure,
  categoryChoices,
} from '../../utils/purchaseOrder';

// 발주서 미리 만들기 — 위 useEffect 주석 참고. 출력 경로 직렬화가 끝나면 다시 켠다.
const PREBUILD_ENABLED = true;

const STATUS = {
  draft: { label: '발주대기', cls: 'draft' },
  ordered: { label: '발주완료', cls: 'ordered' },
  replied: { label: '회신완료', cls: 'replied' },
  partial: { label: '부분입고', cls: 'partial' },
  received: { label: '입고완료', cls: 'received' },
  settled: { label: '결제완료', cls: 'settled' },
  closed: { label: '종결', cls: 'closed' },
};

const EMPTY_LINE = { itemId: '', name: '', spec: '', unit: '', qty: 1, unitPrice: 0, box: '' };

// 창고에 있는 만큼은 사지 않는다 — 품목 재고(재고 탭에서 손으로 적는 값)를 발주 수량에서 뺀다.
// 뺀 사실은 stockUsed 로 줄에 남겨, 재고 숫자가 틀렸을 때 배지를 눌러 되돌릴 수 있게 한다.
// 한 번에 여러 줄을 넣을 때 같은 품목이 두 번 나오면 재고를 두 번 쓰지 않도록 left 로 남은 양을 추적한다.
// 「BOM 가져오기」에서 쓴다 — 이미 발주서에 있는 품목이면 줄을 새로 만들지 않고 수량만 올린다.
// 같은 자재가 여러 줄로 흩어지면 몇 개를 사는지 한눈에 안 보이고, 입고 처리도 나뉜다.
// 품목과 BOX가 모두 같을 때만 한 줄로 본다 — BOX가 다르면 현장에서 쓰이는 자리가 다르다.
// ※ 「품목 불러오기」로 낱개를 담을 때는 합치지 않고 새 줄로 넣는다.
// 줄에서 고른 분류(pick — 케이블 색상 등)가 다르면 다른 줄이다
const lineKeyOf = (ln) =>
  `${ln.itemId || `name:${(ln.name || '').trim()}|${(ln.spec || '').trim()}`}@@${ln.box || ''}@@${ln.pick || ''}`;

function mergeLines(existing, incoming) {
  const kept = existing.filter((ln) => (ln.name || '').trim() || ln.itemId);
  const byKey = new Map(kept.map((ln, i) => [lineKeyOf(ln), i]));
  const merged = [...kept];
  let addedCount = 0;
  let mergedCount = 0;
  for (const line of incoming) {
    const at = byKey.get(lineKeyOf(line));
    if (at === undefined) {
      byKey.set(lineKeyOf(line), merged.length);
      merged.push(line);
      addedCount += 1;
      continue;
    }
    // 이미 있는 줄 — 수량만 더한다. 단가·비고·입고 등 기존 값은 그대로 둔다.
    const cur = merged[at];
    merged[at] = {
      ...cur,
      qty: (Number(cur.qty) || 0) + (Number(line.qty) || 0),
      // 재고로 뺀 몫과 원래 필요했던 몫도 함께 더해야 「2 / 5」 표기가 맞는다
      stockUsed: (Number(cur.stockUsed) || 0) + (Number(line.stockUsed) || 0),
      stockNeed: (Number(cur.stockNeed) || Number(cur.qty) || 0) + (Number(line.stockNeed) || Number(line.qty) || 0),
    };
    mergedCount += 1;
  }
  return { merged, addedCount, mergedCount };
}

function deductStock(need, tracked) {
  const want = Number(need) || 0;
  if (!tracked || want <= 0) return { qty: want };
  // 담는 순간 자동으로 빼지 않는다 (2026-08-11 대표님).
  // 재고 칸에 「0 / 11」 버튼만 띄워 두고, 쓸지 말지는 사람이 눌러서 정한다.
  return { qty: want, stockUsed: 0, stockNeed: want };
}

// 서버 렌더(브라우저 PDF)는 보통 7~13초. 응답이 아예 없으면 진행률이 영영 멈추므로
// 시간을 끊어 실패로 돌린다 — 사람이 다시 눌러 볼 수 있어야 한다.
const PDF_TIMEOUT_MS = 60000;
// 메일 첨부 한도 (2026-11-12 대표님 「첨부파일 크기제한이 너무 낮음」).
// 예전 6MB·9MB 는 구글 함수(요청 10MB)에 맞춘 값이었다. 지금은 사내 메일 서버(본문 30MB)로 나가고,
// 네이버 SMTP 는 한 통에 약 38MB 까지 받는다(EHLO SIZE 39845888 실측). 다만 받는 쪽 메일함이
// 보통 20~25MB 에서 막으므로, 부풀린(base64) 기준 24MB · 추가 첨부 원본 15MB 로 잡는다.
const MAIL_EXTRA_MAX_MB = 15;
const MAIL_TOTAL_B64_MAX_MB = 24;
const MAIL_SEND_TIMEOUT_MS = 95000; // 큰 첨부는 올리는 데 오래 걸린다 — 관문이 100초에 끊기 직전까지
function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${what}이(가) ${Math.round(ms / 1000)}초 안에 끝나지 않았습니다`)),
        ms,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

// SELF_INFO / PO_DEFAULTS / poDateStr / poNumber / deriveSupplier 는 utils/purchaseOrder 로 이관(공용)
// 발주서 메일 공통 본문은 발주현황 「메일 공통 문구」에서 고친다(settings/poMailTemplate, 2026-10-14) —
// 코드에 박혀 있던 기본 문구는 utils/poMailBody 로 옮겼다. 발주 건마다 고칠 수 있고, 비우면 공통 문구.

// Firestore Timestamp 든 문자열이든 Date 로. 못 읽으면 null —
// 「기준일이 없다」와 「1970년」은 다른 말이다.
function toDateOrNull(ts) {
  if (!ts) return null;
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return Number.isNaN(d.getTime()) ? null : d;
}

// 날짜 표기는 앱 공통(utils/dateUtils) — 2026.10.20 (2026-10-20)
const fmtDate = (ts) => fmtLong(ts);

// 입고 칸에 쓰는 짧은 날짜 — 올해 것은 「08-11」, 지난해 건만 「25-08-11」 (2026-09-05 대표님 「우측 공백 없애」)
const fmtDateShort = (ts) => fmtShort(ts);

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const fmtDateTime = (ts) => fmtDateTimeDisplay(ts);

// 드래그로 순서를 바꾸는 품목 행 — BOM 상세와 같은 모양(핸들을 No 칸 안에 둔다).
// 검색·업체 필터로 일부만 보일 때는 끌어봐야 어디에 놓이는지 알 수 없어 핸들을 숨긴다.
function SortableItemRow({ id, canDrag, editMode, checked, onCheck, no, children }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: !canDrag,
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : undefined,
    background: isDragging ? 'var(--bg-card)' : undefined,
    boxShadow: isDragging ? '0 4px 12px rgba(0,0,0,0.15)' : undefined,
    zIndex: isDragging ? 2 : undefined,
    position: isDragging ? 'relative' : undefined,
  };
  return (
    <tr ref={setNodeRef} style={style} className={checked ? 'is-checked' : undefined}>
      <td className="bom-no-col" data-label="No" style={editMode ? { width: 76 } : undefined}>
        <span className="bom-no-wrap">
          {/* 손잡이 → 체크 → 번호 (앱 공통 순서) */}
          {canDrag && (
            <button
              type="button"
              className="drag-handle-btn"
              aria-label="드래그하여 순서 변경"
              title="드래그하여 순서 변경"
              {...attributes}
              {...listeners}
            />
          )}
          {editMode && (
            <input
              type="checkbox"
              className="sel-check"
              checked={!!checked}
              onChange={onCheck}
              aria-label={`${no}번 품목 줄 고르기`}
            />
          )}
          <span className="no-num">{no}</span>
        </span>
      </td>
      {children}
    </tr>
  );
}

export default function PurchaseDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { userProfile } = useAuth();
  const { confirm, alert, toast } = useDialog();
  const { push: pushGlobalUndo } = useUndo();
  // (2026-09-05 뒤로가기 표준)
  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/admin/purchase', { replace: true }));

  const [purchase, setPurchase] = useState(null);
  const [sites, setSites] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [itemMaster, setItemMaster] = useState([]);
  const { take, has } = useArrived(); // 품목 마스터가 첫 값을 줬는지 — 업체·품목명이 비었다 채워지지 않게
  // 이 발주서가 닿는 도급·판금 통 — 「재고」 칸은 품목 마스터의 옛 stockQty 가 아니라 이 통을 본다.
  // 9월 초 흐름 단순화 뒤 도급 재고의 장부는 통(paidStock)인데 발주서만 옛 자리를 보고 있어
  // 통에 693개가 있어도 빈칸으로 나왔다 (2026-09-21 대표님 「도급 재고 수량을 못불러 오는것같은데」)
  const [tong, setTong] = useState({ company: '', kindOfItem: () => 'paid', settings: null });
  const [tongQty, setTongQty] = useState({}); // { [itemId]: { qty, ... } }
  // 품목이 둘로 겹쳐 등록됐어도 BOM 쪽 통을 본다 — 입고 기록(stockIntake)과 같은 규칙
  // (2026-11-13 대표님 「이미 bom에 있는 같은 품목은 발주서에서 어떤걸 선택하든 재고통에 수량 걸리게」)
  const bin = (itemId) =>
    tong.binOf
      ? tong.binOf(
          itemId,
          itemMaster.find((x) => x.id === itemId),
        )
      : itemId;
  const tongKind = (itemId) => tong.kindOfItem(bin(itemId)) || 'paid';
  /** 이 품목이 통을 세는 품목인가 — 회사가 걸려 있고 그 갈래의 통이 켜져 있을 때 */
  const tongTracked = (itemId) =>
    !!itemId &&
    !!tong.company &&
    !!tong.kindOfItem(bin(itemId)) &&
    ledgerOn(tong.settings, tong.company, tongKind(itemId));
  // 다른 열린 발주서가 「재고 사용」으로 잡아 둔 양 — 통은 안 깎고 예약으로만 (2026-10-05 대표님, domain/stockReserve)
  const [reserved, setReserved] = useState({});
  // 예약도 통 기준으로 모은다 — 다른 발주서가 겹친 쪽 품목으로 잡아 둔 것까지
  const reservedOfBin = (b) =>
    Object.entries(reserved).reduce((a, [k, n]) => a + (bin(k) === b ? Number(n) || 0 : 0), 0);
  const haveOf = (itemId) => {
    const b = bin(itemId);
    return Math.max(0, (Number(tongQty[b]?.qty) || 0) - reservedOfBin(b));
  };
  const reservedOf = (itemId) => reservedOfBin(bin(itemId));
  const [factories, setFactories] = useState([]);
  const [loading, setLoading] = useState(true);

  // 편집 가능한 폼 상태 (실시간 자동 저장 — 저장 버튼 없음)
  const [form, setForm] = useState({
    title: '',
    siteId: '',
    factoryKey: '',
    deliveryPlace: '',
    items: [{ ...EMPTY_LINE }],
    note: '',
    supplierNotes: {},
    supplierMemos: {}, // 업체별 비고 — 우리끼리 보는 메모, 발주서·메일에 안 실린다
    setCount: 0,
    setLots: [], // 담은 세트 내역 — [{ name: 타입명, count: 세트수 }]
    mailBody: '',
    deletedItems: [], // 삭제된 품목 행 휴지통
  });
  const [lineTrashOpen, setLineTrashOpen] = useState(false);
  const [saveState, setSaveState] = useState('saved'); // 'saving' | 'saved' | 'error'
  const [pickLines, setPickLines] = useState(() => new Set()); // 골라 둔 품목 줄 번호(인덱스)

  const [receiveModal, setReceiveModal] = useState(null); // { lineIdx, line } | null
  const [receiveForm, setReceiveForm] = useState({ qty: '', date: todayStr(), note: '' });
  const [bulkModal, setBulkModal] = useState(null); // { mode: 'remaining' | 'close-as-is' } | null
  const [bulkForm, setBulkForm] = useState({ date: todayStr(), note: '' });

  // 특정 업체 품목만 PDF 출력 (null = 전체 발주서)
  const [printSupplierFilter, setPrintSupplierFilter] = useState(null);
  // 발주 메일 공통 문구 — 발주현황에서 고친 것 (2026-10-14)
  const [mailTpl, setMailTpl] = useState('');
  useEffect(() => subscribePoMailTemplate(setMailTpl), []);
  // 같은 업체라도 담당자별로 갈라 출력·발송한다 (예: COSEL 담당 / 델타 담당)
  const [printContactFilter, setPrintContactFilter] = useState(null);
  // 메일 모달에서 미리 떠 두는 첨부본 — 미리보기로 여는 파일이 그대로 첨부된다
  const [mailPdf, setMailPdf] = useState({ blob: null, url: '', name: '', error: '' });
  // 업체별로 미리 만들어 둔 발주서 — { [키]: { sig, blob, url } }
  // sig 는 그 업체 발주서의 「내용 지문」. 내용이 그대로면 다시 만들지 않는다.
  const poCacheRef = useRef(new Map());
  const preFormRef = useRef(null); // 미리 만들기 전용 양식 (화면 폼과 분리)
  const [preTarget, setPreTarget] = useState(null); // { supplierName, contact } — 있을 때만 전용 양식을 띄운다
  const preBuildRef = useRef({ running: false, timer: 0 });
  // ★ 메일 발송 직렬화 체인 — 여러 업체를 연속 발송해도 단일 PDF 렌더 폼(printRef)을
  //   동시에 만지지 않도록 한 번에 하나씩 순차 처리한다. (한 업체에 전체 품목이 첨부되던
  //   레이스 컨디션 사고 방지) 사용자는 그대로 빠르게 눌러도 내부에서 큐로 직렬 실행.
  const mailSendChainRef = useRef(Promise.resolve());

  // 품목 검색 (표시 필터 — 데이터는 보존, 원본 인덱스 유지)
  const [itemSearch, setItemSearch] = useState('');
  // 품목 업체별 필터 (기본 구매처 기준 표시 필터)
  const [itemSupplierFilter, setItemSupplierFilter] = useState('all');
  // 보기 — 전체 / 부족(덜 들어온 줄) / 완료(다 들어온 줄). 호기체크와 같은 세 칸 (2026-10-02 대표님 「발주서도 부족 필터」)
  const [itemView, setItemView] = useState('all');

  // BOM 가져오기
  const [bomModalOpen, setBomModalOpen] = useState(false);
  // 단추 둘(「BOM 가져오기」·「BOM 연결」)을 하나로 합쳤다 — 고르는 과정은 같고 「줄도 채울까」만
  // 달랐다 (2026-09-16 대표님 「한가지 버튼으로 합칠수는 없어?」).
  // 줄이 비어 있으면 채우는 상황, 이미 있으면 연결만 거는 상황이 기본이다.
  const [bomAlsoImport, setBomAlsoImport] = useState(true);
  // BOM 가져올 때 대수 — 정방향 몇 대, 역방향 몇 대. 줄마다 제 방향 대수만 곱한다.
  // 전에는 세트 수 하나뿐이라 「정방향에만 쓰는 자재」까지 역방향 대수만큼 사게 됐다
  // (2026-09-21 대표님 「정역 공통 정,역 개별로 체크」)
  // 창에서 «고르기»와 «실행»을 나눈다 — 고르는 동안은 아무 일도 일어나지 않는다
  const [bomPickId, setBomPickId] = useState('');
  const [bomPickVariant, setBomPickVariant] = useState('');
  const [bomFwd, setBomFwd] = useState(1);
  const [bomRev, setBomRev] = useState(0);
  // 담을 갈래 — 도급과 판금은 사는 곳이 달라 발주서도 따로다. 사급은 늘 뺀다
  // (2026-09-29 대표님 「판금이 왜 도급 품 발주서에 추가가되냐」)
  const [bomKind, setBomKind] = useState('paid');
  const [itemPickerOpen, setItemPickerOpen] = useState(false);
  const [itemPickerSearch, setItemPickerSearch] = useState('');
  const [itemPicked, setItemPicked] = useState(new Map()); // itemId -> 수량
  const [itemPickerTargetIdx, setItemPickerTargetIdx] = useState(null); // null=추가 모드, 숫자=그 행 품목 교체 모드
  const [bomProjects, setBomProjects] = useState([]);
  // 이 발주서의 현장 것만 보여 준다 — 메티스 발주서에 파크시스템스 BOM 까지 늘어놓을 까닭이 없다
  // (2026-09-12 대표님 「프로버 메티스로 발주서를 골랐는데 다른 프로젝트꺼 전부 뜰필요가있나?」).
  // 현장이 아직 안 적힌 BOM 은 남겨 둔다 — 안 그러면 고를 것이 하나도 없어진다.
  const bomPickList = useMemo(() => {
    const site = form.siteId || '';
    const mine = site ? bomProjects.filter((bp) => !bp.siteId || bp.siteId === site) : bomProjects;
    return mine.length > 0 ? mine : bomProjects;
  }, [bomProjects, form.siteId]);
  // BOM 목록을 화면 열 때 한 번 읽어 둔다 — 자동 연결과 거르기에 쓴다
  useEffect(() => {
    let alive = true;
    getBomProjects()
      .then((list) => {
        if (alive) setBomProjects(list || []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  /** 이 발주서를 BOM(·타입)에 건다 — v 는 「프로젝트id|타입키」 */
  function applyBomLink(v) {
    if (!v) return;
    const [projectId, variantKey] = v.split('|');
    const bp = bomProjects.find((x) => x.id === projectId);
    if (!bp) return;
    const vLabel = variantKey ? (bp.variants || []).find((x) => x.key === variantKey)?.label || '' : '';
    setForm((f) => ({
      ...f,
      bomLinks: mergeBomLinks(f.bomLinks, { projectId: bp.id, projectName: bp.name, variantKey, variantLabel: vLabel }),
      bomProjectId: f.bomProjectId || bp.id,
    }));
    scheduleAutoSave();
  }
  // 세트 내역 고치기 — BOM으로 담을 땐 저절로 쌓이지만, 옛 발주서나 잘못 담은 건 손으로 맞춘다
  const [setLotsDraft, setSetLotsDraft] = useState(null); // null = 닫힘
  const [bomLoading, setBomLoading] = useState(false);
  const [bomImporting, setBomImporting] = useState(false);

  const [printStamp, setPrintStamp] = useState(''); // 출력물 하단에 표시할 출력 시각

  // PDF → 자료실 저장
  const printRef = useRef(null); // 인쇄 양식 DOM (PDF 캡처 대상)

  // 메일 발송 미리보기 모달
  const [mailPreview, setMailPreview] = useState(null); // { supplierName, to, subject, html, fileName } | null
  const [mailAttachBusy, setMailAttachBusy] = useState(false); // 첨부 미리보기 PDF 생성 중
  const [mailExtraFiles, setMailExtraFiles] = useState([]); // 메일에 함께 보낼 추가 첨부파일(도면·사양서 등)
  const [mailDropOver, setMailDropOver] = useState(false); // 추가 첨부 드래그앤드롭 hover 상태
  const mailFileInputRef = useRef(null);
  const [replyModal, setReplyModal] = useState(null); // 회신 확인 시 납기 입력 모달 { supplierName, due } | null
  const [payReqModal, setPayReqModal] = useState(null); // 결제 요청 시 마감일 입력 모달 { supplierName, due } | null
  // 업체가 보낸 답장 — 5분마다 도는 수집기가 담아 둔 것 (2026-09-01 대표님)
  const [replies, setReplies] = useState([]);
  const [openReply, setOpenReply] = useState(null); // 답장을 펼쳐 둔 업체 줄 { key, name, contact }
  const mailOpenRef = useRef({}); // 업체별 「메일 발송」 열기 — 답장 상자의 「메일 다시 발송」이 부른다
  // 메일 발송 진행 상태 — 업체별 맵 { [업체명]: 진행률% } (동시 발송 각각 추적)
  const [mailSending, setMailSending] = useState({});
  // 백그라운드 PDF 캡처 시 현장명 표시 모드 (null=실제 현장명, 'hidden'=미공개, 'blank'=공백)
  const [printSiteNameMode, setPrintSiteNameMode] = useState(null);
  // 내부 저장용 PDF에만 구매처 계좌정보 표시 (메일 첨부엔 미표시)
  const [printAccountMode, setPrintAccountMode] = useState(false);
  // 「PDF 출력」 옵션 — 금액(단가·금액·합계) 표기 여부. 수동 출력 시에만 적용(메일·자료실 저장은 항상 금액 포함)
  const [printHideAmount, setPrintHideAmount] = useState(false);
  const [pdfOptOpen, setPdfOptOpen] = useState(false); // 출력 옵션 모달
  const [pdfShowAmount, setPdfShowAmount] = useState(true); // 옵션: 금액 표기(기본 ON)
  const [pdfShowBox, setPdfShowBox] = useState(true); // 옵션: BOX 열 표시 (BOX 값이 있을 때만 노출)
  const [printShowBox, setPrintShowBox] = useState(false); // 실제 출력 시 BOX 열 렌더 여부 — 전체 PDF 출력에서만 켬
  // 발주 수량 변경 모달 — { idx, name, receivedQty, value } | null (보유자재 반영 감량)
  const [qtyModal, setQtyModal] = useState(null);
  // 단가 변경 모달 — { idx, name, was, receivedQty, value, reason } | null (발주 뒤 그 줄만 인상·인하)
  const [priceModal, setPriceModal] = useState(null);

  // 답장 — 실시간으로 받는다. 화면을 열어 둔 채 기다려도 수집되는 즉시 「답장 N」이 뜬다 (2026-10-06)
  useEffect(() => subscribeRepliesByPurchase(id, setReplies), [id]);
  // 우리가 보낸 메일(발주서·회신) — 답장과 엮어 대화로 보인다 (2026-10-26)
  const [sentMails, setSentMails] = useState([]);
  useEffect(() => subscribeThreadsByPurchase(id, setSentMails), [id]);

  // 발주서가 걸린 BOM 이 바뀌면 통도 다시 찾는다
  const tongKey = `${form.bomProjectId || ''}|${form.siteId || ''}|${(form.bomLinks || []).map((l) => l.projectId).join(',')}`;
  useEffect(() => {
    let alive = true;
    resolvePurchaseTong({ bomProjectId: form.bomProjectId, bomLinks: form.bomLinks, siteId: form.siteId })
      .then((t) => {
        if (alive) setTong(t);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tongKey]);
  useEffect(() => {
    if (!tong.company) {
      setTongQty({});
      return undefined;
    }
    // 도급·판금은 한 통(paidStock)을 쓴다 — 구독 하나면 된다
    // 다른 열린 발주서의 예약 — 같은 통(같은 BOM 프로젝트 또는 같은 현장)인 것만 센다
    const cur = purchaseRef.current || purchase;
    const pid = cur?.bomProjectId || cur?.bomLinks?.[0]?.projectId || '';
    const sameTong = (p) =>
      (pid && (p.bomProjectId === pid || (p.bomLinks || []).some((l) => l.projectId === pid))) ||
      (!!cur?.siteId && p.siteId === cur.siteId);
    getPurchases()
      .then((list) => setReserved(reservedByOthers(list, id, sameTong)))
      .catch(() => setReserved({}));
    return subscribeStock('paid', tong.company, setTongQty);
  }, [tong.company]);
  useEffect(() => {
    loadData();
    const unsub = subscribePurchaseItems(take('master', setItemMaster));
    return () => {
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // 품목 마스터 변경 시 form.items의 연결된 품목 필드 실시간 동기화 (명칭·규격·단위·단가)
  useEffect(() => {
    if (!itemMaster.length) return;
    setForm((prev) => {
      let changed = false;
      const items = prev.items.map((ln) => {
        if (!ln.itemId) return ln;
        const m = itemMaster.find((x) => x.id === ln.itemId);
        if (!m) return ln;
        const newName = m.name || ln.name;
        const newSpec = m.spec || ln.spec;
        const newUnit = m.unit || ln.unit;
        // ★ 단가(unitPrice)는 발주 시점 스냅샷을 그대로 유지한다. 품목 마스터의 단가가
        //   이후에 인상/변경돼도 기존 발주서 단가는 건드리지 않는다(과거 발주·정산 기록 왜곡 방지).
        //   명칭·규격·단위만 최신으로 동기화.
        if (newName === ln.name && newSpec === ln.spec && newUnit === ln.unit) return ln;
        changed = true;
        return { ...ln, name: newName, spec: newSpec, unit: newUnit };
      });
      if (!changed) return prev;
      skipUndoPushRef.current = true;
      setTimeout(() => {
        scheduleAutoSave();
        skipUndoPushRef.current = false;
      }, 0);
      return { ...prev, items };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemMaster]);

  async function loadData({ silent = false } = {}) {
    try {
      if (!silent) setLoading(true);
      const [p, st, sp, cfg] = await Promise.all([
        getPurchaseById(id),
        getAllSites(),
        getSuppliers(),
        getPurchaseConfig(),
      ]);
      if (!p) {
        alert('구매 건 없음');
        navigate('/admin/purchase');
        return;
      }
      setPurchase(p);
      setSites(st);
      setSuppliers(sp);
      setFactories(cfg.factories || []);
      setForm({
        title: p.title || '',
        siteId: p.siteId || '',
        panels: Array.isArray(p.panels) ? p.panels : [],
        factoryKey: p.factoryKey || '',
        deliveryPlace: p.deliveryPlace || '',
        items: p.items && p.items.length > 0 ? p.items.map((it) => ({ ...EMPTY_LINE, ...it })) : [{ ...EMPTY_LINE }],
        deletedItems: Array.isArray(p.deletedItems) ? p.deletedItems : [],
        note: p.note || '',
        supplierNotes: p.supplierNotes || {},
        supplierMemos: p.supplierMemos || {},
        setCount: Number(p.setCount) || 0,
        setLots: Array.isArray(p.setLots) ? p.setLots : [],
        // BOM 연결도 읽어 와야 한다 — 빠져 있어 「BOM 에 걸기」가 매번 다시 떴고, 무엇이든 고쳐 저장하면
        // 연결이 빈 값으로 덮였다 (2026-10-19 대표님 「bom걸기를 해도 자꾸 다시 뜨는데」 — v127.6 부터)
        bomProjectId: p.bomProjectId || '',
        bomLinks: Array.isArray(p.bomLinks) ? p.bomLinks : [],
        // 비어 있으면 기본 공통 문구를 '실제 값'으로 채워 바로 편집 가능하게 (placeholder만 보여 수정 불가처럼 보이던 문제)
        mailBody:
          // 비어 있으면 비워 둔다 — 보낼 때 그때의 공통 문구가 들어간다. 전에는 열 때 기본 문구를 채워 저장해,
          // 공통 문구를 고쳐도 이미 연 발주서에는 옛 글이 남았다 (2026-10-14)
          isAutoFilledBody(p.mailBody, [p.contactName, p.requesterName]) ? '' : p.mailBody,
      });
    } catch (err) {
      console.error(err);
      toast('불러오기 실패. 다시 시도해 주세요', 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  }

  // 표에서 같은 '열'을 세로로 드래그하면 그 열의 값들만 클립보드로 복사 (엑셀 붙여넣기용)
  function handleColumnDragCopy(e) {
    if (e.button !== 0) return;
    // 입력칸을 누른 것이면 커서를 넣어 줘야 한다.
    //
    // 여기서 preventDefault 하면 클릭해도 포커스가 들어가지 않아, 바로 이어서 친
    // Ctrl+V 가 갈 곳이 없어 통째로 씹힌다. Tab 으로 옮겨 간 칸에서는 멀쩡하고
    // 클릭해서 들어간 칸에서만 안 되니 「간헐적」으로 보였다
    // (2026-09-02 대표님 「앱에 붙여넣기가 간헐적으로 씹히는데」).
    // 열 복사는 칸의 «여백»을 끌 때만 시작한다.
    if (e.target.closest('input, textarea, select, button, a, [contenteditable]')) return;
    const td = e.target.closest('td');
    if (!td) return;
    // 버튼·셀렉트 등 조작 위젯이 있는 칸(작업·입고)은 제외 — 클릭 동작 보존
    if (td.querySelector('button, a, select')) return;
    const tr = td.closest('tr');
    const tbody = tr?.closest('tbody');
    if (!tbody) return;
    const rows = [...tbody.rows];
    const startRow = rows.indexOf(tr);
    const col = td.cellIndex;
    if (startRow < 0) return;
    e.preventDefault();
    const clear = () => tbody.querySelectorAll('.col-copy-sel').forEach((el) => el.classList.remove('col-copy-sel'));
    const apply = (r) => {
      const a = Math.min(startRow, r);
      const b = Math.max(startRow, r);
      rows.forEach((t, i) => {
        const c = t.cells[col];
        if (c) c.classList.toggle('col-copy-sel', i >= a && i <= b);
      });
    };
    clear();
    apply(startRow);
    const move = (ev) => {
      const overTd = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('td');
      if (!overTd) return;
      const i = rows.indexOf(overTd.closest('tr'));
      if (i >= 0) apply(i);
    };
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      const cells = [...tbody.querySelectorAll('.col-copy-sel')]
        .map((c) => {
          const inp = c.querySelector('input, textarea');
          return (inp ? inp.value : c.textContent || '').trim();
        })
        .filter((v) => v !== '');
      if (cells.length && navigator.clipboard?.writeText) {
        navigator.clipboard
          .writeText(cells.join('\n'))
          .then(() => toast(`${cells.length}칸 복사됨`))
          .catch(() => toast('복사 실패', 'error'));
      }
      setTimeout(clear, 800);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  }

  const itemDndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  function handleItemDragEnd(event) {
    const { active, over } = event;
    if (!canDragItems || !over || active.id === over.id) return;
    const oldIndex = Number(active.id);
    const newIndex = Number(over.id);
    if (Number.isNaN(oldIndex) || Number.isNaN(newIndex)) return;
    // 체크한 줄 중 하나를 끌면 체크한 줄 전부가 같이 간다 (2026-09-04 대표님). 줄 id = 인덱스
    setForm((f) => {
      const idx = f.items.map((_, i) => String(i));
      const order = moveMany(idx, [...pickLines].map(String), String(oldIndex), String(newIndex));
      return { ...f, items: order.map((i) => f.items[Number(i)]) };
    });
    setPickLines(new Set()); // 순서가 바뀌면 줄 번호가 달라지므로 골라 둔 것은 푼다
    scheduleAutoSave();
  }

  function updateLine(idx, patch) {
    setForm((f) => ({
      ...f,
      items: f.items.map((ln, i) => (i === idx ? { ...ln, ...patch } : ln)),
    }));
    scheduleAutoSave();
  }

  // 「재고 사용」은 통을 깎지 않는다 — 예약이다. 전에는 여기서 통을 바로 뺐는데, 그 줄은 발주를 안 해
  // 입고 체크가 없고 호기체크에서 채울 때 또 빠져 같은 자재가 두 번 빠졌다(11개 품목 257개 증발).
  // 통은 호기체크에서만 깎인다 (2026-10-05 대표님 「발주서는 안 깎고 예약만」, domain/stockReserve)
  // 재고를 쓸지 말지 한 버튼으로 오간다.
  //   쓰는 중 → 누르면 창고로 되돌리고 원래 필요 수량으로 발주
  //   안 쓰는 중 → 누르면 지금 창고에 남은 만큼 다시 가져다 쓴다
  function toggleStockLine(idx) {
    const ln = formRef.current.items[idx];
    if (!ln) return;
    const used = Number(ln.stockUsed) || 0;
    const need = Number(ln.stockNeed) || Number(ln.qty) || 0;
    if (need <= 0) return;

    if (used > 0) {
      updateLine(idx, { qty: need, stockUsed: 0, stockNeed: need });
      return;
    }
    // 다시 쓰기 — 처음 담을 때가 아니라 '지금' 남은 재고를 기준으로 한다
    const have = haveOf(ln.itemId);
    if (have <= 0) {
      toast('남은 재고 없음', 'error');
      return;
    }
    const use = Math.min(have, need);
    updateLine(idx, { qty: need - use, stockUsed: use, stockNeed: need });
  }

  // 메웠던 부족분을 도로 뺀다 — 다시 모자란 상태로 돌아간다
  function undoShortage(idx) {
    const ln = formRef.current.items[idx];
    const filled = Number(ln?.stockShort) || 0;
    if (filled <= 0) return;
    updateLine(idx, { qty: Math.max(0, (Number(ln.qty) || 0) - filled), stockShort: 0 });
    toast(`더했던 ${filled}개 뺌`);
  }

  // 세트 내역 고치기 — 옛 발주서엔 타입명 없이 세트 수만 남아 있어 이름을 채워 넣어야 한다
  function openSetLots() {
    const cur = (form.setLots || []).filter((l) => l && (String(l.name ?? '').trim() || Number(l.count) > 0));
    if (cur.length)
      return setSetLotsDraft(cur.map((l) => ({ name: String(l.name || ''), count: Number(l.count) || 0 })));
    // 내역이 없으면 지금 숫자를 한 줄로 옮겨 준다 — 이름만 적으면 끝나게
    const n = Number(form.setCount) || 0;
    setSetLotsDraft([{ name: '', count: n > 0 ? n : 1 }]);
  }

  function saveSetLots() {
    const clean = (setLotsDraft || [])
      .map((l) => ({ name: String(l.name || '').trim(), count: Number(l.count) || 0 }))
      .filter((l) => l.name && l.count > 0);
    setForm((f) => ({ ...f, setLots: clean, setCount: totalSetCount(clean) }));
    scheduleAutoSave();
    setSetLotsDraft(null);
    toast(clean.length ? `세트 내역 ${clean.length}줄 저장됨` : '세트 내역 비움');
  }

  // 발주 수량 변경 모달 열기 (보유자재 있으면 감량)
  function openQtyModal(idx) {
    const ln = formRef.current.items[idx];
    if (!ln) return;
    const master = ln.itemId ? itemMaster.find((m) => m.id === ln.itemId) : null;
    setQtyModal({
      idx,
      name: ln.itemId && master ? master.name : ln.name || '(품목 미지정)',
      receivedQty: Number(ln.receivedQty) || 0,
      value: String(Number(ln.qty) || 0),
    });
  }

  // 수량 저장 — 입고분 미만으로는 줄일 수 없음(정합성)
  function saveQtyModal() {
    if (!qtyModal) return;
    const n = Number(String(qtyModal.value).replace(/[^\d]/g, '')) || 0;
    if (qtyModal.receivedQty > 0 && n < qtyModal.receivedQty) {
      toast(`이미 ${qtyModal.receivedQty}개 입고됨. 발주 수량을 그보다 작게 할 수 없습니다`, 'error', 0);
      return;
    }
    updateLine(qtyModal.idx, { qty: n });
    setQtyModal(null);
  }

  // 단가 변경 모달 열기 — 발주 뒤 그 줄만 값이 오른 경우. 품목 기본 단가는 건드리지 않는다 (domain/priceChange)
  function openPriceModal(idx) {
    const ln = formRef.current.items[idx];
    if (!ln) return;
    const master = ln.itemId ? itemMaster.find((m) => m.id === ln.itemId) : null;
    setPriceModal({
      idx,
      name: ln.itemId && master ? master.name : ln.name || '(품목 미지정)',
      was: Number(ln.unitPrice) || 0,
      receivedQty: Number(ln.receivedQty) || 0,
      value: String(Number(ln.unitPrice) || ''),
      reason: '',
      log: ln.priceLog || [],
    });
  }

  function savePriceModal() {
    if (!priceModal) return;
    const ln = formRef.current.items[priceModal.idx];
    const patch = priceChangePatch(ln, priceModal.value, {
      by: userProfile?.name || '',
      reason: priceModal.reason,
      at: Date.now(),
    });
    if (patch) {
      updateLine(priceModal.idx, patch);
      toast(`단가 ${priceModal.was.toLocaleString()}원 → ${patch.unitPrice.toLocaleString()}원`);
    }
    setPriceModal(null);
  }

  // ---- 품목 불러오기 (BOM 상세 「품목 선택」 피커와 동일: 체크박스 다중선택 + 수량) ----
  function openItemPicker() {
    setItemPickerTargetIdx(null); // 추가 모드
    setItemPickerSearch('');
    setItemPicked(new Map());
    setItemPickerOpen(true);
  }
  // 특정 행의 품목을 다른 품목으로 교체하기 위해 picker 열기
  function openItemPickerReplace(idx) {
    setItemPickerTargetIdx(idx);
    setItemPickerSearch('');
    setItemPicked(new Map());
    setItemPickerOpen(true);
  }
  // 선택한 마스터 품목으로 해당 행을 교체 (수량·비고는 유지, 단가는 표준단가로)
  function replaceLineWithMaster(idx, m) {
    if (idx == null || !m) return;
    setForm((f) => ({
      ...f,
      items: f.items.map((ln, i) =>
        i === idx
          ? {
              ...ln,
              itemId: m.id,
              name: m.name || '',
              spec: m.spec || '',
              unit: m.unit || ln.unit || '',
              unitPrice: Number(m.standardPrice) || Number(ln.unitPrice) || 0,
            }
          : ln,
      ),
    }));
    scheduleAutoSave();
    setItemPickerOpen(false);
    setItemPickerTargetIdx(null);
  }
  function closeItemPicker() {
    setItemPickerOpen(false);
    setItemPickerTargetIdx(null);
  }
  function toggleItemPick(itemId) {
    setItemPicked((prev) => {
      const next = new Map(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.set(itemId, 1);
      return next;
    });
  }
  function setItemPickQty(itemId, value) {
    setItemPicked((prev) => {
      if (!prev.has(itemId)) return prev;
      const next = new Map(prev);
      next.set(itemId, value);
      return next;
    });
  }
  function addPickedToPO(e) {
    if (e) e.preventDefault();
    if (itemPicked.size === 0) {
      setItemPickerOpen(false);
      return;
    }
    const newLines = [];
    for (const [itemId, qtyInput] of itemPicked) {
      const m = itemMaster.find((x) => x.id === itemId);
      if (!m) continue;
      newLines.push({
        itemId: m.id,
        name: m.name || '',
        spec: m.spec || '',
        unit: m.unit || '',
        unitPrice: Number(m.standardPrice) || 0,
        ...deductStock(qtyInput, tongTracked(m?.id)),
      });
    }
    if (newLines.length === 0) {
      setItemPickerOpen(false);
      return;
    }
    // 낱개로 담는 것이라 이미 같은 품목이 있어도 합치지 않고 새 줄로 넣는다
    setForm((f) => {
      const existing = f.items.filter((ln) => (ln.name || '').trim() || ln.itemId);
      return { ...f, items: [...existing, ...newLines] };
    });
    scheduleAutoSave();
    setItemPicked(new Map());
    setItemPickerOpen(false);
  }

  // 줄의 입고 상태 — 'short' 덜 들어옴 · 'done' 다 들어옴 · '' 살 것이 없는 줄(재고로 채운 0 수량)
  const lineRecvState = (ln) => {
    const q = Number(ln.qty) || 0;
    if (q <= 0) return '';
    return (Number(ln.receivedQty) || 0) >= q ? 'done' : 'short';
  };
  const viewCounts = useMemo(() => {
    const c = { all: 0, short: 0, done: 0 };
    for (const ln of form.items || []) {
      if (!(ln.name || '').trim() && !ln.itemId) continue;
      c.all += 1;
      const st = lineRecvState(ln);
      if (st) c[st] += 1;
    }
    return c;
  }, [form.items]);

  // 품목 검색·업체 매칭 (코드·품명·메이커·규격·분류·구매처·비고 + 기본 구매처 필터)
  function lineMatchesSearch(ln) {
    const master = ln.itemId ? itemMaster.find((m) => m.id === ln.itemId) : null;
    const supName = master?.defaultSupplierId
      ? suppliers.find((s) => s.id === master.defaultSupplierId)?.name || ''
      : '';
    // 업체별 필터 — 선택된 구매처와 다르면 숨김
    if (itemSupplierFilter !== 'all' && supName !== itemSupplierFilter) return false;
    if (itemView !== 'all' && lineRecvState(ln) !== itemView) return false;
    const kw = itemSearch.trim().toLowerCase();
    if (!kw) return true;
    const dispName = ln.itemId && master ? master.name : ln.name;
    return [master?.code, dispName, master?.maker, master?.spec || ln.spec, master?.category, supName, ln.note].some(
      (v) => (v || '').toLowerCase().includes(kw),
    );
  }

  // skipConfirm — 「선택 삭제」에서 여러 줄을 한 번의 확인으로 지울 때 쓴다(확인은 호출한 쪽에서 이미 받았다)
  async function removeLine(idx, { skipConfirm = false } = {}) {
    // 이미 입고한 줄은 한 번 더 묻는다. 수량을 줄일 때는 막으면서 삭제는 그냥 되고 있었다
    // (2026-09-12 조사) — 지우면 그 입고 기록도 함께 사라져 도급 재고 셈이 틀어진다.
    const gotQty = Number(formRef.current?.items?.[idx]?.receivedQty) || 0;
    if (gotQty > 0) {
      const nm = formRef.current?.items?.[idx]?.name || '이 품목';
      if (
        !(await confirm(`${nm} 은 이미 ${gotQty}개 입고됐습니다.\n삭제하면 입고 기록도 함께 지워집니다. 삭제할까요?`))
      )
        return;
    } else if (!skipConfirm && !(await confirm('이 품목 행을 삭제할까요?\n발주 휴지통에서 복원 가능'))) return;
    setForm((f) => {
      const removed = f.items[idx];
      const hasContent = (removed?.name || '').trim() || removed?.itemId;
      const rest = f.items.filter((_, i) => i !== idx);
      const items = rest.length > 0 ? rest : [{ ...EMPTY_LINE }];
      const deletedItems = hasContent
        ? [{ ...removed, _deletedAt: Date.now(), _deletedBy: userProfile?.name || '' }, ...(f.deletedItems || [])]
        : f.deletedItems || [];
      return { ...f, items, deletedItems };
    });
    scheduleAutoSave();
  }

  // 발주 품목 휴지통 — 복원 / 영구삭제
  function restoreDeletedItem(i) {
    setForm((f) => {
      const dl = (f.deletedItems || [])[i];
      if (!dl) return f;
      const { _deletedAt, _deletedBy, ...line } = dl;
      const kept = f.items.filter((ln) => (ln.name || '').trim() || ln.itemId);
      return {
        ...f,
        items: [...kept, line],
        deletedItems: (f.deletedItems || []).filter((_, k) => k !== i),
      };
    });
    scheduleAutoSave();
    toast('복원됨');
  }
  function purgeDeletedItem(i) {
    setForm((f) => ({ ...f, deletedItems: (f.deletedItems || []).filter((_, k) => k !== i) }));
    scheduleAutoSave();
  }

  function togglePickLine(idx) {
    setPickLines((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  }
  // 골라 둔 줄만 삭제 — 확인은 한 번, 지우는 일은 기존 removeLine 이 그대로 한다(재고 반환·품목 휴지통 포함).
  // 뒤 줄부터 지워야 앞 줄의 번호가 밀리지 않는다.
  async function deletePickedLines() {
    const idxs = Array.from(pickLines).sort((a, b) => b - a);
    if (idxs.length === 0) return;
    if (!(await confirm(`고른 품목 ${idxs.length}줄을 삭제할까요?\n발주 휴지통에서 복원 가능`))) return;
    for (const i of idxs) removeLine(i, { skipConfirm: true });
    setPickLines(new Set());
  }

  // 품목 전체 삭제 — 모든 행 제거 후 빈 행 1개로 초기화
  async function clearAllLines() {
    const count = form.items.filter((ln) => (ln.name || '').trim()).length;
    if (count === 0) return;
    if (!(await confirm(`품목 ${count}개를 모두 삭제할까요?\n저장하면 반영됩니다.`))) return;
    setForm((f) => ({ ...f, items: [{ ...EMPTY_LINE }], setCount: 0, setLots: [] }));
    scheduleAutoSave();
  }

  // BOM 가져오기 모달 열기 (프로젝트 목록 지연 로드)
  async function openBomModal({ alsoImport } = {}) {
    setBomFwd(1);
    setBomRev(0);
    setBomPickId(form.bomProjectId || '');
    setBomPickVariant('');
    // 기본은 «켜짐» — 대부분 품목까지 함께 담는다 (2026-09-22 대표님 「기본켜짐」)
    setBomAlsoImport(alsoImport ?? true);
    setBomModalOpen(true);
    if (bomProjects.length === 0) {
      setBomLoading(true);
      try {
        const projs = await getBomProjects();
        setBomProjects(projs);
      } catch {
        toast('BOM 목록 불러오기 실패', 'error');
      } finally {
        setBomLoading(false);
      }
    }
  }

  // 선택한 BOM의 품목을 발주 라인으로 불러오기 (수량·단가는 그대로, 이후 수정 가능)
  // variantKey 를 주면 그 타입(형번)에 들어가는 품목만 — 공통 + 그 타입 전용 — 가져온다.
  async function importBom(bp, variantKey = '') {
    // 체크를 끄면 연결만 건다 — 줄은 그대로 둔다
    if (!bomAlsoImport) {
      applyBomLink(`${bp.id}|${variantKey}`);
      setBomModalOpen(false);
      toast(`${bp.name} BOM에 연결됨`, 'success', 0);
      return;
    }
    const fwd = Math.max(0, Number(bomFwd) || 0);
    const rev = Math.max(0, Number(bomRev) || 0);
    const setCount = Math.max(1, fwd + rev);
    // 줄이 공통이면 전부, 한쪽만 쓰는 줄이면 그쪽 대수만
    // 「셈」인 방향만 곱한다 — 「안 셈」·「없음」은 우리가 사지 않는다
    // (2026-09-22 방향마다 셈/안 셈/없음)
    const timesOf = (b) => {
      const st = dirStateOf(b);
      const n = (st.정 === 'use' ? fwd : 0) + (st.역 === 'use' ? rev : 0);
      return n || (st.정 === 'use' && st.역 === 'use' ? 1 : 0);
    };
    setBomImporting(true);
    try {
      const all = await getBomBySite(bp.id);
      const allItems = bomItemsForVariant(all, variantKey);
      if (!allItems || allItems.length === 0) {
        alert('BOM에 품목 없음');
        return;
      }
      // 사급은 고객사 제공 자재다. 발주서로 넘어가면 우리가 사게 되고 그대로
      // 입고·마감·결제까지 흘러간다 — 여기서 막는다 (2026-09-02 대표님 「아예 뺀다」).
      // 도급·판금도 섞지 않는다 — 고른 갈래만 담는다 (2026-09-29)
      const freeItems = allItems.filter((b) => kindOf(b) === 'free');
      const kindName = bomKind === 'made' ? '판금' : '도급';
      const inKind = (b) => kindOf(b) === bomKind;
      // 이 발주 대수에 해당이 없는 줄(예: 역방향 0 대인데 「역만」 줄)은 아예 담지 않는다
      const items = allItems.filter((b) => inKind(b) && timesOf(b) > 0);
      // 타입을 안 고르고 가져오면, 타입별로만 수량이 적힌 줄(기본 0)은 수량이 0 이라 빠진다.
      // 말없이 빠지면 「왜 없지?」 하게 되므로 몇 건인지 알린다 (2026-09-21 타입별 수량)
      const needVariant = !variantKey
        ? allItems.filter((b) => inKind(b) && (Number(b.qty) || 0) <= 0 && timesOf(b) > 0).length
        : 0;
      if (items.length === 0) {
        alert(`BOM에 발주할 ${kindName} 품목 없음`);
        return;
      }
      const newLines = [...items]
        .sort(byBoxThenOrder) // BOM 화면과 같은 순서 — BOX 로 모은 뒤 손 순서
        .map((b) => {
          const m = b.itemId ? itemMaster.find((x) => x.id === b.itemId) : null;
          return {
            ...EMPTY_LINE,
            itemId: b.itemId || '',
            name: m?.name || b.name || '',
            spec: m?.spec || b.spec || '',
            unit: m?.unit || b.unit || '',
            ...deductStock((Number(b.qty) || 1) * timesOf(b), tongTracked(b.itemId)), // 줄의 정·역에 맞는 대수만
            unitPrice: m && m.standardPrice != null ? Number(m.standardPrice) : Number(b.unitPrice) || 0,
            box: b.box || '', // 품목별 소속 BOX (BOM에서 그대로 복사, PDF 품목표에 출력)
            drawingNo: b.drawingNo || '', // 도번도 그대로 따라간다 (2026-09-02 대표님)
            note: b.note || '',
          };
        });
      // 이미 발주서에 있는 품목은 새 줄을 만들지 않고 수량을 올린다
      const vLabel = variantKey ? (bp.variants || []).find((v) => v.key === variantKey)?.label : '';
      let report = null;
      setForm((f) => {
        const r = mergeLines(f.items, newLines);
        report = r;
        // 타입마다 몇 세트인지 따로 남긴다 — 숫자 하나로 두면 나중에 담은 타입이 앞의 것을 덮어쓴다
        // 정·역을 나눠 담았으면 내역도 나눠 남긴다 — 한 숫자로 뭉치면 무엇을 몇 대 샀는지 못 읽는다
        const base = vLabel || bp.name;
        let setLots = f.setLots;
        if (rev > 0 && fwd > 0) {
          setLots = mergeSetLots(setLots, `${base} 정`, fwd);
          setLots = mergeSetLots(setLots, `${base} 역`, rev);
        } else if (rev > 0) {
          setLots = mergeSetLots(setLots, `${base} 역`, rev);
        } else {
          setLots = mergeSetLots(setLots, base, fwd || setCount);
        }
        // 발주서가 어느 BOM(프로젝트·타입)에서 왔는지 기억한다 — 도급 배정이 이걸로 발주서를 찾는다 (안 B 3단계)
        const bomLinks = mergeBomLinks(f.bomLinks, {
          projectId: bp.id,
          projectName: bp.name,
          variantKey,
          variantLabel: vLabel || '',
        });
        return {
          ...f,
          items: r.merged,
          setLots,
          setCount: totalSetCount(setLots),
          bomLinks,
          bomProjectId: f.bomProjectId || bp.id,
        };
      });
      scheduleAutoSave();
      setBomModalOpen(false);
      const tail =
        report?.mergedCount > 0
          ? `품목 ${report.addedCount}개 추가 · 기존 ${report.mergedCount}개 수량 합산`
          : `품목 ${newLines.length}개 가져옴`;
      // 말없이 빠지면 「왜 몇 개가 없지?」 하게 된다 — 몇 건이 왜 빠졌는지 함께 알린다
      // 다른 갈래(도급↔판금)로 빠진 것도 함께 알린다 — 그쪽은 따로 발주서를 만든다
      const otherName = bomKind === 'made' ? '도급' : '판금';
      const otherCount = allItems.filter((b) => kindOf(b) === (bomKind === 'made' ? 'paid' : 'made')).length;
      const skippedParts = [
        freeItems.length > 0 ? `사급 ${freeItems.length}개` : '',
        otherCount > 0 ? `${otherName} ${otherCount}개` : '',
      ].filter(Boolean);
      const skipped = skippedParts.length ? ` (${skippedParts.join(' · ')}는 제외 · ${kindName}만 담음)` : '';
      toast(`"${bp.name}"${vLabel ? ` · ${vLabel}` : ''} BOM에서 ${tail}${skipped}`);
      if (needVariant > 0)
        toast(
          `타입마다 수량이 다른 자재 ${needVariant}개는 담기지 않았습니다. 타입을 골라 다시 가져오세요`,
          'error',
          0,
        );
    } catch {
      toast('BOM 가져오기 실패', 'error');
    } finally {
      setBomImporting(false);
    }
  }

  const formTotal = useMemo(
    () => form.items.reduce((s, ln) => s + (Number(ln.qty) || 0) * (Number(ln.unitPrice) || 0), 0),
    [form.items],
  );

  // 품목 업체별 필터 옵션 — 이 발주에 실제 등장하는 기본 구매처만
  const itemSupplierOptions = useMemo(() => {
    const set = new Set();
    for (const ln of form.items) {
      const master = ln.itemId ? itemMaster.find((m) => m.id === ln.itemId) : null;
      const supName = master?.defaultSupplierId
        ? suppliers.find((s) => s.id === master.defaultSupplierId)?.name || ''
        : '';
      if (supName) set.add(supName);
    }
    return [
      { value: 'all', label: '전체 업체' },
      ...Array.from(set)
        .sort((a, b) => a.localeCompare(b, 'ko'))
        .map((n) => ({ value: n, label: n })),
    ];
  }, [form.items, itemMaster, suppliers]);

  const isReadOnly = purchase?.status === 'settled' || purchase?.status === 'closed';
  // 결제완료·종결 발주서는 품목 줄을 바꿀 수 없다 — 잠금 자체를 쓰지 않는다.
  const editMode = useEditLock({ enabled: !isReadOnly, onLock: () => setPickLines(new Set()) });
  // 재고를 건드릴 수 있는 건 아직 발주가 나가지 않은 「발주대기」뿐이다.
  // 발주 뒤에 수량이 바뀌면 업체에 보낸 발주서와 앱 숫자가 어긋나고,
  // 회신·입고 처리도 그 수량을 기준으로 하므로 정합성이 깨진다.
  const canUseStock = !isReadOnly && purchase?.status === 'draft';

  // 검색·업체 필터가 걸리면 일부만 보여 순서를 옮길 수 없다.
  // 「순서·삭제」를 켠 동안에만 끌 수 있다.
  const canDragItems =
    editMode && !isReadOnly && !itemSearch.trim() && itemSupplierFilter === 'all' && itemView === 'all';
  // 잠금은 칸 수정도 막는다 — 수량·품목 변경·재고 반영. 입고·출력 같은 «작업»은 잠금과 무관
  // (2026-09-05 대표님 「잠금 상태인데 수량 변경이 됨」). 다른 화면(생산현황·BOM 상세)과 같은 규칙.
  const cellsLocked = !editMode || isReadOnly;
  // 도번·BOX 가 하나라도 적힌 발주서만 두 칸을 세운다 — 없는 발주서에 「-」 칸 둘이 자리만 차지했다
  // (2026-10-01 대표님). 품목에 적힌 도번도 본다(발주 줄에 없어도 발주서에 찍히는 값).
  const showDrawBox = (form.items || []).some(
    (ln) =>
      (ln.box || '').trim() ||
      (ln.drawingNo || '').trim() ||
      (itemMaster.find((m) => m.id === ln.itemId)?.drawingNo || '').trim(),
  );

  // 발주 종결 — 보드에서 내려 종결 목록으로 옮긴다. 삭제가 아니라 이동이다.
  async function handleClosePurchase() {
    const ok = await confirm({
      title: '발주 종결',
      message: '보드에서 빠지고 종결 목록으로 옮겨집니다. 삭제가 아니라 언제든 되돌릴 수 있습니다.',
    });
    if (!ok) return;
    try {
      await setPurchaseStatus(id, 'closed', { closedAt: new Date() });
      setPurchase((prev) => ({ ...prev, status: 'closed' }));
      toast('종결 목록으로 이동', 'success');
    } catch {
      toast('종결 실패. 다시 시도해 주세요', 'error');
    }
  }

  async function handleReopenPurchase() {
    const ok = await confirm({ title: '종결 해제', message: '결제완료 상태로 되돌립니다.' });
    if (!ok) return;
    try {
      await setPurchaseStatus(id, 'settled', { closedAt: null });
      setPurchase((prev) => ({ ...prev, status: 'settled' }));
      toast('보드로 복귀', 'success');
    } catch {
      toast('되돌리기 실패. 다시 시도해 주세요', 'error');
    }
  }

  // ---- 실시간 자동 저장 (저장 버튼 없음) ----
  const formRef = useRef(form);
  useEffect(() => {
    formRef.current = form;
  }, [form]);
  const purchaseRef = useRef(purchase); // 입고 액션에서 최신 purchase 참조용
  useEffect(() => {
    purchaseRef.current = purchase;
  }, [purchase]);
  const autoSaveRef = useRef(null);

  // ---- Ctrl+Z 실행취소 ----
  const undoStackRef = useRef([]); // 폼 스냅샷 스택 (최대 30개)
  const skipUndoPushRef = useRef(false); // 마스터 자동 동기화 시 push 방지
  const handleUndoRef = useRef(null);

  function pushUndo() {
    if (skipUndoPushRef.current) return;
    const clone = JSON.parse(JSON.stringify(formRef.current));
    undoStackRef.current.push(clone);
    if (undoStackRef.current.length > 30) undoStackRef.current.shift();
  }

  function handleUndo() {
    const s = undoStackRef.current;
    if (s.length === 0) return;
    const prev = s.pop();
    setForm(prev);
    if (autoSaveRef.current) {
      clearTimeout(autoSaveRef.current);
      autoSaveRef.current = null;
    }
    setSaveState('saving');
    autoSaveRef.current = setTimeout(() => persistPO(), 700);
  }
  handleUndoRef.current = handleUndo;

  useEffect(() => {
    function onKeyDown(e) {
      if (!(e.ctrlKey || e.metaKey) || e.key !== 'z' || e.shiftKey) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (undoStackRef.current.length > 0) {
        // 로컬 폼 스냅샷이 있으면 로컬 undo 우선 처리, 전역 핸들러는 차단
        e.preventDefault();
        e.stopImmediatePropagation();
        handleUndoRef.current?.();
      }
      // 로컬 스택이 비어있으면 전역 UndoContext 핸들러가 처리
    }
    window.addEventListener('keydown', onKeyDown, true); // capture phase: 전역보다 먼저 실행
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // 현재 폼을 Firestore에 저장 (입고/수정값 보존, 화면 리로드 없이 로컬 동기화)
  async function persistPO() {
    const f = formRef.current;
    if (!f || !f.title?.trim() || !f.siteId) return;
    if (purchase?.status === 'settled' || purchase?.status === 'closed') return; // 결제완료·종결은 잠금
    // 입고 칸은 서버 값을 따른다 — 화면 줄은 방금 한 입고가 반영되기 전일 수 있다 (2026-12-03 대표님 「10개씩 두번」)
    const srv = await getPurchaseById(id).catch(() => null);
    const lines = keepReceiveFields(
      f.items.filter((ln) => (ln.name || '').trim()),
      srv?.items,
    );
    const items = lines.map((ln) => ({
      ...ln, // itemId·입고수량(receivedQty)·입고일 등 기존 필드 보존
      qty: Number(ln.qty) || 0,
      unitPrice: Number(ln.unitPrice) || 0,
      amount: (Number(ln.qty) || 0) * (Number(ln.unitPrice) || 0),
    }));
    const totalAmount = items.reduce((s, it) => s + it.amount, 0);
    // 공통 문구를 그대로 둔 본문은 비워 저장한다 — 공통 문구를 고치면 이 건에도 따라가게 (2026-10-14 방침 유지)
    const mailBody =
      (f.mailBody || '').trim() === renderPoMailBody(mailTpl, purchaseRef.current?.contactName).trim()
        ? ''
        : f.mailBody || '';
    const site = sites.find((s) => s.id === f.siteId);
    // 품목에서 구매처가 도출되면 그 값으로, 아니면 기존(등록 시 수동 선택) 구매처 유지
    const derived = deriveSupplier(items, itemMaster, suppliers);
    const supplierId = derived.supplierId || purchaseRef.current?.supplierId || '';
    const supplierName = derived.supplierId ? derived.supplierName : purchaseRef.current?.supplierName || '';
    try {
      setSaveState('saving');
      await updatePurchase(id, {
        title: f.title.trim(),
        siteId: f.siteId,
        siteName: site?.name || '',
        panels: f.panels || [], // 이 발주가 어느 생산 호기 것인지 (여러 대 가능)
        factoryKey: f.factoryKey || '',
        deliveryPlace: f.deliveryPlace || '',
        items,
        totalAmount,
        supplierId,
        supplierName,
        note: f.note,
        supplierNotes: f.supplierNotes || {},
        supplierMemos: f.supplierMemos || {},
        setCount: Number(f.setCount) || 0,
        setLots: f.setLots || [],
        bomLinks: f.bomLinks || [], // BOM 직결 (안 B 3단계)
        bomProjectId: f.bomProjectId || '',
        mailBody,
        deletedItems: f.deletedItems || [],
      });
      const updated = {
        ...(purchaseRef.current || {}),
        items,
        totalAmount,
        supplierId,
        supplierName,
        note: f.note,
        supplierNotes: f.supplierNotes || {},
        supplierMemos: f.supplierMemos || {},
        setCount: Number(f.setCount) || 0,
        setLots: f.setLots || [],
        bomLinks: f.bomLinks || [],
        bomProjectId: f.bomProjectId || '',
        mailBody,
        deletedItems: f.deletedItems || [],
        title: f.title.trim(),
        siteId: f.siteId,
        siteName: site?.name || '',
        factoryKey: f.factoryKey || '',
        deliveryPlace: f.deliveryPlace || '',
      };
      purchaseRef.current = updated; // 동기 갱신 → flush 직후 입고 액션이 최신 사용
      setPurchase(updated);
      setSaveState('saved');
    } catch (err) {
      setSaveState('error');
      console.error('자동 저장 오류:', err);
    }
  }

  function scheduleAutoSave() {
    pushUndo(); // 변경 직전 상태를 스냅샷 (formRef.current는 아직 이전 값)
    setSaveState('saving');
    if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
    autoSaveRef.current = setTimeout(() => {
      persistPO();
    }, 700);
  }

  // 현장을 골랐으면 BOM 도 붙어 있어야 한다 — 그 현장 BOM 이 하나뿐이면 손댈 것이 없다
  // (2026-09-12 대표님 「발주서 등록할때 이미 프로젝트를 고르면 연결 되는거 아닌가」).
  // 연결이 빠진 옛 발주서도 여는 순간 고쳐진다 — 「M 8월 1차」가 그래서 셈에서 빠져 있었다.
  // ※ 이 자리는 isReadOnly·scheduleAutoSave 가 «선언된 뒤»여야 한다. 위에 두었다가
  //   「Cannot access before initialization」으로 발주서 상세가 통째로 죽었다 (2026-09-12).
  useEffect(() => {
    if (isReadOnly || !form.siteId || form.bomProjectId) return;
    // 세트로 산 발주서만 저절로 건다. 단품 구매(선결제·차단기 몇 개)까지 걸면 도급 통이
    // 그것들까지 세게 되고, 손으로 넣어 둔 재고와 겹쳐 두 번 잡힌다 (2026-09-12).
    const hasSet = (form.setLots || []).some((l) => Number(l?.count) > 0);
    if (!hasSet) return;
    const mine = bomProjects.filter((bp) => bp.siteId === form.siteId);
    if (mine.length !== 1) return;
    const bp = mine[0];

    setForm((f) => (f.bomProjectId ? f : { ...f, bomProjectId: bp.id }));
    scheduleAutoSave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bomProjects, form.siteId, form.bomProjectId, form.setLots, isReadOnly]);

  // 고친 것이 남아 있을 때만 저장한다 — 손대지 않았는데도 입고 창을 열 때마다 화면 줄 목록을 통째로 써서
  // 앞서 한 입고를 덮었다 (2026-12-03 대표님 「10개씩 두번」)
  async function flushAutoSave() {
    if (!autoSaveRef.current) return;
    clearTimeout(autoSaveRef.current);
    autoSaveRef.current = null;
    await persistPO();
  }

  // 「PDF 출력」 — 옵션(금액 표기 등) 선택 모달을 먼저 연다.
  function handlePdfOutput() {
    setPdfShowAmount(true); // 매번 기본값(금액 표기)으로 리셋
    setPdfShowBox(formRef.current.items.some((ln) => (ln.box || '').trim())); // BOX 값 있으면 기본 ON
    setPdfOptOpen(true);
  }

  // 옵션 선택 후 실제 출력 — 브라우저 인쇄(window.print). 금액 표기·BOX 열 반영.
  function runPdfOutput() {
    setPdfOptOpen(false);
    setPrintHideAmount(!pdfShowAmount);
    setPrintShowBox(pdfShowBox);
    setPrintStamp(fmtDateTime(new Date()));
    setTimeout(() => {
      window.print();
      setPrintHideAmount(false); // 출력 후 원복 — 메일·자료실 저장에 영향 없음
      setPrintShowBox(false); // BOX 열은 전체 PDF 출력에서만 — 업체별·메일·자료실 미표시
    }, 200);
  }

  // 페이지 이탈 시 미저장분 flush
  useEffect(
    () => () => {
      if (autoSaveRef.current) {
        clearTimeout(autoSaveRef.current);
        persistPO();
      }
    },
    [],
  );

  async function openReceive(lineIdx) {
    await flushAutoSave();
    const line = purchaseRef.current?.items?.[lineIdx];
    if (!line) return;
    const remaining = Math.max(0, (Number(line.qty) || 0) - (Number(line.receivedQty) || 0));
    setReceiveForm({
      qty: remaining > 0 ? String(remaining) : String(Number(line.qty) || 0),
      date: line.receivedAt ? fmtDate(line.receivedAt) : todayStr(),
      note: line.receiveNote || '',
    });
    setReceiveModal({ lineIdx, line });
  }

  // 입고가 끝나면 그 회사의 도급·판금 통에 적는다 (2026-09-15 설계 「발주서 입고 체크 → 통 +」).
  // 통은 백그라운드 — 실패해도 입고는 이미 끝났으니 알림만 남긴다.
  const noteIntake = (prevItems, nextItems) => {
    recordPurchaseIntake(purchaseRef.current, prevItems, nextItems, { by: userProfile?.name || '' })
      .then((r) => {
        if (r?.missingCompany)
          toast(
            `BOM 프로젝트「${r.projectName}」에 회사가 없어 재고에 적지 못했습니다. BOM 화면에서 회사를 정해 주세요`,
            'error',
            0,
          );
      })
      .catch((err) => {
        console.error('[재고] 발주 입고 기록 실패', err);
        toast('재고에 입고 기록 실패. 재고 화면에서 확인해 주세요', 'error', 0);
      });
  };

  // 입고 처리 뒤 걸린 호기에 도급 자재를 자동 배분한다 (2026-09-05 대표님 안 B 4단계).
  // 배분은 백그라운드 — 실패해도 입고는 이미 끝났으니 알림만 남긴다.
  const receivingRef = useRef(false); // 입고 단추 두 번 눌림 막기 — 서버가 느리면 창이 닫히기 전에 또 눌렸다
  async function submitReceive(e) {
    e.preventDefault();
    if (!receiveModal || receivingRef.current) return;
    receivingRef.current = true;
    try {
      const res = await receivePurchaseLine(purchaseRef.current, receiveModal.lineIdx, {
        qty: receiveForm.qty,
        date: receiveForm.date,
        note: receiveForm.note,
        receivedBy: userProfile?.name || '',
      });
      purchaseRef.current = { ...(purchaseRef.current || {}), items: res.items, status: res.status };
      noteIntake(res.prevItems, res.items);
      setReceiveModal(null);
      await autoSettleAfterReceive(res.status);
      await loadData({ silent: true });
    } catch (err) {
      toast(err?.message?.includes('발주서가 바뀌') ? err.message : '입고 실패. 다시 시도해 주세요', 'error', 0);
    } finally {
      receivingRef.current = false;
    }
  }

  // 마지막 입고로 전체입고가 됐고 결제도 다 끝났으면 결제완료로 넘긴다 (2026-09-30 대표님)
  async function autoSettleAfterReceive(status) {
    if (status !== 'received') return;
    const settled = await settleIfFullyPaid(id, { itemMaster, suppliers, by: userProfile?.name || '' }).catch((err) => {
      console.error('자동 정산 실패', err);
      return false;
    });
    if (settled) toast('입고 완료. 결제도 끝나 결제완료로 이동', 'success', 0);
  }

  async function openBulk(mode) {
    await flushAutoSave();
    setBulkForm({ date: todayStr(), note: '' });
    setBulkModal({ mode });
  }

  async function submitBulk(e) {
    e.preventDefault();
    if (!bulkModal) return;
    const mode = bulkModal.mode;
    const cur = purchaseRef.current || purchase;
    const remainingCount = (cur.items || []).filter((it) => {
      const r = Number(it.receivedQty) || 0;
      const q = Number(it.qty) || 0;
      return q > 0 && r < q;
    }).length;
    if (mode === 'remaining' && remainingCount === 0) {
      alert('잔여 입고 라인 없음');
      return;
    }
    const msg =
      mode === 'close-as-is'
        ? '현재 입고된 수량으로 발주 수량을 정정하고 입고를 마감합니다.\n미입고 라인은 수량 0으로 처리됩니다. 계속할까요?'
        : `잔여 ${remainingCount}개 라인을 동일 입고일로 일괄 입고 처리하시겠습니까?`;
    if (!(await confirm(msg))) return;
    try {
      const res = await bulkReceivePurchase(purchaseRef.current, {
        mode,
        date: bulkForm.date,
        note: bulkForm.note,
        receivedBy: userProfile?.name || '',
      });
      purchaseRef.current = { ...(purchaseRef.current || {}), items: res.items, status: res.status };
      noteIntake(res.prevItems, res.items);
      setBulkModal(null);
      await autoSettleAfterReceive(res.status);
      await loadData({ silent: true });
    } catch {
      toast('일괄 입고 실패. 다시 시도해 주세요', 'error');
    }
  }

  async function clearLineReceive(lineIdx) {
    await flushAutoSave();
    if (!(await confirm('이 라인의 입고 기록을 취소할까요?'))) return;
    try {
      const res = await receivePurchaseLine(purchaseRef.current, lineIdx, {
        qty: 0,
        date: null,
        note: '',
        receivedBy: '',
      });
      purchaseRef.current = { ...(purchaseRef.current || {}), items: res.items, status: res.status };
      noteIntake(res.prevItems, res.items);
      await loadData({ silent: true });
    } catch {
      toast('입고 취소 실패. 다시 시도해 주세요', 'error');
    }
  }

  async function handleSettle() {
    if (!purchase) return;
    await flushAutoSave();
    const where = purchase.siteName || '귀속 프로젝트';
    if (
      !(await confirm(
        `"${purchase.title}" 건을 정산하시겠습니까?\n자재비는 입고한 달에 ${where} 지출(발주 입고)로 이미 잡혀 있습니다.`,
      ))
    )
      return;
    try {
      await settlePurchase(purchase, userProfile?.name || '');
      await loadData({ silent: true });
    } catch {
      toast('정산 실패. 다시 시도해 주세요', 'error');
    }
  }

  async function handleCancelSettle() {
    if (!purchase) return;
    if (
      !(await confirm(
        `"${purchase.title}" 정산을 취소하시겠습니까?\n등록된 지출 항목이 삭제되고, 품목 단가 이력에서도 이 구매 기록이 제거됩니다.\n구매 상태는 '입고'로 되돌아갑니다.`,
      ))
    )
      return;
    try {
      await cancelSettlePurchase(purchase);
      await loadData({ silent: true });
    } catch {
      toast('정산 취소 실패. 다시 시도해 주세요', 'error');
    }
  }

  async function handleTrashPurchase() {
    if (!(await confirm(`"${purchase.title}" 발주 건을 휴지통으로 이동하시겠습니까?`))) return;
    try {
      await flushAutoSave();
      // 발주서가 쥐고 있던 재고를 창고로 돌려준다 — 안 그러면 지운 만큼 재고가 사라진다
      const goneItems = formRef.current?.items || [];
      const tid = await trashPurchase(id, userProfile?.name || '');
      // 휴지통에 넣었으면 원본도 지워야 한다. 이 줄이 없어 목록에 그대로 남았고,
      // 다시 누를 때마다 휴지통에만 쌓였다 (2026-09-12 대표님 「삭제 했는데 아직 그대로 남아있네 계속」).
      // 목록 화면의 삭제는 처음부터 둘 다 하고 있었다 — 상세 화면만 빠져 있었다.
      await deletePurchase(id);
      await releasePurchaseStock(goneItems, {
        byName: userProfile?.name || '',
        note: `발주 삭제로 되돌림 · ${purchase.title || ''}`,
      });
      const title = purchase.title;
      const purchaseId = id;
      navigate('/admin/purchase');
      if (tid)
        pushGlobalUndo(`발주 "${title}" 삭제`, async () => {
          await restoreTrashItem(tid);
          // 되살렸으니 재고도 다시 가져다 쓴다
          await releasePurchaseStock(goneItems, {
            byName: userProfile?.name || '',
            note: `발주 복원 · ${title}`,
            back: false,
          });
          navigate(`/admin/purchase/${purchaseId}`);
        });
    } catch {
      toast('삭제 실패. 다시 시도해 주세요', 'error');
    }
  }

  async function handleConfirmPurchase() {
    if (!(await confirm(`"${purchase.title}" 발주를 확정하시겠습니까?\n대기 → 발주 상태로 변경됩니다.`))) return;
    try {
      await flushAutoSave();
      await confirmPurchase(id, userProfile?.name || '');
      await loadData({ silent: true });
    } catch {
      toast('발주 확정 실패. 다시 시도해 주세요', 'error');
    }
  }

  // 현재 품목들을 구매처별로 그룹화한 목록 — 발주현황 표·자동전환 판정 공용 (공용 순수함수 위임)
  function computeSupplierList() {
    return computeSupplierListPure(form.items, itemMaster, suppliers, purchaseRef.current || purchase);
  }

  // ── 발주서 미리 만들기 ─────────────────────────────────────────────
  // 품목을 고치고 손을 멈추면(3초), 아직 안 보낸 업체의 발주서를 뒤에서 한 장씩 떠 둔다.
  // 메일 모달을 열 때 이미 준비돼 있으면 기다리는 시간이 0이 된다.
  //
  // 낭비를 막는 장치 —
  //   · 타이핑 중에는 안 만든다 (3초 조용해야 시작)
  //   · 내용 지문이 그대로면 다시 안 만든다
  //   · 이미 발송한 업체는 건너뛴다
  //   · 한 번에 한 장씩, 발송 큐와 같은 줄에 서서 (렌더 폼을 동시에 만지지 않게)
  //   · 창을 닫거나 품목이 또 바뀌면 그 자리에서 멈춘다
  async function preBuildAll(alive) {
    if (preBuildRef.current.running) return;
    preBuildRef.current.running = true;
    try {
      const cur = purchaseRef.current || purchase;
      // 발주대기 건만 미리 만든다. 이미 내보낸 발주서는 다시 보낼 일이 드물어,
      // 열어 보기만 해도 업체 수만큼 굽는 것은 그냥 낭비다.
      if ((cur?.status || 'draft') !== 'draft') return;
      const sent = cur?.supplierSent || {};
      for (const sup of computeSupplierList()) {
        if (!alive()) break;
        if (!sup.orderCount) continue; // 재고로 다 채운 업체 — 보낼 발주서가 없다
        // ★ 화면의 「메일 발송」 버튼과 똑같은 값을 써야 한다 —
        //   여기서 다른 값을 쓰면 캐시 키가 어긋나 미리 만들어 둔 것을 못 찾는다.
        const contact = sup.contact ?? null;
        if (sent[supplierKey(sup.name, contact)]) continue; // 이미 보낸 업체
        const key = supplierKey(sup.name, contact);
        const hit = poCacheRef.current.get(key);
        if (hit && hit.sig === poSigOf(sup.name, contact)) continue; // 그대로면 그대로 둔다
        const fileName = `${['발주서', purchase?.title, sup.name]
          .filter(Boolean)
          .map((x) => String(x).trim())
          .join('_')}.pdf`.replace(/[/\\]/g, '_');
        // 한 장 실패해도 나머지는 계속 — 어차피 모달에서 다시 만들 수 있다
        // 메일용(계좌 없음·현장명 공백)과 내부용(계좌 표시·실제 현장명) 두 벌
        for (const kind of ['mail', 'inner']) {
          if (!alive()) break;
          await ensurePoPdf(sup.name, contact, fileName, true, kind).catch(() => null);
        }
      }
    } finally {
      preBuildRef.current.running = false;
    }
  }

  const preBuildSig = (form.items || [])
    .map(
      (ln) =>
        `${ln.itemId || ''}:${ln.name || ''}:${ln.qty || 0}:${ln.unitPrice || 0}:${ln.box || ''}:${ln.pick || ''}`,
    )
    .join('~');
  useEffect(() => {
    // ★ 미리 만들기 일시 중지 (2026-08-20)
    //   발주서 렌더 폼이 화면에 하나뿐이라, 뒤에서 업체를 바꿔가며 굽는 동안
    //   사용자가 「PDF 출력」·「자료실 저장」을 누르면 그때 폼에 걸려 있던
    //   다른 업체 상태로 캡처된다 — 엉뚱한 발주서가 나갈 수 있다.
    //   출력 경로를 전부 한 줄에 세운 뒤에 다시 켠다.
    if (!PREBUILD_ENABLED) return undefined;
    // 모달이 열려 있어도 계속 굽는다 — 전용 양식을 쓰므로 화면 작업과 겹치지 않는다
    if (!id || !purchase) return undefined;
    let alive = true;
    clearTimeout(preBuildRef.current.timer);
    // 4초 — 타이핑 중에는 안 굽되, 필요할 때 준비돼 있을 만큼은 일찍 시작한다
    preBuildRef.current.timer = setTimeout(() => preBuildAll(() => alive), 4000);
    return () => {
      alive = false;
      clearTimeout(preBuildRef.current.timer);
    };

    // itemMaster·suppliers 는 넣지 않는다 — 구독으로 배열 참조가 자주 바뀌어
    // 타이머가 계속 되감기면 미리 만들기가 영영 시작되지 않는다.
  }, [preBuildSig, id, itemMaster.length, suppliers.length]);

  // 업체별 입고 집계 — 상단 품목 입고 처리(receivedQty)를 업체 단위로 모아 자동 판정
  // { [업체명]: { total, full, latest, recvAmount, pendingCount, pendingAmount } }
  //   recvAmount    입고된 수량 × 단가 — 이 금액만 결제로 넘어간다
  //   pendingCount  아직 안 들어온 품목 수 (부분 입고도 남은 수량이 있으면 센다)
  //   pendingAmount 그 남은 수량의 금액
  function computeSupplierReceiveStatus() {
    const items = form.items || [];
    const cur = purchaseRef.current || purchase;
    const fallbackSup = cur?.supplierId ? suppliers.find((s) => s.id === cur.supplierId) : null;
    const map = {};
    for (const ln of items) {
      if (!(ln.name || '').trim()) continue;
      const master = ln.itemId ? itemMaster.find((m) => m.id === ln.itemId) : null;
      const supId = master?.defaultSupplierId || '';
      const sup = (supId ? suppliers.find((s) => s.id === supId) : null) || fallbackSup || null;
      const supName = sup?.name || cur?.supplierName || '(구매처 미지정)';
      // 담당자가 갈린 업체는 담당별로 따로 센다 — 키를 업체명만 쓰면 COSEL·델타가
      // 한 칸에 쌓여 두 줄에 같은 금액이 찍힌다. 발송 목록과 같은 키를 쓴다.
      const who = contactsOf(sup).find((c) => c.email === resolveEmail(sup, master?.contactEmail));
      const key = supplierKey(supName, hasChoice(sup) ? who?.email || '' : '');
      const savedQty = Number(ln.qty) || 0;
      const receivedQty = Number(ln.receivedQty) || 0;
      const full = savedQty > 0 && receivedQty >= savedQty;
      if (!map[key])
        map[key] = {
          name: supName,
          lines: [],
          total: 0,
          full: 0,
          latest: null,
          recvAmount: 0,
          pendingCount: 0,
          pendingAmount: 0,
        };
      // 수량 0 줄 = 재고로 다 채워 «발주하지 않은» 품목 — 들어올 것이 없으니 입고 집계에 안 센다.
      // 세면 다 들어와도 「부분 24/27」로 남았다 (2026-10-02 대표님 M10월납품 1차 형제전기)
      if (savedQty <= 0) continue;
      map[key].lines.push(ln);
      map[key].total += 1;
      if (full) map[key].full += 1;
      const price = Number(ln.unitPrice) || 0;
      const got = Math.min(receivedQty, savedQty); // 초과 입고는 발주 수량까지만 센다
      map[key].recvAmount += got * price;
      const left = savedQty - got;
      if (left > 0) {
        map[key].pendingCount += 1;
        map[key].pendingAmount += left * price;
      }
      if (ln.receivedAt) {
        const d = ln.receivedAt.toDate ? ln.receivedAt.toDate() : new Date(ln.receivedAt);
        if (!Number.isNaN(d.getTime()) && (!map[key].latest || d > map[key].latest)) map[key].latest = d;
      }
    }
    return map;
  }

  // 늦게 들어온 몫 — 업체마다 결제 요청 때 정한 마감 달보다 뒤에 들어온 줄을 달별로 (domain/latePortion)
  //   bySup     { [업체명]: { baseLines, late: [{ month, lines, amount, receivedAt }] } }
  //   lineMonth  줄 → 그 줄이 속한 늦은 달 (품목 표 「11월분」 배지)
  function computeLateSplit(recvStatus) {
    const cur = purchaseRef.current || purchase;
    const linesBySup = {};
    for (const v of Object.values(recvStatus)) (linesBySup[v.name] ||= []).push(...v.lines);
    const bySup = {};
    const lineMonth = new Map();
    for (const [name, lines] of Object.entries(linesBySup)) {
      const k = payKey(name);
      const sp = splitLate(lines, cur?.paymentRequested?.[k], cur?.supplierPaid?.[k]);
      bySup[name] = sp;
      for (const lp of sp.late) for (const ln of lp.lines) lineMonth.set(ln, lp.month);
    }
    return { bySup, lineMonth };
  }

  // 모든 업체 메일 발송 완료 + 현재 '발주대기' 상태면 → '발주완료'로 자동 확정 (확인창 없이)
  async function maybeAutoConfirm(sentMap) {
    const cur = purchaseRef.current || purchase;
    if (!cur || (cur.status || 'draft') !== 'draft') return; // 발주대기 상태에서만 자동 전환
    const supList = computeSupplierList().filter((s) => s.orderCount > 0);
    if (supList.length === 0) return;
    const allSent = supList.every((s) => sentMap[supplierKey(s.name, s.contact ?? null)]);
    if (!allSent) return;
    try {
      await confirmPurchase(id, userProfile?.name || '');
      await loadData({ silent: true });
      toast('모든 업체 메일 발송 완료. 발주완료로 이동');
    } catch (err) {
      console.error('자동 발주 전환 오류:', err);
    }
  }

  // 발주완료 마킹 (확인창 없이 바로 — 메일 발송 후 자동 호출용)
  async function markSent(supplierName, contact = null) {
    try {
      const sentKey = supplierKey(supplierName, contact);
      await markSupplierSent(id, sentKey, userProfile?.name || '');
      const nextSent = {
        ...(purchaseRef.current?.supplierSent || {}),
        [sentKey]: { sentAt: new Date(), sentBy: userProfile?.name || '' },
      };
      purchaseRef.current = { ...(purchaseRef.current || {}), supplierSent: nextSent };
      setPurchase((prev) => ({ ...prev, supplierSent: nextSent }));
      await maybeAutoConfirm(nextSent);
    } catch {
      toast('처리 중 오류가 발생했습니다', 'error');
    }
  }

  async function handleMarkSupplierSent(supplierName, contact = null) {
    if (!(await confirm(`"${supplierName}" 업체에 발주 완료 표시하시겠습니까?`))) return;
    // 담당이 갈린 업체는 담당까지 넘겨야 그 줄에 표시가 붙는다 (회신 확인과 같은 규칙)
    await markSent(supplierName, contact);
  }

  // 모든 업체 회신 확인 + 현재 '발주완료' 상태면 → '회신'으로 자동 전환
  async function maybeAutoReply(repliedMap) {
    const cur = purchaseRef.current || purchase;
    if (!cur || (cur.status || 'draft') !== 'ordered') return; // 발주완료 상태에서만 전환
    // 보낼 것이 없던 업체는 회신도 없다 — 자동 전환 판정에서 뺀다 (발주완료 전환과 같은 규칙)
    const supList = computeSupplierList().filter((s) => s.orderCount > 0);
    if (supList.length === 0) return;
    const allReplied = supList.every((s) => repliedMap[supplierKey(s.name, s.contact ?? null)]);
    if (!allReplied) return;
    try {
      await setPurchaseReplied(id, userProfile?.name || '');
      await loadData({ silent: true });
      toast('모든 업체 회신 확인. 회신으로 이동');
    } catch (err) {
      console.error('자동 회신 전환 오류:', err);
    }
  }

  // 업체별 회신 확인 — 납기 입력 모달을 먼저 띄운다
  function handleMarkSupplierReplied(supplierName, contact = null) {
    const key = supplierKey(supplierName, contact);
    const prevDue = purchase.supplierReplied?.[key]?.deliveryDue || purchase.deliveryDue || '';
    setReplyModal({ supplierName, contact, due: prevDue });
  }

  // 납기 입력 후 회신 확인 확정
  async function confirmReplyWithDue() {
    if (!replyModal) return;
    const { supplierName, contact = null, due } = replyModal;
    setReplyModal(null);
    try {
      const key = supplierKey(supplierName, contact);
      await markSupplierReplied(id, key, userProfile?.name || '', due || '');
      const nextReplied = {
        ...(purchaseRef.current?.supplierReplied || {}),
        [key]: { repliedAt: new Date(), repliedBy: userProfile?.name || '', deliveryDue: due || '' },
      };
      purchaseRef.current = { ...(purchaseRef.current || {}), supplierReplied: nextReplied };
      setPurchase((prev) => ({ ...prev, supplierReplied: nextReplied }));
      await maybeAutoReply(nextReplied);
    } catch {
      toast('처리 중 오류가 발생했습니다', 'error');
    }
  }

  // 업체별 회신 확인 취소
  async function handleUnmarkSupplierReplied(supplierName, contact = null) {
    if (!(await confirm(`"${supplierName}" 업체의 회신 확인을 취소하시겠습니까?`))) return;
    try {
      const key = supplierKey(supplierName, contact);
      await unmarkSupplierReplied(id, key);
      setPurchase((prev) => {
        const next = { ...(prev.supplierReplied || {}) };
        delete next[key];
        purchaseRef.current = { ...(purchaseRef.current || {}), supplierReplied: next };
        return { ...prev, supplierReplied: next };
      });
    } catch {
      toast('처리 중 오류가 발생했습니다', 'error');
    }
  }

  // 결제 키 — 결제는 회사 대 회사라 담당이 갈려도 업체 하나로 묶는다 (2026-08-20 대표님).
  // 발송·발주완료·회신은 담당별로 갈리지만, 돈은 업체 앞으로 한 번에 나간다.
  function payKey(supplierName) {
    return supplierKey(supplierName, null);
  }

  // 담당이 갈린 업체(텔콤 델타·COSEL)는 «그 담당 주소로 나간 메일»에 온 답장만 — 업체명만 보면 한 통의 답장이
  // 두 줄에 다 잡혔다 (2026-11-02 대표님 「다른 메일로 나가는데 같은 답장으로 잡히네」).
  // 답장은 threadKey 로 우리가 보낸 메일(받는 주소 to)을 찾아 가린다. 짝을 못 찾은 답장은 예전처럼 업체로 붙인다
  const toMine = (to, contact) =>
    String(to || '')
      .toLowerCase()
      .split(/[,;\s]+/)
      .includes(String(contact).toLowerCase());
  // 우리가 보낸 메일 — 담당이 있으면 그 주소로 보낸 것만
  function supSent(name, contact = null) {
    const key = payKey(name);
    return sentMails.filter((r) => payKey(r.vendor || '') === key && (!contact || toMine(r.to, contact)));
  }
  // 그 업체(담당)가 보낸 답장만 골라낸다
  function supReplies(name, contact = null) {
    const key = payKey(name);
    const mine = replies.filter((r) => payKey(r.vendor || '') === key);
    if (!contact) return mine;
    const toOf = Object.fromEntries(sentMails.map((t) => [t.id, t.to]));
    return mine.filter((r) => !toOf[r.threadKey] || toMine(toOf[r.threadKey], contact));
  }

  // 발주시 선결제 업체인데 아직 결제 요청을 안 눌렀는가.
  // 돈을 먼저 보내야 물건이 오는 곳이라, 놓치면 납기가 통째로 밀린다 (2026-08-28 대표님).
  function payFirstPending(sup) {
    const info = suppliers.find((x) => x.name === sup.name);
    return info?.paymentTermType === 'prepaidOrder';
  }

  // 업체별 결제 요청 → 결제일 입력 모달.
  //
  // 마감 확정은 여기서 하지 않는다. 업체에서 마감내역을 받아 우리 숫자와 대조해야
  // 확정할 수 있고, 그 대조는 마감 리스트에서 한다 (2026-08-27 대표님).
  // 여기서 정하는 것은 「언제 줄 것인가」 하나뿐이다.
  // month — 늦게 들어온 몫(「업체@달」)을 따로 요청할 때 그 입고 달 (2026-11-23 대표님)
  function handleRequestPayment(supplierName, receivedAt, month = '') {
    const key = month ? lateKey(payKey(supplierName), month) : payKey(supplierName);
    const prevDue = purchase.paymentRequested?.[key]?.dueDate || '';
    const sup = suppliers.find((x) => x.name === supplierName);
    // 기준일은 결제 조건이 정한다.
    //   발주시 선결제  돈을 먼저 보내야 물건이 오므로 발주일이 기준
    //   그 밖             물건이 들어온 날이 기준 (없으면 오늘)
    // (2026-08-28 대표님 「구매처에서 선결제 선택지를 나눠야할거같은데 발주시, 입고전 두종류로」)
    const orderDate = toDateOrNull(purchase.orderedAt || purchase.createdAt);
    const base =
      !month && prepaidBasisOf(sup?.paymentTermType) === 'order' && isPrepaidTerm(sup?.paymentTermType)
        ? orderDate || receivedAt || new Date()
        : receivedAt || new Date();
    const autoDue = prevDue ? '' : calcPaymentDue(sup, base);
    // 마감 달도 같은 기준일을 따른다 — 발주시 선결제는 발주한 달의 지출이다
    const prev = purchase.paymentRequested?.[key]?.closingMonth || '';
    setPayReqModal({
      supplierName,
      due: prevDue || autoDue,
      // 늦은 몫은 그 입고 달이 곧 마감 달이다
      closingMonth: month || prev || `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}`,
      month,
      termLabel: paymentTermLabel(sup),
      autoFilled: !!autoDue,
      baseDate: base,
    });
  }

  // 결제일 입력 후 결제 요청 확정 → 결제 페이지에 결제 대기로 노출
  async function confirmPaymentRequest() {
    if (!payReqModal) return;
    const { supplierName, due, closingMonth, month } = payReqModal;
    setPayReqModal(null);
    try {
      const key = month ? lateKey(payKey(supplierName), month) : payKey(supplierName);
      const by = userProfile?.name || '';
      await markPaymentRequested(id, key, by, due || '', closingMonth || '');
      const nextReq = {
        ...(purchaseRef.current?.paymentRequested || {}),
        [key]: { requestedAt: new Date(), requestedBy: by, dueDate: due || '', closingMonth: closingMonth || '' },
      };
      purchaseRef.current = { ...(purchaseRef.current || {}), paymentRequested: nextReq };
      setPurchase((prev) => ({ ...prev, paymentRequested: nextReq }));
      toast('결제 요청됨');
    } catch {
      toast('처리 중 오류가 발생했습니다', 'error');
    }
  }
  async function handleCancelPaymentRequest(supplierName, month = '') {
    const what = month ? `${supplierName}" 업체 ${monthLabel(month)}` : `${supplierName}" 업체`;
    if (!(await confirm(`"${what}의 결제 요청을 취소하시겠습니까?`))) return;
    try {
      const key = month ? lateKey(payKey(supplierName), month) : payKey(supplierName);
      await unmarkPaymentRequested(id, key);
      setPurchase((prev) => {
        const next = { ...(prev.paymentRequested || {}) };
        delete next[key];
        purchaseRef.current = { ...(purchaseRef.current || {}), paymentRequested: next };
        return { ...prev, paymentRequested: next };
      });
      toast('결제 요청 취소됨');
    } catch {
      toast('처리 중 오류가 발생했습니다', 'error');
    }
  }

  // Blob → base64 문자열 (data URL 접두 제거)
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  // 메일 발송 버튼 → 미리보기 모달 열기 (실제 발송은 모달의 "발송"에서)
  // 발송(첨부) 파일명 = 발주서_제목_업체명_발행번호 (부제 제외 — 외부 노출)
  // 저장(자료실) 파일명 = 발주서_제목_부제_업체명_발행번호 (부제 포함 — 내부 식별)
  function openMailPreview(
    supplierName,
    toEmail,
    subject,
    htmlBody,
    poNo,
    contact = null,
    contactName = '',
    bodyText = '',
    ccOptions = [],
  ) {
    const build = (arr) =>
      `${arr
        .filter(Boolean)
        .map((s) => String(s).trim())
        .filter(Boolean)
        .join('_')}.pdf`.replace(/[/\\]/g, '_');
    const fileName = build(['발주서', purchase.title, supplierName]); // 발송용(제목·업체명까지만)
    const saveFileName = build(['발주서', purchase.title, purchase.subtitle, supplierName, poNo]); // 저장용(부제 포함)
    setMailExtraFiles([]); // 추가 첨부 초기화
    setMailPreview({
      supplierName,
      contact,
      contactName,
      to: toEmail,
      // 참조는 자동으로 넣지 않는다 — 구매처에 적어 둔 참조를 창에서 골라 건다
      // (2026-11-12 대표님 「참조는 자동 아니고 구매처에 적어둔 참조를 선택하는 방식」)
      cc: '',
      ccOptions,
      subject,
      html: htmlBody,
      // 이 건만 고쳐 보낼 수 있게 본문 글을 따로 싣는다 — 공통 문구(form.mailBody)는 건드리지 않는다
      bodyText,
      cardName: purchase.contactName || '',
      fileName,
      saveFileName,
    });
    // ★ 이전 업체 첨부본을 먼저 비운다 — 안 비우면 새 첨부가 준비되기 전에 발송했을 때
    //   앞 업체 발주서가 그대로 붙어 나갈 수 있다.
    setMailPdf({ blob: null, url: '', name: fileName, error: '' });
    buildMailPdf(supplierName, contact, fileName);
  }

  // 미리보기 모달에서 "첨부파일" 클릭 → 실제 첨부될 발주서 PDF를 그 자리에서 생성해 새 탭으로 열어 확인.
  // (발송 전 양식이 정상인지 눈으로 검증 — 깨진 채 발송되는 것 방지)
  // 첨부본을 미리 떠 둔다 — 모달을 여는 순간 시작해 사람이 본문을 읽는 동안 끝난다.
  // 여기서 만든 그 파일이 미리보기로도 열리고 메일에도 그대로 붙는다.
  // 그 업체 발주서의 지문 — 내용이 그대로면 미리 만든 것을 다시 쓴다
  // 같은 업체라도 내부용(inner)과 메일용(mail)은 다른 문서다 — 캐시를 따로 둔다
  function poCacheKey(supplierName, contact, kind) {
    return `${supplierKey(supplierName, contact)}::${kind}`;
  }

  // 이미 보낸 업체면 «보낸 날» — 발주일자도, 첨부본을 다시 쓸지 가리는 열쇠도 그날로 둔다.
  // 오늘 날짜만 쓰니 어제 보낸 발주서를 다시 열 때마다 첨부본을 새로 만들었다
  // (2026-11-03 대표님 「이미 전송한것도 메일발송에서 다시 생성중으로 뜬다」)
  function sentDateOf(supplierName, contact) {
    const v = (purchaseRef.current || purchase)?.supplierSent?.[supplierKey(supplierName, contact ?? null)]?.sentAt;
    if (!v) return null;
    const d = v.toDate ? v.toDate() : new Date(v.seconds ? v.seconds * 1000 : v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const ymdOf = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  function poSigOf(supplierName, contact, kind = 'mail') {
    const cur = purchaseRef.current || purchase;
    const key = supplierKey(supplierName, contact);
    const mine = (formRef.current?.items || []).filter((ln) => {
      const m = ln.itemId ? itemMaster.find((x) => x.id === ln.itemId) : null;
      const sup = m?.defaultSupplierId ? suppliers.find((x) => x.id === m.defaultSupplierId) : null;
      const name = sup?.name || cur?.supplierName || '(구매처 미지정)';
      if (name !== supplierName) return false;
      return contact == null || resolveEmail(sup, m?.contactEmail) === contact;
    });
    return poFingerprint(mine, {
      supplierName,
      contact: `${contact ?? ''}|${kind}`,
      title: cur?.title,
      subtitle: cur?.subtitle,
      deliveryDue: cur?.deliveryDue,
      note: formRef.current?.supplierNotes?.[key] || formRef.current?.note || '',
      // 발주일자(보내는 날)가 찍히므로 날이 바뀌면 다시 만든다 — 어제 만든 PDF 가 오늘 나가지 않게 (2026-10-14)
      orderDay: sentDateOf(supplierName, contact) ? ymdOf(sentDateOf(supplierName, contact)) : getToday(),
    });
  }

  // 한 업체 발주서를 떠서 캐시에 넣는다. 이미 같은 내용이 있으면 그냥 돌려준다.
  //
  // ★ 반드시 한 줄로 선다 — 발송·미리 만들기·미리보기가 모두 같은 렌더 폼(printRef) 하나를
  //   쓴다. 둘이 겹치면 업체 필터를 서로 덮어써서 엉뚱한 발주서가 만들어진다.
  function ensurePoPdf(supplierName, contact, fileName, background = false, kind = 'mail') {
    // 빈 장으로 찍히면 한 번 더 — 양식이 늦게 그려진 경우가 대부분이다 (2026-10-20)
    const once = () => buildPoPdfOnce(supplierName, contact, fileName, background, kind);
    return once().catch((e) =>
      /빈 장/.test(e?.message || '') ? new Promise((r) => setTimeout(r, 800)).then(once) : Promise.reject(e),
    );
  }
  function buildPoPdfOnce(supplierName, contact, fileName, background, kind) {
    // 미리 만들기는 전용 양식을 쓰므로 발송 줄에 서지 않는다 — 서면 발송이 끝날 때까지 굶는다.
    if (background) return buildPoPdfNow(supplierName, contact, fileName, true, kind);
    const run = mailSendChainRef.current.then(() => buildPoPdfNow(supplierName, contact, fileName, false, kind));
    mailSendChainRef.current = run.catch(() => {}); // 한 장이 실패해도 줄은 계속 흐르게
    return run;
  }

  //   background=true 면 전용 양식(preFormRef)으로 뜬다 — 화면 폼을 건드리지 않으므로
  //   그 사이 사용자가 「PDF 출력」·「자료실 저장」을 눌러도 서로 방해하지 않는다.
  async function buildPoPdfNow(supplierName, contact, fileName, background = false, kind = 'mail') {
    const key = poCacheKey(supplierName, contact, kind);
    const sig = poSigOf(supplierName, contact, kind);
    const hit = poCacheRef.current.get(key);
    if (hit && hit.sig === sig) return hit;
    // 서버에 보관한 것 — 내용이 그대로면 내려받기만 한다(렌더 7~13초 → 1초 안) (2026-10-02 대표님)
    const fileKey = poFileKey(supplierKey(supplierName, contact), kind);
    const stored = await loadPoPdf(purchaseRef.current || purchase, fileKey, sig).catch(() => null);
    // 보관본이 빈 장(1KB 남짓)이면 쓰지 않고 새로 만든다 — 양식이 덜 그려진 채 찍힌 빈 PDF 가 보관돼
    // 내용이 같다는 이유로 계속 재사용됐다 (2026-10-20 대표님 「메일 발송에 발주서가 이상하게 뜸」)
    if (stored && stored.blob?.size >= MIN_PDF_BYTES) {
      if (hit?.url) URL.revokeObjectURL(hit.url);
      const made = { sig, blob: stored.blob, url: URL.createObjectURL(stored.blob), name: fileName };
      poCacheRef.current.set(key, made);
      return made;
    }
    await ensureAnonymousAuth();
    await flushAutoSave();
    let blob = null;
    if (background) {
      setPreTarget({ supplierName, contact: contact ?? null, kind });
      await new Promise((r) => setTimeout(r, 350)); // 전용 양식이 그려질 때까지
      try {
        const el = preFormRef.current;
        if (el) blob = await withTimeout(captureToPdfBlob(el, fileName), PDF_TIMEOUT_MS, '발주서 PDF 생성');
      } finally {
        setPreTarget(null);
      }
    } else {
      setPrintSiteNameMode(kind === 'inner' ? null : 'blank');
      setPrintAccountMode(kind === 'inner');
      setPrintSupplierFilter(supplierName);
      setPrintContactFilter(contact ?? null);
      await new Promise((r) => setTimeout(r, 250));
      try {
        const el = printRef.current;
        if (el) blob = await withTimeout(captureToPdfBlob(el, fileName), PDF_TIMEOUT_MS, '발주서 PDF 생성');
      } finally {
        setPrintSupplierFilter(null);
        setPrintContactFilter(null);
        setPrintSiteNameMode(null);
        setPrintAccountMode(false);
      }
    }
    if (!blob) throw new Error('PDF를 만들지 못했습니다 (배포 환경에서만 동작)');
    if (hit?.url) URL.revokeObjectURL(hit.url);
    const made = { sig, blob, url: URL.createObjectURL(blob), name: fileName };
    poCacheRef.current.set(key, made);
    // 보관은 뒤에서 — 실패해도 이번 발송·미리보기는 그대로 간다. 다음에 열 때 지문이 같으면 이걸 쓴다
    savePoPdf(id, fileKey, blob, sig, fileName)
      .then((meta) => {
        const next = { ...(purchaseRef.current?.poFiles || {}), [fileKey]: meta };
        purchaseRef.current = { ...(purchaseRef.current || {}), poFiles: next };
      })
      .catch((e) => console.warn('[발주서 PDF 보관 실패]', e?.message || e));
    return made;
  }

  // 모달에서 쓸 첨부본을 채운다 — 미리 만들어 둔 것이 있으면 그것을 그대로 쓴다
  async function buildMailPdf(supplierName, contact, fileName) {
    const hit = poCacheRef.current.get(poCacheKey(supplierName, contact, 'mail'));
    if (hit && hit.sig === poSigOf(supplierName, contact, 'mail')) {
      setMailPdf({ blob: hit.blob, url: hit.url, name: hit.name || fileName, error: '' });
      return;
    }
    // busy 여도 그냥 줄을 선다 — 여기서 되돌아가면 첨부본이 앞 업체 것으로 남는다
    setMailPdf({ blob: null, url: '', name: fileName, error: '' });
    setMailAttachBusy(true);
    try {
      const made = await ensurePoPdf(supplierName, contact, fileName);
      setMailPdf({ blob: made.blob, url: made.url, name: made.name, error: '' });
    } catch (err) {
      setMailPdf({ blob: null, url: '', name: fileName, error: err.message || String(err) });
    } finally {
      setMailAttachBusy(false);
    }
  }

  // 미리보기 모달의 "발송" → 모달 즉시 닫고 백그라운드로 PDF 생성·발송 (대기 없음)
  function confirmSendMail() {
    if (!mailPreview) return;
    const {
      supplierName,
      to,
      cc = '',
      subject,
      html,
      fileName,
      saveFileName,
      contact: contactFilter = null,
      bodyText = '',
      cardName = '',
    } = mailPreview;
    // 모달에서 고친 본문으로 다시 짠다. 앞뒤 틀(발신·수신·명함)은 공용 함수가 붙인다.
    const editedHtml = bodyText ? buildMailHtml({ to: supplierName, body: bodyText, cardName }) : html;
    // 미리보기로 확인한 바로 그 파일. 단 파일명이 이 업체 것과 다르면 쓰지 않는다
    // (앞 업체 첨부본이 남아 있을 때 그대로 나가는 것을 막는 마지막 빗장)
    const readyPdf = mailPdf.blob && mailPdf.name === fileName ? mailPdf.blob : null;
    const extraFiles = mailExtraFiles; // 발송 시점의 추가 첨부 캡처
    setMailPreview(null);
    setMailExtraFiles([]);
    // 발송 중 표시는 담당까지 넣은 키로 — 업체명만 쓰면 델타·COSEL 처럼 담당이 갈린
    // 업체에서 버튼이 잠기지 않아 같은 발주서를 두 번 보낼 수 있다.
    const sendingKey = supplierKey(supplierName, contactFilter);
    const setPct = (pct) => setMailSending((prev) => ({ ...prev, [sendingKey]: pct }));
    const clearPct = () =>
      setMailSending((prev) => {
        const next = { ...prev };
        delete next[sendingKey];
        return next;
      });
    // ★ 안전 가드 — 업체명이 비어 있으면 필터가 무력화되어 "전체 품목"이 첨부될 수 있으므로
    //   발송을 거부한다. (전체 리스트가 한 업체에 나가던 사고의 두 번째 경로 차단)
    if (!supplierName || !String(supplierName).trim()) {
      toast('업체 미지정으로 발송 중단', 'error');
      clearPct();
      return;
    }
    // 받는 사람·참조 모두 여럿일 수 있다 — 한 줄에 쉼표로 들어온다
    const toList = splitAddrs(to);
    const ccList = splitAddrs(cc);
    const isAddr = (x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
    const badTo = toList.find((x) => !isAddr(x));
    const badCc = ccList.find((x) => !isAddr(x));
    if (toList.length === 0 || badTo || badCc) {
      toast(
        badTo
          ? `받는 사람 주소가 올바르지 않습니다: ${badTo}`
          : badCc
            ? `참조 주소가 올바르지 않습니다: ${badCc}`
            : '받는 사람 메일 주소를 입력해 주세요.',
        'error',
      );
      clearPct();
      return;
    }
    setPct(5);
    // ★ 직렬화 — 이전 발송이 끝난 뒤에만 이 발송을 시작한다(단일 printRef 동시 접근 차단).
    //   사용자는 여러 업체를 빠르게 눌러도 되고, 내부에서 큐로 순서대로 처리된다.
    const runSend = async () => {
      try {
        await ensureAnonymousAuth();
        setPct(20);
        // 해당 업체 품목만 발주서 렌더 + 현장명 공백 처리 → PDF 캡처
        await flushAutoSave();
        setPrintSiteNameMode('blank');
        setPrintAccountMode(false); // 메일 첨부용: 계좌 미표시
        setPrintSupplierFilter(supplierName);
        setPrintContactFilter(contactFilter);
        setPrintStamp(fmtDateTime(new Date()));
        await new Promise((r) => setTimeout(r, 250));
        setPct(40);
        let attachments = [];
        let pdfBlob = null;
        try {
          const el = printRef.current;
          if (el) {
            // 메일에 붙일 것만 먼저 만든다 (계좌 없음).
            // 내부 보관본은 발송이 끝난 뒤에 만든다 — 서버 렌더가 한 번에 7~13초라
            // 두 장을 앞에서 다 만들면 보내는 사람이 20초 넘게 기다리게 된다.
            setPct(45);
            // 모달을 열 때 떠 둔 것이 있으면 그대로 쓴다 — 본 것과 다른 파일이 갈 일이 없고 빠르다
            pdfBlob =
              readyPdf || (await withTimeout(captureToPdfBlob(el, fileName), PDF_TIMEOUT_MS, '발주서 PDF 생성'));
            setPct(60);
            const base64 = await blobToBase64(pdfBlob);
            attachments = [{ filename: fileName, content: base64, encoding: 'base64' }];
          }
        } finally {
          setPrintSupplierFilter(null);
          setPrintContactFilter(null);
          setPrintSiteNameMode(null);
          setPrintAccountMode(false);
        }
        if (attachments.length === 0) {
          toast('발주서 PDF 생성 실패. 배포 환경에서만 동작합니다', 'error', 0);
          clearPct();
          return;
        }
        setPct(70);
        // 본문 명함 이미지를 cid 인라인 첨부로 변환 (메일 클라이언트 이미지 차단 방지)
        let sendHtml = editedHtml;
        const cardMatch = editedHtml.match(/src="(\/cards\/[^"]*)"/);
        if (cardMatch) {
          try {
            const res = await fetch(cardMatch[1]);
            if (res.ok) {
              const cardB64 = await blobToBase64(await res.blob());
              attachments.push({
                filename: 'businesscard.png',
                content: cardB64,
                encoding: 'base64',
                contentType: 'image/png',
                contentDisposition: 'inline',
                cid: 'bizcard',
              });
              sendHtml = editedHtml.replace(cardMatch[1], 'cid:bizcard');
            }
          } catch {
            /* 명함 로드 실패 시 경로 이미지 그대로 발송 */
          }
        }
        // 사용자가 추가한 첨부파일(도면·사양서 등)을 메일에 함께 첨부
        if (extraFiles.length > 0) {
          const totalExtra = extraFiles.reduce((s, f) => s + (f.size || 0), 0);
          if (totalExtra > MAIL_EXTRA_MAX_MB * 1024 * 1024) {
            toast(
              `추가 첨부 용량이 너무 큽니다(총 ${MAIL_EXTRA_MAX_MB}MB 이하). 일부를 빼고 다시 보내세요.`,
              'error',
              0,
            );
            clearPct();
            return;
          }
          setPct(80);
          for (const f of extraFiles) {
            const b64 = await blobToBase64(f);
            attachments.push({ filename: f.name, content: b64, encoding: 'base64' });
          }
        }
        setPct(88);
        // 명함은 첨부로 실어 보낸다 — 상대 경로 이미지는 받는 쪽 메일함에서 깨진다
        attachments.push(...(await cardAttachment(cardName)));
        // 보내기 직전 실제 전송 크기 확인 — base64 는 원본보다 1/3 커져서,
        // 원본 기준으로만 재면 다 만들어 놓고 서버에서 거부당한다.
        const totalB64 = attachments.reduce((acc, a) => acc + (a.content?.length || 0), 0);
        if (totalB64 > MAIL_TOTAL_B64_MAX_MB * 1024 * 1024) {
          toast(
            `첨부 용량이 커서 보낼 수 없습니다 (약 ${Math.round(totalB64 / 1024 / 1024)}MB). 추가 첨부를 줄여 다시 보내세요.`,
            'error',
          );
          clearPct();
          return;
        }
        await withTimeout(
          sendTrackedMail(
            { to, ...(ccList.length ? { cc: ccList.join(', ') } : {}), subject, html: sendHtml, attachments },
            { kind: 'purchase-order', purchaseId: id, vendor: supplierName, by: userProfile?.name || '' },
          ),
          MAIL_SEND_TIMEOUT_MS,
          '메일 발송',
        );
        setPct(100);
        toast(`"${supplierName}" 발주서 발송됨`, 'success', 0);
        // 발송 이력에도 남긴다. 지금까지는 발주서 안에만 「발송 완료」 표시가 있어
        // 「이 업체에 언제 뭘 보냈더라」를 메일 발송 화면에서 볼 수 없었다
        // (2026-09-01 대표님). 실패해도 메일은 이미 나갔으니 삼킨다.
        addMailLog({
          by: userProfile?.name || '',
          targetType: 'supplier',
          subject,
          total: 1,
          okCount: 1,
          failCount: 0,
          recipients: [{ name: supplierName, email: allRecipients(to, cc) }],
          fileNames: attachments.map((a) => a.filename).filter((n) => n && !n.endsWith('.png')),
          kind: 'purchase-order',
          purchaseId: id,
        }).catch((err) => console.error('발송 이력 기록 실패', err));
        const sentKey = supplierKey(supplierName, contactFilter);
        // purchase 는 이 발송이 시작될 때의 값이라 오래됐을 수 있다 — 최신 것으로 본다
        if (!purchaseRef.current?.supplierSent?.[sentKey]) markSent(supplierName, contactFilter);
        // 발송 성공 → 프로젝트 자료실 "발주이력 > YYYY-MM" 월 폴더에 발주서 PDF 자동 보관
        // 내부 저장본은 계좌 포함(saveBlob), 없으면 메일본(pdfBlob)
        // 보관본(계좌 포함·실제 현장명)은 여기서 다시 뜬다 — 사람은 이미 발송 완료를 봤다.
        let archiveBlob = pdfBlob;
        if (purchase.siteName && printRef.current) {
          try {
            setPrintSupplierFilter(supplierName);
            setPrintContactFilter(contactFilter);
            setPrintAccountMode(true);
            setPrintSiteNameMode(null);
            await new Promise((r) => setTimeout(r, 250));
            archiveBlob = await withTimeout(
              captureToPdfBlob(printRef.current, saveFileName),
              PDF_TIMEOUT_MS,
              '보관용 PDF 생성',
            );
          } catch (e) {
            console.warn('[자료실] 보관본 재캡처 실패 — 메일본으로 대체:', e);
          } finally {
            setPrintSupplierFilter(null);
            setPrintContactFilter(null);
            setPrintAccountMode(false);
            setPrintSiteNameMode(null);
          }
        }
        if (archiveBlob && purchase.siteName) {
          try {
            const result = await ensureProjectFolders(purchase.siteName, userProfile);
            const histId = result?.sub?.['발주이력'];
            if (histId) {
              // 발주일 기준 월 폴더(YYYY-MM) 자동 생성
              const od = purchase.orderedAt?.toDate
                ? purchase.orderedAt.toDate()
                : purchase.orderedAt
                  ? new Date(purchase.orderedAt)
                  : purchase.createdAt?.toDate
                    ? purchase.createdAt.toDate()
                    : new Date();
              const ym = `${od.getFullYear()}-${String(od.getMonth() + 1).padStart(2, '0')}`;
              const monthId = await ensureFolder(ym, userProfile, histId, { protected: true });
              const baseName = (saveFileName || fileName).replace(/\.pdf$/i, '');
              await uploadPdfToLibrary(archiveBlob, baseName, monthId, userProfile);
            }
          } catch (e) {
            console.warn('[자료실] 발주이력 자동 저장 실패:', e);
          }
        }
      } catch (err) {
        setPrintSupplierFilter(null);
        setPrintSiteNameMode(null);
        const msg = err.message || String(err);
        // 시간 초과는 「실패」가 아니다 — 서버가 이미 보냈을 수 있다.
        // 실패로 단정하면 다시 눌러 같은 발주서를 두 번 보내게 된다.
        if (/끝나지 않았습니다|시간이 초과|timeout/i.test(msg)) {
          toast(
            `"${supplierName}" 발송 결과를 확인하지 못했습니다. 보내진 편지함을 확인한 뒤 다시 보내세요.`,
            'error',
            0,
          );
        } else {
          toast('메일 발송 실패: ' + msg, 'error');
        }
      } finally {
        // 100% 잠깐 보여준 뒤 이 업체만 정리
        setTimeout(clearPct, 600);
      }
    };
    // 이전 발송 체인 뒤에 직렬 연결 (실패해도 다음 발송은 계속되도록 catch로 흡수)
    mailSendChainRef.current = mailSendChainRef.current.then(runSend, runSend);
  }

  async function handleUnmarkSupplierSent(supplierName, contact = null) {
    if (!(await confirm(`"${supplierName}" 업체의 발주 완료 표시를 취소하시겠습니까?`))) return;
    try {
      const sentKey = supplierKey(supplierName, contact);
      await unmarkSupplierSent(id, sentKey);
      setPurchase((prev) => {
        const next = { ...(prev.supplierSent || {}) };
        delete next[sentKey];
        return { ...prev, supplierSent: next };
      });
    } catch {
      toast('취소 실패. 다시 시도해 주세요', 'error');
    }
  }

  // 발주서와 품목 마스터를 다 받은 뒤에 그린다 — 업체 칸이 비었다 채워지던 것 (2026-10-20 대표님 「들어갈 때 반쯤 그려짐」)
  if (loading || !purchase || !has('master')) return <Skeleton.Rows count={6} />;

  const status = purchase.status || 'ordered';
  // 늦게 들어온 몫 — 품목 표 배지와 구매처 표 「11월분」 줄이 함께 본다
  const lateSplit = computeLateSplit(computeSupplierReceiveStatus());
  const derivedSupplier =
    purchase.supplierName ||
    (() => {
      const { supplierName } = deriveSupplier(form.items, itemMaster, suppliers);
      return supplierName;
    })();

  return (
    <div className="purchase-detail-page printable-page">
      <style>{`
        @media (max-width: 480px) {
          .purchase-recv-bulk-list li { flex-direction: column; gap: 4px; }
          .purchase-recv-bulk-qty { align-self: flex-start; }
          .inline-edit-table td input, .inline-edit-table td[data-label] { min-width: 60px; word-break: break-word; overflow-wrap: break-word; }
          .bom-flat-table { font-size: 12px; }
          .bom-flat-table th, .bom-flat-table td { padding: 6px 4px; }
          .bom-flat-table tbody tr { min-height: 36px !important; }
          .purchase-detail-top-actions { gap: 2px !important; }
          .purchase-detail-top-actions .btn { font-size: 12px; padding: 0 10px; }
        }
        @media (max-width: 390px) {
          .purchase-detail-top-actions { flex-wrap: nowrap !important; overflow-x: auto; }
          .purchase-detail-top-actions .btn { font-size: 12px !important; padding: 0 6px !important; white-space: nowrap; flex-shrink: 0; }
          .bom-flat-table tbody tr { min-height: 36px !important; }
          .u-right-numeric input { min-width: 60px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        }
        @media (max-width: 360px) {
          .bom-flat-table th { padding: 4px 2px !important; font-size: 12px; min-width: 35px; }
          .bom-flat-table td { padding: 4px 2px !important; }
          .bom-flat-table tbody tr { min-height: 34px !important; }
        }
        .page-actions.purchase-detail-top-actions .btn { height: var(--btn-h-sm, 36px); min-height: var(--btn-h-sm, 36px); }
        .bom-flat-table tbody tr { vertical-align: middle; min-height: 38px; }
        .bom-flat-table th { padding: 6px !important; }
        .bom-flat-table td { padding: 6px !important; }
        .purchase-detail-page { padding-bottom: 60px; }
        .purchase-line-item-wrap { min-width: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; }
        .purchase-line-item-wrap .purchase-line-item { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; width: 100%; }
      `}</style>
      <div className="page-header screen-only">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {/* (2026-09-05 뒤로가기 표준) */}
          <button type="button" className="btn btn-sm btn-outline" onClick={back}>
            <Icon name="chevronLeft" className="btn-ic" />
            구매
          </button>
          <div
            className="purchase-detail-header-left"
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, minWidth: 0 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', margin: 0 }}>
              <h2 style={{ margin: 0 }}>{purchase.title || '(제목 없음)'}</h2>
              <span className={`purchase-badge purchase-badge-${STATUS[status]?.cls || 'ordered'}`}>
                {STATUS[status]?.label || status}
              </span>
              {/* 담은 타입마다 「T5391 5세트」처럼 따로 보여 준다.
                옛 발주서는 세트 내역 없이 숫자만 있으므로 그때는 「6세트」로 그대로 둔다. */}
              {setLotsLabel(form.setLots)
                ? (form.setLots || [])
                    .filter((l) => l && String(l.name ?? '').trim() && Number(l.count) > 0)
                    .map((l) => (
                      <button
                        key={l.name}
                        type="button"
                        className="purchase-badge po-set-badge"
                        onClick={isReadOnly ? undefined : openSetLots}
                        disabled={isReadOnly}
                        title={isReadOnly ? '' : '눌러서 세트 내역 수정'}
                      >
                        {l.name} {Number(l.count)}세트
                      </button>
                    ))
                : Number(form.setCount) > 0 && (
                    <button
                      type="button"
                      className="purchase-badge po-set-badge"
                      onClick={isReadOnly ? undefined : openSetLots}
                      disabled={isReadOnly}
                      title={isReadOnly ? '' : '눌러서 타입별 세트 내역 적기'}
                    >
                      {form.setCount}세트
                    </button>
                  )}
            </div>
            {purchase.subtitle && (
              <div
                style={{
                  margin: 0,
                  fontSize: 16,
                  color: 'var(--text-secondary, #6b7280)',
                  fontWeight: 600,
                  letterSpacing: '-0.02em',
                }}
              >
                {purchase.subtitle}
              </div>
            )}
          </div>
        </div>
        <div
          className="page-actions purchase-detail-top-actions"
          style={{ flexWrap: 'wrap', gap: 4, alignItems: 'center' }}
        >
          {!isReadOnly && (
            <>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={openItemPicker}
                disabled={cellsLocked}
                title={cellsLocked ? '결제완료·종결 발주서는 품목을 바꿀 수 없습니다' : ''}
              >
                <Icon name="plus" className="btn-ic" />
                품목 불러오기
              </button>
              {/* BOM 이 안 걸렸을 때는 아래 노란 띠에 「BOM 에 걸기」가 뜬다 — 같은 일을 하는 단추가
                둘이면 헷갈린다 (2026-09-21 대표님 「BOM 버튼 두개고」). 걸고 나면 이 단추만 남는다 */}
              {!((form.items || []).length > 0 && !form.bomProjectId) && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => openBomModal()}
                  disabled={cellsLocked}
                  title={
                    cellsLocked
                      ? '결제완료·종결 발주서는 품목을 바꿀 수 없습니다'
                      : '이 발주서를 BOM 에 걸고, 원하면 그 품목까지 불러옵니다'
                  }
                >
                  BOM
                </button>
              )}
            </>
          )}
          {!isReadOnly && saveState === 'error' && (
            <span className="purchase-save-indicator error" aria-live="polite">
              <Icon name="alert" className="btn-ic" /> 저장 실패
            </span>
          )}
          {(status === 'ordered' || status === 'partial') &&
            (() => {
              const remainingCount = (purchase.items || []).filter((it) => {
                const r = Number(it.receivedQty) || 0;
                const q = Number(it.qty) || 0;
                return q > 0 && r < q;
              }).length;
              const hasAnyReceived = (purchase.items || []).some((it) => Number(it.receivedQty) > 0);
              return (
                <>
                  {remainingCount > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      onClick={() => openBulk('remaining')}
                      title="잔여 라인 일괄 입고"
                    >
                      일괄 입고
                    </button>
                  )}
                  {status === 'partial' && hasAnyReceived && (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      onClick={() => openBulk('close-as-is')}
                      title="현재 입고된 수량으로 발주 수량을 정정하고 종결"
                    >
                      잔여 무시하고 입고 마감
                    </button>
                  )}
                </>
              );
            })()}
          {status === 'draft' && (
            <button type="button" className="btn btn-sm btn-primary" onClick={handleConfirmPurchase}>
              발주 확정
            </button>
          )}
          {status === 'received' && (
            <button type="button" className="btn btn-sm btn-outline" onClick={handleSettle}>
              정산 처리
            </button>
          )}
          {status === 'settled' && (
            <button type="button" className="btn btn-sm btn-outline" onClick={handleCancelSettle}>
              정산 취소
            </button>
          )}
          {status === 'settled' && (
            <button type="button" className="btn btn-sm btn-outline" onClick={handleClosePurchase}>
              종결
            </button>
          )}
          {status === 'closed' && (
            <button type="button" className="btn btn-sm btn-outline" onClick={handleReopenPurchase}>
              종결 해제
            </button>
          )}
          {/* 출력은 다른 화면과 같이 머리 줄에 — 우하단 FAB(자료실 저장·PDF 출력) 제거 (2026-09-05 대표님) */}
          <button type="button" className="btn btn-sm btn-outline" onClick={handlePdfOutput} title="발주서 인쇄">
            <Icon name="doc" className="btn-ic" />
            출력
          </button>
          <button type="button" className="btn btn-sm btn-danger" onClick={handleTrashPurchase}>
            <Icon name="trash" className="btn-ic" />
            삭제
          </button>
        </div>
      </div>

      {/* 인쇄 전용 IOPN_v4 발주서 양식 — 공용 컴포넌트로 분리(저장본 일괄 재생성과 동일 양식 공유) */}
      <PurchaseOrderPrintForm
        ref={printRef}
        purchase={purchase}
        form={form}
        suppliers={suppliers}
        sites={sites}
        itemMaster={itemMaster}
        printSupplierFilter={printSupplierFilter}
        printContactFilter={printContactFilter}
        orderDate={printSupplierFilter ? sentDateOf(printSupplierFilter, printContactFilter) || new Date() : null}
        printAccountMode={printAccountMode}
        printSiteNameMode={printSiteNameMode}
        printStamp={printStamp}
        hideAmount={printHideAmount}
        showBox={printShowBox}
      />

      {/* 미리 만들기 전용 양식 — 화면 밖에 잠깐 띄웠다 내린다.
          화면 폼(printRef)을 뒤에서 바꿔 쓰면, 그 사이 사용자가 「PDF 출력」을 눌렀을 때
          엉뚱한 업체 상태로 찍힌다. 그래서 아예 따로 둔다. */}
      {preTarget && (
        <div className="no-print" style={{ position: 'fixed', left: -99999, top: 0, width: '210mm' }} aria-hidden>
          <PurchaseOrderPrintForm
            ref={preFormRef}
            purchase={purchase}
            form={form}
            suppliers={suppliers}
            sites={sites}
            itemMaster={itemMaster}
            printSupplierFilter={preTarget.supplierName}
            printContactFilter={preTarget.contact ?? null}
            orderDate={sentDateOf(preTarget.supplierName, preTarget.contact) || new Date()}
            printAccountMode={preTarget.kind === 'inner'}
            printSiteNameMode={preTarget.kind === 'inner' ? null : 'blank'}
            printStamp=""
            hideAmount={false}
            showBox={false}
          />
        </div>
      )}

      {/* BOM 이 안 걸린 발주서 — 입고해도 그 BOM 의 「들어온 양」으로 안 잡힌다. 조용히 빠지느니
          여기서 한 번에 걸 수 있게 한다 (2026-09-12 대표님 「2번 진행하고」).
          「M 8월 1차」가 세트 7 이 적혀 있는데도 연결이 비어 통째로 빠져 있었다. */}
      {!isReadOnly && (form.items || []).length > 0 && !form.bomProjectId && (
        <div className="purchase-nobom no-print">
          <Icon name="alert" className="btn-ic" />
          <span>
            이 발주서는 <b>BOM에 연결되지 않음</b>. 입고해도 도급 재고에 잡히지 않습니다.
          </span>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => openBomModal({ alsoImport: false })}>
            BOM 에 걸기
          </button>
        </div>
      )}

      <div className="purchase-meta-bar screen-only">
        <div className="purchase-meta-items">
          <span title={purchase.siteName || ''}>
            <em>프로젝트</em>
            {purchase.siteName || '-'}
          </span>
          <span title={purchase.requesterName || ''}>
            <em>등록자</em>
            {purchase.requesterName || '-'}
          </span>
          {/* 발행번호의 날짜 — 만든 날로 고정 (2026-10-02). 업체에 나가는 발주서의 발주일자는 보내는 날이라
            이 칸은 「작성일」이다 (2026-10-14). 업체별 보낸 날은 구매처 줄의 「발주완료 · 날짜」 */}
          <span title={fmtDate(purchase.createdAt || purchase.orderedAt)}>
            <em>작성일</em>
            {fmtDate(purchase.createdAt || purchase.orderedAt)}
          </span>
          <span title={derivedSupplier || ''}>
            <em>구매처</em>
            {derivedSupplier || <span className="text-muted">자동 (품목 미선택)</span>}
          </span>
          {purchase.receivedBy && (
            <span title={`${purchase.receivedBy} · ${fmtDate(purchase.receivedAt)}`}>
              <em>입고</em>
              {purchase.receivedBy} · {fmtDate(purchase.receivedAt)}
            </span>
          )}
          {purchase.settledBy && (
            <span title={`${purchase.settledBy} · ${fmtDate(purchase.settledAt)}`}>
              <em>정산</em>
              {purchase.settledBy} · {fmtDate(purchase.settledAt)}
            </span>
          )}
        </div>
      </div>

      <div className="form-group screen-only">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <label style={{ margin: 0 }}>품목</label>
          <div className="row-actions">
            <button type="button" className="btn btn-sm btn-outline" onClick={() => setLineTrashOpen(true)}>
              <Icon name="trash" className="btn-ic" />
              휴지통{form.deletedItems?.length ? ` (${form.deletedItems.length})` : ''}
            </button>
            {!isReadOnly && form.items.some((ln) => (ln.name || '').trim()) && (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={clearAllLines}
                disabled={cellsLocked}
                title={cellsLocked ? '결제완료·종결 발주서는 품목을 바꿀 수 없습니다' : ''}
              >
                <Icon name="trash" className="btn-ic" />
                전체 삭제
              </button>
            )}
          </div>
        </div>
        <p className="field-hint">
          품목은 우측 상단 「품목 불러오기」로 추가. 입력 즉시 자동 저장. 구매처는 첫 품목의 기본 구매처.
        </p>
        {form.items.length > 0 && (
          <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="text"
              className="purchase-filter-search"
              style={{ flex: '1 1 220px', maxWidth: 340, marginBottom: 0 }}
              placeholder="품목 검색 (코드 · 품명 · 메이커 · 규격 · 분류 · 구매처)"
              value={itemSearch}
              onChange={(e) => setItemSearch(e.target.value)}
            />
            {itemSupplierOptions.length > 2 && (
              <div style={{ flex: '0 0 auto', minWidth: 150, maxWidth: 220 }}>
                <Select
                  value={itemSupplierFilter}
                  onChange={setItemSupplierFilter}
                  options={itemSupplierOptions}
                  ariaLabel="업체별 필터"
                />
              </div>
            )}
            <ViewSwitch
              options={[
                { value: 'all', label: `전체 ${viewCounts.all}` },
                { value: 'short', label: `부족 ${viewCounts.short}` },
                { value: 'done', label: `완료 ${viewCounts.done}` },
              ]}
              value={itemView}
              onChange={setItemView}
              ariaLabel="품목 보기"
            />
          </div>
        )}
        {editMode && pickLines.size > 0 && (
          <div className="sel-bar">
            <span className="sel-count">
              <strong>{pickLines.size}</strong>줄 골랐습니다
            </span>
            <button type="button" className="btn btn-sm btn-danger" onClick={deletePickedLines}>
              <Icon name="trash" className="btn-ic" />
              선택 삭제
            </button>
            <button type="button" className="btn btn-sm btn-outline" onClick={() => setPickLines(new Set())}>
              선택 해제
            </button>
          </div>
        )}
        <div className={`item-group is-expanded bom-flat-group${editMode ? '' : ' editmode-off'}`}>
          <div className="item-group-detail">
            <DndContext sensors={itemDndSensors} collisionDetection={closestCenter} onDragEnd={handleItemDragEnd}>
              <SortableContext items={form.items.map((_, i) => String(i))} strategy={verticalListSortingStrategy}>
                <div className="table-scroll-x">
                  <table
                    className="table inline-edit-table cards-sm bom-flat-table po-item-table"
                    onMouseDown={handleColumnDragCopy}
                  >
                    {/* 칸 폭 배분(%) — domain/tableWidths 에 모아 두고 합을 테스트로 붙든다.
                        도번 열을 늘리며 여기를 안 늘려, 규격이 받을 몫을 메이커가 가져가고
                        규격이 눌려 있었다 (2026-09-02). */}
                    <colgroup>
                      {(showDrawBox ? PO_COLS : PO_COLS_NO_DRAWBOX).map((pct, i) => (
                        // No 칸(i=0)은 「순서·삭제」를 켜면 체크박스+손잡이+번호가 함께 들어가 2%로는 좁다 — 그때만 넓힌다
                        <col key={i} style={{ width: i === 0 && editMode ? '76px' : `${pct}%` }} />
                      ))}
                    </colgroup>
                    <thead>
                      <tr>
                        <th scope="col" className="bom-no-col" style={editMode ? { width: 76 } : undefined}>
                          {/* 보이는 줄 모두 고르기 — BOM 상세와 같은 자리 (2026-10-20 No 열 표준) */}
                          <span className="bom-no-wrap">
                            {editMode && !isReadOnly && (
                              <input
                                type="checkbox"
                                className="sel-check"
                                checked={(() => {
                                  const vis = form.items
                                    .map((ln, i) => (lineMatchesSearch(ln) ? i : -1))
                                    .filter((i) => i >= 0);
                                  return vis.length > 0 && vis.every((i) => pickLines.has(i));
                                })()}
                                onChange={(e) =>
                                  setPickLines(
                                    e.target.checked
                                      ? new Set(
                                          form.items
                                            .map((ln, i) => (lineMatchesSearch(ln) ? i : -1))
                                            .filter((i) => i >= 0),
                                        )
                                      : new Set(),
                                  )
                                }
                                aria-label="보이는 품목 줄 모두 고르기"
                              />
                            )}
                            No
                          </span>
                        </th>
                        {showDrawBox && <th scope="col">도번</th>}
                        {showDrawBox && <th scope="col">BOX</th>}
                        <th scope="col">품명</th>
                        <th scope="col">메이커</th>
                        <th scope="col">규격</th>
                        <th scope="col">분류</th>
                        <th scope="col">수량</th>
                        <th scope="col" className="no-print">
                          재고
                        </th>
                        <th scope="col">단가</th>
                        <th scope="col">합계</th>
                        <th scope="col">기본 구매처</th>
                        <th scope="col">비고</th>
                        <th scope="col" className="no-print">
                          입고
                        </th>
                        <th scope="col" className="bom-action-col no-print" aria-hidden="true"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {form.items.length === 0 && (
                        <tr>
                          <td colSpan={16} className="text-muted text-sm" style={{ textAlign: 'center', padding: 16 }}>
                            품목 없음
                          </td>
                        </tr>
                      )}
                      {form.items.length > 0 &&
                        (itemSearch.trim() || itemSupplierFilter !== 'all' || itemView !== 'all') &&
                        !form.items.some(lineMatchesSearch) && (
                          <tr>
                            <td
                              colSpan={15}
                              className="text-muted text-sm"
                              style={{ textAlign: 'center', padding: 16 }}
                            >
                              {itemView === 'short' && !itemSearch.trim() && itemSupplierFilter === 'all'
                                ? '부족한 품목 없음'
                                : itemView === 'done' && !itemSearch.trim() && itemSupplierFilter === 'all'
                                  ? '입고 끝난 품목 없음'
                                  : itemSupplierFilter !== 'all' && !itemSearch.trim()
                                    ? `"${itemSupplierFilter}" 업체 품목 없음`
                                    : `"${itemSearch}" 검색 결과 없음`}
                            </td>
                          </tr>
                        )}
                      {form.items.map((ln, idx) => {
                        if (!lineMatchesSearch(ln)) return null;
                        const master = ln.itemId ? itemMaster.find((m) => m.id === ln.itemId) : null;
                        // 재고 칸은 「재고」 탭에 올린 품목에만 (2026-08-11 대표님).
                        // 재고를 세지 않는 품목까지 버튼이 뜨면 어느 줄이 관리 대상인지 알 수 없다.
                        // 이미 가져다 쓴 줄은 재고 항목을 나중에 지웠더라도 되돌릴 수 있게 남긴다.
                        const showStock =
                          tongTracked(ln.itemId) || Number(ln.stockUsed) > 0 || Number(ln.stockShort) > 0;
                        const have = haveOf(ln.itemId); // 지금 통에 남은 것 — 음수는 없다
                        // 재고 기능을 넣기 전에 담은 줄엔 stockNeed 가 없다 — 그 줄은 발주 수량을 필요 수량으로 본다
                        const stockNeed = Number(ln.stockNeed) || Number(ln.qty) || 0;
                        const amount = (Number(ln.qty) || 0) * (Number(ln.unitPrice) || 0);
                        const lineSupplierName = master?.defaultSupplierId
                          ? suppliers.find((s) => s.id === master.defaultSupplierId)?.name || ''
                          : '';
                        // 입고 상태는 라인 자체 데이터로 — 삭제·인덱스 변동에 영향받지 않음 (입고 클릭 시 자동저장 flush)
                        const savedQty = Number(ln.qty) || 0;
                        const receivedQty = Number(ln.receivedQty) || 0;
                        const isLineSaved = (ln.name || '').trim().length > 0;
                        return (
                          <SortableItemRow
                            key={idx}
                            id={String(idx)}
                            canDrag={canDragItems}
                            editMode={editMode && !isReadOnly}
                            checked={pickLines.has(idx)}
                            onCheck={() => togglePickLine(idx)}
                            no={idx + 1}
                          >
                            {showDrawBox && (
                              <>
                                {/* 도번 — 품목에 적힌 것을 보여 준다. 발주서는 이미 나간 문서라
                                여기서는 고치지 않는다. 고치는 곳은 품목과 BOM 이다. */}
                                <td data-label="도번" title={master?.drawingNo || ln.drawingNo || ''}>
                                  <input
                                    type="text"
                                    className="bom-readonly-input"
                                    value={master?.drawingNo || ln.drawingNo || ''}
                                    title={
                                      master?.drawingNo || ln.drawingNo
                                        ? `${master?.drawingNo || ln.drawingNo} · 품목·BOM에서 수정`
                                        : '품목이나 BOM에서 도번 입력'
                                    }
                                    placeholder="-"
                                    aria-label="도번"
                                    readOnly
                                    tabIndex={-1}
                                  />
                                </td>
                                <td data-label="BOX" title={ln.box || ''}>
                                  <input
                                    type="text"
                                    className="bom-readonly-input"
                                    value={ln.box || ''}
                                    title={ln.box || ''}
                                    placeholder="-"
                                    readOnly
                                    tabIndex={-1}
                                  />
                                </td>
                              </>
                            )}
                            <td
                              data-label="품명"
                              title={ln.itemId && master ? master.name : ln.name || ''}
                              style={{ minWidth: 90, maxWidth: 200 }}
                            >
                              <div className="purchase-line-item-wrap">
                                <input
                                  className="purchase-line-item bom-readonly-input"
                                  type="text"
                                  placeholder="품목 선택"
                                  value={ln.itemId && master ? master.name : ln.name}
                                  title={ln.itemId && master ? master.name : ln.name || ''}
                                  readOnly
                                  tabIndex={-1}
                                  autoComplete="off"
                                />
                              </div>
                            </td>
                            <td data-label="메이커" title={master?.maker || ''}>
                              <input
                                type="text"
                                className="bom-readonly-input"
                                value={master?.maker || ''}
                                title={master?.maker || ''}
                                readOnly
                                tabIndex={-1}
                              />
                            </td>
                            <td data-label="규격" title={master?.spec || ln.spec || ''}>
                              <input
                                type="text"
                                className="bom-readonly-input"
                                value={master?.spec || ln.spec || ''}
                                title={master?.spec || ln.spec || ''}
                                readOnly
                                tabIndex={-1}
                              />
                            </td>
                            <td data-label="분류" title={master?.category || ''}>
                              {categoryChoices(master?.category).length > 0 ? (
                                // 쉼표로 나뉜 분류 — 줄마다 하나를 고른다(케이블 색상 등). 고른 값은 발주서 규격 뒤에 찍힌다
                                <Select
                                  value={ln.pick || ''}
                                  onChange={(v) => updateLine(idx, { pick: v })}
                                  options={categoryChoices(master.category).map((c) => ({ value: c, label: c }))}
                                  placeholder="선택"
                                  ariaLabel={`${master?.name || ln.name || '품목'} 분류 선택`}
                                  disabled={cellsLocked}
                                  className={ln.pick ? '' : 'is-unpicked'}
                                  native
                                />
                              ) : (
                                <input
                                  type="text"
                                  className="bom-readonly-input"
                                  value={master?.category || ''}
                                  readOnly
                                  tabIndex={-1}
                                />
                              )}
                            </td>
                            <td data-label="수량" className="qty-cell">
                              {/* 재고를 쓰는 줄은 두 줄로 — 위에 줄 그은 «원래 필요했던 수량»,
                                바로 아래에 «실제로 사는 수량». 전에는 줄만 그어 두고 사는 수량은
                                옆 「재고」 칸에서 어림잡아야 했다
                                (2026-09-22 대표님 「수량 취소선 아래에 실제 발주수량도 표시」) */}
                              {Number(ln.stockUsed) > 0 ? (
                                <button
                                  type="button"
                                  className="qty-stack"
                                  disabled={isReadOnly || cellsLocked}
                                  onClick={cellsLocked ? undefined : () => openQtyModal(idx)}
                                  title={`원래 ${Number(ln.stockNeed || ln.qty).toLocaleString()}개 필요 · 재고 ${Number(
                                    ln.stockUsed,
                                  ).toLocaleString()}개를 써서 ${Number(ln.qty).toLocaleString()}개만 발주합니다`}
                                >
                                  <span className="qty-stack-was">
                                    {Number(ln.stockNeed || ln.qty).toLocaleString()}
                                  </span>
                                  <span className="qty-stack-now">{Number(ln.qty).toLocaleString()}</span>
                                </button>
                              ) : (
                                <input
                                  className={`num-input bom-readonly-input${isReadOnly ? '' : ' purchase-qty-clickable'}`}
                                  type="text"
                                  value={Number(ln.qty) ? Number(ln.qty).toLocaleString() : ''}
                                  readOnly
                                  tabIndex={-1}
                                  onClick={cellsLocked ? undefined : () => openQtyModal(idx)}
                                  title={
                                    cellsLocked
                                      ? isReadOnly
                                        ? ''
                                        : '고칠 권한이 없습니다'
                                      : '클릭해 발주 수량 변경 (보유자재 있으면 감량)'
                                  }
                                />
                              )}
                            </td>
                            {/* 재고 칸 — 통에 몇 개 있고 그중 몇 개를 쓰는지. 전에는 「쓴 수량/필요 수량」이라
                              통에 물건이 있는지 없는지가 안 읽혔고, 값이 없는 줄은 「NaN」이 찍혔다
                              (2026-09-22 대표님 「재고가 있는건지 없는건지 티가 안나고 표시방식이 이상한데」) */}
                            <td data-label="재고" className="no-print">
                              {!showStock ? null : Number(ln.stockShort) > 0 ? (
                                <button
                                  type="button"
                                  className="stock-used-badge is-short is-filled"
                                  disabled={!canUseStock || cellsLocked}
                                  onClick={!canUseStock || cellsLocked ? undefined : () => undoShortage(idx)}
                                  title={`모자란 ${ln.stockShort}개를 발주 수량에 더해 둔 상태 — 눌러서 도로 빼기`}
                                >
                                  +{Number(ln.stockShort).toLocaleString()}
                                </button>
                              ) : (Number(ln.stockUsed) || 0) > 0 ? (
                                <button
                                  type="button"
                                  className="stock-used-badge is-using"
                                  disabled={!canUseStock || cellsLocked}
                                  onClick={!canUseStock || cellsLocked ? undefined : () => toggleStockLine(idx)}
                                  title={
                                    cellsLocked
                                      ? '결제완료·종결 발주서는 품목을 바꿀 수 없습니다'
                                      : !canUseStock
                                        ? `통에서 ${ln.stockUsed}개를 쓰기로 잡고 발주한 수량입니다 (발주 뒤에는 잠김)`
                                        : `통에서 ${ln.stockUsed}개를 쓰기로 잡아 둠(예약) — 눌러서 ${stockNeed.toLocaleString()}개 전부 발주로 되돌리기`
                                  }
                                >
                                  {Number(ln.stockUsed).toLocaleString()} 사용
                                </button>
                              ) : have > 0 ? (
                                <button
                                  type="button"
                                  className="stock-used-badge is-have"
                                  disabled={!canUseStock || cellsLocked}
                                  onClick={!canUseStock || cellsLocked ? undefined : () => toggleStockLine(idx)}
                                  title={
                                    cellsLocked
                                      ? '결제완료·종결 발주서는 품목을 바꿀 수 없습니다'
                                      : !canUseStock
                                        ? `통에 ${have}개 있습니다 (발주 뒤에는 쓸 수 없습니다)`
                                        : `통에 ${(have + reservedOf(ln.itemId)).toLocaleString()}개${reservedOf(ln.itemId) > 0 ? ` 중 다른 발주서 예약 ${reservedOf(ln.itemId)}개를 뺀 ${have.toLocaleString()}개` : ''}를 쓸 수 있습니다 — 눌러서 그만큼 잡고 나머지만 발주 (통은 호기체크에서 채울 때 빠집니다)`
                                  }
                                >
                                  사용가능 {have.toLocaleString()}
                                </button>
                              ) : (
                                <span
                                  className="stock-used-badge is-empty"
                                  title={
                                    reservedOf(ln.itemId) > 0
                                      ? `통에 ${reservedOf(ln.itemId)}개 있지만 다른 발주서가 모두 예약해 두었습니다`
                                      : '이 품목은 통에 남은 것이 없습니다'
                                  }
                                >
                                  사용가능 0
                                </span>
                              )}
                              {/* 실재고(통 그대로) — 사용가능은 다른 발주서 예약을 뺀 값이라 둘을 따로 보인다 */}
                              {showStock && tongTracked(ln.itemId) && (
                                <small className="stock-real" title="실제 보유 수량. 호기체크에서 채울 때만 줄어듭니다">
                                  실재고 {(Number(tongQty[bin(ln.itemId)]?.qty) || 0).toLocaleString()}
                                </small>
                              )}
                            </td>
                            <td data-label="단가">
                              {/* 수량 칸과 같은 방식 — 눌러서 창으로 고친다. 발주 뒤 그 줄만 값이 오른 경우
                                (2026-11-12 대표님). 고친 줄은 아래에 처음 단가를 작게 남긴다 */}
                              <input
                                className={`num-input bom-readonly-input${isReadOnly ? '' : ' purchase-qty-clickable'}`}
                                type="text"
                                value={Number(ln.unitPrice) ? Number(ln.unitPrice).toLocaleString() : ''}
                                readOnly
                                tabIndex={-1}
                                onClick={cellsLocked ? undefined : () => openPriceModal(idx)}
                                title={
                                  cellsLocked
                                    ? isReadOnly
                                      ? ''
                                      : '고칠 권한이 없습니다'
                                    : '클릭해 이 줄의 단가 변경 (품목 기본 단가는 그대로)'
                                }
                              />
                              {priceShift(ln) && (
                                <small
                                  className={`price-was no-print ${priceShift(ln).up ? 'is-up' : 'is-down'}`}
                                  title={priceLogText(ln)}
                                >
                                  {priceShift(ln).up ? '▲' : '▼'} 처음 {priceShift(ln).was.toLocaleString()}
                                </small>
                              )}
                            </td>
                            <td data-label="합계" title={amount ? amount.toLocaleString() : ''}>
                              <input
                                type="text"
                                className="bom-readonly-input bom-amount-input"
                                value={amount ? amount.toLocaleString() : ''}
                                readOnly
                                tabIndex={-1}
                              />
                            </td>
                            <td data-label="기본 구매처" title={lineSupplierName}>
                              <input
                                type="text"
                                className="bom-readonly-input"
                                value={lineSupplierName}
                                readOnly
                                tabIndex={-1}
                              />
                            </td>
                            <td data-label="비고" title={ln.note || ''} style={{ minWidth: 90 }}>
                              <input
                                type="text"
                                className="bom-readonly-input"
                                value={ln.note || ''}
                                title={ln.note || ''}
                                placeholder="-"
                                readOnly
                                tabIndex={-1}
                              />
                            </td>
                            <td data-label="입고" className="no-print">
                              <div
                                className="purchase-line-recv"
                                style={{ minHeight: 36, display: 'flex', alignItems: 'center' }}
                              >
                                {!isLineSaved ? (
                                  <span
                                    className="purchase-line-recv-hint"
                                    style={{ display: 'inline-flex', alignItems: 'center', height: 32 }}
                                  >
                                    저장 후 입고
                                  </span>
                                ) : receivedQty > 0 ? (
                                  // 입고 상태는 앱 공통 칩 하나로 — 마우스를 올리면 ✕ 로 취소 (2026-09-05 대표님)
                                  <>
                                    <ReceiptChip
                                      got={receivedQty}
                                      need={savedQty}
                                      title={`입고 ${fmtDate(ln.receivedAt)}${ln.receivedBy ? ` · ${ln.receivedBy}` : ''}`}
                                      onCancel={isReadOnly ? null : () => clearLineReceive(idx)}
                                    />
                                    {/* 날짜만 짧게 — 담당자·전체 날짜는 칩 툴팁으로 (2026-09-05 대표님) */}
                                    <span className="recv-meta">{fmtDateShort(ln.receivedAt)}</span>
                                    {/* 정해 둔 마감 달보다 늦게 들어온 줄 — 그 달 마감·결제로 따로 (2026-11-23 대표님) */}
                                    {lateSplit.lineMonth.has(ln) && (
                                      <span
                                        className="purchase-badge purchase-badge-partial po-late-badge"
                                        title="마감 달보다 늦게 입고. 이 달 마감·결제로 따로"
                                      >
                                        {monthLabel(lateSplit.lineMonth.get(ln))}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline purchase-recv-btn"
                                    onClick={() => openReceive(idx)}
                                    disabled={isReadOnly || savedQty <= 0}
                                    title={savedQty <= 0 ? '수량을 먼저 입력하세요' : ''}
                                  >
                                    입고
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="bom-action-col no-print">
                              <div className="row-actions">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline"
                                  onClick={() => openItemPickerReplace(idx)}
                                  aria-label="품목 변경"
                                  disabled={cellsLocked}
                                  title="품목 변경"
                                >
                                  <Icon name="edit" className="btn-ic" />
                                  변경
                                </button>
                                {/* 행별 삭제는 뺐다 — 「잠금」 풀고 체크 → 선택 삭제 (2026-09-04 대표님 「잠금」 통일) */}
                              </div>
                            </td>
                          </SortableItemRow>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </SortableContext>
            </DndContext>
          </div>
        </div>
      </div>

      <div className="purchase-total-row screen-only">
        <span>합계</span>
        <div className="purchase-total-vals">
          <span className="purchase-total-supply">
            <span className="purchase-total-label">공급가액</span>
            <strong>{formTotal.toLocaleString()}원</strong>
          </span>
          <span className="purchase-total-vat">
            <span className="purchase-total-label">부가세 포함</span>
            <strong>{Math.round(formTotal * 1.1).toLocaleString()}원</strong>
          </span>
        </div>
      </div>

      {/* 업체별 발주 현황 — 메일 발송·발주 완료 추적 (품목 아래) */}
      {(() => {
        const supList = computeSupplierList();
        if (supList.length === 0) return null;
        const recvStatus = computeSupplierReceiveStatus(); // 업체별 입고 자동 집계
        const liveList = supList.filter((s) => s.orderCount > 0); // 실제로 보낼 것이 있는 업체
        const sentCount = liveList.filter(
          (s) => purchase.supplierSent?.[supplierKey(s.name, s.contact ?? null)],
        ).length;
        return (
          <div className="form-group screen-only">
            <label>
              업체별 발주 현황
              <span className="text-muted" style={{ fontWeight: 400, marginLeft: 8, fontSize: 13 }}>
                {liveList.length}개 업체 · {sentCount}개 발주완료
              </span>
            </label>
            <p className="field-hint">메일 발송 시 해당 업체 품목만 담은 발주서가 첨부되고 발주완료로 표시됩니다.</p>
            {!isReadOnly && (
              <div className="form-group" style={{ marginBottom: 12 }}>
                <label>발주서 메일 본문 (공통 문구 — 수정 가능)</label>
                <textarea
                  aria-label="발주서 메일 본문 (공통 문구 — 수정 가능)"
                  value={form.mailBody}
                  // 비어 있으면 누르는 순간 공통 문구를 실제 글로 채운다 — 흐린 안내 글(placeholder)만 보여
                  // 고칠 수 없었다 (2026-11-02 대표님 「수정이 안됨」). 손대지 않으면 저장 때 다시 비운다
                  onFocus={() => {
                    if (!form.mailBody)
                      setForm((f) => ({ ...f, mailBody: renderPoMailBody(mailTpl, purchase.contactName) }));
                  }}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, mailBody: e.target.value }));
                    scheduleAutoSave();
                  }}
                  rows={6}
                  placeholder={renderPoMailBody(mailTpl, purchase.contactName)}
                  style={{ fontSize: 14, lineHeight: 1.6 }}
                />
                <p className="field-hint">
                  메일 발송 시 발신·수신·담당자 명함과 함께 이 문구가 본문으로 들어갑니다. 발주 건마다 수정·저장할 수
                  있고, 비우면 발주현황 「메일 공통 문구」에 등록한 글이 들어갑니다.
                </p>
              </div>
            )}
            {!isReadOnly && (
              <div
                style={{
                  display: 'flex',
                  gap: 8,
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  marginBottom: 'var(--space-3)',
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' }}>납품 공장</span>
                {factories.length > 0 && (
                  <Select
                    value={form.factoryKey}
                    onChange={(v) => {
                      const factory = factories.find((f) => f.name === v);
                      setForm((prev) => ({
                        ...prev,
                        factoryKey: v,
                        deliveryPlace: factory?.address || prev.deliveryPlace,
                      }));
                      scheduleAutoSave();
                    }}
                    placeholder="선택"
                    options={factories.map((f) => ({ value: f.name, label: f.name }))}
                    ariaLabel="납품 공장 선택"
                    style={{ width: 120, flexShrink: 0 }}
                  />
                )}
                <input
                  type="text"
                  placeholder="납품 장소 주소 (발주서에 표시)"
                  value={form.deliveryPlace}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, deliveryPlace: e.target.value }));
                    scheduleAutoSave();
                  }}
                  style={{ flex: 1, minWidth: 180 }}
                />
              </div>
            )}
            <MailSyncWarning />
            <div className="table-scroll-x">
              <table className="table inline-edit-table cards-sm po-sup-table">
                <thead>
                  <tr>
                    <th scope="col" style={{ minWidth: 140 }}>
                      구매처
                    </th>
                    <th scope="col" style={{ minWidth: 80, width: 100 }}>
                      품목
                    </th>
                    <th scope="col" style={{ minWidth: 170, width: 180 }}>
                      발행번호
                    </th>
                    <th scope="col" style={{ minWidth: 120, width: 130 }}>
                      발주 상태
                    </th>
                    <th scope="col" style={{ minWidth: 120, width: 130 }}>
                      회신
                    </th>
                    <th scope="col" style={{ minWidth: 100, width: 110 }}>
                      입고
                    </th>
                    <th scope="col" style={{ minWidth: 100, width: 110 }}>
                      결제 대상
                    </th>
                    <th scope="col" style={{ minWidth: 130, width: 150 }}>
                      미입고
                    </th>
                    <th scope="col" style={{ minWidth: 90, width: 100 }}>
                      납기
                    </th>
                    {/* 특이사항은 발주서·메일에 실리고, 비고는 우리끼리만 본다
                        (2026-09-29 대표님 「메일에 포함되는 특이사항과 비고란을 따로 분리」) */}
                    <th scope="col" style={{ minWidth: 110, width: 160 }}>
                      비고 <small className="purchase-th-hint">내부용</small>
                    </th>
                    <th scope="col" style={{ minWidth: 150, width: '100%' }}>
                      특이사항 <small className="purchase-th-hint">발주서·메일에 실림</small>
                    </th>
                    <th scope="col" className="col-action" aria-label="작업"></th>
                  </tr>
                </thead>
                <tbody>
                  {supList.map((sup, supIdx) => {
                    // 재고로 다 채워 보낼 것이 없는 업체는 줄을 내지 않는다.
                    // (목록에서 빼지 않고 건너뛰기만 한다 — supIdx 가 발행번호라 순번이 밀리면 안 된다)
                    if (!sup.orderCount) return null;
                    // 담당자가 갈린 업체는 담당까지 넣은 키로 — COSEL 에 보낸 것이 델타 줄에 뜨지 않게
                    const sentKey = supplierKey(sup.name, sup.contact ?? null);
                    const sendingPct = mailSending[sentKey]; // 발송 진행률 — 발송 쪽과 같은 키
                    // 결제는 업체 단위라, 담당이 갈려 두 줄인 업체는 첫 줄에만 결제 버튼을 둔다.
                    // (줄마다 버튼이 있으면 담당별로 따로 결제하는 것처럼 읽힌다)
                    const isFirstOfSupplier = supList.findIndex((x) => x.name === sup.name) === supIdx;
                    const sent = purchase.supplierSent?.[sentKey];
                    const replied = purchase.supplierReplied?.[sentKey];
                    // 담당자가 갈린 업체는 담당별 키로 찾는다 (computeSupplierReceiveStatus 와 같은 규칙)
                    const recv = recvStatus[sentKey] ||
                      recvStatus[sup.name] || {
                        total: 0,
                        full: 0,
                        latest: null,
                        recvAmount: 0,
                        pendingCount: 0,
                        pendingAmount: 0,
                      };
                    const recvDone = recv.total > 0 && recv.full === recv.total; // 전량 입고
                    // 결제는 업체 단위 — 담당이 갈린 업체는 두 줄이 같은 결제 상태를 본다
                    const payReq = purchase.paymentRequested?.[payKey(sup.name)];
                    const paidRaw = purchase.supplierPaid?.[payKey(sup.name)];
                    const paidRows = paidList(paidRaw);
                    // 나눠 들어오는 물량은 나눠 낸다 — 들어온 금액에서 이미 낸 금액을 뺀 몫이 남아 있으면
                    // 「2차 결제요청」으로 다시 열린다. 새로 들어온 것이 없으면 「결제완료」 그대로.
                    // 늦게 들어온 몫은 아래 따로 된 줄이 맡는다 — 이 줄 결제 대상에서 뺀다 (2026-11-23 대표님)
                    const lateSp = lateSplit.bySup[sup.name] || { late: [] };
                    const lateSet = new Set(lateSp.late.flatMap((lp) => lp.lines));
                    const lateInRow = (recv.lines || [])
                      .filter((l) => lateSet.has(l))
                      .reduce(
                        (sum, l) =>
                          sum + Math.min(Number(l.receivedQty) || 0, Number(l.qty) || 0) * (Number(l.unitPrice) || 0),
                        0,
                      );
                    const baseRecv = recv.recvAmount - lateInRow;
                    const unpaidLeft = unpaidAmount(baseRecv, paidRaw);
                    const paid = paidRows.length > 0 && unpaidLeft <= 0;
                    // 발행번호 = 발주일 + 구매처 순번 + 발주건 고유ID(겹침 방지) — IOPN{날짜}-{순번}-{ID4}
                    const poIdTail = (purchase.id || '').slice(0, 4).toUpperCase();
                    const supPoNo = `${poDateStr(purchase)}-${supIdx + 1}-${poIdTail}`;
                    // 접두는 공용 함수가 붙인다. 맨 뒤에 업체 이름 — 여러 업체에 같은 제목이 가면 보낸편지함에서
                    // 어느 업체 것인지 안 갈린다 (2026-09-29 대표님 「각 업체 메일 제목 맨뒤에 업체이름도 포함」)
                    const mailSubject = withPrefix([purchase.title || '', sup.name].filter(Boolean).join(' - '));
                    // 발주별 메일 본문(form.mailBody) 사용, 비었으면 공통 기본 문구
                    const bodyText =
                      form.mailBody && form.mailBody.trim()
                        ? form.mailBody
                        : renderPoMailBody(mailTpl, purchase.contactName);
                    // 발신·수신 줄과 담당자 명함은 공용 틀이 붙인다 (utils/mailTemplate)
                    const mailHtml = buildMailHtml({
                      to: sup.label || sup.name,
                      body: bodyText,
                      cardName: purchase.contactName,
                    });
                    return (
                      <Fragment key={sentKey}>
                        <tr>
                          <td data-label="구매처" title={sup.label || sup.name}>
                            <strong>{sup.name}</strong>
                            {sup.contactName ? <em className="purchase-sup-contact">{sup.contactName}</em> : null}
                          </td>
                          <td data-label="품목">{sup.count}품목</td>
                          <td data-label="발행번호">
                            <strong className="purchase-sup-pono">{supPoNo}</strong>
                          </td>
                          <td data-label="발주 상태">
                            {sent ? (
                              <span className="purchase-badge purchase-badge-ordered">
                                발주완료 · {fmtDate(sent.sentAt)}
                              </span>
                            ) : (
                              <span className="purchase-badge purchase-badge-draft">미발주</span>
                            )}
                          </td>
                          <td data-label="회신">
                            {replied ? (
                              <span className="purchase-badge purchase-badge-replied">
                                회신 · {fmtDate(replied.repliedAt)}
                              </span>
                            ) : (
                              <span className="purchase-badge purchase-badge-draft">미회신</span>
                            )}
                          </td>
                          <td data-label="입고">
                            <span title="상단 품목 입고 완료 시 자동 반영">
                              {recvDone ? (
                                <span className="purchase-badge purchase-badge-instock">
                                  입고 · {fmtDate(recv.latest)}
                                </span>
                              ) : recv.full > 0 ? (
                                <span className="purchase-badge purchase-badge-partial">
                                  부분 {recv.full}/{recv.total}
                                </span>
                              ) : (
                                <span className="purchase-badge purchase-badge-draft">미입고</span>
                              )}
                            </span>
                          </td>
                          <td data-label="결제 대상">
                            {baseRecv > 0 ? (
                              <span className="purchase-sup-amt">
                                <strong>{baseRecv.toLocaleString()}원</strong>
                                <em>
                                  입고 {recv.full}/{recv.total}
                                </em>
                              </span>
                            ) : (
                              <span className="text-muted">-</span>
                            )}
                          </td>
                          <td data-label="미입고">
                            {recv.pendingCount > 0 ? (
                              <span className="purchase-sup-amt is-pending">
                                <strong>{recv.pendingAmount.toLocaleString()}원</strong>
                                <em>{recv.pendingCount}품목</em>
                              </span>
                            ) : (
                              <span className="text-muted">-</span>
                            )}
                          </td>
                          <td data-label="납기">
                            {replied?.deliveryDue ? (
                              <strong className="purchase-sup-due">{replied.deliveryDue}</strong>
                            ) : (
                              <span className="text-muted">-</span>
                            )}
                          </td>
                          <td data-label="비고">
                            <input
                              type="text"
                              value={form.supplierMemos?.[sentKey] || ''}
                              onChange={(e) => {
                                setForm((f) => ({
                                  ...f,
                                  supplierMemos: { ...f.supplierMemos, [sentKey]: e.target.value },
                                }));
                                scheduleAutoSave();
                              }}
                              placeholder=""
                              aria-label={`${sup.label || sup.name} 비고 — 내부용, 메일에 안 실림`}
                              disabled={isReadOnly}
                              style={{ width: '100%', minWidth: 100 }}
                            />
                          </td>
                          <td data-label="특이사항">
                            <input
                              type="text"
                              value={form.supplierNotes?.[sentKey] || ''}
                              onChange={(e) => {
                                setForm((f) => ({
                                  ...f,
                                  supplierNotes: { ...f.supplierNotes, [sentKey]: e.target.value },
                                }));
                                scheduleAutoSave();
                              }}
                              placeholder=""
                              aria-label={`${sup.label || sup.name} 특이사항 — 발주서·메일에 실림`}
                              disabled={isReadOnly}
                              style={{ width: '100%', minWidth: 100 }}
                            />
                          </td>
                          <td data-label="작업" className="col-action">
                            {/* 업체별 「PDF 출력」은 뺐다 — 버튼이 많아 줄이 잘렸고, 같은 파일이 메일 미리보기에 붙는다
                              (2026-10-01 대표님 「PDF 출력 버튼을 삭제하고 버튼 사이즈를 답장 사이즈로 통일」) */}
                            <div className="row-actions purchase-sup-actions">
                              {(() => {
                                // 메일 보내기 — 답장 상자의 「메일 다시 발송」도 이걸 부른다
                                const openMail = () => {
                                  if (!sup.email) {
                                    toast(`"${sup.name}" 이메일 없음.\n구매처 관리에서 먼저 등록해 주세요.`, 'error');
                                    return;
                                  }
                                  openMailPreview(
                                    sup.name,
                                    sup.email,
                                    mailSubject,
                                    mailHtml,
                                    supPoNo,
                                    sup.contact ?? null,
                                    sup.contactName || '',
                                    bodyText, // 늘 쓰는 문구 — 모달에 채워 두고 이 건만 고쳐 보낸다
                                    // 그 업체 참조(CC) — 구매처 등록의 「참조」 칸. 메일 창에서 고를 거리로만 넘긴다
                                    splitAddrs(
                                      ccLine(
                                        sup.email,
                                        suppliers.find((x) => x.name === sup.name),
                                      ),
                                    ),
                                  );
                                };
                                const rowKey = supplierKey(sup.name, sup.contact ?? null);
                                mailOpenRef.current[rowKey] = openMail;
                                const nReply = supReplies(sup.name, sup.contact ?? null).length;
                                // 답장이 왔으면 「메일 발송」 자리를 「답장 N」이 쓴다 — 버튼이 늘어 줄이 잘렸다
                                // (2026-10-01 대표님). 다시 보낼 때는 펼친 답장 상자의 「메일 다시 발송」
                                if (nReply > 0 && sendingPct == null)
                                  return (
                                    <button
                                      type="button"
                                      className="btn btn-sm purchase-sup-mail po-act-reply"
                                      onClick={() =>
                                        setOpenReply((v) =>
                                          v?.key === rowKey
                                            ? null
                                            : { key: rowKey, name: sup.name, contact: sup.contact ?? null },
                                        )
                                      }
                                      title="업체가 보낸 답장 — 눌러서 읽기 · 회신"
                                    >
                                      <Icon name="inbox" className="btn-ic" />
                                      답장 {nReply}
                                    </button>
                                  );
                                return (
                                  <button
                                    type="button"
                                    className={`btn btn-sm btn-outline purchase-sup-mail${sup.email ? '' : ' is-no-email'}${sendingPct != null ? ' is-sending' : ''}`}
                                    disabled={sendingPct != null}
                                    onClick={openMail}
                                    title={sup.email ? '발주서 메일 발송' : '이메일 미등록. 구매처 관리에서 등록'}
                                  >
                                    {sendingPct != null ? `발송 중 ${sendingPct}%` : '메일 발송'}
                                  </button>
                                );
                              })()}
                              {sent ? (
                                <button
                                  type="button"
                                  className="btn btn-sm po-act-btn--on purchase-sup-toggle"
                                  onClick={() => handleUnmarkSupplierSent(sup.name, sup.contact ?? null)}
                                >
                                  발주 취소
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline purchase-sup-toggle"
                                  onClick={() => handleMarkSupplierSent(sup.name, sup.contact ?? null)}
                                >
                                  발주 완료 표시
                                </button>
                              )}
                              {replied ? (
                                <button
                                  type="button"
                                  className="btn btn-sm po-act-btn--on purchase-sup-toggle"
                                  onClick={() => handleUnmarkSupplierReplied(sup.name, sup.contact ?? null)}
                                >
                                  회신 취소
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline purchase-sup-toggle"
                                  onClick={() => handleMarkSupplierReplied(sup.name, sup.contact ?? null)}
                                >
                                  회신 확인
                                </button>
                              )}
                              {!isFirstOfSupplier ? (
                                <span
                                  className="btn btn-sm purchase-sup-toggle is-static"
                                  style={{ opacity: 0.5 }}
                                  title={`결제는 "${sup.name}" 업체 단위로 위 줄에서 처리`}
                                >
                                  업체 합산
                                </span>
                              ) : paid ? (
                                <span
                                  className="btn btn-sm purchase-sup-toggle is-static po-act-paid"
                                  title={`결제 완료 ${fmtDate(paid.paidAt)}`}
                                >
                                  결제완료
                                </span>
                              ) : payReq ? (
                                <button
                                  type="button"
                                  className="btn btn-sm po-act-btn--on purchase-sup-toggle"
                                  onClick={() => handleCancelPaymentRequest(sup.name)}
                                  title={`결제 요청됨 ${fmtDate(payReq.requestedAt)} · 클릭하면 취소`}
                                >
                                  요청 취소
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className={`btn btn-sm purchase-sup-toggle ${
                                    payFirstPending(sup) ? 'po-act-warn' : 'btn-primary'
                                  }`}
                                  onClick={() => handleRequestPayment(sup.name, recv.latest)}
                                  title={
                                    payFirstPending(sup)
                                      ? '발주 시 선결제 업체. 아직 결제 요청 전'
                                      : paidRows.length > 0
                                        ? `${paidRows.length}회 결제함. 새로 들어온 ${unpaidLeft.toLocaleString()}원 요청`
                                        : '결제 요청'
                                  }
                                >
                                  {payFirstPending(sup) && <Icon name="alert" className="btn-ic" />}
                                  {payButtonLabel(paidRaw)}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {/* 늦게 들어온 몫 — 들어온 달 마감, 자기 결제 요청·결제일로 (2026-11-23 대표님
                          「10월 발주건이지만 입고는 11월 … 마감을 11월에 잡고 결제를 12월로」) */}
                        {isFirstOfSupplier &&
                          lateSp.late.map((lp) => {
                            const lk = lateKey(payKey(sup.name), lp.month);
                            const lReq = purchase.paymentRequested?.[lk];
                            const lRaw = purchase.supplierPaid?.[lk];
                            const lPaid = paidList(lRaw).length > 0 && unpaidAmount(lp.amount, lRaw) <= 0;
                            const names = lp.lines.map((l) => l.name || '').filter(Boolean);
                            return (
                              <tr key={`${sentKey}@${lp.month}`} className="po-late-row">
                                <td colSpan={11} data-label="늦은 입고">
                                  <span className="po-late-line">
                                    <span className="purchase-badge purchase-badge-partial">
                                      {monthLabel(lp.month)}
                                    </span>
                                    <span className="po-late-names">
                                      {names.length > 1 ? `${names[0]} 외 ${names.length - 1}건` : names[0] || ''}
                                    </span>
                                    <strong>{lp.amount.toLocaleString()}원</strong>
                                    <em>
                                      {lp.month.slice(5).replace(/^0/, '')}월 마감
                                      {lReq?.dueDate ? ` · ${fmtDate(lReq.dueDate)} 결제` : ''}
                                    </em>
                                  </span>
                                </td>
                                <td data-label="작업" className="col-action">
                                  <div className="row-actions purchase-sup-actions">
                                    {lPaid ? (
                                      <span className="btn btn-sm purchase-sup-toggle is-static po-act-paid">
                                        결제완료
                                      </span>
                                    ) : lReq ? (
                                      <button
                                        type="button"
                                        className="btn btn-sm po-act-btn--on purchase-sup-toggle"
                                        onClick={() => handleCancelPaymentRequest(sup.name, lp.month)}
                                        title={`결제 요청됨 ${fmtDate(lReq.requestedAt)} · 클릭하면 취소`}
                                      >
                                        요청 취소
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        className="btn btn-sm btn-primary purchase-sup-toggle"
                                        onClick={() => handleRequestPayment(sup.name, lp.receivedAt, lp.month)}
                                        title={`${monthLabel(lp.month)} 결제 요청`}
                                      >
                                        {payButtonLabel(lRaw)}
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                      </Fragment>
                    );
                  })}
                  {/* 답장 본문 — 표 안이라 한 칸을 통째로 쓴다 */}
                  {openReply && supReplies(openReply.name, openReply.contact).length > 0 && (
                    <tr className="po-reply-row">
                      <td colSpan={99}>
                        <div className="po-reply-box">
                          <div className="po-reply-head">
                            <strong>{openReply.name}</strong> 답장
                            <span className="po-reply-actions">
                              <button
                                type="button"
                                className="btn btn-sm btn-outline"
                                onClick={() => mailOpenRef.current[openReply.key]?.()}
                                title="발주서 메일 다시 발송"
                              >
                                <Icon name="mail" className="btn-ic" />
                                메일 다시 발송
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline"
                                onClick={() => setOpenReply(null)}
                              >
                                닫기
                              </button>
                            </span>
                          </div>
                          <MailReplyList
                            replies={supReplies(openReply.name, openReply.contact)}
                            sent={supSent(openReply.name, openReply.contact)}
                          />
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {purchase.receiveNote && (
        <div className="form-group screen-only">
          <label>검수 메모</label>
          <p className="purchase-readonly-text">{purchase.receiveNote}</p>
        </div>
      )}

      {(status === 'ordered' || status === 'partial') && (
        <p className="purchase-status-hint screen-only">
          {status === 'partial'
            ? '부분 입고 중. 상단 “일괄 입고” 또는 “잔여 무시하고 입고 마감”을 누르세요'
            : '품목별로 입고하거나 상단 “일괄 입고”를 누르세요'}
        </p>
      )}
      {status === 'settled' && (
        <p className="purchase-settled-note screen-only">
          정산 완료 — {purchase.siteName || '귀속 프로젝트'} 지출에 반영됨
        </p>
      )}

      <Modal
        isOpen={!!bulkModal}
        onClose={() => setBulkModal(null)}
        title={bulkModal?.mode === 'close-as-is' ? '잔여 무시하고 입고 마감' : '일괄 입고 처리'}
      >
        {bulkModal &&
          (() => {
            const isClose = bulkModal.mode === 'close-as-is';
            const lines = purchase.items || [];
            const affected = isClose
              ? lines.filter((it) => (Number(it.receivedQty) || 0) > 0)
              : lines.filter((it) => {
                  const r = Number(it.receivedQty) || 0;
                  const q = Number(it.qty) || 0;
                  return q > 0 && r < q;
                });
            return (
              <form onSubmit={submitBulk}>
                <div className="purchase-recv-modal-summary">
                  <strong className="purchase-recv-modal-name">
                    {isClose ? '현재 입고된 수량으로 입고 마감' : `잔여 ${affected.length}개 라인 일괄 입고`}
                  </strong>
                  <span className="purchase-recv-modal-meta">
                    {isClose
                      ? `미입고 라인은 수량 0으로 정리됩니다. 발주 금액이 입고 기준으로 재계산됩니다.`
                      : `각 라인의 잔여 수량만큼 동일한 입고일로 받습니다.`}
                  </span>
                </div>

                {!isClose && (
                  <>
                    <div className="form-group">
                      <label>입고일 *</label>
                      <input
                        aria-label="입고일"
                        type="date"
                        value={bulkForm.date}
                        onChange={(e) => setBulkForm({ ...bulkForm, date: e.target.value })}
                        required
                      />
                    </div>
                  </>
                )}

                <div className="form-group">
                  <label>{isClose ? '종결 대상 라인' : '대상 라인'}</label>
                  <ul className="purchase-recv-bulk-list">
                    {affected.length === 0 ? (
                      <li className="purchase-recv-bulk-empty">대상 라인 없음</li>
                    ) : (
                      affected.map((it, i) => {
                        const r = Number(it.receivedQty) || 0;
                        const q = Number(it.qty) || 0;
                        return (
                          <li
                            key={i}
                            style={{ display: 'flex', gap: 6, alignItems: 'flex-start', flexWrap: 'wrap', minWidth: 0 }}
                          >
                            <span
                              className="purchase-recv-bulk-name u-wrap"
                              title={`${it.name || '(이름 없음)'}${it.spec ? ` (${it.spec})` : ''}`}
                              style={{
                                overflowWrap: 'break-word',
                                wordBreak: 'break-all',
                                minWidth: 0,
                                flex: '1 1 auto',
                              }}
                            >
                              {it.name || '(이름 없음)'}
                              {it.spec ? ` (${it.spec})` : ''}
                            </span>
                            <span className="purchase-recv-bulk-qty">
                              {isClose
                                ? `${r}${it.unit || ''} 종결`
                                : `${r}/${q}${it.unit || ''} → ${q}${it.unit || ''}`}
                            </span>
                          </li>
                        );
                      })
                    )}
                  </ul>
                </div>

                <div className="modal-actions">
                  <button type="button" className="btn btn-outline" onClick={() => setBulkModal(null)}>
                    취소
                  </button>
                  <button type="submit" className={`btn ${isClose ? 'btn-danger' : 'btn-primary'}`}>
                    {isClose ? '종결 처리' : '일괄 입고'}
                  </button>
                </div>
              </form>
            );
          })()}
      </Modal>

      <Modal isOpen={!!receiveModal} onClose={() => setReceiveModal(null)} title="입고 검수">
        {receiveModal && (
          <form onSubmit={submitReceive}>
            <div className="purchase-recv-modal-summary">
              <strong
                className="purchase-recv-modal-name"
                title={`${receiveModal.line.name || ''}${receiveModal.line.spec ? ` (${receiveModal.line.spec})` : ''}`}
              >
                {receiveModal.line.name}
                {receiveModal.line.spec ? ` (${receiveModal.line.spec})` : ''}
              </strong>
              <span className="purchase-recv-modal-meta">
                발주 {Number(receiveModal.line.qty) || 0}
                {receiveModal.line.unit || ''}
                {Number(receiveModal.line.receivedQty) > 0 && (
                  <>
                    {' '}
                    · 이전 입고 {Number(receiveModal.line.receivedQty)}
                    {receiveModal.line.unit || ''}
                  </>
                )}
              </span>
            </div>

            {/* 입고일만 고르고 바로 저장 — 수량은 남은 양이 미리 들어 있고, 메모는 품목 줄의 비고 칸에서
                (2026-10-02 대표님 「입고일 선택만하고 바로저장가능하게 메모는 밖에 비고에서」) */}
            <div className="form-row">
              <div className="form-group">
                <label htmlFor="recv-date">입고일 *</label>
                <input
                  id="recv-date"
                  type="date"
                  value={receiveForm.date}
                  onChange={(e) => setReceiveForm({ ...receiveForm, date: e.target.value })}
                  required
                  autoFocus
                />
              </div>
              <div className="form-group">
                <label htmlFor="recv-qty">입고 수량</label>
                <input
                  id="recv-qty"
                  type="number"
                  min="0"
                  max={Number(receiveModal.line.qty) || 0}
                  step="any"
                  inputMode="decimal"
                  value={receiveForm.qty}
                  onChange={(e) => setReceiveForm({ ...receiveForm, qty: e.target.value })}
                  required
                />
              </div>
            </div>
            <p className="field-hint">일부만 들어왔으면 수량을 줄여 적으세요. 메모는 비고 칸.</p>
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={() => setReceiveModal(null)}>
                취소
              </button>
              <button type="submit" className="btn btn-primary">
                저장
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal isOpen={!!setLotsDraft} onClose={() => setSetLotsDraft(null)} title="세트 내역">
        <p className="field-hint" style={{ marginBottom: 12 }}>
          예전 발주서는 타입 구분 없이 세트 수만 남아 있습니다. 타입명을 적어 주세요.
        </p>
        <div className="po-setlot-list">
          {(setLotsDraft || []).map((l, i) => (
            <div key={i} className="po-setlot-row">
              <input
                type="text"
                value={l.name}
                placeholder="타입명 (예: T5391)"
                onChange={(e) =>
                  setSetLotsDraft((d) => d.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                }
              />
              <input
                type="number"
                min="0"
                value={l.count}
                aria-label="세트 수"
                onChange={(e) =>
                  setSetLotsDraft((d) => d.map((x, j) => (j === i ? { ...x, count: e.target.value } : x)))
                }
              />
              <span className="po-setlot-unit">세트</span>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => setSetLotsDraft((d) => d.filter((_, j) => j !== i))}
              >
                <Icon name="trash" className="btn-ic" />
                삭제
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setSetLotsDraft((d) => [...(d || []), { name: '', count: 1 }])}
        >
          <Icon name="plus" className="btn-ic" />
          타입 추가
        </button>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={() => setSetLotsDraft(null)}>
            취소
          </button>
          <button type="button" className="btn btn-primary" onClick={saveSetLots}>
            저장
          </button>
        </div>
      </Modal>

      {/* BOM 걸기 — 한 칸에 한 가지씩 고르고, 마지막 「걸기」에서만 실제로 담긴다.
        전에는 타입 단추가 곧 실행이라 되돌릴 틈이 없었고, BOM 마다 모양이 달라 헷갈렸다
        (2026-09-22 대표님 「BOM 시스템 헷갈리는데 단순하게 안됨?」) */}
      <Modal isOpen={bomModalOpen} onClose={() => setBomModalOpen(false)} title="BOM 걸기">
        {bomLinksLabel(form.bomLinks) && (
          <p className="field-hint" style={{ marginTop: 0 }}>
            지금 걸린 곳 — <strong>{bomLinksLabel(form.bomLinks)}</strong>
          </p>
        )}
        {(form.items || []).filter((l) => (l.name || '').trim() || l.itemId).length > 0 && (
          <p className="field-hint" style={{ marginTop: 0 }}>
            이 발주서에 이미{' '}
            <strong>{(form.items || []).filter((l) => (l.name || '').trim() || l.itemId).length}줄</strong>이 있습니다 —
            걸면 그 뒤에 더해집니다(같은 품목은 수량만 늘어납니다).
          </p>
        )}
        <div className="form-group">
          <label>어느 BOM 자재인가요?</label>
          {bomLoading ? (
            <p className="purchase-empty">불러오는 중...</p>
          ) : bomPickList.length === 0 ? (
            <p className="purchase-empty">BOM 프로젝트 없음</p>
          ) : (
            <div className="bom-pick-list">
              {bomPickList.map((bp) => (
                <button
                  type="button"
                  key={bp.id}
                  className={`bom-pick-row${bomPickId === bp.id ? ' on' : ''}`}
                  onClick={() => {
                    setBomPickId(bp.id);
                    setBomPickVariant('');
                  }}
                  aria-pressed={bomPickId === bp.id}
                >
                  {bp.name}
                </button>
              ))}
            </div>
          )}
        </div>
        {(() => {
          const bp = bomPickList.find((x) => x.id === bomPickId);
          const vs = bp && Array.isArray(bp.variants) ? bp.variants : [];
          if (!bp || vs.length === 0) return null;
          return (
            <div className="form-group">
              <label>타입</label>
              <div className="bom-import-variants">
                {vs.map((v) => (
                  <button
                    type="button"
                    key={v.key}
                    className={`btn btn-sm ${bomPickVariant === v.key ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setBomPickVariant(v.key)}
                  >
                    {v.label}
                  </button>
                ))}
                <button
                  type="button"
                  className={`btn btn-sm ${bomPickVariant === '' ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => setBomPickVariant('')}
                  title="타입을 가리지 않고 등록된 자재를 전부"
                >
                  가리지 않음
                </button>
              </div>
            </div>
          );
        })()}
        <div className="form-group">
          <label className="toggle-row">
            <span className="toggle-row-main">
              <span className="toggle-row-title">품목도 함께 불러오기</span>
              <small className="text-muted">
                {bomAlsoImport ? '고른 구분의 품목·수량·단가를 담음 (사급 제외)' : '끄면 연결만 함'}
              </small>
            </span>
            <span className="toggle-switch">
              <input type="checkbox" checked={bomAlsoImport} onChange={(e) => setBomAlsoImport(e.target.checked)} />
              <span className="toggle-slider" />
            </span>
          </label>
        </div>
        <div className="form-group" hidden={!bomAlsoImport}>
          <label>담을 갈래</label>
          <div className="bom-import-variants" role="radiogroup" aria-label="담을 갈래">
            {[
              ['paid', '도급'],
              ['made', '판금'],
            ].map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={bomKind === v}
                className={`btn btn-sm ${bomKind === v ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => setBomKind(v)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="form-row" hidden={!bomAlsoImport}>
          <div className="form-group">
            <label>정방향 대수</label>
            <input
              aria-label="정방향 대수"
              type="number"
              min="0"
              value={bomFwd}
              onChange={(e) => setBomFwd(e.target.value)}
              onFocus={(e) => e.target.select()}
              placeholder="0"
              style={{ fontSize: 18, fontWeight: 700, textAlign: 'center' }}
            />
          </div>
          <div className="form-group">
            <label>역방향 대수</label>
            <input
              aria-label="역방향 대수"
              type="number"
              min="0"
              value={bomRev}
              onChange={(e) => setBomRev(e.target.value)}
              onFocus={(e) => e.target.select()}
              placeholder="0"
              style={{ fontSize: 18, fontWeight: 700, textAlign: 'center' }}
            />
          </div>
        </div>
        <p className="field-hint" hidden={!bomAlsoImport}>
          BOM 1대 기준 수량에 곱합니다. 공통 자재는 <strong>정＋역</strong>, 한쪽 방향에만 쓰는 자재는{' '}
          <strong>그쪽 대수</strong>만큼. 예) 정 3 · 역 2 → 공통 ×5, 「정만」 ×3, 「역만」 ×2.
        </p>
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={() => setBomModalOpen(false)}>
            취소
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!bomPickId || bomImporting}
            onClick={() => {
              const bp = bomPickList.find((x) => x.id === bomPickId);
              if (!bp) return;
              setBomModalOpen(false); // 창부터 닫는다 — 뒤에 알림이 뜨면 가려진다
              importBom(bp, bomPickVariant);
            }}
          >
            {bomImporting ? '거는 중...' : '걸기'}
          </button>
        </div>
      </Modal>

      <Modal
        isOpen={itemPickerOpen}
        onClose={closeItemPicker}
        title={itemPickerTargetIdx !== null ? `품목 변경 (${itemPickerTargetIdx + 1}번 행)` : '품목 선택'}
        size="lg" // 분류 칸이 들어가 가로를 넓혔다 (2026-10-20 대표님)
      >
        <form onSubmit={addPickedToPO}>
          <p className="field-hint">
            {itemPickerTargetIdx !== null
              ? '교체할 품목 클릭 (수량·비고 유지, 단가는 표준단가)'
              : '추가할 품목을 체크하고 수량 입력 (대분류 제외)'}
          </p>
          <div className="form-group">
            <input
              type="text"
              className="purchase-filter-search"
              style={{ width: '100%' }}
              placeholder="코드 · 품명 · 규격 · 분류 · 구매처 검색"
              value={itemPickerSearch}
              onChange={(e) => setItemPickerSearch(e.target.value)}
              autoFocus
            />
          </div>
          <div className="bom-picker-list">
            <PickerHead replace={itemPickerTargetIdx !== null} />
            {(() => {
              const kw = itemPickerSearch.trim().toLowerCase();
              const supName = (m) => suppliers.find((s) => s.id === m.defaultSupplierId)?.name || '';
              // 대분류(베어 메인) id 집합: 다른 하위 품목의 groupKey가 가리키는 id
              const mainIds = new Set(itemMaster.map((m) => m.groupKey).filter(Boolean));
              const list = itemMaster
                .filter((m) => !/^IOPN-\d+$/.test(m.code || '') && !mainIds.has(m.id)) // 대분류(베어 메인) 제외
                .filter((m) => {
                  if (!kw) return true;
                  return [m.code, m.name, m.spec, m.category, supName(m)].some((v) =>
                    (v || '').toLowerCase().includes(kw),
                  );
                });
              const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
              const sorted = list.sort((a, b) => collator.compare(a.code || '', b.code || ''));
              if (sorted.length === 0) {
                return (
                  <p className="purchase-empty">{itemMaster.length === 0 ? '구매 품목 없음' : '검색 결과 없음'}</p>
                );
              }
              return sorted.map((m) => {
                const meta = (
                  <>
                    <span className="bom-picker-code">{m.code || '-'}</span>
                    <span className="bom-picker-name">
                      <strong>{m.name}</strong>
                      {m.spec && <span className="bom-picker-spec"> ({m.spec})</span>}
                    </span>
                    {/* 분류 — 구매 품목 관리의 「분류」 칸 그대로. 같은 품명끼리 어디 쓰는지 가른다 (2026-10-20 대표님) */}
                    <span className="bom-picker-cat" title={m.category || ''}>
                      {m.category || ''}
                    </span>
                    {/* 구매처 — 품목의 기본 구매처 (2026-11-02 대표님 「구매처도 뜨게해줘」) */}
                    <span className="bom-picker-sup" title={supName(m)}>
                      {supName(m)}
                    </span>
                    <span className="bom-picker-price">
                      {m.standardPrice > 0 ? `${Number(m.standardPrice).toLocaleString()}원` : ''}
                    </span>
                  </>
                );
                // 교체 모드 — 클릭 즉시 해당 행 품목 교체
                if (itemPickerTargetIdx !== null) {
                  return (
                    <button
                      type="button"
                      key={m.id}
                      className="bom-picker-row bom-picker-row--btn"
                      onClick={() => replaceLineWithMaster(itemPickerTargetIdx, m)}
                    >
                      {meta}
                      <span className="bom-picker-pick">변경</span>
                    </button>
                  );
                }
                return (
                  <label key={m.id} className={`bom-picker-row ${itemPicked.has(m.id) ? 'is-checked' : ''}`}>
                    <input type="checkbox" checked={itemPicked.has(m.id)} onChange={() => toggleItemPick(m.id)} />
                    {meta}
                    {itemPicked.has(m.id) && (
                      <span
                        className="bom-picker-qty-wrap"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                      >
                        <input
                          type="number"
                          min="0"
                          className="num-input bom-picker-qty"
                          value={itemPicked.get(m.id)}
                          onChange={(e) => setItemPickQty(m.id, e.target.value)}
                          onFocus={(e) => e.target.select()}
                          autoFocus
                          aria-label={`${m.name} 수량`}
                        />
                        <span className="bom-picker-qty-unit">{m.unit || '개'}</span>
                      </span>
                    )}
                  </label>
                );
              });
            })()}
          </div>
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={closeItemPicker}>
              취소
            </button>
            {itemPickerTargetIdx === null && (
              <button type="submit" className="btn btn-primary" disabled={itemPicked.size === 0}>
                {itemPicked.size}개 추가
              </button>
            )}
          </div>
        </form>
      </Modal>

      <Modal isOpen={pdfOptOpen} onClose={() => setPdfOptOpen(false)} title="PDF 출력 옵션">
        <p className="field-hint">출력 형식 선택</p>
        <div className="toggle-row" style={{ marginBottom: 10 }}>
          <div className="toggle-row-text">
            <span className="toggle-row-title">금액 표기</span>
            <small className="text-muted">
              단가·금액·합계·총액 표시. 끄면 수량·품목만 출력 (메일·자료실 저장은 항상 금액 포함)
            </small>
          </div>
          <label className="toggle-switch">
            <input type="checkbox" checked={pdfShowAmount} onChange={(e) => setPdfShowAmount(e.target.checked)} />
            <span className="toggle-slider" />
          </label>
        </div>
        <div className="toggle-row" style={{ marginBottom: 10 }}>
          <div className="toggle-row-text">
            <span className="toggle-row-title">BOX 표시</span>
            <small className="text-muted">품번 옆에 BOX 열 추가 (전체 PDF 출력만)</small>
          </div>
          <label className="toggle-switch">
            <input type="checkbox" checked={pdfShowBox} onChange={(e) => setPdfShowBox(e.target.checked)} />
            <span className="toggle-slider" />
          </label>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={() => setPdfOptOpen(false)}>
            취소
          </button>
          <button type="button" className="btn btn-primary" onClick={runPdfOutput}>
            PDF 출력
          </button>
        </div>
      </Modal>

      <Modal isOpen={!!qtyModal} onClose={() => setQtyModal(null)} title="발주 수량 변경">
        {qtyModal && (
          <>
            <p className="field-hint">
              「<strong>{qtyModal.name}</strong>」의 발주 수량 입력. 보유자재가 있으면 그만큼 줄이세요.
            </p>
            <div className="form-group">
              <label>발주 수량</label>
              <input
                aria-label="발주 수량"
                type="text"
                inputMode="numeric"
                autoFocus
                value={qtyModal.value}
                onChange={(e) => setQtyModal({ ...qtyModal, value: e.target.value.replace(/[^\d]/g, '') })}
                placeholder="0"
              />
              {qtyModal.receivedQty > 0 && (
                <p className="field-hint">
                  이미 <strong>{qtyModal.receivedQty}개</strong> 입고됨. 이보다 작게 할 수 없습니다.
                </p>
              )}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={() => setQtyModal(null)}>
                취소
              </button>
              <button type="button" className="btn btn-primary" onClick={saveQtyModal}>
                저장
              </button>
            </div>
          </>
        )}
      </Modal>

      <Modal isOpen={!!priceModal} onClose={() => setPriceModal(null)} title="단가 변경">
        {priceModal && (
          <>
            <p className="field-hint">
              「<strong>{priceModal.name}</strong>」 이 발주서의 이 줄만 바뀝니다. 품목 기본 단가는 그대로입니다.
            </p>
            {/* 바꾼 기록 — 사유를 적어도 볼 곳이 없었다. 태블릿은 마우스 설명(title)이 안 뜬다
                (2026-11-12 대표님 「사유를 적어도 아무곳도 안뜨네」) */}
            {priceModal.log.length > 0 && (
              <ul className="price-log" aria-label="단가 변경 기록">
                {priceModal.log.map((e, i) => (
                  <li key={i}>
                    <span className="price-log-when">
                      {e.at ? `${new Date(e.at).getMonth() + 1}/${new Date(e.at).getDate()}` : ''} {e.by}
                    </span>
                    <span className="price-log-amt">
                      {(Number(e.from) || 0).toLocaleString()} → {(Number(e.to) || 0).toLocaleString()}원
                    </span>
                    <span className="price-log-why">{e.reason || '사유 없음'}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="form-group">
              <label>새 단가 (지금 {priceModal.was.toLocaleString()}원)</label>
              <input
                aria-label="새 단가"
                type="text"
                inputMode="numeric"
                autoFocus
                value={priceModal.value ? Number(priceModal.value).toLocaleString() : ''}
                onChange={(e) => setPriceModal({ ...priceModal, value: e.target.value.replace(/[^\d]/g, '') })}
                placeholder="0"
              />
            </div>
            <div className="form-group">
              <label>사유 (선택)</label>
              <input
                aria-label="사유"
                type="text"
                value={priceModal.reason}
                onChange={(e) => setPriceModal({ ...priceModal, reason: e.target.value })}
                placeholder="예: 원자재 인상"
              />
              {priceModal.receivedQty > 0 && (
                <p className="field-hint">
                  이미 입고된 <strong>{priceModal.receivedQty}개</strong>도 새 단가로 계산됩니다. 결제한 뒤라면 오른
                  만큼이 미결제로 다시 나옵니다.
                </p>
              )}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={() => setPriceModal(null)}>
                취소
              </button>
              <button type="button" className="btn btn-primary" onClick={savePriceModal}>
                저장
              </button>
            </div>
          </>
        )}
      </Modal>

      <Modal
        isOpen={!!mailPreview}
        onClose={() => {
          setMailPreview(null);
          setMailExtraFiles([]);
        }}
        title="발주서 메일 미리보기"
        size="lg"
      >
        {mailPreview && (
          <>
            <div className="form-group">
              <label>받는 사람</label>
              <input
                aria-label="받는 사람"
                type="text"
                value={mailPreview.to}
                onChange={(e) => setMailPreview((p) => ({ ...p, to: e.target.value }))}
                placeholder="담당자 주소 (쉼표로 구분)"
              />
            </div>
            <div className="form-group">
              <label>참조</label>
              {mailPreview.ccOptions?.length > 0 && (
                <div className="mail-cc-pick" role="group" aria-label="구매처에 적어 둔 참조">
                  {mailPreview.ccOptions.map((addr) => {
                    const on = splitAddrs(mailPreview.cc).some((x) => x.toLowerCase() === addr.toLowerCase());
                    return (
                      <button
                        type="button"
                        key={addr}
                        className={`filter-chip${on ? ' on' : ''}`}
                        aria-pressed={on}
                        onClick={() =>
                          setMailPreview((p) => ({
                            ...p,
                            cc: on
                              ? splitAddrs(p.cc)
                                  .filter((x) => x.toLowerCase() !== addr.toLowerCase())
                                  .join(', ')
                              : allRecipients(p.cc, addr),
                          }))
                        }
                      >
                        {addr}
                      </button>
                    );
                  })}
                </div>
              )}
              <input
                aria-label="참조"
                type="text"
                value={mailPreview.cc || ''}
                onChange={(e) => setMailPreview((p) => ({ ...p, cc: e.target.value }))}
                placeholder="참조 주소 (쉼표로 구분)"
              />
              <p className="field-hint">구매처 참조는 위에서 고르고, 다른 주소는 직접 입력하세요.</p>
            </div>
            <div className="form-group">
              <label>제목</label>
              <input
                aria-label="제목"
                type="text"
                value={mailPreview.subject}
                onChange={(e) => setMailPreview((p) => ({ ...p, subject: e.target.value }))}
              />
            </div>
            <div className="form-group">
              <label>첨부파일</label>
              <button
                type="button"
                className="mail-attach-chip mail-attach-chip--btn"
                onClick={() => {
                  if (mailPdf.url) window.open(mailPdf.url, '_blank', 'noopener');
                  else if (mailPdf.error)
                    buildMailPdf(mailPreview.supplierName, mailPreview.contact, mailPreview.fileName);
                }}
                disabled={mailAttachBusy}
                title={mailAttachBusy ? '첨부본 생성 중' : '첨부될 발주서 확인'}
              >
                <Icon name={mailAttachBusy ? 'clock' : 'download'} className="btn-ic" />
                {mailAttachBusy ? '첨부본 준비 중…' : mailPdf.error ? '다시 만들기' : mailPreview.fileName}
              </button>
              <p className="field-hint">
                {mailPdf.error ? `첨부본 생성 실패. ${mailPdf.error}` : '이 파일이 그대로 첨부됩니다.'}
              </p>
            </div>
            <div className="form-group">
              <label>추가 첨부파일 (선택)</label>
              <input
                aria-label="추가 첨부파일 (선택)"
                ref={mailFileInputRef}
                type="file"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => {
                  const fs = Array.from(e.target.files || []);
                  e.target.value = '';
                  if (fs.length) setMailExtraFiles((prev) => [...prev, ...fs]);
                }}
              />
              <div
                className={`pdf-dropzone ${mailDropOver ? 'is-over' : ''}`}
                onClick={() => mailFileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setMailDropOver(true);
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget.contains(e.relatedTarget)) return; // 자식 이동 오발동 방지
                  setMailDropOver(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setMailDropOver(false);
                  const fs = Array.from(e.dataTransfer.files || []);
                  if (fs.length) setMailExtraFiles((prev) => [...prev, ...fs]);
                }}
              >
                <Icon name="plus" className="pdf-dropzone-icon" />
                <span>파일을 끌어다 놓거나 클릭해서 첨부 (여러 개 가능)</span>
              </div>
              {mailExtraFiles.length > 0 && (
                <ul className="mail-extra-list">
                  {mailExtraFiles.map((f, i) => (
                    <li key={`${f.name}-${i}`} className="mail-extra-item">
                      <Icon name="doc" className="mail-extra-ic" />
                      <span className="mail-extra-name" title={f.name}>
                        {f.name}
                      </span>
                      <span className="mail-extra-size">
                        {f.size < 1024 * 1024
                          ? `${Math.max(1, Math.round(f.size / 1024))}KB`
                          : `${(f.size / 1024 / 1024).toFixed(1)}MB`}
                      </span>
                      <button
                        type="button"
                        className="mail-extra-del"
                        onClick={() => setMailExtraFiles((prev) => prev.filter((_, j) => j !== i))}
                        aria-label="첨부 제거"
                        title="제거"
                      >
                        <Icon name="close" className="btn-ic" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="field-hint">도면·사양서 등 추가 첨부 (합계 {MAIL_EXTRA_MAX_MB}MB 이하)</p>
            </div>
            <div className="form-group">
              <label>본문 (이 건만 고쳐 보냅니다)</label>
              <textarea
                className="mail-body-edit"
                rows={8}
                value={mailPreview.bodyText || ''}
                onChange={(e) => setMailPreview((p) => ({ ...p, bodyText: e.target.value }))}
                aria-label="메일 본문"
              />
              <p className="field-hint">
                여기서 고친 글은 이번 발송에만 적용됩니다. 기본 문구는 상단 「메일 본문」에서 수정.
              </p>
            </div>
            {/* 실제로 나갈 모습 그대로 — 본문을 고치면 여기도 바로 따라 바뀐다.
                발신·수신 줄과 명함까지 다 보여야 「이대로 나간다」를 믿을 수 있다 (2026-08-27 대표님). */}
            <div className="form-group">
              <label>발송 미리보기</label>
              <div
                className="mail-body-preview"
                dangerouslySetInnerHTML={{
                  __html: buildMailHtml({
                    to: mailPreview.supplierName,
                    body: mailPreview.bodyText || '',
                    cardName: mailPreview.cardName || '',
                    preview: true, // 브라우저는 cid: 를 모른다 — 파일 경로로 보여 준다
                  }),
                }}
              />
              <p className="field-hint">받는 업체에게 이대로 보입니다.</p>
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setMailPreview(null);
                  setMailExtraFiles([]);
                }}
              >
                취소
              </button>
              <button type="button" className="btn btn-primary" data-no-enter onClick={confirmSendMail}>
                발송
              </button>
            </div>
          </>
        )}
      </Modal>

      {/* 발주 품목 휴지통 */}
      <Modal isOpen={lineTrashOpen} onClose={() => setLineTrashOpen(false)} title="발주 품목 휴지통" size="lg">
        <p className="field-hint">삭제한 품목 행. 복원하면 품목 목록으로 돌아갑니다.</p>
        {(form.deletedItems || []).length === 0 ? (
          <div className="trash-empty">삭제한 품목 없음</div>
        ) : (
          <div className="table-scroll-x">
            <table className="table cards-sm">
              <thead>
                <tr>
                  <th scope="col">품명</th>
                  <th scope="col">규격</th>
                  <th scope="col" style={{ width: 70 }}>
                    수량
                  </th>
                  <th scope="col" style={{ width: 90 }}>
                    단가
                  </th>
                  <th scope="col" style={{ width: 130 }}>
                    삭제일시
                  </th>
                  <th scope="col" className="col-action" style={{ width: 150 }}>
                    작업
                  </th>
                </tr>
              </thead>
              <tbody>
                {(form.deletedItems || []).map((d, i) => {
                  const m = d.itemId ? itemMaster.find((x) => x.id === d.itemId) : null;
                  return (
                    <tr key={`${d.itemId || d.name}-${i}`}>
                      <td data-label="품명">
                        <strong>{(m && m.name) || d.name || '(이름 없음)'}</strong>
                      </td>
                      <td data-label="규격">{(m && m.spec) || d.spec || '-'}</td>
                      <td data-label="수량">{Number(d.qty) ? Number(d.qty).toLocaleString() : '-'}</td>
                      <td data-label="단가">{Number(d.unitPrice) ? Number(d.unitPrice).toLocaleString() : '-'}</td>
                      <td data-label="삭제일시">{d._deletedAt ? fmtDateTime(new Date(d._deletedAt)) : '-'}</td>
                      <td data-label="작업" className="col-action">
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline"
                            onClick={() => restoreDeletedItem(i)}
                            disabled={isReadOnly || cellsLocked}
                            title={cellsLocked ? '결제완료·종결 발주서는 품목을 바꿀 수 없습니다' : ''}
                          >
                            <Icon name="restore" className="btn-ic" />
                            복원
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => purgeDeletedItem(i)}
                            disabled={cellsLocked}
                            title={cellsLocked ? '결제완료·종결 발주서는 품목을 바꿀 수 없습니다' : ''}
                          >
                            <Icon name="trash" className="btn-ic" />
                            영구삭제
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {/* 회신 확인 — 납기 입력 모달 */}
      <Modal isOpen={!!replyModal} onClose={() => setReplyModal(null)} title="회신 확인 — 납기 입력">
        {replyModal && (
          <>
            <p className="field-hint">
              <strong>{replyModal.supplierName}</strong> 업체 회신 확인. 회신받은 납기일을 입력하세요.
            </p>
            <div className="form-group">
              <label>납기일</label>
              <input
                aria-label="납기일"
                type="date"
                value={replyModal.due || ''}
                onChange={(e) => setReplyModal((p) => ({ ...p, due: e.target.value }))}
                autoFocus
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={() => setReplyModal(null)}>
                취소
              </button>
              <button type="button" className="btn btn-primary" onClick={confirmReplyWithDue}>
                회신 확인
              </button>
            </div>
          </>
        )}
      </Modal>

      {/* 결제 요청 — 두 날짜를 함께 정한다. 이 버튼 하나로 마감 리스트와 결제 리스트에
          동시에 오른다 (2026-08-28 대표님). */}
      <Modal isOpen={!!payReqModal} onClose={() => setPayReqModal(null)} title="결제 요청">
        {payReqModal && (
          <>
            <p className="field-hint">
              <strong>{payReqModal.supplierName}</strong> 업체{' '}
              {payReqModal.month ? `${monthLabel(payReqModal.month)} ` : ''}건 결제 요청.{' '}
              <strong>마감 리스트와 결제 리스트에 함께</strong> 올라갑니다.
            </p>
            {payReqModal.termLabel && (
              <p className="field-hint">
                이 구매처의 결제 조건은 <strong>{payReqModal.termLabel}</strong>입니다
                {payReqModal.autoFilled
                  ? ` ${fmtDate(payReqModal.baseDate)} 기준 마감일이 채워져 있습니다. 필요하면 고치세요.`
                  : '.'}
              </p>
            )}
            <div className="form-group">
              <label>마감 달</label>
              <input
                aria-label="마감 달"
                type="month"
                value={payReqModal.closingMonth || ''}
                onChange={(e) => setPayReqModal((p) => ({ ...p, closingMonth: e.target.value }))}
                // 늦게 들어온 몫은 들어온 달이 마감 달 — 고르지 않는다
                readOnly={!!payReqModal.month}
                autoFocus={!payReqModal.month}
              />
              {/* 입고는 8월인데 결제는 9월인 일이 흔하다. 달을 자동으로 정하면 늘 어긋난다 */}
              <p className="field-hint">어느 달 마감에 잡을지 정합니다. 입고 완료일 기준.</p>
            </div>
            <div className="form-group">
              <label>결제 마감일</label>
              <input
                aria-label="결제 마감일"
                type="date"
                value={payReqModal.due || ''}
                onChange={(e) => setPayReqModal((p) => ({ ...p, due: e.target.value }))}
              />
              <p className="field-hint">실제로 돈이 나갈 날입니다. 결제 리스트가 이 날짜로 봅니다.</p>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={() => setPayReqModal(null)}>
                취소
              </button>
              <button type="button" className="btn btn-primary" onClick={confirmPaymentRequest}>
                결제 요청
              </button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
