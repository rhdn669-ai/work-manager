import { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../contexts/useAuth';
import { addOvertimeRecord } from '../../services/attendanceService';
import { getAllSites } from '../../services/siteService';
import { isSitePickableOn } from '../../utils/siteRules';
import { getToday } from '../../utils/dateUtils';
import AttendanceTabs from '../../components/common/AttendanceTabs';
import Select from '../../components/common/Select';

export default function AttendancePage() {
  const { userProfile } = useAuth();
  const [date, setDate] = useState(getToday());
  const [hours, setHours] = useState('');
  const [minutesInput, setMinutesInput] = useState('');
  const [reason, setReason] = useState('');
  const [siteId, setSiteId] = useState('');
  const [sites, setSites] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const dateInputRef = useRef(null);
  function openPicker(ref) {
    const el = ref.current;
    if (!el) return;
    if (typeof el.showPicker === 'function') {
      try {
        el.showPicker();
        return;
      } catch {
        /* fallback */
      }
    }
    el.focus();
    el.click();
  }

  useEffect(() => {
    (async () => {
      try {
        // 고르는 날짜에 따라 거르므로 전체를 들고 있는다 (아래 pickableSites)
        setSites(await getAllSites());
      } catch (err) {
        console.error(err);
      }
    })();
  }, [userProfile]);

  // 완료 프로젝트 규칙 (2026-10-15 「전부ㄱㄱ — 프로젝트 점검」): 새 잔업은 «진행 중»이고 고른 날짜가 프로젝트
  // 기간(시작~종료 년월) 안인 프로젝트에만 건다 — 마감 끝난 프로젝트에 지출이 새로 붙지 않게, 종료 월 지난
  // 프로젝트가 선택지에 계속 남지 않게. (등록된 잔업을 고치는 휴가관리·지난 달 리포트는 완료 프로젝트도 보여 준다)
  const pickableSites = sites.filter((s) => isSitePickableOn(s, date));

  async function handleSubmit(e) {
    e.preventDefault();
    const totalMinutes = parseInt(hours || 0) * 60 + parseInt(minutesInput || 0);
    if (totalMinutes <= 0) {
      setMessage('잔업 시간을 입력해주세요.');
      return;
    }
    if (!siteId || !pickableSites.some((s) => s.id === siteId)) {
      // 날짜를 바꿔 고른 프로젝트가 기간 밖이 된 경우도 여기서 막는다
      setMessage('프로젝트를 선택해주세요.');
      return;
    }
    const todayStr = getToday();
    if (date > todayStr) {
      setMessage('미래 날짜의 잔업은 등록할 수 없습니다.');
      return;
    }

    const isPast = date < todayStr;
    setSubmitting(true);
    setMessage('');
    try {
      await addOvertimeRecord({
        userId: userProfile.uid,
        userName: userProfile.name,
        departmentId: userProfile.departmentId,
        date,
        minutes: totalMinutes,
        reason,
        siteId: siteId || '',
      });
      setHours('');
      setMinutesInput('');
      setReason('');
      setSiteId('');
      setDate(getToday());
      setMessage(isPast ? '지난 날짜 잔업이 등록되었습니다. 관리자 승인 후 확정됩니다.' : '잔업이 등록되었습니다!');
    } catch (err) {
      setMessage('등록 실패: ' + err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="attendance-page">
      <AttendanceTabs />
      {/* (2026-09-05 대표님 UI 기준안) 페이지 머리 표준화 */}
      <div className="page-header">
        <h2>잔업 등록</h2>
        <div className="page-actions"></div>
      </div>

      <form onSubmit={handleSubmit} className="card">
        <div className="card-body">
          {message && <div className="alert alert-info">{message}</div>}
          <div
            className="form-group date-picker-cell"
            role="button"
            tabIndex={0}
            onClick={() => openPicker(dateInputRef)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openPicker(dateInputRef);
              }
            }}
          >
            <label>날짜</label>
            <input
              aria-label="날짜"
              ref={dateInputRef}
              type="date"
              value={date}
              max={getToday()}
              onChange={(e) => setDate(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              required
              style={{ maxWidth: '100%', minHeight: 36 }}
            />
          </div>
          <div className="form-row">
            <div className="form-group">
              <label>시간</label>
              <input
                aria-label="시간"
                type="number"
                value={hours}
                onChange={(e) => setHours(e.target.value)}
                placeholder="시간"
                min="0"
                max="12"
              />
            </div>
            <div className="form-group">
              <label>분</label>
              <input
                aria-label="분"
                type="number"
                value={minutesInput}
                onChange={(e) => setMinutesInput(e.target.value)}
                placeholder="분"
                min="0"
                max="59"
              />
            </div>
          </div>
          <div className="form-group">
            <label>
              프로젝트 <span style={{ color: 'var(--danger)' }}>*</span>
            </label>
            <Select
              value={siteId}
              onChange={(v) => setSiteId(v)}
              options={pickableSites.map((s) => ({ value: s.id, label: s.name }))}
              placeholder="프로젝트 선택"
              ariaLabel="프로젝트 선택"
            />
          </div>
          <div className="form-group">
            <label>사유</label>
            <input
              aria-label="사유"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="잔업 사유 (선택)"
            />
          </div>
          {date < getToday() && <div className="alert alert-warning">지난 날짜는 관리자 승인이 필요합니다.</div>}
          <button type="submit" className="btn btn-primary" disabled={submitting} style={{ minHeight: 40 }}>
            {submitting ? '등록 중...' : '잔업 등록'}
          </button>
        </div>
      </form>
    </div>
  );
}
