import { Fragment, useRef, useState, useMemo, useEffect } from 'react';
import Modal from '../../components/common/Modal';
import Icon from '../../components/common/Icon';
import { useDialog } from '../../components/common/useDialog';
import {
  updatePanel,
  uploadDefectPhoto,
  attachDefectPhoto,
  mutatePanelInsp,
  trashDefect,
  countDefectTypeUse,
  moveDefectType,
} from '../../services/productionService';
import { getToday } from '../../utils/dateUtils';
import FileImage from '../../components/common/FileImage';
import { useUploads } from '../../contexts/useUploads';
import ImageLightbox from '../../components/common/ImageLightbox';
import Select from '../../components/common/Select';
import { getBomProjects } from '../../services/bomService';
import { makeBomLink, siblingsForCopy } from '../../domain/panelBom';
import { OVERALL_CFG, AFTER_TURNON, subsOf, dirLocked, missingShipCert } from '../../domain/production';
import { allDefectTypes, setCustomDefectTypes } from '../../domain/defectTypes';
import { syncDefectTypeFields } from '../../domain/qualityFormFields';
import { useDefectTypes } from '../../hooks/useDefectTypes';
import { addDefectType, setDefectTypeHidden } from '../../services/defectTypeService';
import WorkerPicker from '../../components/production/WorkerPicker';
import PhotoMarker from '../../components/production/PhotoMarker';
import { fixStage, newDefectId, defectIndex, stampNow, shortStamp } from '../../domain/workers';
import { isDefect } from '../../domain/defectRule';

// 한국 날짜 — toISOString 은 UTC 라 00~09시 작업이 전날로 남았다 (2026-10-13 점검 10번)
const today = () => getToday();

// 사진이 들어갈 자리에 그대로 얹히는 진행률. 창을 닫아도 업로드는 계속되니
// 「기다리세요」가 아니라 「이 자리에 곧 들어옵니다」를 보여준다.
function PhotoProgress({ pct }) {
  return (
    <div className="defect-ba-uploading" role="status" aria-live="polite">
      <div className="defect-up-bar">
        <div className="defect-up-fill" style={{ width: `${pct || 0}%` }} />
      </div>
      <span className="defect-up-pct">{pct || 0}%</span>
    </div>
  );
}
const mmddDot = (d) => (d ? String(d).slice(5).replace('-', '.') : '');

// 유형 목록 끝의 「새 유형 추가」 — 실제 유형 이름과 겹치지 않는 값
const ADD_TYPE = '__add_defect_type__';
const MANAGE_TYPE = '__manage_defect_type__';

// 조치 단계 배지 — 작업자에게 맡긴 불량이 지금 어디쯤인지 (2026-09-28 대표님 인터뷰)
const STAGE_LABEL = { todo: '조치 중', redo: '다시 조치', wait: '확인 대기', done: '완료' };
function StageBadge({ it }) {
  const st = fixStage(it);
  if (st === 'none') return null;
  return <span className={`defect-stage is-${st}`}>{STAGE_LABEL[st]}</span>;
}

function getInsp(p) {
  return p.검수 || { 공정작업자: {}, 차1: { 공정비고: {} }, 차2: { 공정비고: {} } };
}

