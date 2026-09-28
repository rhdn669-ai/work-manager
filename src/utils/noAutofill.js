// 입력칸에 브라우저·키보드 자동완성(비밀번호·카드·주소)이 뜨지 않게 한다.
// 2026-09-28 대표님 「태블릿에서 숫자 입력할때 자동으로 비번 카드 주소 키보드위에뜨는거 안뜨게 해줘」
//
// 앱에 입력칸이 335개(54개 파일)라 한 칸씩 붙이면 반드시 빠지는 곳이 생긴다 — 새 칸을 만들 때도 잊는다.
// 그래서 화면에 입력칸이 «생기는 순간» autocomplete="off" 를 붙인다(MutationObserver).
// 이미 autocomplete 를 적어 둔 칸(로그인 current-password · 비번 바꾸기 new-password 등)은
// 일부러 정한 것이라 건드리지 않는다.
//
// 한계: 안드로이드에서 «다른 자동완성 서비스»(삼성 패스·구글 자동완성)를 켜 두면 기기 쪽에서
// 이 표시를 무시하고 띄우는 경우가 있다 — 그때는 기기 설정에서 끈다.
const SKIP_TYPES = new Set(['password', 'hidden', 'checkbox', 'radio', 'file', 'submit', 'button', 'range', 'color']);

/** 이 칸에 autocomplete="off" 를 붙여야 하나 — 글자·숫자 칸이고, 아직 아무도 정하지 않았으면 */
export function needsOff(el) {
  const tag = String(el?.tagName || '').toUpperCase();
  if (tag !== 'INPUT' && tag !== 'TEXTAREA') return false;
  if (el.hasAttribute?.('autocomplete')) return false;
  if (tag === 'INPUT' && SKIP_TYPES.has(String(el.type || 'text').toLowerCase())) return false;
  return true;
}

function mark(el) {
  if (needsOff(el)) el.setAttribute('autocomplete', 'off');
}

function markAll(root) {
  if (root && root.nodeType === 1) {
    mark(root);
    root.querySelectorAll?.('input, textarea').forEach(mark);
  }
}

export function installNoAutofill() {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  markAll(document.body);
  new MutationObserver((list) => {
    for (const m of list) m.addedNodes.forEach(markAll);
  }).observe(document.body, { childList: true, subtree: true });
}
