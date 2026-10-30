import { orderOf } from '../domain/panelOrder';
import {
  collection,
  doc,
  addDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp,
  getDoc,
  writeBatch,
  getDocs,
  updateDocAtomic,
} from '../config/data';
import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { isServer } from '../config/data';
import * as ServerFiles from './serverFiles';
import { db } from '../config/data';
import { storage } from '../config/firebase';
import { trashGeneric } from './trashService';
import { shrinkImage } from '../utils/imageResize';
import { recompute, deriveBoxStatus, withAutoDir, subsOf } from '../domain/production';
import { newDefectId, defectIndex, markFixed, stampNow } from '../domain/workers';
import { retypeDefects } from '../domain/defectTypes';
import { syncPanelNcr, removePanelNcr } from './qualityRecordService';

// 판넬 생산현황 — Firestore 실시간 (전 직원 조회 · 관리자 편집).
// NAS(Supabase) 이전 시 이 파일만 어댑터 교체하면 화면 무수정.
const panelsRef = collection(db, 'productionPanels');

// 실시간 구독 — recompute(진행률·종합상태) 적용해 콜백
/** 이 BOM 을 쓰는 호기들의 회사 — 재고 통은 회사별이라, 발주서·입고가 어느 통에 닿을지 여기서 안다.
 *  생산현황 호기마다 회사가 적혀 있으니 BOM 프로젝트에 회사를 따로 안 적어도 된다
 *  (2026-09-21 대표님 「메티스는 메티스 디에이치는 디에이치 통에서」). @returns 회사 이름 배열(중복 없음) */
export async function getPanelCompaniesByBom(projectId) {
  if (!projectId) return [];
  const snap = await getDocs(panelsRef);
  const set = new Set();
  snap.docs.forEach((d) => {
    const v = d.data() || {};
    if (v?.bomLink?.projectId === projectId && String(v.회사 || '').trim()) set.add(String(v.회사).trim());
  });
  return [...set];
}

export function subscribePanels(cb) {
  // 바뀐 문서만 다시 계산한다. 매번 전부 새 객체로 만들면 표의 줄 memo 가 전혀 안 먹어
  // 저장 한 번에 줄 전체가 다시 그려진다 (2026-09-03 태블릿 렉 실측).
  const cache = new Map();
  return onSnapshot(panelsRef, (snap) => {
    for (const ch of snap.docChanges()) {
      if (ch.type === 'removed') cache.delete(ch.doc.id);
      else cache.set(ch.doc.id, recompute({ id: ch.doc.id, ...ch.doc.data() }));
    }
    // 납기 → 호기 순. 둘 다 비어 있으면(갓 추가한 판넬) 만든 순서대로 아래에 쌓이게 한다.
    // 이 기준이 없으면 새로 추가한 행이 목록 가운데로 끼어든다.
    const ms = (v) => (v?.toMillis ? v.toMillis() : v?.seconds ? v.seconds * 1000 : 0);
    // 손으로 끌어 정한 순서(order)가 있으면 그것이 먼저다 (2026-09-03 대표님 「순서 이동」).
    // 순서가 없는 줄은 뒤에 납기순으로 이어진다.
    const rows = snap.docs
      .map((d) => cache.get(d.id) || recompute({ id: d.id, ...d.data() }))
      .sort(
        (a, b) =>
          orderOf(a) - orderOf(b) ||
          (a.납기 || '9999').localeCompare(b.납기 || '9999') ||
          (a.호기 || '').localeCompare(b.호기 || '', undefined, { numeric: true }) ||
          ms(a.createdAt) - ms(b.createdAt),
      );
    cb(rows);
  });
}

export async function addPanel(data) {
  const { id: _id, ...rest } = withAutoDir(data);
  const ref = await addDoc(panelsRef, { ...rest, createdAt: serverTimestamp() });
  return { id: ref.id, ...rest };
}

// 부적합 실적에 반영돼야 하는 변경 — 이 키가 섞였을 때만 연동을 돌려 불필요한 읽기·쓰기를 막는다
const NCR_SYNC_KEYS = ['검수', '회사', '프로젝트', '호기', '자재'];

