import { useState } from 'react';
import Icon from './Icon';
import ReplyMailModal from './ReplyMailModal';

// 업체가 보낸 답장 — 발주서·마감 리스트가 함께 쓴다.
//
// 답장은 지금까지 네이버 메일함에만 있었다. 「그 업체가 뭐라고 했더라」를 보려면
// 앱을 나가 메일함을 뒤져야 했고, 그 사이 어느 발주 건이었는지 놓쳤다.
// 이제 그 건 옆에 붙여 둔다 (2026-09-01 대표님).
//
// 첨부는 이름만 적는다. 파일은 네이버에 있다 — 앱으로 끌어오면 열린 데이터베이스에
// 업체 서류가 쌓인다 (2026-08-28 대표님 「표시만」).

function fmt(v) {
  const d = v?.toDate ? v.toDate() : v ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const 오늘 = new Date();
  const 같은해 = d.getFullYear() === 오늘.getFullYear();
  const 날짜 = `${d.getMonth() + 1}.${String(d.getDate()).padStart(2, '0')}`;
  const 시각 = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return 같은해 ? `${날짜} ${시각}` : `${d.getFullYear()}.${날짜} ${시각}`;
}

// 답장 본문에는 우리가 보낸 원문이 통째로 따라온다(> 로 시작하는 인용).
// 업체가 새로 쓴 말만 남겨야 읽을 것이 보인다.
// 빈 줄이 서너 줄씩 끼어 오는 메일이 많다 — 문단 사이 한 줄만 남긴다
const tidy = (t) =>
  String(t || '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

function stripQuoted(text) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) break; // 인용이 시작되면 그 뒤는 우리가 보낸 글
    if (/님이 작성:?\s*$/.test(line)) break; // 「…님이 작성:」 도 인용의 머리
    if (/^\s*-{3,}\s*original message/i.test(line)) break; // 「----- Original Message -----」(이카운트·아웃룩)
    out.push(line);
  }
  return tidy(out.join('\n')) || tidy(text);
}

// 「"이창구" <cglee2000@nate.com>」 → 이름과 주소를 따로 — 이름은 굵게, 주소는 옅게
function splitFrom(from) {
  const m = String(from || '').match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || m[2], email: m[1].trim() ? m[2] : '' };
  return { name: String(from || '').trim(), email: '' };
}

// 제목 앞 「Re:」·「[주식회사 아이오피엔]」 은 빼고 보인다 — 같은 건 대화라 다 같은 말이다
function cleanSubject(sub) {
  return String(sub || '')
    .replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, '')
    .replace(/^\s*\[주식회사 아이오피엔\]\s*/, '')
    .trim();
}

function ms(v) {
  const d = v?.toDate ? v.toDate() : v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d.getTime() : 0;
}

/**
 * 업체 답장과 우리가 보낸 메일을 시간 순서로 엮은 대화 (2026-10-26 대표님 「회신, 내가 보낸 답장 깔쌈하게」).
 * replies — 업체가 보낸 답장 (mailReplies) · sent — 우리가 보낸 메일 (mailThreads, 없으면 답장만)
 */
export default function MailReplyList({ replies = [], sent = [], compact = false }) {
  const [replyTo, setReplyTo] = useState(null); // 회신 창을 연 답장
  if (!replies.length) return null;
  const items = [
    ...replies.map((r) => ({ dir: 'in', at: ms(r.receivedAt), r })),
    ...sent.map((r) => ({ dir: 'out', at: ms(r.sentAt), r })),
  ].sort((a, b) => a.at - b.at);
  return (
    <div className={`mail-replies${compact ? ' is-compact' : ''}`}>
      {items.map(({ dir, r }) =>
        dir === 'out' ? (
          <div className={`mail-reply is-out${r.text ? '' : ' is-brief'}`} key={`o-${r.id}`}>
            <div className="mail-reply-head">
              <span className="mail-reply-tag is-out">{r.replyTo ? '보낸 회신' : '보낸 메일'}</span>
              {r.by && <strong className="mail-reply-from">{r.by}</strong>}
              {!r.text && <span className="mail-reply-subject-inline">{cleanSubject(r.subject)}</span>}
              <span className="mail-reply-at">{fmt(r.sentAt)}</span>
            </div>
            {r.text && <p className="mail-reply-body">{tidy(r.text)}</p>}
          </div>
        ) : (
          <div className="mail-reply is-in" key={`i-${r.id}`}>
            <div className="mail-reply-head">
              <span className="mail-reply-tag">받은 답장</span>
              {(() => {
                const f = splitFrom(r.from || r.vendor || '업체');
                return (
                  <>
                    <strong className="mail-reply-from">{f.name}</strong>
                    {f.email && <span className="mail-reply-email">{f.email}</span>}
                  </>
                );
              })()}
              <span className="mail-reply-at">{fmt(r.receivedAt)}</span>
              {/* 앱에서 바로 회신 — 업체 메일함에서도 같은 대화로 이어진다 (2026-10-01 대표님) */}
              <button type="button" className="btn btn-sm btn-outline mail-reply-answer" onClick={() => setReplyTo(r)}>
                <Icon name="mail" className="btn-ic" />
                회신
              </button>
            </div>
            {r.subject && <div className="mail-reply-subject">{cleanSubject(r.subject)}</div>}
            <p className="mail-reply-body">{stripQuoted(r.text)}</p>
            {(r.attachments || []).length > 0 && (
              <div className="mail-reply-files">
                {r.attachments.map((a, i) => (
                  <span className="mail-reply-file" key={`${a.filename}-${i}`} title="파일은 네이버 메일함에 있습니다">
                    <Icon name="doc" className="btn-ic" />
                    {a.filename}
                  </span>
                ))}
              </div>
            )}
          </div>
        ),
      )}
      {replyTo && <ReplyMailModal reply={replyTo} onClose={() => setReplyTo(null)} />}
    </div>
  );
}
