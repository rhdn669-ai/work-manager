import { useEffect, useRef, useState } from 'react';

// 숫자가 바뀔 때 순간 이동 대신 굴러서 바뀐다 — 홈 타일처럼 «한눈에 보는 숫자»에만 쓴다.
// 표 안 숫자·금액 입력에는 쓰지 않는다(읽는 중에 움직이면 방해).
// 「움직임 줄이기」를 켠 기기에서는 바로 최종값. (2026-11-12 대표님 「작동방식 세련되게」)
const DUR = 500;

export default function CountUp({ value }) {
  const to = Number(value) || 0;
  const [shown, setShown] = useState(to);
  const fromRef = useRef(to);

  useEffect(() => {
    const from = fromRef.current;
    fromRef.current = to;
    if (from === to) return undefined;
    // 움직임 줄이기 — 길이 0 으로 돌려 다음 그림에서 바로 최종값
    const dur = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : DUR;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now) => {
      const p = dur ? Math.min(1, (now - t0) / dur) : 1;
      const eased = 1 - (1 - p) ** 3; // ease-out — 끝에서 느려지며 멈춘다
      setShown(Math.round(from + (to - from) * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to]);

  // 글자만 돌려준다 — 감싸는 span 을 두면 「.tile-value span」(단위 글자) 같은 부모 규칙에 걸린다
  return shown;
}