// 판넬 상세/편집 — 변경 즉시 저장. canEdit=false(일반직원)면 조회 전용.
export default function ProductionPanelModal({
  panel: p,
  panels = [], // 같은 프로젝트의 다른 호기에 BOM 연결을 복사할 때 쓴다
  canEdit,
  canDefect = canEdit,
  checkerName = '',
  onClose,
  mode = 'info',
  part = null,
  workers = [], // 작업자 명단(사용 중) — 불량을 맡길 사람을 여기서 고른다 (2026-09-28 대표님)
  sub = '', // MP 하위 항목 칸(PLC…)에서 열었으면 그 항목 — 새 MP 불량의 기본값 (2026-09-28 A안)
  inline = false, // 창(모달) 대신 페이지 안에 그린다 — 불량 메뉴 「등록」 탭 (2026-10-20 생산 메뉴 분리)
}) {
  const insp = getInsp(p);
  const { toast, confirm } = useDialog();
  const { runUpload } = useUploads();
  // 불량 사진 촬영/첨부 — 하나의 숨은 input을 공유, 대상(부품·차수·행)을 ref에 보관
  const photoInputRef = useRef(null);
  const photoTargetRef = useRef(null); // { part, round, index|null(null=새 행 추가) }
  // 사진이 들어갈 자리마다 진행률을 따로 둔다 — 여러 장을 동시에 올려도 각자 보인다.
  // 모달을 닫아도 업로드는 전역(UploadProvider)에서 계속되고, 끝나면 스스로 저장한다.
  const [upSlots, setUpSlots] = useState({}); // { '부품|차수|번호|종류': 0~100 }
  const slotKey = (part, round, index, kind) => `${part}|${round}|${index ?? 'new'}|${kind || '사진'}`;
  const [viewerIndex, setViewerIndex] = useState(null);
  // 작업자 고르기 — 무엇을 위해 여는지: 새 불량(사진/사진 없이) · 이미 있는 불량의 작업자 바꾸기 · BOX 작업자
  // (2026-09-28 대표님 「검수자가 작업자 등록할때 모달로 선택」 · 「불량마다 직접 고름」)
  const [pickFor, setPickFor] = useState(null);
  // MP 불량은 어느 항목(MAIN·PLC·I/O…)의 것인지 함께 적는다 — 대장·집계에 「MP · PLC」로 남는다
  // P/W BOX 는 층(1층·2층·3층)을 같은 자리에 적는다 (2026-10-20 대표님)
  const subOf = (part) => (subsOf(part) ? { 하위: sub || '' } : {});
  // 불량 유형 — 기본 12종 + 현장에서 더한 것. 검수자(생산 권한)는 목록 끝에서 새 유형을 더한다
  // (2026-09-28 대표님 「불량 유형 추가도 검수자가 가능하게 하고 집계랑 자동연동」)
  const defectTypes = useDefectTypes();
  const [addTypeFor, setAddTypeFor] = useState(null); // { part, round, id, index }
  const [typeName, setTypeName] = useState('');
  const [addingType, setAddingType] = useState(false);
  // 유형 지우기 창 — 지운 유형은 고르는 목록에서만 빠지고 지난 불량·집계는 그대로 (2026-10-16 대표님)
  const [manageTypes, setManageTypes] = useState(false);
  const pickTypes = defectTypes.filter((t) => !t.hidden);
  async function toggleTypeHidden(t, hide) {
    try {
      await setDefectTypeHidden(t.key, hide, checkerName);
      toast(
        hide ? `「${t.label}」 유형을 지웠습니다 — 아래에서 되살릴 수 있습니다` : `「${t.label}」 유형을 되살렸습니다`,
        'success',
      );
    } catch {
      toast('저장하지 못했습니다', 'error', 0);
    }
  }
  // 이미 불량에 쓰인 유형은 옮길 유형을 골라야 지운다 — 그 불량들을 고른 유형으로 바꾼 뒤 목록에서 뺀다
  // (2026-10-16 대표님 「기존에 등록되어있는 불량 유형을 삭제하는경우 다른 유형을 선택해야 삭제가 가능하게」)
  const [delType, setDelType] = useState(null); // { t, uses: null(세는 중)|숫자 }
  const [moveTo, setMoveTo] = useState('');
  async function askDeleteType(t) {
    setMoveTo('');
    setDelType({ t, uses: null });
    try {
      const uses = await countDefectTypeUse(t.label);
      setDelType((cur) => (cur?.t.key === t.key ? { t, uses } : cur));
    } catch {
      setDelType(null);
      toast('불량 기록을 읽지 못했습니다', 'error', 0);
    }
  }
  function runDeleteType() {
    const { t, uses } = delType;
    const to = moveTo;
    setDelType(null);
    if (!uses) {
      toggleTypeHidden(t, true);
      return;
    }
    // 여러 호기를 고치니 창은 바로 닫고 뒤에서 — 끝나면 결과만 알린다
    (async () => {
      try {
        const n = await moveDefectType(t.label, to);
        await setDefectTypeHidden(t.key, true, checkerName);
        toast(`「${t.label}」 불량 ${n}건을 「${to}」(으)로 옮기고 유형을 지웠습니다`, 'success', 0);
      } catch (err) {
        console.error(err);
        toast(`「${t.label}」 유형을 지우지 못했습니다 — 옮기다 멈췄을 수 있으니 다시 해 주세요`, 'error', 0);
      }
    })();
  } // { type: 'add-photo'|'add-plain'|'item'|'box', part, round, index }

  // 이 판넬에 달린 불량 사진을 차수·부품 순서대로 한 줄로 모은다.
  // 자료실과 같은 라이트박스를 쓰므로 { downloadURL, name } 모양으로 맞춘다.
  const photos = useMemo(() => {
    const insp = getInsp(p);
    const out = [];
    [1, 2].forEach((n) => {
      const 공정 = insp[`차${n}`]?.공정비고 || {};
      Object.keys(공정).forEach((box) => {
        (공정[box]?.항목 || []).forEach((it, i) => {
          if (it.사진) out.push({ downloadURL: it.사진, name: `${n}차 · ${box} · ${i + 1}번 등록` });
          if (it.조치사진) out.push({ downloadURL: it.조치사진, name: `${n}차 · ${box} · ${i + 1}번 조치` });
        });
      });
    });
    return out;
  }, [p]);

  const openPhoto = (url) => {
    const i = photos.findIndex((x) => x.downloadURL === url);
    setViewerIndex(i >= 0 ? i : 0);
  };

  const save = (patch) => {
    if (!canEdit) return;
    updatePanel(p.id, patch)
      .then((sync) => {
        // 부적합 실적에 새 줄이 생겼을 때만 알린다(갱신은 조용히 — 셀 편집마다 토스트가 뜨면 시끄럽다)
        if (sync === 'created') toast('품질보증 「부적합 실적」에 등록되었습니다.', 'success', 0);
      })
      .catch((err) =>
        toast(
          err?.ncrSync
            ? '저장은 됐지만 품질보증 연동에 실패했습니다. 품질보증 화면을 열면 다시 시도합니다.'
            : '저장 중 오류가 발생했습니다',
          'error',
          0,
        ),
      );
  };
  // 불량·검수 칸은 «서버의 최신 값»을 읽어 고치고, 그사이 누가 고쳤으면 새 값으로 다시 고친다.
  // 전에는 화면이 들고 있던 값(최대 몇 초 늦은)으로 검수 전체를 덮어써, 그사이 작업자가 올린 조치 사진·
  // 다른 검수자의 확인이 지워졌다 (2026-10-13 대표님 「조치하고 추가제안까지」 · 점검 3·4번)
  const saveFresh = (part, mut, opts) =>
    mutatePanelInsp(p.id, part, mut, opts)
      .then((sync) => {
        if (sync === 'created') toast('품질보증 「부적합 실적」에 등록되었습니다.', 'success', 0);
      })
      .catch((err) =>
        toast(
          err?.ncrSync
            ? '저장은 됐지만 품질보증 연동에 실패했습니다. 품질보증 화면을 열면 다시 시도합니다.'
            : err?.message || '저장 중 오류가 발생했습니다',
          'error',
          0,
        ),
      );
  const saveInsp = (mut) => {
    if (!canEdit) return;
    saveFresh(null, (n) => {
      mut(n);
    });
  };
  // 불량항목 변경 시 검수(insp) + 부품상태(자동 불량/완료) + 검수자를 함께 저장
  const saveInspDerive = (part, mut) => {
    if (!canDefect) return; // 불량·조치는 현장 공용 아이디도 쓸 수 있다
    // 박스 상태 = 자재입고+불량 종합 자동산출 (매트릭스와 동일 규칙) — mutatePanelInsp 가 최신 값으로 센다
    saveFresh(
      part,
      (n) => {
        mut(n);
      },
      { checker: checkerName },
    );
  };

  function openCamera(part, round, index = null, kind = '사진', worker = '', id = '') {
    photoTargetRef.current = { part, round, index, kind, worker, id, sub: subsOf(part) ? sub : '' };
    photoInputRef.current?.click();
  }
  // 불량 사진은 올리기 전에 표시 창을 거친다 — 동그라미·화살표로 불량 자리를 짚는다
  // (2026-09-28 대표님 「불량사진 등록 할때 표시가능하게」). 조치 사진은 바로 올린다.
  const [marking, setMarking] = useState(null); // { file, target }
  function handlePhoto(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    const target = photoTargetRef.current;
    if (!file || !target) return;
    if (target.kind === '사진') {
      setMarking({ file, target });
      return;
    }
    startUpload(file, target);
  }

  function startUpload(file, target) {
    const { part, round, index, kind, worker = '', id = '', sub: subKey = '' } = target;
    // 진행률 자리도 번호로 — 앞 불량을 지워도 진행률이 다른 카드로 옮겨 가지 않는다 (D1)
    const key = slotKey(part, round, index == null ? null : id || index, kind);
    const panelId = p.id;
    setUpSlots((m) => ({ ...m, [key]: 0 }));

    // 화면(모달)이 닫혀도 이어지도록 전역 업로드에 맡긴다.
    // 끝난 뒤 저장도 화면 상태가 아니라 저장된 최신 문서를 읽어 붙인다.
    runUpload(file.name || '불량 사진', (onProgress) =>
      uploadDefectPhoto(file, (pct) => {
        onProgress(pct);
        setUpSlots((m) => (key in m ? { ...m, [key]: pct } : m));
      }),
    )
      .then((url) =>
        attachDefectPhoto(panelId, {
          part,
          round,
          index,
          kind,
          url,
          checkerName,
          today: today(),
          worker: index == null ? worker : '',
          id,
          sub: index == null ? subKey : '',
        }),
      )
      .catch((err) =>
        err?.ncrSync
          ? toast('저장했습니다. 품질보증 연동만 늦어졌습니다 — 품질보증 화면을 열면 다시 맞춥니다.', 'success', 0)
          : toast('사진 업로드에 실패했습니다. 다시 시도해 주세요.', 'error', 0),
      )
      .finally(() =>
        setUpSlots((m) => {
          const n = { ...m };
          delete n[key];
          return n;
        }),
      );
  }

  // 작업자를 골랐을 때 — 무엇을 위해 열었는지(pickFor)에 따라
  function onPickWorker(name) {
    const f = pickFor;
    setPickFor(null);
    if (!f) return;
    // BOX 작업자 칸이 비어 있으면 처음 맡긴 사람으로 채운다 — 「불량 없음」·작업자 통계가 이 칸을 본다
    const fillBox = (n) => {
      if (!n.공정작업자) n.공정작업자 = {};
      if (!n.공정작업자[f.part]) n.공정작업자[f.part] = name;
    };
    const secOf = (n) => {
      if (!n[`차${f.round}`]) n[`차${f.round}`] = { 공정비고: {} };
      if (!n[`차${f.round}`].공정비고) n[`차${f.round}`].공정비고 = {};
      if (!n[`차${f.round}`].공정비고[f.part]) n[`차${f.round}`].공정비고[f.part] = { 항목: [] };
      return n[`차${f.round}`].공정비고[f.part];
    };
    if (f.type === 'box') {
      saveInsp((n) => {
        if (!n.공정작업자) n.공정작업자 = {};
        n.공정작업자[f.part] = name;
      });
    } else if (f.type === 'add-photo') {
      // 이 클릭(사용자 동작) 안에서 바로 카메라를 연다 — 늦게 열면 브라우저가 막는다
      if (!insp.공정작업자?.[f.part]) saveInsp(fillBox);
      openCamera(f.part, f.round, null, '사진', name);
    } else if (f.type === 'add-plain') {
      saveInspDerive(f.part, (n) => {
        fillBox(n);
        const sec = secOf(n);
        sec.불량없음 = false; // 불량을 등록하면 「불량 없음」은 성립하지 않는다
        if (sec.층불량없음 && sub) delete sec.층불량없음[sub]; // 그 층도
        sec.항목.push({
          id: newDefectId(),
          내용: '',
          유형: '',
          완료: false,
          검수자: checkerName,
          일자: today(),
          등록일시: stampNow(),
          작업자: name,
          ...subOf(f.part),
        });
      });
    } else if (f.type === 'item') {
      saveInspDerive(f.part, (n) => {
        const list = secOf(n).항목;
        const x = list[defectIndex(list, { id: f.id, index: f.index })];
        if (!x || x.작업자 === name) return;
        // 번호 없는 옛 불량이면 지금 번호를 단다 — 이후 조치·확인이 순번이 아니라 번호로 찾게 (점검 8번)
        if (!x.id) x.id = newDefectId();
        x.작업자 = name;
        // 사람이 바뀌면 앞사람의 조치 단계는 무효 — 새 사람이 처음부터
        x.확인대기 = false;
        delete x.다시;
        delete x.조치사진;
        delete x.조치자;
        delete x.조치일;
      });
    }
  }

  // 새 유형 저장 → 이 불량에 바로 적용. 설정 구독이 돌아오기 전에 집계가 돌므로 공용 목록에 먼저 넣는다 —
  // 안 그러면 방금 고른 유형이 품질 대장에 「유형 미지정」으로 한 번 잡힌다.
  async function saveNewType(e) {
    e.preventDefault();
    const f = addTypeFor;
    const name = typeName.trim();
    if (!f || !name) return;
    setAddingType(true);
    try {
      const t = await addDefectType(name, checkerName);
      if (!t) {
        toast(`「${name}」은(는) 이미 있는 유형입니다 — 목록에서 고르세요`, 'error');
        return;
      }
      setCustomDefectTypes([...allDefectTypes().filter((x) => x.key.startsWith('defectX')), t]);
      syncDefectTypeFields();
      saveInspDerive(f.part, (n) => {
        const list = n[`차${f.round}`]?.공정비고?.[f.part]?.항목 || [];
        const x = list[defectIndex(list, { id: f.id, index: f.index })];
        if (x) x.유형 = t.label;
      });
      setAddTypeFor(null);
      toast(`「${t.label}」 유형을 더했습니다 — 품질 집계에도 바로 잡힙니다`, 'success');
    } catch (err) {
      console.error(err);
      toast('유형을 저장하지 못했습니다', 'error', 0);
    } finally {
      setAddingType(false);
    }
  }

  const oc = OVERALL_CFG[p.overallStatus] || OVERALL_CFG['대기중'];

  // ── BOM 연결 — 이 호기가 어느 BOM(프로젝트·타입)을 쓰는지 (2026-09-03 대표님) ──
  // 한 번 정해 두면 BOX 마다 버튼 한 번에 맞는 구성품이 열린다. BOX 는 판넬과 BOM 이
  // 같은 이름을 써서 대응표가 필요 없다.
  const [bomProjects, setBomProjects] = useState([]);
  useEffect(() => {
    getBomProjects()
      .then((list) => setBomProjects(list || []))
      .catch(() => setBomProjects([]));
  }, []);
  const link = p.bomLink || null;
  const copyTargets = useMemo(() => (link ? siblingsForCopy(panels, p) : []), [panels, p, link]);

  const setLink = (projectId, variantKey) => {
    const proj = bomProjects.find((x) => x.id === projectId);
    if (!proj) {
      save({ bomLink: null });
      return;
    }
    const v = (proj.variants || []).find((x) => x.key === variantKey);
    save({
      bomLink: makeBomLink({
        projectId: proj.id,
        projectName: proj.name,
        variantKey: v ? v.key : '',
        variantLabel: v ? v.label : '',
      }),
    });
  };

  // 같은 프로젝트의 다른 호기에 같은 연결을 — 호기 여덟 개면 여덟 번 고르지 않게
  const copyLinkToSiblings = async () => {
    if (!link || copyTargets.length === 0) return;
    // 여러 호기를 한꺼번에 바꾸는 일이라 한 번 되묻는다
    if (!(await confirm(`같은 회사의 다른 호기 ${copyTargets.length}개에 이 BOM 연결을 복사하시겠습니까?`))) return;
    try {
      await Promise.all(copyTargets.map((q) => updatePanel(q.id, { bomLink: link })));
      toast(`${copyTargets.length}개 호기에 연결을 복사했습니다`, 'success');
    } catch {
      toast('연결 복사 중 오류가 발생했습니다', 'error');
    }
  };

  const field = (label, key, type = 'text') => (
    <div className="pm-field" key={key}>
      <label>{label}</label>
      <input
        type={type}
        defaultValue={p[key] || ''}
        disabled={!canEdit}
        onBlur={(e) => {
          if (e.target.value !== (p[key] || '')) save({ [key]: e.target.value });
        }}
      />
    </div>
  );

  const defectBlock = (part, round) => {
    const sec = insp[`차${round}`]?.공정비고?.[part] || { 항목: [] };
    const items = sec.항목 || [];
    // 불량마다 작업자를 고르므로 등록은 늘 열려 있다 — 고른 사람이 BOX 작업자 칸이 비어 있으면 거기도 채운다.
    // 「불량 없음」만은 예전처럼 BOX 작업자가 있어야 체크된다 (대표님 지시 — 누가 만든 BOX 인지 남긴다)
    const workerName = insp.공정작업자?.[part] || '';
    const canAdd = canDefect;
    const canNone = canDefect && !!workerName;
    const mutSec = (mut) =>
      saveInspDerive(part, (n) => {
        if (!n[`차${round}`]) n[`차${round}`] = { 공정비고: {} };
        if (!n[`차${round}`].공정비고) n[`차${round}`].공정비고 = {};
        if (!n[`차${round}`].공정비고[part]) n[`차${round}`].공정비고[part] = { 항목: [] };
        mut(n[`차${round}`].공정비고[part]);
      });
    // 저장 직전의 목록에서 그 불량 자리 — 번호로 찾는다(D1·D2). 옛 불량은 순번
    const at = (s, it, i) => defectIndex(s.항목, { id: it.id, index: i });
    const withItem = (s, it, i, fn) => {
      const x = s.항목[at(s, it, i)];
      if (x) fn(x);
    };
    if (items.length === 0 && (round === 2 || !canDefect)) return null; // 1차는 「불량 없음」 체크가 있어 늘 보인다
    return (
      <div key={round}>
        <div className="defect-round-label">
          {round}차 불량
          {subsOf(part) && items.some((it) => isDefect(it) && !it.하위 && !it.완료) && (
            <em className="defect-untyped-warn">
              {part === 'MP'
                ? '항목(MAIN·PLC…)을 고르지 않은 불량이 있습니다 — 어느 부위 불량인지 남지 않습니다'
                : '층을 고르지 않은 불량이 있습니다 — 어느 층 불량인지 남지 않습니다'}
            </em>
          )}
          {items.some((it) => isDefect(it) && !it.유형) && (
            <em className="defect-untyped-warn">유형을 고르지 않은 건이 있습니다 — 분포 집계에서 빠집니다</em>
          )}
        </div>
        <div className="defect-list">
          {items.map((it, i) =>
            // MP 항목 칸에서 열었으면 그 항목 불량(+ 항목을 아직 안 정한 옛 불량)만 — 원래 순번 i 는 그대로 쓴다
            // (2026-10-16 대표님 「Mp 항목선택은 안에서 하지말고 밖으로 빼서」)
            subsOf(part) && sub && it.하위 && it.하위 !== sub ? null : (
              // 카드는 불량 번호로 묶는다 — 순번으로 묶으면 앞 불량을 지웠을 때 다음 카드가 지운 불량의
              // 입력칸을 이어받아 지운 글자가 남아 보이고, 눌렀다 떼면 그 글자가 저장됐다 (D1)
              <div className={`defect-card ${it.완료 ? 'done' : ''}`} key={it.id || `i${i}`}>
                {/* 상단: 완료 체크 + 내용 + 삭제 */}
                <div className="defect-card-top">
                  <input
                    type="checkbox"
                    checked={!!it.완료}
                    disabled={!canDefect}
                    onChange={async (e) => {
                      // 화면 값은 «누른 그 순간» 잡아 둔다 — 저장은 서버 최신 값을 읽은 뒤에 고치는데, 그사이
                      // 화면이 옛 값으로 되돌아가 e.target 을 늦게 읽으면 빈 값이 저장됐다 (2026-10-14 「유형클릭이 안됨」)
                      const checked = e.target.checked;
                      // 유형을 안 고른 불량은 끝낼 수 없다 — 분포 집계에서 빠진다 (2026-10-16 대표님 「불량 유형 선택 안하면 안넘어가지게」)
                      if (checked && isDefect(it) && !it.유형) {
                        toast('불량 유형을 먼저 골라 주세요', 'error');
                        e.target
                          .closest('.defect-card-top')
                          ?.querySelector('.defect-type-pick button, .defect-type-pick select')
                          ?.focus();
                        return;
                      }
                      // 작업자에게 맡긴 불량을 조치 사진 없이 끝내려 하면 한 번 묻는다 — 조치한 적 없는 불량이
                      // 「완료」로 넘어가 작업자 목록에서 사라졌다 (2026-10-20 대표님 231호기 L/D 아이마킹)
                      if (
                        checked &&
                        it.작업자 &&
                        !it.조치사진 &&
                        !(await confirm({
                          title: '조치 사진 없음',
                          message: `${it.작업자}의 조치 사진이 아직 없습니다. 그래도 완료로 넘길까요?`,
                        }))
                      )
                        return;
                      mutSec((s) => {
                        const x = s.항목[at(s, it, i)];
                        if (!x) return;
                        x.완료 = checked;
                        // 등록자(검수자)는 그대로 두고 조치한 사람을 따로 남긴다 —
                        // 예전에는 완료를 누르면 등록자 이름이 조치자로 덮여 누가 올렸는지 사라졌다.
                        // 작업자에게 맡긴 불량은 조치자 = 작업자 그대로, 체크 = 검수자 «확인» (2026-09-28)
                        if (checked) {
                          if (!x.작업자 || !x.조치자) x.조치자 = checkerName;
                          if (!x.조치일시) x.조치일시 = stampNow(); // 조치 시각 (2026-10-29)
                          if (x.작업자) {
                            x.확인대기 = false;
                            delete x.다시;
                            x.확인자 = checkerName;
                            x.확인일 = today();
                          }
                        } else {
                          // 완료를 풀면 확인 흔적도 지운다 — 남으면 «확인됨»처럼 읽혔다. 작업자가 조치 사진을 올린
                          // 불량이면 다시 검수자 확인 대기로 (2026-10-14 점검 23번)
                          delete x.확인자;
                          delete x.확인일;
                          if (x.작업자 && x.조치사진) x.확인대기 = true;
                        }
                      });
                    }}
                  />
                  {subsOf(part) && !(sub && it.하위 === sub) && (
                    <span className={`defect-pick defect-sub ${it.하위 ? '' : 'is-empty'}`}>
                      <Select
                        value={it.하위 || ''}
                        disabled={!canDefect}
                        ariaLabel={part === 'MP' ? 'MP 하위 항목' : 'P/W BOX 층'}
                        placeholder={part === 'MP' ? '항목 선택 *' : '층 선택 *'}
                        options={subsOf(part).map((k) => ({ value: k, label: k }))}
                        onChange={(v) => mutSec((s) => withItem(s, it, i, (x) => (x.하위 = v)))}
                      />
                    </span>
                  )}
                  {/* 앱 공용 선택 상자 — OS 기본 목록이 다른 화면과 달리 투박했고 긴 이름이 잘렸다
                      (2026-10-29 대표님 「펼쳐지는 목록 디자인이 투박함」 · 「글도짤림」) */}
                  <span
                    className={`defect-pick defect-type-pick ${it.유형 ? '' : 'is-empty'}`}
                    data-need-type={isDefect(it) && !it.유형 && it.일자 === today() ? '1' : undefined}
                  >
                    <Select
                      value={it.유형 || ''}
                      disabled={!canDefect}
                      ariaLabel="불량 유형"
                      placeholder="유형 선택 *"
                      options={[
                        ...pickTypes.map((t) => ({ value: t.label, label: t.label })),
                        // 목록에 없는 옛 이름으로 적힌 불량 — 고른 값이 빈칸으로 보이지 않게
                        ...(it.유형 && !pickTypes.some((t) => t.label === it.유형)
                          ? [{ value: it.유형, label: it.유형 }]
                          : []),
                        ...(canEdit
                          ? [
                              { value: ADD_TYPE, label: '＋ 새 유형 추가…' },
                              { value: MANAGE_TYPE, label: '－ 유형 삭제…' },
                            ]
                          : []),
                      ]}
                      onChange={(v) => {
                        if (v === MANAGE_TYPE) {
                          setManageTypes(true);
                          return;
                        }
                        if (v === ADD_TYPE) {
                          setTypeName('');
                          setAddTypeFor({ part, round, id: it.id, index: i });
                          return;
                        }
                        mutSec((s) => withItem(s, it, i, (x) => (x.유형 = v)));
                      }}
                    />
                  </span>
                  <input
                    type="text"
                    defaultValue={it.내용 || ''}
                    placeholder="불량 내용…"
                    disabled={!canDefect}
                    onBlur={(e) => {
                      const v = e.target.value;
                      if (v !== (it.내용 || '')) mutSec((s) => withItem(s, it, i, (x) => (x.내용 = v)));
                    }}
                  />
                  {canEdit && (
                    <button
                      className="defect-del"
                      disabled={!canDefect}
                      onClick={async () => {
                        // 묻고 지우고, 휴지통에 한 벌 담는다 — 생산현황 휴지통에서 되살릴 수 있다 (점검 9번)
                        const what = it.내용 || it.유형 || (it.사진 ? '사진 불량' : '빈 불량');
                        if (
                          isDefect(it) &&
                          !(await confirm(
                            `${round}차 ${part} 불량 「${what}」을(를) 지울까요?\n휴지통에서 되살릴 수 있습니다.`,
                          ))
                        )
                          return;
                        if (isDefect(it))
                          await trashDefect(p, { round, box: part, item: it, index: i }, checkerName).catch(() => null);
                        mutSec((s) => {
                          const k = at(s, it, i);
                          if (k >= 0) s.항목.splice(k, 1);
                        });
                      }}
                      aria-label="삭제"
                    >
                      <Icon name="trash" />
                    </button>
                  )}
                </div>
                {/* 맡은 작업자와 조치 단계 — 작업자에게 맡긴 불량만 (옛 불량은 작업자가 없다) */}
                {(it.작업자 || canDefect) && (
                  <div className="defect-owner">
                    <button
                      type="button"
                      className={`defect-worker-chip${it.작업자 ? '' : ' is-empty'}`}
                      disabled={!canDefect || it.완료}
                      onClick={() => setPickFor({ type: 'item', part, round, index: i, id: it.id })}
                      title={it.완료 ? '끝난 불량입니다' : '작업자 바꾸기'}
                    >
                      <Icon name="user" />
                      {it.작업자 || '작업자 지정'}
                    </button>
                    {it.작업자 && <StageBadge it={it} />}
                  </div>
                )}
                {/* 하단 좌우 2칸: 등록(올린 사람) / 조치(처리한 사람) */}
                <div className="defect-ba">
                  <div className="defect-ba-col before">
                    <div className="defect-ba-head">
                      등록{it.검수자 ? ` · ${it.검수자}` : ''}
                      {shortStamp(it.등록일시 || it.일자) && (
                        <span className="defect-ba-at">{shortStamp(it.등록일시 || it.일자)}</span>
                      )}
                    </div>
                    {upSlots[slotKey(part, round, it.id || i, '사진')] !== undefined ? (
                      <PhotoProgress pct={upSlots[slotKey(part, round, it.id || i, '사진')]} />
                    ) : it.사진 ? (
                      <div className="defect-ba-photo-wrap">
                        <FileImage
                          loading="lazy"
                          className="defect-ba-photo"
                          src={it.사진}
                          alt="등록 사진"
                          onClick={() => openPhoto(it.사진)}
                        />
                        {canDefect && (
                          <button
                            type="button"
                            className="defect-photo-del"
                            aria-label="등록 사진 삭제"
                            title="사진 삭제"
                            onClick={async () => {
                              // 내용·유형 없이 사진만 있던 불량이면, 지우는 순간 «빈 칸»이 되어 집계·작업자 할 일에서
                              // 빠진다 — 그냥 사라진 줄로 보이지 않게 먼저 알린다 (점검 3번)
                              if (
                                !isDefect({ ...it, 사진: '' }) &&
                                !(await confirm(
                                  '이 불량은 내용·유형이 없어 사진을 지우면 빈 칸이 됩니다.\n불량현황·작업자 할 일에서 빠집니다. 지울까요?',
                                ))
                              )
                                return;
                              mutSec((x) => withItem(x, it, i, (y) => delete y.사진));
                            }}
                          >
                            <Icon name="close" />
                          </button>
                        )}
                      </div>
                    ) : canDefect ? (
                      <button
                        className="defect-ba-add before"
                        onClick={() => openCamera(part, round, i, '사진', '', it.id)}
                      >
                        <Icon name="image" className="btn-ic" />
                        등록 사진
                      </button>
                    ) : (
                      <div className="defect-ba-empty">사진 없음</div>
                    )}
                  </div>
                  <div className="defect-ba-col after">
                    <div className="defect-ba-head">
                      조치{it.조치자 || (it.완료 && it.검수자) ? ` · ${it.조치자 || it.검수자}` : ''}
                      {(it.조치사진 || it.완료) && shortStamp(it.조치일시 || it.조치일) && (
                        <span className="defect-ba-at">{shortStamp(it.조치일시 || it.조치일)}</span>
                      )}
                    </div>
                    {upSlots[slotKey(part, round, it.id || i, '조치사진')] !== undefined ? (
                      <PhotoProgress pct={upSlots[slotKey(part, round, it.id || i, '조치사진')]} />
                    ) : it.조치사진 ? (
                      <div className="defect-ba-photo-wrap">
                        <FileImage
                          loading="lazy"
                          className="defect-ba-photo"
                          src={it.조치사진}
                          alt="조치 사진"
                          onClick={() => openPhoto(it.조치사진)}
                        />
                        {canDefect && (
                          <button
                            type="button"
                            className="defect-photo-del"
                            aria-label="조치 사진 삭제"
                            title="사진 삭제"
                            onClick={() =>
                              mutSec((x) =>
                                withItem(x, it, i, (y) => {
                                  // 사진만 지우고 「확인 대기」가 남으면 사진 없는 확인 대기가 된다 (점검 7번)
                                  delete y.조치사진;
                                  delete y.조치일;
                                  y.확인대기 = false;
                                  // 확인까지 끝난 불량이면 완료도 푼다 — 조치 근거 없이 「완료」로 남아
                                  // 작업자 목록에서 사라졌다 (2026-10-20 대표님 231호기 L/D)
                                  if (y.작업자 && y.완료) {
                                    y.완료 = false;
                                    delete y.확인자;
                                    delete y.확인일;
                                  }
                                }),
                              )
                            }
                          >
                            <Icon name="close" />
                          </button>
                        )}
                      </div>
                    ) : canDefect ? (
                      <button
                        className="defect-ba-add after"
                        onClick={() => openCamera(part, round, i, '조치사진', '', it.id)}
                      >
                        <Icon name="image" className="btn-ic" />
                        조치 사진
                      </button>
                    ) : (
                      <div className="defect-ba-empty">사진 없음</div>
                    )}
                  </div>
                </div>
              </div>
            ),
          )}
          {canDefect && (
            <div className="defect-add-row">
              <button
                className="defect-add"
                disabled={!canAdd}
                // BOX 작업자가 있으면 그 사람으로 바로 — 다른 사람이면 카드의 작업자 칩으로 바꾼다
                // (2026-09-28 대표님 「작업자를 선택 했는데 불량사진 등록할때 또 작업자를 선택해?」)
                onClick={() =>
                  workerName
                    ? openCamera(part, round, null, '사진', workerName)
                    : setPickFor({ type: 'add-photo', part, round })
                }
              >
                <Icon name="image" className="btn-ic" /> {`${round}차 불량 추가 (사진 촬영)`}
              </button>
              <button
                className="defect-add-plain"
                disabled={!canAdd}
                onClick={() =>
                  workerName
                    ? mutSec((s) => {
                        s.불량없음 = false; // 불량을 등록하면 「불량 없음」은 성립하지 않는다
                        if (s.층불량없음 && sub) delete s.층불량없음[sub]; // 그 층도
                        s.항목.push({
                          id: newDefectId(),
                          ...subOf(part),
                          내용: '',
                          유형: '',
                          완료: false,
                          검수자: checkerName,
                          일자: today(),
                          등록일시: stampNow(),
                          작업자: workerName,
                        });
                      })
                    : setPickFor({ type: 'add-plain', part, round })
                }
              >
                사진 없이
              </button>
            </div>
          )}
          {/* 사진으로 새 불량을 올리는 중 — 현장 회선이 느리면 몇 초 걸려, 눌렀는지 모르고 또 찍었다 (점검 18번) */}
          {upSlots[slotKey(part, round, null, '사진')] !== undefined && (
            <PhotoProgress pct={upSlots[slotKey(part, round, null, '사진')]} />
          )}
          {/* 「불량 없음」 — 들여다봤고 불량이 없다는 표시.
              이걸 체크해야 박스가 완료로 넘어간다. 자재만 들어온 상태는 완료가 아니다.
              (2026-08-22 대표님: 상태는 불량 확인까지 되어야 완료) */}
          {/* P/W BOX 층 — 층마다 「불량 없음」. 세 층이 다 끝나야 BOX 가 검수완료 (2026-10-20 대표님) */}
          {canDefect &&
            round === 1 &&
            part === 'P/W BOX' &&
            sub &&
            (() => {
              const floorItems = items.filter((it) => isDefect(it) && it.하위 === sub);
              const rec = sec.층불량없음?.[sub];
              return (
                <label className={`defect-none-row${floorItems.length > 0 ? ' is-disabled' : ''}`}>
                  <input
                    type="checkbox"
                    checked={!!rec && floorItems.length === 0}
                    disabled={!canNone || floorItems.length > 0}
                    onChange={(e) => {
                      const checked = e.target.checked; // 누른 순간의 값
                      mutSec((x) => {
                        x.층불량없음 = { ...(x.층불량없음 || {}) };
                        if (checked) x.층불량없음[sub] = { 확인자: checkerName, 확인일자: today() };
                        else delete x.층불량없음[sub];
                      });
                    }}
                  />
                  <span>
                    {sub} 불량 없음
                    <em>
                      {floorItems.length > 0
                        ? '이 층에 등록된 불량이 있어 체크할 수 없습니다'
                        : rec
                          ? `${rec.확인자 || ''} · ${rec.확인일자 || ''}`
                          : '확인 후 체크 — 세 층이 다 끝나면 P/W BOX 가 검수완료됩니다'}
                    </em>
                  </span>
                </label>
              );
            })()}
          {canDefect && round === 1 && !(part === 'P/W BOX' && sub) && (
            <label className={`defect-none-row${items.length > 0 ? ' is-disabled' : ''}`}>
              <input
                type="checkbox"
                checked={!!sec.불량없음 && items.length === 0}
                disabled={!canNone || items.length > 0}
                onChange={(e) => {
                  const checked = e.target.checked; // 누른 순간의 값
                  mutSec((x) => {
                    x.불량없음 = checked;
                    if (checked) {
                      x.확인자 = checkerName;
                      x.확인일자 = today();
                    }
                  });
                }}
              />
              <span>
                불량 없음
                <em>
                  {items.length > 0
                    ? '등록된 불량이 있어 체크할 수 없습니다'
                    : sec.불량없음
                      ? `${sec.확인자 || ''} · ${sec.확인일자 || ''}`
                      : '확인 후 체크하면 이 박스가 완료됩니다'}
                </em>
              </span>
            </label>
          )}
        </div>
      </div>
    );
  };

  const title =
    mode === 'defect'
      ? `${p.프로젝트 || '호기'} ${part || ''}${subsOf(part) && sub ? ` · ${sub}` : ''} · 불량`
      : `${p.프로젝트 || '호기'}${p.호기 ? ' ' + p.호기 : ''}`;

  // 오늘 올린 불량에 유형이 비어 있으면 창이 닫히지 않는다 — 내용은 비워도 된다. 예전 불량은 막지 않는다
  // (2026-10-16 대표님 「이전껀 어쩔수없고 불량 유형 선택 안하면 안넘어가지게 해줘 우측에 상세 내용은 안써도 상관없음」)
  const untypedToday =
    mode === 'defect' && canDefect && part
      ? [1, 2].flatMap((r) =>
          (insp[`차${r}`]?.공정비고?.[part]?.항목 || []).filter(
            (it) =>
              isDefect(it) && !it.유형 && it.일자 === today() && !(subsOf(part) && sub && it.하위 && it.하위 !== sub),
          ),
        ).length
      : 0;
  const closeGuarded = () => {
    if (untypedToday > 0) {
      toast(`유형을 고르지 않은 불량이 ${untypedToday}건 있습니다 — 유형을 골라야 닫힙니다`, 'error');
      const el = document.querySelector('.defect-card-top [data-need-type="1"]');
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el?.querySelector('button, select')?.focus({ preventScroll: true });
      return;
    }
    onClose();
  };

  // 페이지 안에 그릴 때는 겉 창만 뺀다 — 안쪽(사진·유형·작업자·완료)은 창과 한 벌
  const shell = (children) =>
    inline ? (
      <div className="ppm-inline">{children}</div>
    ) : (
      <Modal isOpen onClose={closeGuarded} title={title} size="lg">
        {children}
      </Modal>
    );

  return shell(
    <>
      {/* 불량 사진 촬영 — 모바일에서 후면 카메라 바로 열림 */}
      <input ref={photoInputRef} type="file" accept="image/*" capture="environment" hidden onChange={handlePhoto} />

      {mode === 'defect' && (
        <div className="part-card">
          <div className="part-head">
            <span className="part-name">{part}</span>
            <div className="worker-input">
              <span>작업자</span>
              {/* 손으로 적던 칸을 명단에서 고르게 — 오타로 같은 사람이 둘로 갈리던 통계가 한 사람으로 모인다 */}
              <button
                type="button"
                className={`worker-pick-btn${insp.공정작업자?.[part] ? '' : ' is-empty'}`}
                disabled={!canEdit}
                onClick={() => setPickFor({ type: 'box', part })}
              >
                {insp.공정작업자?.[part] || '작업자 고르기'}
              </button>
              {(p.부품검수자 || {})[part] ? (
                <span className="part-checker">검수 {(p.부품검수자 || {})[part]}</span>
              ) : null}
            </div>
          </div>
          {defectBlock(part, 1)}
          {defectBlock(part, 2)}
        </div>
      )}

      {mode !== 'defect' && (
        <>
          <div style={{ marginBottom: 14 }}>
            <span className="badge" style={{ background: oc.bg, color: oc.fg }}>
              {p.overallStatus}
            </span>
            {!canEdit && (
              <span
                className="badge"
                style={{ background: 'var(--grey-100)', color: 'var(--text-muted)', marginLeft: 6 }}
              >
                조회 전용
              </span>
            )}
          </div>

          {/* BOM 연결 — 호기 자재 체크의 출발점. 여기서 정한 BOM 의 구성품이 BOX 마다 열린다 */}
          <div className="pm-section pm-bomlink">
            <div className="pm-section-title">
              BOM 연결
              {link && (
                <span className="pm-bomlink-badge">
                  {link.projectName}
                  {link.variantLabel ? ` · ${link.variantLabel}` : ''}
                </span>
              )}
            </div>
            <div className="pm-grid" style={{ gridTemplateColumns: '1fr auto' }}>
              <div className="pm-field">
                <label>BOM 프로젝트</label>
                <Select
                  value={link?.projectId || ''}
                  onChange={(v) => setLink(v, '')}
                  options={[
                    { value: '', label: '연결 안 함' },
                    ...bomProjects.map((x) => ({ value: x.id, label: x.name })),
                  ]}
                  placeholder="연결 안 함"
                  ariaLabel="BOM 프로젝트"
                  disabled={!canEdit}
                  native
                />
              </div>
              <div className="pm-field">
                <label>&nbsp;</label>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  disabled={!canEdit || !link || copyTargets.length === 0}
                  onClick={copyLinkToSiblings}
                  title={
                    copyTargets.length
                      ? `같은 회사의 다른 호기 ${copyTargets.length}개에 이 연결을 복사합니다`
                      : '복사할 다른 호기가 없거나 이미 같은 연결입니다'
                  }
                >
                  다른 호기에 복사{copyTargets.length ? ` (${copyTargets.length})` : ''}
                </button>
              </div>
            </div>
            {!link && (
              <p className="pm-bomlink-hint">
                BOM 을 연결하면 생산현황 표의 BOX 칸에서 구성품 입고를 하나씩 체크할 수 있습니다.
              </p>
            )}
          </div>

          <div className="pm-section">
            <div className="pm-section-title">기본정보</div>
            <div className="pm-grid">
              <div className="pm-field" key="프로젝트호기">
                <label>프로젝트 호기</label>
                <input
                  aria-label="프로젝트 호기"
                  type="text"
                  defaultValue={`${p.프로젝트 || ''}${p.호기 ? ' ' + p.호기 : ''}`.trim()}
                  disabled={!canEdit}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    const cur = `${p.프로젝트 || ''}${p.호기 ? ' ' + p.호기 : ''}`.trim();
                    if (v !== cur) save(p.호기 ? { 프로젝트: v, 호기: '' } : { 프로젝트: v });
                  }}
                />
              </div>
              <div className="pm-field" key="정역">
                <label>정/역</label>
                <div className="jaip-row">
                  {['정', '역'].map((v) => (
                    <button
                      key={v}
                      type="button"
                      className={`jaip-chip ${p.정역 === v ? 'on' : ''}`}
                      disabled={!canEdit || dirLocked(p)}
                      title={dirLocked(p) ? '호기 번호 홀짝으로 정해집니다' : undefined}
                      onClick={() => save({ 정역: p.정역 === v ? '' : v })}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>
              {field('자재', '자재')}
              {/* 기구제작은 뺐다 (2026-10-20 대표님 「판넬 창에서도 삭제」) — 저장된 값은 남겨 둔다 */}
              {field('자재입고일', '자재입고', 'date')}
              {field('판넬납기', '납기', 'date')}
              {field('턴온', '턴온', 'date')}
              {/* 턴온 뒤 마무리 일정 — 표와 같은 정의를 쓴다 */}
              {AFTER_TURNON.map((f) => (
                <Fragment key={f.key}>{field(f.label, f.key, 'date')}</Fragment>
              ))}
            </div>
            <div className="pm-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
              {field('비고', '비고')}
              {field('현장메모', '현장메모')}
            </div>
          </div>

          <div className="pm-section">
            <div className="pm-section-title">검수 · 출고</div>
            <div className="done-toggles">
              <button
                className={`done-toggle ${p.검수완료 ? 'on' : ''}`}
                disabled={!canEdit}
                onClick={() =>
                  save({
                    검수완료: !p.검수완료,
                    검수완료일: !p.검수완료 ? today() : '',
                    검수완료자: !p.검수완료 ? checkerName : '',
                  })
                }
              >
                {p.검수완료 && <Icon name="check" className="btn-ic" />}검수완료
                {p.검수완료 && p.검수완료일 ? (
                  <small className="chip-date">
                    {mmddDot(p.검수완료일)}
                    {p.검수완료자 ? ` · ${p.검수완료자}` : ''}
                  </small>
                ) : null}
              </button>
              <button
                className={`done-toggle ${p.출고완료 ? 'on' : ''}`}
                disabled={!canEdit}
                onClick={() => {
                  // 성적서가 빠진 BOX 가 있으면 출고 처리를 막는다 (2026-10-27 대표님). 해제는 언제나 된다
                  const missing = p.출고완료 ? [] : missingShipCert(p);
                  if (missing.length) {
                    toast(`성적서를 먼저 등록해 주세요 — ${missing.join(', ')}`, 'error', 0);
                    return;
                  }
                  save({
                    출고완료: !p.출고완료,
                    출고완료일: !p.출고완료 ? today() : '',
                    출고완료자: !p.출고완료 ? checkerName : '',
                  });
                }}
              >
                {p.출고완료 && <Icon name="check" className="btn-ic" />}출고완료
                {p.출고완료 && p.출고완료일 ? (
                  <small className="chip-date">
                    {mmddDot(p.출고완료일)}
                    {p.출고완료자 ? ` · ${p.출고완료자}` : ''}
                  </small>
                ) : null}
              </button>
            </div>
          </div>
        </>
      )}

      {/* 불량 자리 표시 — 찍은 사진 위에 그리고 합쳐서 올린다 */}
      {marking && (
        <PhotoMarker
          file={marking.file}
          onCancel={() => setMarking(null)}
          onDone={(f) => {
            const t = marking.target;
            setMarking(null);
            startUpload(f, t);
          }}
        />
      )}

      {/* 새 불량 유형 — 검수자가 현장에서 더한다. 품질 대장·분포 차트에 자동으로 붙는다 */}
      <Modal isOpen={!!addTypeFor} onClose={() => setAddTypeFor(null)} title="새 불량 유형">
        <form onSubmit={saveNewType}>
          <p className="wk-pick-lede">
            더한 유형은 모든 호기의 유형 목록에 나타나고, 품질보증 부적합·출하검사 실적과 불량 유형 분포에도 자동으로
            집계됩니다.
          </p>
          <input
            className="wk-search"
            value={typeName}
            onChange={(e) => setTypeName(e.target.value)}
            placeholder="유형 이름 (예: 커넥터 체결 불량)"
            aria-label="새 불량 유형 이름"
            maxLength={20}
            autoFocus
          />
          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setAddTypeFor(null)}
              style={{ marginLeft: 'auto' }}
            >
              취소
            </button>
            <button type="submit" className="btn btn-primary" disabled={addingType || !typeName.trim()}>
              <Icon name="plus" className="btn-ic" />
              더하기
            </button>
          </div>
        </form>
      </Modal>

      {/* 유형 지우기 — 고르는 목록에서만 뺀다. 그 유형으로 적힌 지난 불량과 품질 집계는 그대로 남는다 */}
      <Modal isOpen={manageTypes} onClose={() => setManageTypes(false)} title="불량 유형 삭제">
        <p className="wk-pick-lede">
          이미 불량에 쓰인 유형은 옮길 유형을 골라야 지울 수 있습니다. 그 불량들은 고른 유형으로 바뀌고, 지운 유형은
          아래에서 언제든 되살릴 수 있습니다.
        </p>
        <ul className="dtype-list">
          {pickTypes.map((t) => (
            <li key={t.key} className="dtype-row">
              <span className="dtype-dot" style={{ background: t.color }} />
              <span className="dtype-label">{t.label}</span>
              <button type="button" className="btn btn-sm btn-danger-outline" onClick={() => askDeleteType(t)}>
                <Icon name="trash" className="btn-ic" />
                삭제
              </button>
            </li>
          ))}
        </ul>
        {defectTypes.some((t) => t.hidden) && (
          <>
            <div className="dtype-sub">지운 유형</div>
            <ul className="dtype-list is-hidden">
              {defectTypes
                .filter((t) => t.hidden)
                .map((t) => (
                  <li key={t.key} className="dtype-row">
                    <span className="dtype-dot" style={{ background: t.color }} />
                    <span className="dtype-label">{t.label}</span>
                    <button type="button" className="btn btn-sm btn-outline" onClick={() => toggleTypeHidden(t, false)}>
                      되살리기
                    </button>
                  </li>
                ))}
            </ul>
          </>
        )}
        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setManageTypes(false)}
            style={{ marginLeft: 'auto' }}
          >
            닫기
          </button>
        </div>
      </Modal>

      {/* 유형 지우기 확인 — 쓰인 유형이면 옮길 유형을 골라야 「삭제」가 켜진다 */}
      <Modal isOpen={!!delType} onClose={() => setDelType(null)} title="불량 유형 삭제">
        {delType && (
          <>
            {delType.uses == null ? (
              <p className="wk-pick-lede">「{delType.t.label}」(으)로 적힌 불량을 세는 중…</p>
            ) : delType.uses === 0 ? (
              <p className="wk-pick-lede">「{delType.t.label}」(으)로 적힌 불량이 없습니다. 바로 지웁니다.</p>
            ) : (
              <>
                <p className="wk-pick-lede">
                  「{delType.t.label}」(으)로 적힌 불량이 <b>{delType.uses}건</b> 있습니다. 이 불량들을 옮길 유형을
                  골라야 지울 수 있습니다.
                </p>
                <div className="dtype-move">
                  <span>옮길 유형</span>
                  <Select
                    value={moveTo}
                    onChange={setMoveTo}
                    placeholder="유형 선택"
                    ariaLabel="옮길 유형"
                    options={pickTypes
                      .filter((x) => x.key !== delType.t.key)
                      .map((x) => ({ value: x.label, label: x.label }))}
                  />
                </div>
              </>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setDelType(null)}
                style={{ marginLeft: 'auto' }}
              >
                취소
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={delType.uses == null || (delType.uses > 0 && !moveTo)}
                onClick={runDeleteType}
              >
                {delType.uses > 0 ? '옮기고 삭제' : '삭제'}
              </button>
            </div>
          </>
        )}
      </Modal>

      {/* 작업자 고르기 — 이름을 누르면 바로 반영(새 불량이면 카메라가 곧장 열린다) */}
      <Modal
        isOpen={!!pickFor}
        onClose={() => setPickFor(null)}
        title={pickFor?.type === 'box' ? `${pickFor?.part} 작업자` : '담당 작업자 선택'}
      >
        <p className="wk-pick-lede">
          {pickFor?.type === 'add-photo'
            ? '이름을 누르면 카메라가 열립니다. 불량 사진을 찍어 주세요.'
            : pickFor?.type === 'add-plain'
              ? '이름을 누르면 사진 없이 불량이 하나 생깁니다.'
              : pickFor?.type === 'item'
                ? '이 불량을 맡을 사람을 고르세요. 그 사람 화면에 바로 나타납니다.'
                : '이 BOX 를 만든 사람을 고르세요.'}
        </p>
        <WorkerPicker
          workers={workers}
          value={
            pickFor?.type === 'item'
              ? (() => {
                  const list = insp[`차${pickFor.round}`]?.공정비고?.[pickFor.part]?.항목 || [];
                  return list[defectIndex(list, { id: pickFor.id, index: pickFor.index })]?.작업자 || '';
                })()
              : insp.공정작업자?.[pickFor?.part] || ''
          }
          onPick={onPickWorker}
        />
      </Modal>

      {/* 사진은 새 탭 대신 앱 안에서 — 현장에서 폰으로 볼 때 앱을 벗어나지 않는다 */}
      {viewerIndex !== null && photos[viewerIndex] && (
        <ImageLightbox
          images={photos}
          index={viewerIndex}
          onIndex={setViewerIndex}
          onClose={() => setViewerIndex(null)}
        />
      )}
    </>,
  );
}
