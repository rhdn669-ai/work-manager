import { collection, getDocs, getDoc, addDoc, updateDoc, updateDocAtomic, doc, query, where } from '../config/data';
import { db } from '../config/data';
import { getToday } from '../utils/dateUtils';
import { getUser } from './userService';
import { trashGeneric } from './trashService';
import { addFinanceItem, findFinanceByOvertimeId, getFinanceItems, updateFinanceItem } from './siteService';

const overtimeRef = collection(db, 'overtimeRecords');

// 'YYYY-MM-DD' → { year, month } — 문자열을 쪼개 로컬 날짜로 읽는다.
// new Date('YYYY-MM-DD') 는 UTC 자정이라 UTC 이하 시간대·서버 실행에서 월초 잔업이 전월 지출로 갔다
// (2026-10-15 「전부ㄱㄱ — 프로젝트 점검」)
export function ymOfDate(date) {
  const [y, m] = String(date || '')
    .slice(0, 10)
    .split('-')
    .map(Number);
  if (y && m) return { year: y, month: m };
  const d = date instanceof Date ? date : new Date(date);
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}

// 시급이 없을 때 지출 행에 남기는 표식 — 일괄 재계산이 이 행을 찾아 금액을 채운다
export const OVERTIME_NO_RATE_NOTE = '시급 미등록 — 시급 입력 후 재계산';

// 잔업 → 지출 행 내용(설명·금액·비고). 시급 0 이면 금액 0 + 표식 — 전에는 행을 아예 안 만들어
// 나중에 시급을 넣어도 재계산이 「연결된 지출 없음」으로 건너뛰어 총마감 잔업에서 영원히 빠졌다 (2026-10-15)
export function overtimeExpenseFields(userName, date, minutes, hourlyRate) {
  const mins = Number(minutes) || 0;
  const hours = mins / 60;
  const rate = Number(hourlyRate) || 0;
  return {
    description: `잔업 - ${userName} (${date}, ${Math.floor(hours)}h${mins % 60 > 0 ? ` ${mins % 60}m` : ''})`,
    amount: rate > 0 ? Math.round(rate * OVERTIME_MULTIPLIER * hours) : 0,
    note: rate > 0 ? '' : OVERTIME_NO_RATE_NOTE,
  };
}

// 프로젝트 지출로 잡히는 잔업인가 — 승인된 것만, 프로젝트(기타 제외)가 있을 때만
function hasProjectExpense(rec) {
  return !!rec && rec.status === 'approved' && !!rec.siteId && rec.siteId !== 'etc';
}

// 잔업 등록 (당일/미래: 즉시 확정, 지난 날짜: 관리자 승인 대기)
export async function addOvertimeRecord(data) {
  const today = getToday();
  const isPast = data.date < today;
  const status = isPast ? 'pending' : 'approved';
  const docRef = await addDoc(overtimeRef, {
    userId: data.userId,
    userName: data.userName,
    departmentId: data.departmentId,
    siteId: data.siteId || '',
    date: data.date,
    minutes: data.minutes,
    reason: data.reason || '',
    status,
    createdAt: new Date(),
  });
  if (status === 'approved' && data.siteId && data.siteId !== 'etc') {
    await addOvertimeExpense(data.userId, data.userName, data.siteId, data.date, data.minutes, docRef.id);
  }
  return docRef;
}

// 잔업 승인 (관리자) - 지출 반영
// 「아직 승인 전일 때만」 상태를 바꾼다 — 관리자 둘이 동시에 누르거나 두 번 눌려도 지출은 한 번만 (2026-10-15)
export async function approveOvertimeRecord(id) {
  const ref = doc(db, 'overtimeRecords', id);
  const won = await updateDocAtomic(ref, (cur) =>
    cur && cur.status !== 'approved' ? { status: 'approved', updatedAt: new Date() } : null,
  );
  if (!won) return;
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  const rec = snap.data();
  if (rec.siteId && rec.siteId !== 'etc') {
    await addOvertimeExpense(rec.userId, rec.userName, rec.siteId, rec.date, rec.minutes, id);
  }
}

// 잔업 거절 (관리자) - 기존 지출 제거, 선택적으로 거절 사유 기록
export async function rejectOvertimeRecord(id, rejectionReason = '') {
  const snap = await getDoc(doc(db, 'overtimeRecords', id));
  const prev = snap.exists() ? snap.data() : null;
  await updateDoc(doc(db, 'overtimeRecords', id), {
    status: 'rejected',
    rejectionReason: rejectionReason || '',
    updatedAt: new Date(),
  });
  await removeOvertimeExpense(id, prev);
}