export async function updatePanel(id, rawPatch) {
  const patch = withAutoDir(rawPatch); // 호기 이름이 바뀌면 정역도 끝자리로 다시
  await updateDoc(doc(db, 'productionPanels', id), { ...patch, updatedAt: serverTimestamp() });
  if (!Object.keys(patch).some((k) => NCR_SYNC_KEYS.includes(k))) return 'noop';
  // 저장 경로가 여기 하나뿐이라, 판넬 전문을 다시 읽어 품질보증 부적합 실적과 맞춘다
  try {
    const snap = await getDoc(doc(db, 'productionPanels', id));
    return snap.exists() ? await syncPanelNcr({ id, ...snap.data() }) : 'noop';
  } catch (err) {
    // 판넬 저장은 이미 끝났다. 연동만 실패했음을 호출부가 구분할 수 있게 표시해 던진다.
    err.ncrSync = true;
    throw err;
  }
}

// 엑셀 붙여넣기처럼 여러 줄을 한꺼번에 쓸 때 — 한 번의 왕복으로 끝낸다.
// 줄마다 updatePanel 을 부르면 저장 왕복도 줄 수만큼이고, 그때마다 구독이 깨어나
// 74칸짜리 표가 통째로 다시 그려진다. 8줄이면 8번. 그래서 눈에 띄게 굼떴다.
//
// 새로 만드는 판넬은 id 를 미리 뽑아 같은 묶음에 넣는다 — 만들고 나서 다시 채우지 않는다.
/** 끌어서 정한 차례를 저장 — ids 순서대로 0,1,2… (회사 전체 목록 기준) */
export async function savePanelOrder(ids) {
  await bulkWritePanels({ updates: ids.map((id, i) => ({ id, patch: { order: i } })) });
}

export async function bulkWritePanels({ creates = [], updates = [] }) {
  if (creates.length === 0 && updates.length === 0) return [];
  const batch = writeBatch(db);
  const made = [];
  for (const raw of creates) {
    const data = withAutoDir(raw); // 정역은 번호 홀짝으로
    const ref = doc(panelsRef);
    batch.set(ref, { ...data, createdAt: serverTimestamp() });
    made.push({ id: ref.id, ...data });
  }
  for (const { id, patch: rawPatch } of updates) {
    const patch = withAutoDir(rawPatch);
    batch.update(doc(db, 'productionPanels', id), { ...patch, updatedAt: serverTimestamp() });
  }
  await batch.commit();
  // 붙여넣기로 호기명·프로젝트·타입을 바꿔도 품질 대장이 곧바로 따라오게 (2026-09-28 C3).
  // 예전에는 이 길이 연동을 건너뛰어, 품질보증 화면을 열 때까지 옛 이름이 남았다.
  for (const { id, patch } of updates) {
    if (!Object.keys(patch || {}).some((k) => NCR_SYNC_KEYS.includes(k))) continue;
    try {
      const snap = await getDoc(doc(db, 'productionPanels', id));
      if (snap.exists()) await syncPanelNcr({ id, ...snap.data() });
    } catch (err) {
      console.error('[품질] 붙여넣기 뒤 연동 실패 — 품질보증 화면을 열면 다시 맞춘다', err);
    }
  }
  return made;
}

// 불량 사진 업로드 → 다운로드 URL 반환 (Firestore엔 URL만 저장 — 문서 1MB 제한 보호)
export async function uploadDefectPhoto(file, onProgress) {
  // 원본 그대로 올리면 폰 사진 한 장이 3~8MB라 현장 회선에서 10~30초씩 걸린다.
  // 올리기 전에 긴 변 2400px·JPEG 90%로 줄여 1~1.5MB로 만든다(A4 200dpi — 확대해도 또렷).
  const small = await shrinkImage(file);
  const path = `productionDefects/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`;
  if (isServer) {
    if (onProgress) onProgress(10);
    const mark = await ServerFiles.uploadFileTo('production', 'defects/' + path.split('/')[1], small, 'image/jpeg');
    if (onProgress) onProgress(100);
    return mark;
  }
  const task = uploadBytesResumable(ref(storage, path), small, { contentType: small.type || 'image/jpeg' });
  if (onProgress) {
    task.on('state_changed', (snap) => {
      const pct = snap.totalBytes ? Math.round((snap.bytesTransferred / snap.totalBytes) * 100) : 0;
      onProgress(pct);
    });
  }
  await task;
  return getDownloadURL(task.snapshot.ref);
}

