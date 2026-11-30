import { useState, useEffect } from 'react';
import { fmtLong } from '../../utils/dateUtils';
import { useNavigate } from 'react-router-dom';
import { getUsers, updateUser, createUser, seedSiteCreatorsIfNeeded } from '../../services/userService';
import { getDepartments } from '../../services/departmentService';
import { initLeaveBalance, getLeaveBalance, setLeaveRemaining } from '../../services/leaveService';
import { isRealStaff } from '../../utils/workspace';
import { trashGeneric } from '../../services/trashService';
import { setUserResigned } from '../../services/userService';
import { isServer } from '../../config/data';
import { adminSetPassword, adminSetResigned } from '../../services/serverAuth';
import { POSITIONS } from '../../utils/constants';
import { useAuth } from '../../contexts/useAuth';
import Modal from '../../components/common/Modal';
import TrashModal from '../../components/common/TrashModal';
import Select from '../../components/common/Select';
import MoneyInput from '../../components/common/MoneyInput';
import Icon from '../../components/common/Icon';
import Skeleton from '../../components/common/Skeleton';
import { useDialog } from '../../components/common/useDialog';
import ViewSwitch from '../../components/common/ViewSwitch';

function useViewportWidth() {
  const [vw, setVw] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1024));
  useEffect(() => {
    const handler = () => setVw(window.innerWidth);
    window.addEventListener('resize', handler);
    return () => window.removeEventListener('resize', handler);
  }, []);
  return vw;
}

// 날짜 표기는 앱 공통(utils/dateUtils) — 2026.10.20 (2026-10-20)
const fmtDate = (ts) => fmtLong(ts);