// 승인 대기 잔업 조회 — departmentId 지정 시 해당 부서만(부서장), null이면 전체(관리자)
export async function getPendingOvertimeRecords(departmentId = null) {
  const q = query(overtimeRef, where('status', '==', 'pending'));
  const snapshot = await getDocs(q);
  return snapshot.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((r) => !departmentId || r.departmentId === departmentId)
    .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
}

// 잔업 삭제 - 연관된 프로젝트 지출 제거 후 휴지통으로 소프트 삭제(복원 가능)
export async function deleteOvertimeRecord(id, deletedByName = '') {
  const snap = await getDoc(doc(db, 'overtimeRecords', id));
  const prev = snap.exists() ? snap.data() : null;
  if (!prev) return;
  await removeOvertimeExpense(id, prev, deletedByName);
  const title = `${prev.userName || ''} ${prev.date || ''} 잔업`.trim() || '잔업 기록';
  await trashGeneric('overtimeRecords', id, { title }, deletedByName);
}

// 잔업 개별 수정 (관리자용) - 프로젝트 지출도 함께 갱신
export async function updateOvertimeRecord(id, data) {
  const snap = await getDoc(doc(db, 'overtimeRecords', id));
  if (!snap.exists()) return;
  const prev = snap.data();

  const update = { updatedAt: new Date() };
  if (data.minutes !== undefined) update.minutes = data.minutes;
  if (data.reason !== undefined) update.reason = data.reason;
  if (data.date !== undefined) update.date = data.date;
  if (data.siteId !== undefined) update.siteId = data.siteId;
  await updateDoc(doc(db, 'overtimeRecords', id), update);

  // 프로젝트 지출 동기화 — 승인된 잔업만 지출이 된다.
  // 전에는 상태를 안 보고 지우고 다시 만들어, 대기·거절 잔업도 시간만 고치면 프로젝트 지출에 잡혔다 (2026-10-15)
  await syncOvertimeExpense(id, { ...prev, ...update }, prev);
}

// 잔업 기록 상태에 맞춰 연결 지출을 맞춘다 — 승인+프로젝트면 한 줄로 갱신/생성, 아니면 휴지통으로.
// 휴지통 복원(trashService)에서도 부른다. prev 는 옛 지출(overtimeRecordId 없던 시절) 설명 매칭용
export async function syncOvertimeExpense(id, rec, prev = rec) {
  if (!hasProjectExpense(rec)) {
    await removeOvertimeExpense(id, prev);
    return;
  }
  // overtimeRecordId 가 없는 옛 지출은 설명으로 찾아 치운 뒤 새로 단다
  if ((await findFinanceByOvertimeId(id)).length === 0) await removeOvertimeExpense(id, prev);
  await addOvertimeExpense(rec.userId, rec.userName, rec.siteId, rec.date, rec.minutes, id);
}

// 잔업 record id / 폴백(description 매칭)으로 지출 항목 제거 — 영구 삭제가 아닌 휴지통 (2026-10-15)
async function removeOvertimeExpense(overtimeId, record, deletedByName = '') {
  let finances = await findFinanceByOvertimeId(overtimeId);
  if (finances.length === 0 && record?.siteId && record.siteId !== 'etc' && record.date) {
    const { year, month } = ymOfDate(record.date);
    const all = await getFinanceItems(record.siteId, year, month);
    finances = all.filter(
      (f) =>
        f.description &&
        f.description.includes('잔업') &&
        f.description.includes(record.userName) &&
        f.description.includes(record.date),
    );
  }
  for (const f of finances) {
    await trashGeneric('siteFinances', f.id, { title: f.description || '잔업 지출' }, deletedByName);
  }
}

// 본인 잔업 기록 조회 (기간별)
export async function getMyOvertimeRecords(userId, startDate, endDate) {
  const q = query(overtimeRef, where('userId', '==', userId));
  const snapshot = await getDocs(q);
  return snapshot.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((r) => r.date >= startDate && r.date <= endDate)
    .sort((a, b) => b.date.localeCompare(a.date));
}

// 부서별 잔업 기록 조회
export async function getDepartmentOvertimeRecords(departmentId, startDate, endDate) {
  const q = query(overtimeRef, where('departmentId', '==', departmentId));
  const snapshot = await getDocs(q);
  return snapshot.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((r) => r.date >= startDate && r.date <= endDate)
    .sort((a, b) => b.date.localeCompare(a.date));
}

// 전체 잔업 기록 조회 (관리자)
export async function getAllOvertimeRecords(startDate, endDate) {
  const snapshot = await getDocs(overtimeRef);
  return snapshot.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((r) => r.date >= startDate && r.date <= endDate)
    .sort((a, b) => b.date.localeCompare(a.date));
}