// 출고사진 — 박스 다섯 면. 불량 사진과 같은 방식으로 줄여 올린다.
export async function uploadShipPhoto(file, onProgress) {
  const small = await shrinkImage(file);
  const path = `productionShipPhotos/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`;
  if (isServer) {
    if (onProgress) onProgress(10);
    const mark = await ServerFiles.uploadFileTo('production', 'ship/' + path.split('/')[1], small, 'image/jpeg');
    if (onProgress) onProgress(100);
    return mark;
  }
  const task = uploadBytesResumable(ref(storage, path), small, { contentType: small.type || 'image/jpeg' });
  if (onProgress) {
    task.on('state_changed', (snap) => {
      const pct = snap.totalBytes ? Math.round((snap.bytesTransferred / snap.totalBytes) * 100) : 0;
      onProgress(pct);
    });
  }
  await task;
  return getDownloadURL(task.snapshot.ref);
}

// 올라간 출고사진을 그 박스의 면에 붙인다(url 이 비면 지운다).
// 모달이 닫힌 뒤 끝나도 안전하도록 저장된 최신 문서를 읽어 고친다.
export async function attachShipPhoto(panelId, { box, side, url, by, today }) {
  const snap = await getDoc(doc(db, 'productionPanels', panelId));
  if (!snap.exists()) return;
  const panel = snap.data();
  const all = structuredClone(panel.출고사진 || {});
  if (!all[box]) all[box] = {};
  if (url) {
    all[box][side] = url;
    all[box][`${side}_정보`] = { by: by || '', at: today || '' };
  } else {
    delete all[box][side];
    delete all[box][`${side}_정보`];
  }
  await updatePanel(panelId, { 출고사진: all });
}

// 올라간 사진을 그 판넬의 불량 항목에 붙인다.
// 모달이 닫힌 뒤에 끝나도 안전하도록, 화면의 상태가 아니라 저장된 최신 문서를 읽어 고친다.
//   index == null 이면 불량 항목을 새로 만들고, 값이 있으면 그 항목의 kind 칸(사진/조치사진)에 넣는다.
/**
 * 판넬 «검수» 칸을 고친다 — 서버의 최신 값을 읽어 mut(insp, panel) 로 고치고, 그사이 아무도 안 고쳤을
 * 때만 쓴다(바뀌었으면 새 값으로 다시). 불량을 만지는 모든 저장(판넬 창·조치 사진·확인/다시)이 여기로 온다.
 * (2026-10-13 불량 흐름 점검 3·4번 — 화면 값으로 검수 전체를 덮어써, 그사이 작업자가 올린 조치 사진·
 *  다른 검수자의 확인이 지워지던 것)
 *   part     박스 상태(부품상태)를 다시 셀 BOX — 없으면 검수 칸만
 *   checker  부품검수자 칸에 적을 이름 — null 이면 그 칸은 안 건드린다(작업자의 조치가 검수자를 덮지 않게)
 * mut 이 false 를 돌려주면 저장하지 않고 false. 품질보증 부적합 실적도 updatePanel 처럼 맞춘다.
 */
export async function mutatePanelInsp(panelId, part, mut, { checker = null } = {}) {
  const ok = await updateDocAtomic(doc(db, 'productionPanels', panelId), (data) => {
    if (!data) return null;
    const panel = { id: panelId, ...data };
    const insp = structuredClone(panel.검수 || {});
    if (mut(insp, panel) === false) return null;
    const out = { 검수: insp, updatedAt: serverTimestamp() };
    if (part) {
      const st = deriveBoxStatus(panel, part, insp);
      out.부품상태 = { ...(panel.부품상태 || {}), [part]: st };
      if (checker != null) out.부품검수자 = { ...(panel.부품검수자 || {}), [part]: st === '대기' ? '' : checker };
    }
    return out;
  });
  if (!ok) return false;
  try {
    const snap = await getDoc(doc(db, 'productionPanels', panelId));
    return snap.exists() ? (await syncPanelNcr({ id: panelId, ...snap.data() })) || true : true;
  } catch (err) {
    err.ncrSync = true;
    throw err;
  }
}