// 권한 카드 — 머리(제목·권한자 수·누락 수)를 누르면 펼쳐지고, 권한자와 권한 없는 재직자를 나눠 보여 준다
function PermCard({ title, hint, tone, viewers, missing, open, onToggle, onPick, compact }) {
  const badge = (u, reason, muted) => (
    <button
      type="button"
      key={u.uid}
      className={`perm-badge${muted ? ' is-missing' : ''}${reason === '권한 부여' ? ' is-granted' : ''}`}
      onClick={() => onPick(u)}
      title={`${u.name}${reason ? ` (${reason})` : ' · 권한 없음'}`}
    >
      {u.name}
      {reason && <span className="perm-badge-sub">({reason})</span>}
    </button>
  );
  return (
    <div className={`card perm-card perm-card--${tone}${compact ? ' is-compact' : ''}`}>
      <button type="button" className="perm-card-head" onClick={onToggle} aria-expanded={open}>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} className="perm-card-caret" />
        <strong>{title}</strong>
        <span className="perm-card-count">
          권한자 <b>{viewers.length}</b>명
          {missing.length > 0 && (
            <>
              {' '}
              · 누락 <b className="is-warn">{missing.length}</b>명
            </>
          )}
        </span>
        <span className="perm-card-hint">{hint}</span>
      </button>
      {open && (
        <div className="perm-card-body">
          <div className="perm-group">
            <div className="perm-group-title">권한자</div>
            <div className="perm-badges">
              {viewers.length === 0 ? (
                <span className="text-muted text-sm">권한자 없음</span>
              ) : (
                viewers.map(({ user, reason }) => badge(user, reason, false))
              )}
            </div>
          </div>
          <div className="perm-group">
            <div className="perm-group-title">권한 없음 (재직자)</div>
            <div className="perm-badges">
              {missing.length === 0 ? (
                <span className="text-muted text-sm">없음. 재직자 전원이 권한이 있습니다.</span>
              ) : (
                missing.map((u) => badge(u, '', true))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function UserManagementPage() {
  const { confirm, alert, toast } = useDialog();
  const { impersonate, userProfile } = useAuth();
  const navigate = useNavigate();
  const vw = useViewportWidth();
  const isSmall = vw <= 600;
  const isXSmall = vw <= 360;
  const [permOpen, setPermOpen] = useState({}); // 권한 카드 펼침 { salary, site, archive } — 기본 접힘
  const togglePerm = (k) => setPermOpen((o) => ({ ...o, [k]: !o[k] }));
  const [users, setUsers] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [balances, setBalances] = useState({});
  const [loading, setLoading] = useState(true);
  const [trashOpen, setTrashOpen] = useState(false);
  const [view, setView] = useState('active'); // 'active' | 'resigned'
  const [showModal, setShowModal] = useState(false);
  const [editUser, setEditUser] = useState(null);
  const [form, setForm] = useState({
    name: '',
    code: '',
    password: '',
    role: 'employee',
    position: '',
    departmentId: '',
    joinDate: '',
    fixedCost: '',
    hourlyRate: '',
    phone: '',
    leaveRemaining: '',
    canViewSalary: false,
    canCreateSite: false,
    canViewArchive: false,
    productionAccess: false,
    productionTeam: '',
    purchaseAccess: false,
    productionDefectOnly: false,
    usesVehicle: false,
    vehiclePlate: '',
    vehicleMonthlyCost: '',
  });

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    try {
      const [loadedUsers, d] = await Promise.all([getUsers(), getDepartments()]);
      let u = loadedUsers;
      // 일회성 — 명단 직원에게 프로젝트 추가 권한 부여 (한 번만 실행)
      const seedNames = ['이종현', '손성욱', '이주현', '하성민', '박정현'];
      const granted = await seedSiteCreatorsIfNeeded(seedNames, u).catch(() => []);
      if (granted.length > 0) u = await getUsers();
      setUsers(u);
      setDepartments(d);

      const balMap = {};
      await Promise.all(
        u.map(async (usr) => {
          const bal = await getLeaveBalance(usr.uid).catch(() => null);
          if (bal) balMap[usr.uid] = bal;
        }),
      );
      setBalances(balMap);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  function openCreate() {
    setEditUser(null);
    setForm({
      name: '',
      code: '',
      password: '',
      role: 'employee',
      position: '',
      departmentId: '',
      joinDate: '',
      fixedCost: '',
      hourlyRate: '',
      phone: '',
      leaveRemaining: '',
      canViewSalary: false,
      canCreateSite: false,
      canViewArchive: false,
      productionAccess: false,
      productionTeam: '',
      purchaseAccess: false,
      productionDefectOnly: false,
      usesVehicle: false,
      vehiclePlate: '',
      vehicleMonthlyCost: '',
    });
    setShowModal(true);
  }

  function openEdit(user) {
    const bal = balances[user.uid];
    setEditUser(user);
    setForm({
      name: user.name,
      code: user.code || '',
      password: '',
      role: user.role,
      position: user.position || '',
      departmentId: user.departmentId || '',
      joinDate: user.joinDate || '',
      fixedCost: user.fixedCost || '',
      hourlyRate: user.hourlyRate || '',
      phone: user.phone || '',
      leaveRemaining: bal ? String(bal.remainingDays) : '',
      canViewSalary: !!user.canViewSalary,
      canCreateSite: !!user.canCreateSite,
      canViewArchive: !!user.canViewArchive,
      productionAccess: !!user.productionAccess,
      productionTeam: user.productionTeam || '',
      purchaseAccess: !!user.purchaseAccess,
      productionDefectOnly: !!user.productionDefectOnly,
      usesVehicle: !!user.usesVehicle,
      vehiclePlate: user.vehiclePlate || '',
      vehicleMonthlyCost: user.vehicleMonthlyCost ? Number(user.vehicleMonthlyCost).toLocaleString() : '',
    });
    setShowModal(true);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    // 사내 서버 최소 길이를 4로 맞췄다 (2026-10-20 대표님 「비밀번호는 4자리 이상이면 됨」 · GOTRUE_PASSWORD_MIN_LENGTH 4)
    if (form.password !== '' && form.password.length < 4) {
      toast('비밀번호는 4자 이상이어야 합니다.', 'error');
      return;
    }
    try {
      let targetUid;
      if (editUser) {
        targetUid = editUser.uid;
        const updateData = {
          name: form.name,
          code: form.code,
          role: form.role,
          position: form.position,
          departmentId: form.departmentId,
          joinDate: form.joinDate,
          phone: (form.phone || '').trim(),
          fixedCost: Number(form.fixedCost) || 0,
          hourlyRate: Number(form.hourlyRate) || 0,
          canViewSalary: !!form.canViewSalary,
          canCreateSite: !!form.canCreateSite,
          canViewArchive: !!form.canViewArchive,
          productionAccess: !!form.productionAccess,
          productionTeam: form.productionTeam || '',
          purchaseAccess: !!form.purchaseAccess,
          productionDefectOnly: !!form.productionDefectOnly,
          usesVehicle: !!form.usesVehicle,
          vehiclePlate: form.usesVehicle ? (form.vehiclePlate || '').trim() : '',
          vehicleMonthlyCost: form.usesVehicle ? Number(String(form.vehicleMonthlyCost).replace(/[^\d]/g, '')) || 0 : 0,
        };
        if (form.password !== '' && !isServer) updateData.password = form.password;
        await updateUser(editUser.uid, updateData);
        // 사내 서버 — 비밀번호는 로그인 계정과 직원 기록을 함께 바꾼다
        if (form.password !== '' && isServer) await adminSetPassword(form.code || editUser.code, form.password);
        // 현장 공용 아이디는 연차가 없다 — 입사일도 안 받는다
        if (form.joinDate && !form.productionDefectOnly) await initLeaveBalance(editUser.uid, form.joinDate);
      } else {
        const userId = 'user_' + Date.now();
        targetUid = userId;
        await createUser(userId, {
          uid: userId,
          name: form.name,
          code: form.code,
          role: form.role,
          position: form.position,
          departmentId: form.departmentId,
          joinDate: form.joinDate,
          phone: (form.phone || '').trim(),
          fixedCost: Number(form.fixedCost) || 0,
          hourlyRate: Number(form.hourlyRate) || 0,
          canViewSalary: !!form.canViewSalary,
          canCreateSite: !!form.canCreateSite,
          canViewArchive: !!form.canViewArchive,
          productionAccess: !!form.productionAccess,
          productionTeam: form.productionTeam || '',
          purchaseAccess: !!form.purchaseAccess,
          productionDefectOnly: !!form.productionDefectOnly,
          usesVehicle: !!form.usesVehicle,
          vehiclePlate: form.usesVehicle ? (form.vehiclePlate || '').trim() : '',
          vehicleMonthlyCost: form.usesVehicle ? Number(String(form.vehicleMonthlyCost).replace(/[^\d]/g, '')) || 0 : 0,
          ...(form.password !== '' && !isServer && { password: form.password }),
        });
        // 사내 서버 — 로그인 계정을 만든다. 비밀번호를 비워 두면 초기화 상태로 만들어 직원이 아이디만으로 들어와 정한다
        if (isServer) await adminSetPassword(form.code, form.password || '');
        if (form.joinDate && !form.productionDefectOnly) await initLeaveBalance(userId, form.joinDate);
      }

      // 연차 잔여 조정: 편집 중 현재 잔여와 다르면 업데이트
      if (form.leaveRemaining !== '' && !isNaN(Number(form.leaveRemaining))) {
        const currentBal = editUser ? balances[editUser.uid] : null;
        const newRemaining = Number(form.leaveRemaining);
        if (!currentBal || currentBal.remainingDays !== newRemaining) {
          await setLeaveRemaining(targetUid, newRemaining);
        }
      }

      setShowModal(false);
      await loadData();
    } catch {
      toast('처리 실패', 'error');
    }
  }

  // 퇴사 처리 — 지우지 않는다. 근태·연차·잔업 기록이 uid 로 매여 있어
  // 직원을 지우면 과거 기록에서 이름이 사라진다.
  async function handleResign(user) {
    const ok = await confirm({
      title: '퇴사 처리',
      message:
        `"${user.name}"을(를) 퇴사 처리합니다. ` +
        '지금까지의 근태·연차·잔업 기록은 그대로 남고, ' +
        '앞으로 담당자·팀원을 고르는 자리에는 나타나지 않습니다.',
    });
    if (!ok) return;
    try {
      await setUserResigned(user.uid, true, userProfile?.name || '');
      // 서버 로그인 계정도 막는다 — 앱 기록만 바꾸면 서버 자료로 바로 가는 길이 남는다 (2026-11-30 대표님)
      if (isServer) await syncServerLogin(user, true);
      toast(`${user.name} 퇴사 처리`, 'success');
      setShowModal(false);
      await loadData();
    } catch {
      toast('퇴사 처리 실패', 'error');
    }
  }

  // 서버 계정 막기·풀기가 실패해도 앱 기록은 이미 바뀌었다 — 그 사실만 따로 알린다
  async function syncServerLogin(user, resigned) {
    try {
      await adminSetResigned(user.code, resigned);
    } catch (err) {
      toast(`${user.name} 서버 로그인 ${resigned ? '막기' : '풀기'} 실패. ${err?.message || ''}`.trim(), 'error', 0);
    }
  }

  async function handleRejoin(user) {
    const ok = await confirm({ title: '복직 처리', message: `"${user.name}"을(를) 재직 상태로 되돌립니다.` });
    if (!ok) return;
    try {
      await setUserResigned(user.uid, false);
      if (isServer) await syncServerLogin(user, false);
      toast(`${user.name} 복직 처리`, 'success');
      setShowModal(false);
      await loadData();
    } catch {
      toast('복직 처리 실패', 'error');
    }
  }

  async function handleDelete(user) {
    if (
      !(await confirm(
        `"${user.name}" 직원을 삭제할까요?\n퇴사한 직원은 삭제 대신 「퇴사 처리」를 쓰세요. 기록이 남습니다.`,
      ))
    )
      return;
    try {
      await trashGeneric(
        'users',
        user.uid,
        {
          title: user.name,
          summary: [user.position, user.code].filter(Boolean).join(' · '),
        },
        userProfile?.name || '',
      );
      toast('휴지통으로 이동했습니다');
      setShowModal(false);
      await loadData();
    } catch {
      toast('삭제 실패', 'error');
    }
  }

  async function handleResetPassword() {
    if (!editUser) return;
    if (
      !(await confirm(
        `"${editUser.name}"의 비밀번호를 초기화하시겠습니까?\n본인이 다음 로그인 시 새 비밀번호를 직접 설정합니다.`,
      ))
    )
      return;
    try {
      // 사내 서버는 로그인 계정 비밀번호도 함께 막고, 24시간 안에 아이디만으로 들어와 새로 정하게 한다
      if (isServer) await adminSetPassword(editUser.code, '');
      else await updateUser(editUser.uid, { password: '' });
      setForm((f) => ({ ...f, password: '' }));
      setEditUser((u) => (u ? { ...u, password: '' } : u));
      await loadData();
      toast(
        isServer
          ? `${editUser.name} 비밀번호 초기화. 24시간 안에 로그인 화면에서 코드만 넣고 들어와 새 비밀번호를 정하세요.`
          : `${editUser.name} 비밀번호 초기화. 다음 로그인 때 새 비밀번호를 설정합니다.`,
        'success',
        0,
      );
    } catch (err) {
      toast(`초기화 실패. ${err?.message || '다시 시도해 주세요'}`, 'error', 0);
    }
  }

  async function handleImpersonate(u) {
    if (u.uid === userProfile?.uid) {
      alert('이미 본인 계정입니다');
      return;
    }
    if (
      !(await confirm(
        `${u.name}(${u.code}) 계정으로 전환하시겠습니까?\n상단 배너의 "관리자로 돌아가기"로 복귀할 수 있습니다.`,
      ))
    )
      return;
    try {
      await impersonate(u);
      navigate('/');
    } catch {
      toast('전환 실패', 'error');
    }
  }

  const deptMap = {};
  departments.forEach((d) => {
    deptMap[d.id] = d.name;
  });

  const EXECUTIVE_POSITIONS = ['대표', '부사장'];
  function getSalaryPermissionReason(u) {
    if (u.role === 'admin') return '관리자';
    if (EXECUTIVE_POSITIONS.includes(u.position)) return u.position;
    if (u.canViewSalary) return '권한 부여';
    return null;
  }
  // 재직·퇴사를 나눠 본다. 퇴사자는 지운 것이 아니라 접어둔 것이다.
  const activeUsers = users.filter((u) => u.isActive !== false);
  // 공용 아이디는 계정이지 사람이 아니다 — 목록에는 두되 인원 수에서는 뺀다
  const activeStaffCount = activeUsers.filter(isRealStaff).length;
  const resignedUsers = users.filter((u) => u.isActive === false);
  const shownUsers = view === 'resigned' ? resignedUsers : activeUsers;

  const salaryViewers = users.map((u) => ({ user: u, reason: getSalaryPermissionReason(u) })).filter((x) => x.reason);

  function getCreateSiteReason(u) {
    if (u.role === 'admin') return '관리자';
    if (u.canCreateSite) return '권한 부여';
    return null;
  }
  const siteCreators = users.map((u) => ({ user: u, reason: getCreateSiteReason(u) })).filter((x) => x.reason);

  function getArchiveViewReason(u) {
    if (u.role === 'admin') return '관리자';
    if (EXECUTIVE_POSITIONS.includes(u.position)) return u.position;
    if (u.canViewArchive) return '권한 부여';
    return null;
  }
  const archiveViewers = users.map((u) => ({ user: u, reason: getArchiveViewReason(u) })).filter((x) => x.reason);
  // 권한이 없는 재직자(공용 아이디 제외) — 「누락」으로 함께 보여 준다
  const permMissing = (reasonOf) => activeUsers.filter(isRealStaff).filter((u) => !reasonOf(u));

  if (loading) return <Skeleton.Rows count={6} />;

  return (
    <div className="user-management-page">
      <div className="page-header">
        <h2>직원 관리</h2>
        <div className="page-actions">
          <button type="button" className="btn btn-sm btn-outline" onClick={() => setTrashOpen(true)}>
            <Icon name="trash" className="btn-ic" />
            휴지통
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
            <Icon name="plus" className="btn-ic" />
            직원 추가
          </button>
        </div>
      </div>

      <TrashModal
        isOpen={trashOpen}
        onClose={() => setTrashOpen(false)}
        types={['users']}
        title="직원 휴지통"
        onChange={loadData}
      />
      <p className="text-muted text-sm" style={{ marginBottom: 12 }}>
        ※ 누적 연차는 입사일 기준으로 계산됩니다. "연차 수정"에는 현재 잔여만 입력하세요.
      </p>

      {/* 권한 카드 3종 — 기본은 접힘, 펼치면 권한자와 «권한 없는 재직자»가 함께 보인다
          (2026-09-05 대표님 「권한 누락 항목도 표시하고 열고 접는 형태로」) */}
      <PermCard
        id="salary"
        title="금액 열람 권한"
        hint="관리자·대표·부사장은 자동 포함. 이름을 누르면 권한을 바꿀 수 있습니다."
        tone="accent"
        viewers={salaryViewers}
        missing={permMissing(getSalaryPermissionReason)}
        open={!!permOpen.salary}
        onToggle={() => togglePerm('salary')}
        onPick={openEdit}
        compact={isXSmall}
      />
      <PermCard
        id="site"
        title="프로젝트 추가 권한"
        hint="관리자는 자동 포함. 이름을 누르면 권한을 바꿀 수 있습니다."
        tone="primary"
        viewers={siteCreators}
        missing={permMissing(getCreateSiteReason)}
        open={!!permOpen.site}
        onToggle={() => togglePerm('site')}
        onPick={openEdit}
        compact={isXSmall}
      />
      <PermCard
        id="archive"
        title="자료실 열람 권한"
        hint="관리자·대표·부사장은 자동 포함. 이름을 누르면 권한을 바꿀 수 있습니다."
        tone="grey"
        viewers={archiveViewers}
        missing={permMissing(getArchiveViewReason)}
        open={!!permOpen.archive}
        onToggle={() => togglePerm('archive')}
        onPick={openEdit}
        compact={isXSmall}
      />

      {/* (2026-09-05 대표님 UI 기준안) 재직/퇴사 보기 전환 → 공용 ViewSwitch */}
      <div className="no-print" style={{ marginBottom: 12, display: 'flex', justifyContent: 'flex-end' }}>
        <ViewSwitch
          options={[
            { value: 'active', label: '재직', count: activeStaffCount },
            { value: 'resigned', label: '퇴사', count: resignedUsers.length },
          ]}
          value={view}
          onChange={setView}
          ariaLabel="재직/퇴사 보기"
        />
      </div>

      <div className="table-scroll-x">
        <table className="table user-management-table table-clickable cards-sm">
          <thead>
            <tr>
              <th scope="col">이름</th>
              <th scope="col">코드</th>
              <th scope="col" style={isSmall ? { display: 'none' } : undefined}>
                직급
              </th>
              <th scope="col" style={isSmall ? { display: 'none' } : undefined}>
                연락처
              </th>
              <th scope="col">부서</th>
              <th scope="col">고정비용</th>
              <th scope="col" style={isSmall ? { display: 'none' } : undefined}>
                시급
              </th>
              <th scope="col" style={isSmall ? { display: 'none' } : undefined}>
                {view === 'resigned' ? '퇴사일' : '입사일'}
              </th>
              <th scope="col">연차 (누적/사용/잔여)</th>
              <th scope="col" style={{ width: 44 }} aria-label="로그인 전환"></th>
            </tr>
          </thead>
          <tbody>
            {shownUsers.map((u) => {
              const bal = balances[u.uid];
              const isSelf = u.uid === userProfile?.uid;
              return (
                <tr key={u.uid} onClick={() => openEdit(u)} style={{ cursor: 'pointer', height: 36 }}>
                  <td
                    data-label="이름"
                    title={u.name}
                    style={{ wordBreak: 'break-word', overflowWrap: 'break-word', minHeight: 36 }}
                  >
                    {u.name}
                    {/* 공용 아이디는 사람이 아니라 계정 — 목록에서 한눈에 갈리게 */}
                    {!isRealStaff(u) && <span className="user-shared-tag">공용</span>}
                    {u.isActive === false && (
                      <span className="purchase-badge purchase-badge-closed" style={{ marginLeft: 6 }}>
                        퇴사
                      </span>
                    )}
                  </td>
                  <td data-label="코드" title={u.code || ''} style={{ minHeight: 36 }}>
                    <code>{u.code}</code>
                  </td>
                  <td
                    data-label="직급"
                    title={u.position || ''}
                    style={isSmall ? { display: 'none' } : { minHeight: 36 }}
                  >
                    <span className={`badge badge-position${u.position ? `-${u.position}` : ''}`}>
                      {u.position || '-'}
                    </span>
                  </td>
                  <td
                    data-label="연락처"
                    title={u.phone || ''}
                    style={{
                      fontSize: 12,
                      fontVariantNumeric: 'tabular-nums',
                      minHeight: 36,
                      ...(isSmall ? { display: 'none' } : {}),
                    }}
                  >
                    {u.phone || '-'}
                  </td>
                  <td data-label="부서" title={deptMap[u.departmentId] || ''} style={{ minHeight: 36 }}>
                    {deptMap[u.departmentId] || '-'}
                  </td>
                  <td data-label="고정비용" className="col-num" style={{ fontSize: 12 }}>
                    {u.fixedCost ? Number(u.fixedCost).toLocaleString() + '원' : '-'}
                  </td>
                  <td
                    data-label="시급"
                    className="col-num"
                    style={{ fontSize: 12, ...(isSmall ? { display: 'none' } : {}) }}
                  >
                    {u.hourlyRate ? Number(u.hourlyRate).toLocaleString() + '원' : '-'}
                  </td>
                  <td
                    data-label={view === 'resigned' ? '퇴사일' : '입사일'}
                    style={{ fontSize: 12, minHeight: 36, ...(isSmall ? { display: 'none' } : {}) }}
                  >
                    {view === 'resigned' ? fmtDate(u.resignedAt) : u.joinDate || '-'}
                  </td>
                  <td data-label="연차 (누적/사용/잔여)">
                    {bal ? (
                      <span
                        className="leave-balance-cell"
                        title={`누적 ${bal.totalDays} / 사용 ${bal.usedDays} / 잔여 ${bal.remainingDays}`}
                        style={{
                          fontVariantNumeric: 'tabular-nums',
                          fontSize: 12,
                          whiteSpace: 'normal',
                          overflowWrap: 'break-word',
                          display: 'inline-flex',
                          flexWrap: 'wrap',
                          gap: 2,
                        }}
                      >
                        <span className="leave-total leave-balance-detail">{bal.totalDays}</span>
                        <span className="leave-sep leave-balance-detail">/</span>
                        <span className="leave-used leave-balance-detail">{bal.usedDays}</span>
                        <span className="leave-sep leave-balance-detail">/</span>
                        <strong
                          className="leave-remaining"
                          style={bal.remainingDays < 0 ? { color: 'var(--danger, #dc2626)' } : undefined}
                        >
                          {bal.remainingDays}
                        </strong>
                      </span>
                    ) : (
                      '-'
                    )}
                  </td>
                  <td className="col-action" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="impersonate-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleImpersonate(u);
                      }}
                      disabled={isSelf}
                      title={isSelf ? '본인 계정' : `${u.name}(${u.code}) 계정으로 로그인`}
                      aria-label={`${u.name} 계정으로 전환`}
                    >
                      <Icon name="chevronRight" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Modal isOpen={showModal} onClose={() => setShowModal(false)} title={editUser ? '사용자 수정' : '직원 추가'}>
        <form onSubmit={handleSubmit}>
          {/* 현장 공용 아이디 — 이름·코드·비밀번호만 받는다.
              입사일·급여·연차 같은 인사 정보는 쓸 일이 없어 켜면 아래 칸이 접힌다 (2026-08-22 대표님) */}
          <div className="form-group">
            <div className="toggle-row">
              <div className="toggle-row-text">
                <span className="toggle-row-title">불량 조치 전용 (현장 공용)</span>
                <small className="text-muted">
                  여러 사람이 함께 쓰는 현장 아이디. 로그인하면 생산현황에서 불량 확인·조치만 합니다. 인사 정보 없음.
                </small>
              </div>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={!!form.productionDefectOnly}
                  onChange={(e) => setForm({ ...form, productionDefectOnly: e.target.checked })}
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>
          <div className="form-group">
            <label>이름</label>
            <input
              aria-label="이름"
              type="text"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <div className="form-group">
            <label>로그인 코드</label>
            <input
              aria-label="로그인 코드"
              type="text"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              placeholder="예: 1234"
              required
            />
          </div>
          <div className="form-group">
            <label>
              비밀번호{' '}
              {editUser && (
                <span className="text-muted text-sm" style={{ fontWeight: 400 }}>
                  (비워두면 기존 유지)
                </span>
              )}
              {editUser && (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={handleResetPassword}
                  style={{ float: 'right', fontSize: 'var(--font-xs)', padding: 'var(--space-1) var(--space-2)' }}
                  title="비밀번호를 지워 다음 로그인 시 본인이 직접 재설정하게 함"
                >
                  초기화
                </button>
              )}
            </label>
            {editUser && !editUser.password && (
              <div
                style={{
                  marginBottom: 6,
                  fontSize: 12,
                  color: 'var(--danger, #dc2626)',
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <Icon name="check" size={13} /> 초기화됨. 다음 로그인 때 본인이 비밀번호 설정
              </div>
            )}
            <input
              type="text"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              placeholder={editUser ? '변경 시에만 입력 (4자 이상)' : '비밀번호 입력 (4자 이상)'}
              autoComplete="new-password"
            />
          </div>
          {/* 현장 공용 아이디는 여기까지 필요 없다 — 이름·코드·비밀번호만 받는다 */}
          {!form.productionDefectOnly && (
            <>
              <div className="form-group">
                <label>직급</label>
                <Select
                  value={form.position}
                  onChange={(v) => setForm({ ...form, position: v })}
                  options={POSITIONS.map((p) => ({ value: p, label: p }))}
                  ariaLabel="직급 선택"
                  placeholder="없음"
                />
              </div>
              <div className="form-group">
                <label>부서</label>
                <Select
                  value={form.departmentId}
                  onChange={(v) => setForm({ ...form, departmentId: v })}
                  options={departments.map((d) => ({ value: d.id, label: d.name }))}
                  ariaLabel="부서 선택"
                  placeholder="선택"
                />
              </div>
              <div className="form-group">
                <label>연락처</label>
                <input
                  aria-label="연락처"
                  type="text"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="예: 010-1234-5678"
                  inputMode="tel"
                />
              </div>
              <div className="form-group">
                <label>고정비용 (월급, 원)</label>
                <MoneyInput
                  value={form.fixedCost}
                  onChange={(e) => setForm({ ...form, fixedCost: e.target.value })}
                  placeholder="예: 3,000,000"
                />
              </div>
              <div className="form-group">
                <label>시급 (잔업 단가, 원)</label>
                <MoneyInput
                  value={form.hourlyRate}
                  onChange={(e) => setForm({ ...form, hourlyRate: e.target.value })}
                  placeholder="예: 15,000"
                />
              </div>
              {form.role !== 'admin' && (
                <div className="form-group">
                  <label>입사일</label>
                  <input
                    aria-label="입사일"
                    type="date"
                    value={form.joinDate}
                    onChange={(e) => setForm({ ...form, joinDate: e.target.value })}
                    required
                  />
                </div>
              )}
              {(() => {
                const autoGranted = form.role === 'admin' || EXECUTIVE_POSITIONS.includes(form.position);
                const on = autoGranted || !!form.canViewSalary;
                return (
                  <div className="form-group">
                    <div className="toggle-row">
                      <div className="toggle-row-text">
                        <span className="toggle-row-title">금액 열람 권한</span>
                        <small className="text-muted">
                          {autoGranted
                            ? '관리자/대표/부사장은 자동으로 부여됩니다.'
                            : '프로젝트 단가·고정비용 등 금액 정보 열람 여부'}
                        </small>
                      </div>
                      <label className={`toggle-switch${autoGranted ? ' is-locked' : ''}`}>
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={autoGranted}
                          onChange={(e) => setForm({ ...form, canViewSalary: e.target.checked })}
                        />
                        <span className="toggle-slider" />
                      </label>
                    </div>
                  </div>
                );
              })()}
              {(() => {
                const autoGranted = form.role === 'admin';
                const on = autoGranted || !!form.canCreateSite;
                return (
                  <div className="form-group">
                    <div className="toggle-row">
                      <div className="toggle-row-text">
                        <span className="toggle-row-title">프로젝트 추가 권한</span>
                        <small className="text-muted">
                          {autoGranted ? '관리자는 자동으로 부여됩니다.' : '프로젝트 목록에서 신규 프로젝트 등록'}
                        </small>
                      </div>
                      <label className={`toggle-switch${autoGranted ? ' is-locked' : ''}`}>
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={autoGranted}
                          onChange={(e) => setForm({ ...form, canCreateSite: e.target.checked })}
                        />
                        <span className="toggle-slider" />
                      </label>
                    </div>
                  </div>
                );
              })()}
              {(() => {
                const autoGranted = form.role === 'admin' || ['대표', '부사장'].includes(form.position);
                const on = autoGranted || !!form.canViewArchive;
                return (
                  <div className="form-group">
                    <div className="toggle-row">
                      <div className="toggle-row-text">
                        <span className="toggle-row-title">자료실 열람 권한</span>
                        <small className="text-muted">
                          {autoGranted
                            ? '관리자·대표/부사장은 자동으로 부여됩니다.'
                            : '일반 직원은 기본 미공개. 켜면 자료실 메뉴가 보입니다.'}
                        </small>
                      </div>
                      <label className={`toggle-switch${autoGranted ? ' is-locked' : ''}`}>
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={autoGranted}
                          onChange={(e) => setForm({ ...form, canViewArchive: e.target.checked })}
                        />
                        <span className="toggle-slider" />
                      </label>
                    </div>
                  </div>
                );
              })()}
              {(() => {
                const autoGranted = form.role === 'admin';
                const on = autoGranted || !!form.productionAccess;
                return (
                  <div className="form-group">
                    <div className="toggle-row">
                      <div className="toggle-row-text">
                        <span className="toggle-row-title">생산·품질 권한</span>
                        <small className="text-muted">
                          {autoGranted
                            ? '관리자는 자동으로 부여됩니다. 지우고 되살리는 것은 관리자만 할 수 있습니다.'
                            : '켜면 생산현황 검수·판넬 등록·품질 대장 작성. 삭제·휴지통은 관리자만.'}
                        </small>
                      </div>
                      <label className={`toggle-switch${autoGranted ? ' is-locked' : ''}`}>
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={autoGranted}
                          onChange={(e) => setForm({ ...form, productionAccess: e.target.checked })}
                        />
                        <span className="toggle-slider" />
                      </label>
                    </div>
                    {/* 생산 팀 — 생산 작업공간에 들어오면 먼저 열 화면 (2026-10-20 대표님 「본인 업무 별로 분리」) */}
                    {on && (
                      <div className="toggle-sub">
                        <span className="form-label">
                          생산 팀 <small className="text-muted">들어오면 먼저 열 화면</small>
                        </span>
                        <Select
                          value={form.productionTeam || ''}
                          onChange={(v) => setForm({ ...form, productionTeam: v })}
                          options={[
                            { value: '', label: '지정 안 함 (생산현황)' },
                            { value: '생산관리', label: '생산관리 → 생산현황' },
                            { value: '자재과', label: '자재과 → 자재 · 호기 자재 체크' },
                            { value: '품질', label: '품질 → 불량 · 등록' },
                          ]}
                          ariaLabel="생산 팀"
                        />
                      </div>
                    )}
                  </div>
                );
              })()}
              {(() => {
                const autoGranted = form.role === 'admin';
                const on = autoGranted || !!form.purchaseAccess;
                return (
                  <div className="form-group">
                    <div className="toggle-row">
                      <div className="toggle-row-text">
                        <span className="toggle-row-title">구매 권한</span>
                        <small className="text-muted">
                          {autoGranted
                            ? '관리자는 자동으로 부여됩니다.'
                            : '켜면 구매 탭(발주·BOM·품목·재고·구매처·견적) 사용. 결제와 메일 발송은 관리자만.'}
                        </small>
                      </div>
                      <label className={`toggle-switch${autoGranted ? ' is-locked' : ''}`}>
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={autoGranted}
                          onChange={(e) => setForm({ ...form, purchaseAccess: e.target.checked })}
                        />
                        <span className="toggle-slider" />
                      </label>
                    </div>
                  </div>
                );
              })()}
              <div className="form-group">
                <div className="toggle-row">
                  <div className="toggle-row-text">
                    <span className="toggle-row-title">차량 운행자 지정</span>
                    <small className="text-muted">
                      지정하면 매월 누적 키로수를 입력할 때까지 로그인마다 안내창이 뜹니다.
                    </small>
                  </div>
                  <label className="toggle-switch">
                    <input
                      type="checkbox"
                      checked={!!form.usesVehicle}
                      onChange={(e) => setForm({ ...form, usesVehicle: e.target.checked })}
                    />
                    <span className="toggle-slider" />
                  </label>
                </div>
              </div>
              {form.usesVehicle && (
                <>
                  <div className="form-group">
                    <label>
                      차량번호{' '}
                      <span className="text-muted text-sm" style={{ fontWeight: 400 }}>
                        (선택)
                      </span>
                    </label>
                    <input
                      type="text"
                      value={form.vehiclePlate}
                      onChange={(e) => setForm({ ...form, vehiclePlate: e.target.value })}
                      placeholder="예: 12가 3456"
                      maxLength={20}
                    />
                  </div>
                  <div className="form-group">
                    <label>
                      차량 월 금액{' '}
                      <span className="text-muted text-sm" style={{ fontWeight: 400 }}>
                        (원, 선택)
                      </span>
                    </label>
                    <MoneyInput
                      value={form.vehicleMonthlyCost}
                      onChange={(e) => setForm({ ...form, vehicleMonthlyCost: e.target.value })}
                      placeholder="예: 500,000"
                    />
                    <small className="text-muted">리스료·보조금 등 매월 같은 금액. 운행일지에 표시.</small>
                  </div>
                </>
              )}
              {editUser && balances[editUser.uid] && (
                <div className="form-group">
                  <label>
                    잔여 연차 조정 (일)
                    <span className="text-muted text-sm" style={{ marginLeft: 8, fontWeight: 400 }}>
                      누적 {balances[editUser.uid].totalDays}일 · 사용 {balances[editUser.uid].usedDays}일
                    </span>
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    value={form.leaveRemaining}
                    onChange={(e) => setForm({ ...form, leaveRemaining: e.target.value })}
                    placeholder="현재 잔여 일수 (음수 입력 가능)"
                  />
                  <small className="text-muted">초과 사용 시 음수(-) 입력 가능. 이후 발생분은 자동 계산.</small>
                </div>
              )}
            </>
          )}
          <div className="modal-actions" style={{ justifyContent: 'space-between' }}>
            {editUser ? (
              <div style={{ display: 'flex', gap: 6 }}>
                {editUser.isActive === false ? (
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => handleRejoin(editUser)}>
                    복직 처리
                  </button>
                ) : (
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => handleResign(editUser)}>
                    퇴사 처리
                  </button>
                )}
                <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDelete(editUser)}>
                  <Icon name="trash" className="btn-ic" />
                  삭제
                </button>
              </div>
            ) : (
              <span />
            )}
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="btn btn-outline" onClick={() => setShowModal(false)}>
                취소
              </button>
              <button type="submit" className="btn btn-primary">
                {editUser ? '수정' : '추가'}
              </button>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
