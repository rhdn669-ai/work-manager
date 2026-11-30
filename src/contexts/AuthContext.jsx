import { useState, useEffect, useRef } from 'react';
import { AuthContext } from './useAuth';
import { collection, query, where, getDocs, isServer } from '../config/data';
import { signInToServer, signOutOfServer, serverSessionAlive } from '../services/serverAuth';
import { db } from '../config/data';
import { getDepartmentsByLeader } from '../services/departmentService';
import { getAllSites } from '../services/siteService';
import { INACTIVITY_TIMEOUT_MS, SESSION_ACTIVITY_KEY as ACTIVITY_KEY } from '../utils/sessionConfig';

const ACTIVITY_THROTTLE_MS = 5000;
const NO_ACCESS = '권한이 없는 코드입니다.';

export function AuthProvider({ children }) {
  const [userProfile, setUserProfile] = useState(null);
  const [isLeaderOfTeam, setIsLeaderOfTeam] = useState(false);
  const [isSiteManager, setIsSiteManager] = useState(false);
  const [loading, setLoading] = useState(true);
  // 관리자가 다른 계정으로 임시 로그인 중일 때 원래 관리자 프로필을 보관
  const [impersonator, setImpersonator] = useState(null);
  const lastActivityRef = useRef(0);

  useEffect(() => {
    // localStorage에서 로그인 상태 복원 — 단, 마지막 활동이 12시간 초과면 자동 로그아웃
    const saved = localStorage.getItem('workManagerUser');
    const stashed = localStorage.getItem('workManagerImpersonator');
    const last = Number(localStorage.getItem(ACTIVITY_KEY) || 0);
    const isExpired = saved && last && Date.now() - last > INACTIVITY_TIMEOUT_MS;
    if (isExpired) {
      localStorage.removeItem('workManagerUser');
      localStorage.removeItem('workManagerImpersonator');
      localStorage.removeItem(ACTIVITY_KEY);
      try {
        sessionStorage.setItem('autoLogoutReason', 'inactivity');
      } catch {
        /* ignore */
      }
      setLoading(false);
      return;
    }
    if (stashed) {
      try {
        setImpersonator(JSON.parse(stashed));
      } catch {
        /* ignore */
      }
    }
    if (saved) {
      const profile = JSON.parse(saved);
      // 사내 서버를 쓸 때는 서버 쪽 로그인도 살아 있어야 자료가 보인다.
      // (구글에서 사내 서버로 옮긴 첫날, 예전 로그인 흔적만 남은 사람은 빈 화면을 보게 된다)
      if (isServer) {
        serverSessionAlive()
          .then((alive) => {
            if (!alive) {
              localStorage.removeItem('workManagerUser');
              localStorage.removeItem('workManagerImpersonator');
              setUserProfile(null);
              setLoading(false);
              return;
            }
            setUserProfile(profile);
            localStorage.setItem(ACTIVITY_KEY, String(Date.now()));
            checkTeamLeader(profile.uid);
            if (!stashed) kickIfResigned(profile);
          })
          .catch(() => setLoading(false));
        return;
      }
      setUserProfile(profile);
      // 복원 직후를 활동 시간으로 기록
      localStorage.setItem(ACTIVITY_KEY, String(Date.now()));
      checkTeamLeader(profile.uid);
      if (!stashed) kickIfResigned(profile);
    } else {
      setLoading(false);
    }
  }, []);

  // 로그인해 둔 기기 — 그사이 퇴사 처리됐으면 내보낸다. 화면은 먼저 띄우고 뒤에서 확인한다
  // (2026-11-30 대표님 「권한이 없는 코드라고 해주고 로그인 차단」 · 「나머지 2 3 이어서 실행」)
  async function kickIfResigned(profile) {
    try {
      const snap = await getDocs(query(collection(db, 'users'), where('code', '==', profile.code)));
      if (snap.empty || snap.docs[0].data()?.isActive !== false) return;
      if (isServer) signOutOfServer();
      localStorage.removeItem('workManagerUser');
      localStorage.removeItem(ACTIVITY_KEY);
      try {
        sessionStorage.setItem('autoLogoutReason', 'resigned');
      } catch {
        /* ignore */
      }
      setUserProfile(null);
    } catch {
      /* 확인을 못 하면 그대로 둔다 — 서버 계정 막기가 뒤를 받친다 */
    }
  }

  async function checkTeamLeader(uid) {
    try {
      const [teams, sites] = await Promise.all([getDepartmentsByLeader(uid), getAllSites()]);
      setIsLeaderOfTeam(teams.length > 0);
      setIsSiteManager(sites.some((s) => (s.managerIds || []).includes(uid)));
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  const login = async (code, password = '') => {
    // 사내 서버를 쓸 때는 먼저 서버에 로그인해야 자료를 볼 수 있다.
    // 사번과 비밀번호는 지금까지 쓰던 그대로다(서버가 사번을 아이디로 바꿔 받는다).
    if (isServer) await signInToServer(code, password);
    const q = query(collection(db, 'users'), where('code', '==', code));
    const snapshot = await getDocs(q);
    if (snapshot.empty) {
      throw new Error('코드 또는 비밀번호가 올바르지 않습니다.');
    }
    const userDoc = snapshot.docs[0];
    const data = userDoc.data();
    // 비밀번호가 설정된 경우 검증, 미설정 시 통과
    if (data.password && data.password !== password) {
      throw new Error('코드 또는 비밀번호가 올바르지 않습니다.');
    }
    // 퇴사자는 막는다 (2026-11-30 대표님 「권한이 없는 코드라고 해주고 로그인 차단」)
    if (data.isActive === false) {
      if (isServer) signOutOfServer();
      throw new Error(NO_ACCESS);
    }
    const profile = { ...data, uid: userDoc.id };
    setUserProfile(profile);
    localStorage.setItem('workManagerUser', JSON.stringify(profile));
    await checkTeamLeader(profile.uid);
    return profile;
  };

  // 지문(생체) 로그인 — 비밀번호 검증 없이 저장된 코드로 세션 복원 (생체 인증이 곧 본인확인)
  const loginByCode = async (code) => {
    // 지문 로그인 — 서버 세션이 살아 있으면 그대로 쓰고, 끊겼으면 코드 로그인으로 돌려보낸다.
    if (isServer && !(await signInToServer(code, null))) {
      throw new Error('다시 코드와 비밀번호로 로그인해주세요.');
    }
    const q = query(collection(db, 'users'), where('code', '==', code));
    const snapshot = await getDocs(q);
    if (snapshot.empty) {
      throw new Error('등록 정보를 찾을 수 없습니다. 코드로 다시 로그인해주세요.');
    }
    const userDoc = snapshot.docs[0];
    const profile = { ...userDoc.data(), uid: userDoc.id };
    if (profile.isActive === false) {
      if (isServer) signOutOfServer();
      throw new Error(NO_ACCESS);
    }
    setUserProfile(profile);
    localStorage.setItem('workManagerUser', JSON.stringify(profile));
    await checkTeamLeader(profile.uid);
    return profile;
  };

  const logout = () => {
    if (isServer) signOutOfServer();
    setUserProfile(null);
    setImpersonator(null);
    localStorage.removeItem('workManagerUser');
    localStorage.removeItem('workManagerImpersonator');
    localStorage.removeItem(ACTIVITY_KEY);
  };

  // 무활동 감지 — 사용자 활동 시 마지막 활동 시간 갱신, 주기적으로 만료 체크
  useEffect(() => {
    if (!userProfile) return;

    const updateActivity = () => {
      const now = Date.now();
      if (now - lastActivityRef.current < ACTIVITY_THROTTLE_MS) return;
      lastActivityRef.current = now;
      try {
        localStorage.setItem(ACTIVITY_KEY, String(now));
      } catch {
        /* ignore */
      }
    };

    const checkExpiry = () => {
      const last = Number(localStorage.getItem(ACTIVITY_KEY) || 0);
      if (last && Date.now() - last > INACTIVITY_TIMEOUT_MS) {
        try {
          sessionStorage.setItem('autoLogoutReason', 'inactivity');
        } catch {
          /* ignore */
        }
        logout();
      }
    };

    updateActivity();
    const events = ['mousedown', 'keydown', 'touchstart', 'scroll', 'click'];
    events.forEach((e) => window.addEventListener(e, updateActivity, { passive: true }));

    const interval = setInterval(checkExpiry, 60 * 1000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkExpiry();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      events.forEach((e) => window.removeEventListener(e, updateActivity));
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(interval);
    };
  }, [userProfile?.uid]);

  // 관리자가 다른 사용자 계정으로 전환 (원래 관리자 프로필은 localStorage에 stash)
  const impersonate = async (targetUser) => {
    if (!targetUser || !targetUser.uid) {
      throw new Error('대상 사용자 정보가 없습니다.');
    }
    const admin = impersonator || userProfile;
    if (!admin || admin.role !== 'admin') {
      throw new Error('관리자만 다른 계정으로 전환할 수 있습니다.');
    }
    if (targetUser.uid === admin.uid) {
      throw new Error('본인 계정입니다.');
    }
    // 최초 전환일 때만 관리자 프로필 stash (이미 다른 사용자로 보고 있다가 또 전환하는 경우 원본 유지)
    if (!impersonator) {
      setImpersonator(admin);
      localStorage.setItem('workManagerImpersonator', JSON.stringify(admin));
    }
    const targetProfile = { ...targetUser };
    setUserProfile(targetProfile);
    localStorage.setItem('workManagerUser', JSON.stringify(targetProfile));
    await checkTeamLeader(targetProfile.uid);
    return targetProfile;
  };

  // 임시 로그인 해제 — 원래 관리자 계정으로 복귀
  const stopImpersonation = async () => {
    if (!impersonator) return null;
    const admin = impersonator;
    setUserProfile(admin);
    localStorage.setItem('workManagerUser', JSON.stringify(admin));
    localStorage.removeItem('workManagerImpersonator');
    setImpersonator(null);
    await checkTeamLeader(admin.uid);
    return admin;
  };

  const refreshProfile = async () => {
    if (userProfile) {
      const q = query(collection(db, 'users'), where('code', '==', userProfile.code));
      const snapshot = await getDocs(q);
      if (!snapshot.empty) {
        const doc0 = snapshot.docs[0];
        const updated = { ...doc0.data(), uid: doc0.id };
        setUserProfile(updated);
        localStorage.setItem('workManagerUser', JSON.stringify(updated));
      }
    }
  };

  const isTeamLeader = isLeaderOfTeam || isSiteManager || userProfile?.role === 'manager';
  const isExecutive = ['대표', '부사장'].includes(userProfile?.position);
  // 전사 승인 (모든 부서): 관리자 + 대표/부사장
  const canApproveAll = userProfile?.role === 'admin' || isExecutive;
  // 부서 or 전사 승인: 관리자 + 대표/부사장 + 팀장
  const canApproveLeave = canApproveAll || isTeamLeader;
  // 급여/직원 비용 열람: 관리자 + 대표/부사장 + canViewSalary 플래그
  const canViewSalary = userProfile?.role === 'admin' || isExecutive || !!userProfile?.canViewSalary;
  // 프로젝트(현장) 추가 권한: 관리자 + canCreateSite 플래그
  const canCreateSite = userProfile?.role === 'admin' || !!userProfile?.canCreateSite;
  // 자료실 열람 권한: 관리자 + 대표/부사장 + canViewArchive 플래그 (일반 직원은 기본 미공개)
  const canViewArchive = userProfile?.role === 'admin' || isExecutive || !!userProfile?.canViewArchive;
  // 구매 탭 권한: 관리자 + purchaseAccess 플래그.
  // 발주·BOM·품목·재고·구매처·견적까지 — 결제와 메일 발송은 관리자만 그대로 둔다.
  const canPurchase = userProfile?.role === 'admin' || !!userProfile?.purchaseAccess;

  const value = {
    user: userProfile,
    userProfile,
    loading,
    login,
    loginByCode,
    logout,
    refreshProfile,
    impersonate,
    stopImpersonation,
    impersonator,
    // 관리자가 다른 계정으로 보고 있을 때 true (원래 관리자 프로필은 impersonator에 보관)
    isImpersonating: !!impersonator,
    isAdmin: userProfile?.role === 'admin',
    isManager: userProfile?.role === 'manager',
    isEmployee: userProfile?.role === 'employee',
    isTeamLeader,
    isExecutive,
    canApproveAll,
    canApproveLeave,
    canViewSalary,
    canCreateSite,
    canViewArchive,
    canPurchase,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