// 잔업 비용을 프로젝트 지출에 추가 (시급의 1.5배 적용)
// 같은 잔업(overtimeRecordId)의 지출은 한 줄만 — 있으면 고치고 없으면 만든다.
// 전에는 늘 새로 달아 두 번 승인·재승인 때 같은 잔업 지출이 두 줄 잡혔다 (2026-10-15 「전부ㄱㄱ — 프로젝트 점검」)
export const OVERTIME_MULTIPLIER = 1.5;
async function addOvertimeExpense(userId, userName, siteId, date, minutes, overtimeRecordId) {
  const user = await getUser(userId);
  const fields = overtimeExpenseFields(userName, date, minutes, user?.hourlyRate);
  const { year, month } = ymOfDate(date);
  const linked = overtimeRecordId ? await findFinanceByOvertimeId(overtimeRecordId) : [];
  // 같은 프로젝트·같은 달에 있는 줄이면 그 줄을 고친다. 프로젝트·달이 바뀌었으면 옛 줄은 휴지통으로
  const keep = linked.find((f) => f.siteId === siteId && Number(f.year) === year && Number(f.month) === month);
  for (const f of linked) {
    if (f !== keep) await trashGeneric('siteFinances', f.id, { title: f.description || '잔업 지출' });
  }
  if (keep) {
    // 비고는 표식만 바꾸고, 사람이 적은 비고는 남긴다
    const note = fields.note || (keep.note === OVERTIME_NO_RATE_NOTE ? '' : keep.note || '');
    await updateFinanceItem(keep.id, { description: fields.description, amount: fields.amount, note });
    return;
  }
  await addFinanceItem(siteId, year, month, {
    type: 'expense',
    description: fields.description,
    amount: fields.amount,
    note: fields.note,
    order: 0,
    overtimeRecordId: overtimeRecordId || '',
  });
}

// 관리자: 승인된 모든 잔업의 지출 금액을 시급×1.5×시간 로직으로 일괄 재계산
// 시급이 변경되었거나 OVERTIME_MULTIPLIER가 바뀌었을 때 사용
export async function recomputeAllOvertimeExpenses() {
  const snap = await getDocs(overtimeRef);
  const approvedAll = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => r.status === 'approved');

  const stats = { total: approvedAll.length, updated: 0, skipped: [] };
  for (const rec of approvedAll) {
    try {
      if (!rec.siteId || rec.siteId === 'etc') {
        stats.skipped.push({ userName: rec.userName || '(이름없음)', date: rec.date, reason: '프로젝트 미지정(기타)' });
        continue;
      }
      const user = await getUser(rec.userId);
      const hourlyRate = Number(user?.hourlyRate) || 0;
      if (hourlyRate <= 0) {
        stats.skipped.push({
          userName: rec.userName || user?.name || '(이름없음)',
          date: rec.date,
          reason: '시급 미등록',
        });
        continue;
      }
      const hours = (rec.minutes || 0) / 60;
      const newAmount = Math.round(hourlyRate * OVERTIME_MULTIPLIER * hours);

      const fins = await findFinanceByOvertimeId(rec.id);
      if (fins.length === 0) {
        // 연결 지출이 없으면(예전 시급 0 승인 건) 지금 시급으로 만든다 — 건너뛰면 영원히 빠진다.
        // id 없는 옛 줄은 설명 매칭으로 치운 뒤 달아 두 줄이 되지 않게 (2026-10-15)
        await syncOvertimeExpense(rec.id, rec);
        stats.updated++;
        continue;
      }
      let rowUpdated = false;
      for (const f of fins) {
        // 금액이 다르거나 「시급 미등록」 표식이 남은 줄(금액 0)을 고친다
        if (Number(f.amount) !== newAmount || f.note === OVERTIME_NO_RATE_NOTE) {
          await updateFinanceItem(f.id, {
            amount: newAmount,
            ...(f.note === OVERTIME_NO_RATE_NOTE ? { note: '' } : {}),
          });
          rowUpdated = true;
        }
      }
      if (rowUpdated) stats.updated++;
      else
        stats.skipped.push({
          userName: rec.userName || user?.name || '(이름없음)',
          date: rec.date,
          reason: '이미 최신 금액',
        });
    } catch (err) {
      console.error('잔업 재계산 실패:', rec.id, err);
      stats.skipped.push({ userName: rec.userName || '(이름없음)', date: rec.date, reason: `에러: ${err.message}` });
    }
  }
  return stats;
}
