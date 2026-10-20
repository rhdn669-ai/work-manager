import { lazy } from 'react';

// 화면 조각(청크) 불러오기 실패 시 한 번만 새로고침한다 (2026-09-05 대표님 「앱이 먹통이 됐음」).
//
// 앱을 켜 둔 채로 새 버전이 배포되면 파일 이름(해시)이 바뀌어, 그 뒤에 여는 화면의 조각을
// 못 받아 온다. 예전에는 화면이 통째로 비어 버렸다 — 이제는 새로고침으로 새 조각을 받는다.
// 새로고침 표시는 sessionStorage 에 남겨, 진짜 오류일 때 무한 새로고침이 되지 않게 한다.
const RELOAD_KEY = 'wmChunkReloadAt';

// 미리 받기 — 로그인 뒤 한가할 때 모든 화면 조각을 받아 둔다. 처음 여는 메뉴에서 조각을 기다리는 동안
// 이전 화면이 남아 보이던 잔상을 없앤다 (2026-10-20 대표님 「화면 이전하면 잔상」).
const loaders = [];

export function lazyPage(load) {
  let promise = null;
  // quiet = 미리 받기에서 부를 때 — 실패해도 새로고침하지 않는다(일하는 중에 화면이 갑자기 새로 뜨면 안 된다).
  // 배포 직후라 조각 이름이 바뀌었으면 그 화면을 실제로 열 때 아래 새로고침이 처리한다.
  const get = (quiet = false) => {
    if (quiet) {
      if (promise) return promise;
      return load().then(
        (mod) => {
          if (!promise) {
            promise = Promise.resolve(mod);
            promise.status = 'fulfilled';
            promise.value = mod;
          }
          return mod;
        },
        () => {},
      );
    }
    if (!promise) {
      promise = load().then(
        (mod) => {
          // React 가 «이미 받음»을 알아보게 표시 — 다시 기다리지 않고 바로 그린다
          promise.status = 'fulfilled';
          promise.value = mod;
          return mod;
        },
        (err) => {
          promise = null; // 다음에 다시 받게
          const now = Date.now();
          const last = Number(sessionStorage.getItem(RELOAD_KEY)) || 0;
          // 10초 안에 이미 새로고침했다면 다시 하지 않는다(진짜 오류)
          if (now - last > 10000) {
            sessionStorage.setItem(RELOAD_KEY, String(now));
            window.location.reload();
            // 새로고침이 시작될 때까지 화면이 깜빡이지 않게 빈 화면을 잠깐 돌려준다
            return { default: () => null };
          }
          throw err;
        },
      );
    }
    return promise;
  };
  loaders.push(get);
  return lazy(() => get());
}

/** 모든 화면 조각을 한가할 때 하나씩 받아 둔다 — 실패는 무시(그 화면을 열 때 다시 받는다) */
export function preloadPages() {
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 200));
  let i = 0;
  const next = () => {
    if (i >= loaders.length) return;
    const get = loaders[i++];
    get(true).finally(() => idle(next));
  };
  idle(next);
}
