// 사내 서버 로그인 — 직원은 지금처럼 «사번 + 비밀번호»만 입력한다.
// 서버(GoTrue)는 아이디를 이메일 모양으로 받으므로 여기서 «사번@iopn.local» 로 바꿔 준다.
// 비밀번호는 서버가 암호로 바꿔 보관하므로, 앱이나 자료 표에는 남지 않는다. (2026-09-07)
import { sb } from '../config/serverData';

const DOMAIN = 'iopn.local';
// 로그인 서버(GoTrue)는 6자 미만을 받지 않는다 — 최소 길이 설정을 4로 넣어도 6 밑으로는 안 내려간다.
// 그래서 6자보다 짧은 비밀번호만 서버에 보낼 때 꼬리를 붙인다. 직원은 4자리 그대로 친다.
// 6자 이상은 그대로라 기존 비밀번호는 바뀌지 않는다. NAS 메일 살림(setLoginPassword)도 같은 규칙 (2026-10-20 대표님 「4자리 이상」)
export const toServerPw = (pw) => (String(pw).length < 6 ? `${pw}·IOPN` : String(pw));

export async function signInToServer(code, password) {
  // 비밀번호가 없으면(지문 로그인) 이미 열려 있는 세션을 확인만 한다
  if (password === null || password === undefined) {
    const { data } = await sb.auth.getSession();
    return !!data?.session;
  }
  const email = `${code}@${DOMAIN}`;
  let { error } = await sb.auth.signInWithPassword({ email, password: toServerPw(password) });
  // 예전부터 쓰던 6자 미만 비밀번호는 서버에 꼬리 없이 들어 있다 — 꼬리 붙인 것이 안 맞으면 그대로 한 번 더
  // (2026-10-20 「기존인원들 로그인이 안됨」 — 꼬리 규칙을 넣은 뒤 짧은 옛 비밀번호가 막혔다)
  if (error && toServerPw(password) !== String(password)) {
    ({ error } = await sb.auth.signInWithPassword({ email, password: String(password) }));
  }
  if (error) {
    // 서버가 거절한 이유를 그대로 보여 주지 않는다 — 사번이 있는지 없는지 알려 주지 않기 위해
    throw new Error('코드 또는 비밀번호가 올바르지 않습니다.');
  }
  return true;
}

export function signOutOfServer() {
  sb.auth.signOut().catch(() => {});
}

export async function serverSessionAlive() {
  const { data } = await sb.auth.getSession();
  return !!data?.session;
}

// ── 비밀번호 — 서버 로그인 계정과 앱 직원 기록을 함께 바꾼다 (2026-10-01) ──
// 서버 계정은 관리 열쇠가 있어야 바꿀 수 있어 NAS 메일 살림(/mail/v1/auth/…)이 대신 한다.
const URL = import.meta.env.VITE_SB_URL || '';
const ANON = import.meta.env.VITE_SB_ANON_KEY || '';

async function callAuth(path, body, withToken) {
  const headers = { 'Content-Type': 'application/json', apikey: ANON };
  if (withToken) {
    const { data } = await sb.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) throw new Error('로그인이 풀렸습니다. 다시 로그인해 주세요.');
    headers.Authorization = `Bearer ${token}`;
  } else headers.Authorization = `Bearer ${ANON}`;
  let res;
  try {
    res = await fetch(`${URL}/mail/v1/auth/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch {
    throw Object.assign(new Error('서버에 닿지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.'), { status: 0 });
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    // 서버 속 문구(「없는 길입니다」 같은 것)를 그대로 보이지 않는다 (2026-10-01 대표님)
    const msg =
      res.status === 404 || res.status >= 500
        ? '서버가 잠시 응답하지 않아요. 잠시 뒤 다시 해 주세요.'
        : out.error || '처리하지 못했어요. 다시 해 주세요.';
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return out;
}

/** 관리자 — 직원 비밀번호를 정한다. password 가 빈 값이면 초기화(24시간 안에 아이디만으로 들어와 새로 정함).
 *  서버 로그인 계정이 없던 직원(새로 넣은 직원)은 계정도 만든다. */
export function adminSetPassword(code, password = '') {
  return callAuth('admin-set', { code, password }, true);
}

/** 관리자 — 퇴사(resigned=true)면 서버 로그인 계정을 막고, 복직이면 푼다 (2026-11-30) */
export function adminSetResigned(code, resigned) {
  return callAuth('resign', { code, resigned: !!resigned }, true);
}

/** 초기화된 직원 — 아이디만으로 들어와 새 비밀번호를 정한다(로그인 전) */
export function firstLoginSetPassword(code, password) {
  return callAuth('first-login', { code, password }, false);
}

/** 로그인한 직원 본인 — 서버 로그인 비밀번호를 바꾼다(앱 직원 기록은 부르는 쪽이 바꾼다) */
export async function setOwnServerPassword(password) {
  const { error } = await sb.auth.updateUser({ password: toServerPw(password) });
  if (error) throw new Error('서버 비밀번호를 바꾸지 못했습니다.');
}
