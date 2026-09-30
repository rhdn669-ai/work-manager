import { useEffect, useState } from 'react';
import { getMailSyncHealth } from '../../services/mailThreadService';

// 답장 수집이 멈췄을 때만 한 줄 뜬다 — 멀쩡하면 아무것도 그리지 않는다 (2026-10-01).
// 메일 발송 이력·발주 상세처럼 «답장 왔나»를 보는 화면에 둔다.
const fmt = (d) =>
  `${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export default function MailSyncWarning() {
  const [health, setHealth] = useState(null);
  useEffect(() => {
    let alive = true;
    getMailSyncHealth()
      .then((h) => alive && setHealth(h))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!health?.stale) return null;
  return (
    <div className="alert alert-warning no-print" role="status">
      업체 답장 수집이 멈춰 있습니다
      {health.lastRunAt ? ` — 마지막 확인 ${fmt(health.lastRunAt)}` : ''}. 그 뒤 온 답장은 아직 앱에 안 보입니다. 발송은
      그대로 됩니다. 담당자에게 NAS 메일 살림 로그인을 확인해 달라고 알려 주세요.
    </div>
  );
}
