import { useState, useEffect } from 'react';
import { useAuth } from '../contexts/useAuth';
import ForgotPasswordModal from '../components/common/ForgotPasswordModal';
import Icon from '../components/common/Icon';
import { isPlatformAuthAvailable, hasBioRegistered, verifyBio, clearBio } from '../utils/webauthn';
import { isServer } from '../config/data';
import { firstLoginSetPassword } from '../services/serverAuth';

export default function LoginPage() {
  const { login, loginByCode } = useAuth();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [bioReady, setBioReady] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  // 관리자가 초기화한 직원 — 아이디만 넣고 들어오면 새 비밀번호를 정하는 단계 (2026-10-01 대표님)
  const [newPwStep, setNewPwStep] = useState(false);
  const [newPw, setNewPw] = useState('');
  const [newPw2, setNewPw2] = useState('');

  useEffect(() => {
    try {
      const reason = sessionStorage.getItem('autoLogoutReason');
      if (reason === 'inactivity') {
        setInfo('장시간 활동이 없어 자동 로그아웃됐습니다. 다시 로그인해 주세요.');
        sessionStorage.removeItem('autoLogoutReason');
      } else if (reason === 'resigned') {
        // 퇴사 처리된 뒤 열려 있던 기기 (2026-11-30)
        setInfo('권한이 없는 코드입니다.');
        sessionStorage.removeItem('autoLogoutReason');
      }
    } catch {
      /* ignore */
    }
    // 이 기기에 지문이 등록돼 있고 생체 인증기가 있으면 지문 로그인 노출
    (async () => {
      if (hasBioRegistered() && (await isPlatformAuthAvailable())) setBioReady(true);
    })();
  }, []);

  const handleBioLogin = async () => {
    setError('');
    setBioBusy(true);
    try {
      const savedCode = await verifyBio();
      await loginByCode(savedCode);
      window.location.href = '/workspace';
    } catch (err) {
      if (err?.name === 'NotAllowedError') {
        setError('지문 인증 취소됨');
      } else if (err?.name === 'InvalidStateError') {
        clearBio();
        setBioReady(false);
        setError('등록된 지문이 유효하지 않습니다. 코드로 로그인한 뒤 다시 등록해 주세요.');
      } else {
        setError(err?.message || '지문 로그인 실패');
      }
    } finally {
      setBioBusy(false);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    // 사내 서버 — 비밀번호를 비우고 들어오면 «초기화된 직원»의 새 비밀번호 단계로
    if (isServer && !password && !newPwStep) {
      setNewPwStep(true);
      return;
    }
    if (newPwStep) {
      if (newPw.length < 4) return setError('비밀번호는 4자 이상');
      if (newPw !== newPw2) return setError('비밀번호 불일치');
      setLoading(true);
      try {
        await firstLoginSetPassword(code.trim(), newPw);
        await login(code.trim(), newPw);
        window.location.href = '/workspace';
      } catch (err) {
        if (err?.status === 403) {
          // 초기화된 계정이 아니다 — 오류로 막지 않고 비밀번호 입력으로 돌려보낸다
          setNewPwStep(false);
          setNewPw('');
          setNewPw2('');
          setInfo(
            // 새 직원은 계정을 만든 뒤 24시간 안에만 아이디로 들어와 정할 수 있다 — 지나면 이 말이 나온다
            // (2026-10-20 신규 직원 3명이 «초기화 상태가 아닌 계정»이라는 말에 막혔다)
            '첫 비밀번호를 정할 수 있는 시간(관리자가 계정을 만들거나 초기화한 뒤 24시간)이 지났거나, 이미 비밀번호가 있는 계정이에요. 쓰던 비밀번호가 있으면 그것으로 로그인하고, 없으면 관리자에게 초기화를 다시 요청해 주세요.',
          );
        } else setError(err.message || '비밀번호를 정하지 못했어요.');
      } finally {
        setLoading(false);
      }
      return;
    }
    setLoading(true);
    try {
      await login(code, password);
      window.location.href = '/workspace';
    } catch (err) {
      setError(err.message || '로그인 실패');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-logo" role="img" aria-label="IOPN" />

        <form onSubmit={handleLogin} style={{ width: '100%' }}>
          {info && !error && (
            <div className="alert alert-info" style={{ marginBottom: 20 }}>
              {info}
            </div>
          )}
          {error && (
            <div className="alert alert-error" style={{ marginBottom: 20 }}>
              {error}
            </div>
          )}
          <div className="login-field">
            <label>로그인 코드</label>
            <input
              aria-label="로그인 코드"
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="코드 입력"
              required
              autoFocus
            />
          </div>
          {newPwStep ? (
            <>
              <p className="login-newpw-hint">
                비밀번호가 초기화됐습니다. 새 비밀번호를 정해 주세요.
                <br />
                초기화하지 않았다면{' '}
                <button type="button" className="login-inline-link" onClick={() => setNewPwStep(false)}>
                  비밀번호 입력으로 돌아가기
                </button>
              </p>
              <div className="login-field">
                <label htmlFor="login-newpw">새 비밀번호</label>
                <input
                  id="login-newpw"
                  type="password"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  placeholder="4자 이상"
                  autoComplete="new-password"
                  autoFocus
                />
              </div>
              <div className="login-field">
                <label htmlFor="login-newpw2">새 비밀번호 확인</label>
                <input
                  id="login-newpw2"
                  type="password"
                  value={newPw2}
                  onChange={(e) => setNewPw2(e.target.value)}
                  placeholder="한 번 더"
                  autoComplete="new-password"
                />
              </div>
            </>
          ) : (
            <div className="login-field">
              <label>비밀번호</label>
              <input
                aria-label="비밀번호"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="비밀번호 입력"
              />
            </div>
          )}
          <button type="submit" className="login-submit" disabled={loading}>
            {loading ? '처리 중...' : newPwStep ? '비밀번호 정하고 로그인' : '로그인'}
          </button>
        </form>

        {bioReady && (
          <button type="button" className="login-bio-btn" onClick={handleBioLogin} disabled={bioBusy}>
            <Icon name="fingerprint" />
            {bioBusy ? '인증 중...' : '지문으로 로그인'}
          </button>
        )}

        <button type="button" className="login-forgot-link" onClick={() => setForgotOpen(true)}>
          비밀번호를 잊으셨나요?
        </button>

        <p className="login-version">
          IOPN · Work Manager
          <br />
          <span className="login-version-num">v{__APP_VERSION__}</span>
        </p>
      </div>
      <ForgotPasswordModal isOpen={forgotOpen} onClose={() => setForgotOpen(false)} />
    </div>
  );
}
