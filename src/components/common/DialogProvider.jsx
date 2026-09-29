import { useState, useCallback, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { DialogContext } from './useDialog';
import Icon from './Icon';

function normalize(input) {
  if (typeof input === 'string') return { message: input };
  return input || {};
}

export function DialogProvider({ children }) {
  const [dialog, setDialog] = useState(null);
  const resolverRef = useRef(null);
  const [toasts, setToasts] = useState([]);
  const toastIdRef = useRef(0);

  const removeToast = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  // 결과 알림 토스트
  //   toast('저장됐습니다')                       — 2.4초 후 자동 사라짐
  //   toast('실패', 'error')
  //   toast('완료', 'success', 0)                 — sticky: X 누를 때까지 유지
  //   toast({ message, type, sticky: true })      — 객체형
  //   toast({ message, action: { label: '되돌리기', onClick } })  — 버튼 달린 알림 (2026-09-08)
  const toast = useCallback(
    (input, type = 'success', duration = 2400) => {
      const opts = normalize(input);
      const id = ++toastIdRef.current;
      const message = opts.message || String(input || '');
      const ttype = opts.type || type;
      const dur = opts.duration ?? duration;
      const sticky = opts.sticky === true || dur === 0;
      const action = opts.action && typeof opts.action.onClick === 'function' ? opts.action : null;
      // 새 알림이 뜨면 «저절로 사라질» 이전 알림은 바로 치운다 — 빨리 여러 번 누르면 쌓여서
      // 화면을 가렸다 (2026-09-18 대표님 「들어옴 토스트가 쌓이니 … 이전껀 지워지게」).
      // sticky(저장·업로드 결과)는 X 를 눌러야 닫히는 것이라 남긴다.
      setToasts((list) => [...list.filter((t) => t.sticky), { id, message, type: ttype, sticky, action }]);
      if (!sticky) setTimeout(() => removeToast(id), dur);
      return id;
    },
    [removeToast],
  );

  const close = useCallback((result) => {
    setDialog(null);
    if (resolverRef.current) {
      resolverRef.current(result);
      resolverRef.current = null;
    }
  }, []);

  const confirm = useCallback((input) => {
    const opts = normalize(input);
    return new Promise((resolve) => {
      resolverRef.current = resolve;
      setDialog({
        type: 'confirm',
        title: opts.title || '확인',
        message: opts.message || '',
        confirmText: opts.confirmText || '확인',
        cancelText: opts.cancelText || '취소',
        danger: opts.danger ?? /삭제|초기화|되돌릴 수 없|영구|복구할 수 없/.test(opts.message || ''),
      });
    });
  }, []);

  const alert = useCallback((input) => {
    const opts = normalize(input);
    return new Promise((resolve) => {
      resolverRef.current = resolve;
      setDialog({
        type: 'alert',
        title: opts.title || '알림',
        message: opts.message || '',
        confirmText: opts.confirmText || '확인',
      });
    });
  }, []);

  useEffect(() => {
    if (!dialog) return;
    // 가장 먼저(window · 붙잡기 단계) 받아 여기서 끝낸다 — 뒤의 창도 Esc 를 듣고 있어서,
    // 확인창에서 Esc 를 누르면 뒤의 창까지 함께 닫혔다 (2026-09-28 대표님 「모달이 안닫히고 뒤에 모달이뜨는곳」)
    const onKey = (e) => {
      if (e.key !== 'Escape' && e.key !== 'Enter') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') close(dialog.type === 'confirm' ? false : undefined);
      else close(dialog.type === 'confirm' ? true : undefined);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dialog, close]);

  return (
    <DialogContext.Provider value={{ confirm, alert, toast, removeToast }}>
      {children}
      {toasts.length > 0 && (
        <div className="toast-viewport" aria-live="polite">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`toast toast--${t.type === 'error' ? 'error' : 'success'}${t.sticky ? ' toast--sticky' : ''}`}
              role="status"
            >
              <svg className="toast__icon" viewBox="0 0 24 24" aria-hidden="true">
                {t.type === 'error' ? (
                  <>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 8v5" />
                    <path d="M12 16h.01" />
                  </>
                ) : (
                  <>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M8.5 12.5l2.5 2.5 4.5-5" />
                  </>
                )}
              </svg>
              <span>{t.message}</span>
              {t.action && (
                <button
                  type="button"
                  className="toast__action"
                  onClick={() => {
                    removeToast(t.id);
                    t.action.onClick();
                  }}
                >
                  {t.action.label || '되돌리기'}
                </button>
              )}
              <button type="button" className="toast__close" onClick={() => removeToast(t.id)} aria-label="닫기">
                <Icon name="close" className="btn-ic" />
              </button>
            </div>
          ))}
        </div>
      )}
      {/* 확인창은 문서 맨 끝·한 층 위에 — 창(Modal)들도 문서 맨 끝에 붙는데 이 창만 앱 안쪽에 그려져,
          같은 높이(1500)면 먼저 놓인 쪽이 밑에 깔린다. 그래서 창 안에서 「정말 ~할까요?」를 물으면
          질문이 뒤에 숨어 창이 안 닫히는 것처럼 보였다 (2026-09-28 대표님) */}
      {dialog &&
        createPortal(
          <div
            className="modal-overlay app-dialog-overlay"
            onClick={() => close(dialog.type === 'confirm' ? false : undefined)}
          >
            <div className="modal app-dialog" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>{dialog.title}</h3>
              </div>
              <div className="modal-body">
                <p className="app-dialog-message">{dialog.message}</p>
                <div className="modal-actions app-dialog-actions">
                  {dialog.type === 'confirm' && (
                    <button className="btn btn-outline" onClick={() => close(false)}>
                      {dialog.cancelText}
                    </button>
                  )}
                  <button
                    className={`btn ${dialog.danger ? 'btn-danger' : 'btn-primary'}`}
                    onClick={() => close(dialog.type === 'confirm' ? true : undefined)}
                    autoFocus
                  >
                    {dialog.confirmText}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </DialogContext.Provider>
  );
}