/** 유형 label 로 적힌 불량 건수 — 전 호기 (유형 지우기 창에서 «옮길 유형»이 필요한지 본다) */
export async function countDefectTypeUse(label) {
  const snap = await getDocs(panelsRef);
  return snap.docs.reduce((n, d) => n + retypeDefects(structuredClone(d.data()?.검수 || {}), label), 0);
}

/** 전 호기에서 유형 from 으로 적힌 불량을 to 로 옮긴다 — 바꾼 건수. 품질 대장도 호기마다 따라 맞춘다
 *  (2026-10-16 대표님 「불량 유형을 삭제하는경우 다른 유형을 선택해야 삭제가 가능하게」) */
export async function moveDefectType(from, to) {
  const snap = await getDocs(panelsRef);
  let total = 0;
  for (const d of snap.docs) {
    if (!retypeDefects(structuredClone(d.data()?.검수 || {}), from)) continue;
    let n = 0;
    await mutatePanelInsp(d.id, null, (insp) => {
      n = retypeDefects(insp, from, to);
      if (!n) return false;
    });
    total += n;
  }
  return total;
}

/** 불량 한 건을 지우기 전에 휴지통에 한 벌 담는다 — 생산현황 휴지통에서 그 자리로 되살린다
 *  (2026-10-13 점검 9번 — 확인 없이 배열에서 잘려 나가 되살릴 길이 없었다) */
export async function trashDefect(panel, { round, box, item, index }, by = '') {
  if (!panel?.id || !box || !item) return null;
  const ref = await addDoc(collection(db, 'trash'), {
    type: 'defect',
    refId: `${panel.id}__${round}__${box}__${item.id || index}`,
    title: `${panel.프로젝트 || panel.id} · ${round}차 ${box} 불량`,
    summary: item.내용 || item.유형 || (item.사진 ? '사진 불량' : ''),
    payload: { panelId: panel.id, round, box, index, item },
    deletedAt: new Date(),
    deletedByName: by,
  });
  return ref.id;
}

/** 불량 한 건 지우기 — 휴지통에 한 벌 담고 목록에서 뺀다. 불량 창의 휴지통 단추와 같은 순서
 *  (2026-10-16 대표님 「등록된 불량목록에서 바로 지우는 삭제 버튼」) */
export async function deleteDefect(panel, { part, round, index, id = '', item }, by = '') {
  await trashDefect(panel, { round, box: part, item, index }, by);
  return mutatePanelInsp(
    panel.id,
    part,
    (insp) => {
      const list = insp[`차${round}`]?.공정비고?.[part]?.항목;
      const k = list ? defectIndex(list, { id, index }) : -1;
      if (k < 0) return false; // 그사이 지워졌다
      list.splice(k, 1);
    },
    { checker: by || null },
  );
}

/**
 * 사진을 불량에 붙인다 — index 가 없으면 사진으로 새 불량을 만든다.
 * 조치 사진은 «그 작업자가 맡은, 아직 안 끝난» 불량에만 붙는다 — 올리는 사이 담당이 바뀌었거나 검수자가
 * 이미 끝냈으면 붙이지 않고 false (2026-10-13 점검 6번 — 남의 불량에 붙고 조치자가 바뀌던 것).
 */
