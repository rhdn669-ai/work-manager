// 표 상자를 화면 아래까지 늘려 «상자 안에서» 세로 스크롤하게 한다.
// 그래야 머리줄·왼쪽 열을 붙여 둘 수 있다(붙임은 스크롤 상자 기준으로만 먹는다). (2026-09-08)
//
// 쓰는 법: const scrollRef = useFillHeight();  →  <div ref={scrollRef}>
// (상자가 자료를 받은 뒤에야 그려지는 화면이 많아, 상자가 «생기는 순간»을 잡아야 한다.)
import { useCallback, useEffect, useRef, useState } from 'react';
import { applyDenseIfNeeded } from './fitTables';

export function useFillHeight(bottomGap = 12) {
  const nodeRef = useRef(null);
  const [tick, setTick] = useState(0);
  const attach = useCallback((node) => {
    nodeRef.current = node;
    setTick((v) => v + 1);
  }, []);

  useEffect(() => {
    const el = nodeRef.current;
    if (!el) return undefined;
    // 다시 잴 까닭이 있을 때만 — body 는 글자 하나만 바뀌어도 크기가 바뀌어, 그때마다 표 12줄 높이를
    // 다시 재면(강제 레이아웃) 태블릿이 무거워졌다 (2026-10-08 대표님 「어플이 느려졌다 … 이전 속도만」).
    // 상자 위치(top)·상자 높이·줄 수가 그대로면 할 일이 없다. 연달아 불리면 한 화면에 한 번만.
    let last = '';
    let lastTable = null;
    let frame = 0;
    const fit = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      // 떠 있는 「잠금」이 있으면 그만큼 더 줄인다 — 표 아래 스크롤바가 버튼에 가리지 않게.
      // 글자판이 서서 화면이 반으로 줄어도 상자가 짜부라지지는 않게 바닥(220px)을 둔다 —
      // 0 에 가까워지면 적는 줄을 굴려 보일 자리가 없다 (2026-09-14 태블릿).
      // 높이를 «못 넘게»만 두면 줄이 적은 BOX 에서 상자가 내용만큼 줄어, BOX 를 옮길 때마다
      // 보이는 줄 수와 표 끝선이 달라졌다. 언제나 화면 아래까지 채워 한 기준으로 맞춘다
      // (2026-09-16 대표님 「박스마다 보여주는 리스트 갯수가 다름 최대 기준으로 통일」)
      const h = `max(220px, calc(100dvh - ${Math.round(top)}px - ${bottomGap}px))`;
      const table = el.querySelector(':scope > table');
      const sig = `${h}|${window.innerHeight}|${table?.tBodies?.[0]?.rows.length || 0}`;
      // 표가 새로 그려졌으면(호기·BOX 전환) 크기가 같아도 다시 정한다 — 촘촘 표시는 표에 붙어 있다
      if (sig === last && table === lastTable) return;
      last = sig;
      lastTable = table;
      el.style.maxHeight = h;
      el.style.height = h;
      // 떠 있는 「잠금」은 상자를 줄이는 대신 «안쪽 여백»으로 피한다 — 상자를 줄이면 왼쪽
      // 호기 목록보다 표가 짧아진다 (2026-09-16 대표님)
      el.style.paddingBottom = 'var(--fab-clear, 0px)';
      // 태블릿에서 이 높이에 8줄이 안 들어가면 표를 촘촘하게 — 상자가 생기는 즉시 정해, 나중에 바뀌며
      // 이전 크기가 남아 보이지 않게 (2026-10-05 대표님)
      applyDenseIfNeeded(table, el.clientHeight);
    };
    fit();
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    window.addEventListener('resize', later);
    const ro = new ResizeObserver(later);
    ro.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', later);
      ro.disconnect();
    };
  }, [tick, bottomGap]);

  return attach;
}
