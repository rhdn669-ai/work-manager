import { useState, useMemo, useEffect, useRef } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../../contexts/useAuth';
import {
  subscribePreferences,
  setSidebarPref,
  clearSidebarPref,
  setSeededAdminDefaults,
} from '../../services/userPreferenceService';
import { subscribePaymentPendingPurchases, countPaymentPending } from '../../services/purchaseService';
import { useDialog } from './useDialog';
import Icon from './Icon';
import { getWorkspaceMode, canProduction } from '../../utils/workspace';

// 관리자에게만 1회 자동 추가되는 기본 대분류 (삭제 후 재등장 방지를 위해 didSeedAdminDefaults 플래그로 관리)
const ADMIN_DEFAULT_GROUP_LABELS = ['직원', '외주', '비용'];
import Modal from './Modal';

// 구버전 호환 — 기존 localStorage 값을 1회 Firestore로 마이그레이션 후 삭제
const LS_KEY_PREFIX = 'sidebar-order-v1:';
const lsKeyFor = (uid) => (uid ? `${LS_KEY_PREFIX}${uid}` : null);

// 마지막으로 받은 순서·대분류 — 화면을 열 때 서버 답을 기다리지 않고 그 모양으로 바로 그린다.
// 안 그러면 대분류 없는 메뉴가 먼저 그려졌다가 갈라지는 잔상이 보였다 (2026-10-27 대표님).
// 서버가 늘 원본이고 이것은 보이기용 사본이다.
const SHAPE_KEY_PREFIX = 'wm.sidebarShape:';
function readShape(uid) {
  if (!uid) return null;
  try {
    const v = JSON.parse(localStorage.getItem(`${SHAPE_KEY_PREFIX}${uid}`) || 'null');
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}
function writeShape(uid, order, groups) {
  if (!uid) return;
  try {
    localStorage.setItem(`${SHAPE_KEY_PREFIX}${uid}`, JSON.stringify({ order: order || null, groups: groups || [] }));
  } catch {
    /* 저장 공간이 막혀도 메뉴는 그려진다 */
  }
}

// 기본 메뉴 정의
function buildAllItems({ isAdmin, canApproveLeave, canCreateSite, canViewArchive, canPurchase, canApproveAll }) {
  return [
    { key: 'home', to: '/dashboard', label: '홈', icon: 'home', show: true, end: false },
    { key: 'library', to: '/library', label: '자료실', icon: 'folder', show: canViewArchive, end: true },
    // 취업규칙 — 전 직원에게 (근로기준법 제14조 «자유롭게 열람») (2026-10-06 대표님)
    { key: 'work-rules', to: '/rules', label: '취업규칙', icon: 'doc', show: true, end: true },
    { key: 'admin-users', to: '/admin/users', label: '직원', icon: 'users', show: isAdmin, end: false },
    { key: 'admin-reports', to: '/admin/reports', label: '잔업·연차', icon: 'clock', show: isAdmin },
    { key: 'admin-outsource', to: '/admin/outsource', label: '외주 관리', icon: 'briefcase', show: isAdmin },
    { key: 'attendance', to: '/attendance', label: '잔업', icon: 'clock', show: !isAdmin, end: true },
    { key: 'leave', to: '/leave', label: '연차', icon: 'calendar', show: !isAdmin, end: true },
    {
      key: 'sites',
      to: '/sites',
      label: '프로젝트',
      icon: 'building',
      show: isAdmin || canApproveLeave || canCreateSite,
      end: true,
    },
    { key: 'admin-total-closing', to: '/admin/total-closing', label: '총 마감', icon: 'check', show: isAdmin },
    {
      key: 'admin-margin-closing',
      to: '/admin/margin-closing',
      label: '마감 리스트',
      icon: 'list',
      show: canApproveAll || canPurchase, // 라우트 조건과 같게 (2026-10-28 구매 권한 포함)
    },
    {
      key: 'manage-team-employee',
      to: '/manage/team',
      label: '우리 팀',
      icon: 'users',
      show: !isAdmin && !canApproveLeave,
      end: true,
    },
    {
      key: 'manage-leave',
      to: '/manage/leave',
      label: '우리 팀',
      icon: 'users',
      show: canApproveLeave && !isAdmin,
      end: true,
    },
    {
      key: 'manage-my-projects',
      to: '/manage/my-projects',
      label: '외주',
      icon: 'briefcase',
      show: canApproveLeave && !isAdmin,
      end: true,
    },
    { key: 'admin-events', to: '/admin/events', label: '이벤트·공지', icon: 'alert', show: isAdmin },
    { key: 'admin-vehicle-log', to: '/admin/vehicle-log', label: '운행일지', icon: 'list', show: isAdmin },
    { key: 'admin-purchase', to: '/admin/purchase', label: '구매', icon: 'cart', show: canPurchase, end: false },
    { key: 'admin-payment', to: '/admin/payment', label: '결제', icon: 'card', show: isAdmin, end: false },
    { key: 'admin-mail', to: '/admin/mail', label: '메일 발송', icon: 'mail', show: isAdmin, end: false },
    { key: 'admin-trash', to: '/admin/trash', label: '휴지통', icon: 'trash', show: isAdmin, end: false },
  ];
}

// 생산·품질 워크스페이스 전용 메뉴 (완전 분리 — 업무 메뉴 미노출)
function buildProductionItems() {
  return [
    // 생산현황 · 불량 · 자재를 팀 업무별로 나눴다 (2026-10-20 대표님 「본인 업무 별로 분리」).
    // 생산현황은 end — 안 그러면 /production/defects·materials 에서도 함께 켜진다
    { key: 'production', to: '/production', label: '생산현황', icon: 'grid', show: true, end: true },
    { key: 'defects', to: '/production/defects', label: '품질검수', icon: 'alert', show: true, end: false },
    { key: 'materials', to: '/production/materials', label: '자재', icon: 'archive', show: true, end: false },
    { key: 'quality', to: '/quality', label: '품질보증', icon: 'doc', show: true, end: false },
  ];
}

// 순서·대분류를 한 줄 글자로 — 서버에 있는 것과 같은지 견주는 데만 쓴다
const shapeOf = (order, groups) => JSON.stringify({ order: order || null, groups: groups || [] });

export default function Sidebar({ isOpen }) {
  const { userProfile, isAdmin, canApproveLeave, canCreateSite, canViewArchive, canPurchase, canApproveAll } =
    useAuth();
  const { confirm } = useDialog();
  const [editing, setEditing] = useState(false);
  const [order, setOrder] = useState(() => readShape(userProfile?.uid)?.order || null);
  const [groups, setGroups] = useState(() => readShape(userProfile?.uid)?.groups || []); // [{ key, label, isGroup: true }]
  // 순서·대분류를 한 번이라도 받았나(또는 기억해 둔 모양이 있나) — 그 전엔 메뉴 목록을 감춘다
  const [shapeReady, setShapeReady] = useState(() => !!readShape(userProfile?.uid));

  // 로그인 계정(uid)이 바뀔 때마다 Firestore 구독 + 구버전 LS 마이그레이션 + 관리자 기본 대분류 seed
  // - 처음 동기화될 때 Firestore에 sidebar pref가 없고 LS에 값이 있으면 → 업로드 후 LS 삭제
  // - 관리자(isAdmin=true)이고 didSeedAdminDefaults 플래그가 없으면 → ADMIN_DEFAULT_GROUP_LABELS 1회 추가
  // - 이후 모든 변경은 Firestore가 source of truth (다른 PC/기기 실시간 반영)
  const migratedRef = useRef(false);
  const seedAttemptedRef = useRef(false);
  // 서버에 있는 것과 같다고 아는 마지막 모양 — 되돌려 보내지 않으려고 둔다
  const lastSyncedRef = useRef(null);
  // 계정(uid) 변경 시 편집모드·목록 리셋 — 이전 렌더 값 비교 패턴 (effect 내 동기 setState 회피)
  const uid = userProfile?.uid;
  const [prevUid, setPrevUid] = useState(uid);
  if (prevUid !== uid) {
    setPrevUid(uid);
    setEditing(false);
    const cached = readShape(uid);
    setOrder(cached?.order || null);
    setGroups(cached?.groups || []);
    setShapeReady(!!cached);
  }
  useEffect(() => {
    const uid = userProfile?.uid;
    migratedRef.current = false;
    seedAttemptedRef.current = false;
    if (!uid) {
      return;
    }

    const unsub = subscribePreferences(uid, (data) => {
      let nextOrder = null;
      let nextGroups = [];
      // 서버에서 온 모양을 적어 둔다 — 이 값 때문에 다시 저장하지 않기 위해서다.
      // 적어 두지 않으면 「받으면 상태가 바뀌고 → 바뀌었으니 저장하고 → 저장했으니 다시
      // 받는」 고리가 돌아, 1초마다 읽고 쓰기를 되풀이한다
      // (2026-09-12 대표님 「태블릿에서 아직도 어플이 너무 느린데 왜그렇지」 —
      //  12초에 읽기 24회·쓰기 12회가 이 고리였다).

      const sidebar = data?.sidebar;
      if (sidebar && (Array.isArray(sidebar.order) || Array.isArray(sidebar.groups))) {
        nextOrder = Array.isArray(sidebar.order) ? sidebar.order : null;
        nextGroups = Array.isArray(sidebar.groups) ? sidebar.groups : [];
        lastSyncedRef.current = shapeOf(nextOrder, nextGroups);
        setOrder(nextOrder);
        setGroups(nextGroups);
        writeShape(uid, nextOrder, nextGroups);
        setShapeReady(true);
        migratedRef.current = true;
      } else if (!migratedRef.current) {
        // Firestore에 값이 없는 경우 — 구버전 LS 1회 마이그레이션 시도
        migratedRef.current = true;
        const key = lsKeyFor(uid);
        if (key) {
          try {
            const raw = JSON.parse(localStorage.getItem(key) || 'null');
            if (Array.isArray(raw)) {
              nextOrder = raw;
            } else if (raw && typeof raw === 'object') {
              nextOrder = Array.isArray(raw.order) ? raw.order : null;
              nextGroups = Array.isArray(raw.groups) ? raw.groups : [];
            }
          } catch {
            /* 무시 */
          }
        }
        setOrder(nextOrder);
        setGroups(nextGroups);
        writeShape(uid, nextOrder, nextGroups);
        setShapeReady(true);
        if (nextOrder || nextGroups.length > 0) {
          setSidebarPref(uid, { order: nextOrder, groups: nextGroups })
            .then(() => {
              try {
                if (key) localStorage.removeItem(key);
              } catch {
                /* 무시 */
              }
            })
            .catch(() => {
              /* 다음 변경 때 재시도됨 */
            });
        }
      } else {
        return; // 이미 초기화 완료된 후의 빈 snapshot은 무시
      }

      // 관리자 기본 대분류 1회 seed — 라벨 중복은 건너뛰고 끝에 append
      if (isAdmin && !data?.didSeedAdminDefaults && !seedAttemptedRef.current) {
        seedAttemptedRef.current = true;
        const existing = new Set((nextGroups || []).map((g) => g.label));
        const newOnes = ADMIN_DEFAULT_GROUP_LABELS.filter((l) => !existing.has(l)).map((l, idx) => ({
          key: `group-default-${Date.now()}-${idx}`,
          label: l,
          isGroup: true,
        }));
        if (newOnes.length > 0) {
          setGroups([...(nextGroups || []), ...newOnes]);
          // saveTimer 효과(300ms 디바운스)가 자동으로 Firestore에 반영
        }
        // 추가 여부와 무관하게 플래그 마킹 — 사용자가 삭제해도 재등장하지 않도록
        setSeededAdminDefaults(uid).catch(() => {
          /* 무시 */
        });
      }
    });
    return () => unsub();
  }, [userProfile?.uid, isAdmin]);

  // 서버 답이 끝내 안 오면(연결 끊김) 2.5초 뒤엔 기본 메뉴라도 보인다 — 메뉴가 통째로 안 보이면 안 된다
  useEffect(() => {
    if (shapeReady) return undefined;
    const t = setTimeout(() => setShapeReady(true), 2500);
    return () => clearTimeout(t);
  }, [shapeReady]);

  // 결제 대기 건수 — 관리자만 실시간 구독해 '결제' 메뉴에 배지로 표시
  const [paymentPending, setPaymentPending] = useState(0);
  useEffect(() => {
    if (!isAdmin) return undefined;
    const unsub = subscribePaymentPendingPurchases((list) => setPaymentPending(countPaymentPending(list)));
    return () => unsub();
  }, [isAdmin]);

  const allItems = useMemo(
    () =>
      buildAllItems({ isAdmin, canApproveLeave, canCreateSite, canViewArchive, canPurchase, canApproveAll }).map(
        (it) => (it.key === 'admin-payment' ? { ...it, badgeCount: isAdmin ? paymentPending : 0 } : it),
      ),
    [isAdmin, canApproveLeave, canCreateSite, canViewArchive, canPurchase, canApproveAll, paymentPending],
  );

  // 메뉴 + 사용자 추가 대분류 합쳐서 사용자 순서대로 정렬
  const visibleItems = useMemo(() => {
    // 생산·품질 워크스페이스 — 전용 메뉴만 (순서·대분류 미적용, 완전 분리)
    if (getWorkspaceMode() === 'production' && canProduction(userProfile)) {
      return buildProductionItems();
    }
    const visibles = allItems.filter((it) => it.show);
    const groupItems = (groups || []).map((g) => ({ ...g, isGroup: true }));
    const merged = [...visibles, ...groupItems];
    if (!order) return merged;
    const sorted = [];
    for (const k of order) {
      const found = merged.find((x) => x.key === k);
      if (found) sorted.push(found);
    }
    for (const it of merged) {
      if (!sorted.includes(it)) sorted.push(it);
    }
    return sorted;
  }, [allItems, groups, order]);

  // 순서/대분류 변경 시 서버에 디바운스 저장 (300ms) — 다른 기기에 실시간 전파.
  // 사람이 바꿨을 때만 저장한다. 서버에서 받아 넣은 값을 그대로 되돌려 보내면
  // 읽기·쓰기가 서로를 부르는 고리가 된다 (위 구독 쪽 설명 참고).
  const saveTimerRef = useRef(null);
  useEffect(() => {
    const uid = userProfile?.uid;
    if (!uid || !migratedRef.current) return; // 최초 로드 전에는 저장 안 함 (덮어쓰기 방지)
    const shape = shapeOf(order, groups);
    if (shape === lastSyncedRef.current) return; // 서버에 있는 것과 같다 — 보낼 것이 없다
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    writeShape(uid, order, groups); // 다음에 열 때도 바뀐 모양으로 바로
    saveTimerRef.current = setTimeout(() => {
      lastSyncedRef.current = shape;
      setSidebarPref(uid, { order: order || null, groups }).catch(() => {
        lastSyncedRef.current = null; // 실패했으면 다음 변경 때 다시 보낸다
      });
    }, 300);
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [order, groups, userProfile?.uid]);

  const [draggedKey, setDraggedKey] = useState(null);
  // 대분류 추가 모달 상태
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [groupName, setGroupName] = useState('');

  function handleDragStart(e, key) {
    setDraggedKey(key);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', key);
    } catch {
      /* 무시 */
    }
  }
  function handleDragOver(e, overKey) {
    e.preventDefault();
    if (!draggedKey || draggedKey === overKey) return;
    const keys = visibleItems.map((x) => x.key);
    const from = keys.indexOf(draggedKey);
    const to = keys.indexOf(overKey);
    if (from < 0 || to < 0 || from === to) return;
    const next = [...keys];
    next.splice(from, 1);
    next.splice(to, 0, draggedKey);
    setOrder(next);
  }
  function handleDragEnd() {
    setDraggedKey(null);
  }

  async function resetOrder() {
    if (!(await confirm('사이드바 순서와 추가한 대분류를 모두 기본으로 초기화하시겠습니까?'))) return;
    const uid = userProfile?.uid;
    const key = lsKeyFor(uid);
    if (key) {
      try {
        localStorage.removeItem(key);
      } catch {
        /* 무시 */
      }
    }
    setOrder(null);
    setGroups([]);
    if (uid)
      clearSidebarPref(uid).catch(() => {
        /* 무시 */
      });
  }

  function openAddGroup() {
    setGroupName('');
    setGroupModalOpen(true);
  }
  function confirmAddGroup() {
    const label = (groupName || '').trim();
    if (!label) return;
    const newGroup = { key: `group-${Date.now()}`, label, isGroup: true };
    setGroups((gs) => [...gs, newGroup]);
    setOrder((o) => {
      const base = o || visibleItems.map((x) => x.key);
      return [...base, newGroup.key];
    });
    setGroupModalOpen(false);
    setGroupName('');
  }

  async function deleteGroup(groupKey) {
    if (!(await confirm('이 대분류를 삭제하시겠습니까?'))) return;
    setGroups((gs) => gs.filter((g) => g.key !== groupKey));
    setOrder((o) => (o ? o.filter((k) => k !== groupKey) : o));
  }

  const isProductionMode = getWorkspaceMode() === 'production' && canProduction(userProfile);

  return (
    <aside className={`sidebar ${isOpen ? 'open' : ''}`}>
      {/* 순서·대분류가 오기 전엔 목록을 감춘다 — 합쳐진 메뉴가 먼저 보였다 갈라지는 잔상 (2026-10-27) */}
      <nav className="sidebar-nav" style={!shapeReady && !isProductionMode ? { visibility: 'hidden' } : undefined}>
        {!isProductionMode && (
          <div className="sidebar-edit-header">
            {editing && (
              <button
                type="button"
                className="sidebar-edit-icon ghost"
                onClick={resetOrder}
                title="기본값 복원"
                aria-label="기본값 복원"
              >
                <Icon name="restore" />
              </button>
            )}
            <button
              type="button"
              className={`sidebar-edit-icon ${editing ? 'is-editing' : ''}`}
              onClick={() => setEditing((e) => !e)}
              title={editing ? '편집 완료' : '순서 수정'}
              aria-label={editing ? '편집 완료' : '순서 수정'}
            >
              {editing ? (
                <Icon name="check" />
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  width="16"
                  height="16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              )}
            </button>
          </div>
        )}

        {editing && !isProductionMode && (
          <button type="button" className="sidebar-add-group-btn" onClick={openAddGroup}>
            + 대분류 추가
          </button>
        )}

        {visibleItems.map((item) => {
          if (editing) {
            return (
              <div
                className={`nav-link nav-edit-row ${item.isGroup ? 'is-group' : ''} ${draggedKey === item.key ? 'is-dragging' : ''}`}
                key={item.key}
                draggable
                onDragStart={(e) => handleDragStart(e, item.key)}
                onDragOver={(e) => handleDragOver(e, item.key)}
                onDrop={(e) => e.preventDefault()}
                onDragEnd={handleDragEnd}
                title="드래그해서 순서 변경"
              >
                <Icon name="move" className="nav-drag-handle" />
                {!item.isGroup && item.icon && <Icon name={item.icon} className="nav-ic" />}
                <span className="nav-edit-label">{item.label}</span>
                {item.isGroup && (
                  <span className="nav-edit-actions">
                    <button
                      type="button"
                      className="nav-edit-del"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteGroup(item.key);
                      }}
                      title="대분류 삭제"
                      aria-label="대분류 삭제"
                    >
                      <Icon name="close" />
                    </button>
                  </span>
                )}
              </div>
            );
          }
          if (item.isGroup) {
            return (
              <div key={item.key} className="nav-group">
                <span className="nav-group-label">{item.label}</span>
              </div>
            );
          }
          return (
            <NavLink
              key={item.key}
              to={item.to}
              end={item.end}
              className={`nav-link ${item.badgeCount > 0 ? 'has-unread' : ''}`}
            >
              {item.icon && <Icon name={item.icon} className="nav-ic" />}
              <span className="nav-link-label" title={item.label}>
                {item.label}
              </span>
              {item.badgeCount > 0 && (
                <span className="nav-badge sidebar-badge">{item.badgeCount > 99 ? '99+' : item.badgeCount}</span>
              )}
            </NavLink>
          );
        })}
      </nav>

      <Modal isOpen={groupModalOpen} onClose={() => setGroupModalOpen(false)} title="대분류 추가">
        <div className="form-group">
          <label>대분류 이름</label>
          <input
            aria-label="대분류 이름"
            type="text"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            placeholder="예: 관리, 일반, 외부"
            autoFocus
            maxLength={20}
          />
          <p className="field-hint" style={{ marginTop: 6 }}>
            메뉴 사이에 들어가는 그룹 헤더입니다. 이후 드래그로 위치를 조정할 수 있어요.
          </p>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-primary" disabled={!groupName.trim()} onClick={confirmAddGroup}>
            추가
          </button>
          <button type="button" className="btn btn-outline" onClick={() => setGroupModalOpen(false)}>
            취소
          </button>
        </div>
      </Modal>
    </aside>
  );
}