export async function attachDefectPhoto(
  panelId,
  { part, round, index, id = '', kind, url, checkerName, today, worker = '', sub = '', expectWorker = '' },
) {
  return mutatePanelInsp(
    panelId,
    part,
    (insp) => {
      if (!insp[`차${round}`]) insp[`차${round}`] = { 공정비고: {} };
      if (!insp[`차${round}`].공정비고) insp[`차${round}`].공정비고 = {};
      if (!insp[`차${round}`].공정비고[part]) insp[`차${round}`].공정비고[part] = { 항목: [] };
      const sec = insp[`차${round}`].공정비고[part];
      if (!Array.isArray(sec.항목)) sec.항목 = [];
      if (index == null) {
        // 작업자 — 검수자가 불량을 등록하며 고른 사람 (2026-09-28 대표님 「작업자 리스트를 고정 해놓고」)
        sec.불량없음 = false; // 사진으로 불량을 올리면 「불량 없음」은 성립하지 않는다 (점검)
        if (sec.층불량없음 && sub) delete sec.층불량없음[sub]; // P/W 그 층도 (2026-10-20)
        sec.항목.push({
          id: newDefectId(),
          내용: '',
          유형: '',
          완료: false,
          사진: url,
          검수자: checkerName || '',
          일자: today,
          등록일시: stampNow(), // (2026-10-29 대표님 「등록, 조치 일시」)
          ...(worker ? { 작업자: worker } : {}),
          // MP 하위 항목(PLC…) — 표의 그 칸이 자동으로 「문제」가 된다 (2026-09-28 A안)
          // P/W BOX 는 층(1층·2층·3층) (2026-10-20 대표님)
          ...(subsOf(part) ? { 하위: sub || '' } : {}), // MP 항목 · P/W 층 · H/T 하 칸
        });
        return true;
      }
      // 번호로 찾는다 — 사진이 올라가는 몇 초 사이에 앞 불량이 지워져도 제 불량에 붙는다 (D2)
      const at = defectIndex(sec.항목, { id, index });
      if (at < 0) return false; // 그사이 그 불량이 지워졌다 — 엉뚱한 불량에 붙이지 않는다
      const it = sec.항목[at];
      if (kind === '조치사진' && expectWorker && (it.완료 || it.작업자 !== expectWorker)) return false;
      it[kind] = url;
      // 조치 사진을 올린 사람이 조치자다 — 등록자(검수자)는 건드리지 않는다
      if (kind === '조치사진' && checkerName) it.조치자 = checkerName;
      if (kind === '조치사진') it.조치일시 = stampNow(); // 조치 시각 (2026-10-29)
      // 작업자에게 맡긴 불량은 조치 사진이 곧 «조치 완료» — 따로 누르지 않고 바로 검수자 확인 대기로
      // (2026-09-28 대표님 「조치완료버튼 안누르고 사진만 작업자가 등록하면 조치완료자동」)
      if (kind === '조치사진' && it.작업자 && !it.완료) markFixed(it, { worker: checkerName || it.작업자, today });
      return true;
    },
    // 조치 사진은 검수자 칸을 바꾸지 않는다 — 작업자 이름이 품질 대장 「검사자」로 넘어가던 것 (C1)
    { checker: kind === '조치사진' ? null : checkerName || '' },
  );
}

/**
 * 불량 한 건을 고친다 — 작업자의 「조치 완료」, 검수자의 「확인」·「다시」 (2026-09-28 대표님 인터뷰).
 * mut(item) 이 false 를 돌려주면 저장하지 않고 false — 부르는 쪽은 false 면 «이미 처리됨»을 알린다.
 */
export async function mutateDefect(panelId, { part, round, index, id = '' }, mut, { checker = '' } = {}) {
  const r = await mutatePanelInsp(
    panelId,
    part,
    (insp) => {
      const list = insp[`차${round}`]?.공정비고?.[part]?.항목 || [];
      const item = list[defectIndex(list, { id, index })];
      if (!item) return false; // 그사이 지워졌다 — 다른 불량을 고치지 않는다 (D2)
      return mut(item) !== false;
    },
    { checker: checker || null },
  );
  return !!r;
}

// 삭제 = 휴지통 경유 (영구삭제 금지 규칙)
export async function trashPanel(panel, deletedByName = '') {
  await trashGeneric(
    'productionPanels',
    panel.id,
    {
      title: `${panel.프로젝트 || '판넬'} · ${panel.호기 || '호기미정'}`,
      summary: `${panel.회사 || ''} ${panel.자재 || ''}`.trim(),
    },
    deletedByName,
  );
  // 이 판넬에서 자동으로 만들어진 부적합 실적도 같이 내린다.
  // 안 하면 품질 대장·통계·최근 등록에 지운 판넬의 불량이 계속 남는다.
  try {
    await removePanelNcr(panel.id, deletedByName || '자동');
  } catch (err) {
    err.ncrSync = true;
    throw err;
  }
}
