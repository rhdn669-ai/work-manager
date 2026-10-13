// 사내 서버에 있는 사진을 보여 주는 그림 조각. 주소 받아오기는 useFileUrl 이 맡는다. (2026-09-08)
// 주소를 받는 동안은 fallback 을 보인다 — 빈칸이면 «사진이 없다»로 읽혔다.
// 그림이 안 열리면(주소 만료·잠깐 끊김) 주소를 새로 받아 두 번까지 다시 연다 (2026-10-13 대표님
// 「불량사진이 해당작업자 로그인에 안뜨는게 있는것같아」).
import { useState } from 'react';
import { useFileUrl } from '../../utils/useFileUrl';

export default function FileImage({ src, fallback = null, ...rest }) {
  const [retry, setRetry] = useState(0);
  const url = useFileUrl(src, retry);
  if (!url) return fallback;
  return <img src={url} onError={() => retry < 2 && setRetry((n) => n + 1)} {...rest} />;
}
