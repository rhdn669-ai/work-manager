import { useState } from 'react';
import Modal from './Modal';
import Icon from './Icon';
import CardPicker from './CardPicker';
import { useAuth } from '../../contexts/useAuth';
import { useDialog } from './useDialog';
import { sendTrackedMail, getMailThread } from '../../services/mailThreadService';
import { buildMailHtml, cardAttachment, escapeBody, senderLine } from '../../utils/mailTemplate';

// 업체 답장에 앱에서 바로 회신 — 업체 메일함에서도 같은 대화로 이어진다
// (2026-10-01 대표님 「들어온 답장에 대해서도 회신이 어플에서 가능하게」 → 납기·수량 확인, 마감·계산서 회신).
//
// 받는 사람은 답장 보낸 주소, 제목은 「RE: 원래 제목」. 본문 아래에 업체 원문을 인용한다.
// 회신도 추적 번호를 달고 나가므로, 업체가 거기에 다시 답하면 같은 발주·마감 건에 붙는다.
// 보내기는 창을 닫고 뒤에서 — 결과만 알린다(총괄 수칙 «저장·업로드 처리»).

const addrOf = (from) => {
  const m = /<([^>]+)>/.exec(String(from || ''));
  return (m ? m[1] : String(from || '')).trim();
};
const reSubject = (s) => {
  const t = String(s || '').trim();
  return /^(re|회신|답장)\s*[:：]/i.test(t) ? t : `RE: ${t}`;
};
const fmtAt = (v) => {
  const d = v?.toDate ? v.toDate() : v ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

export default function ReplyMailModal({ reply, onClose }) {
  const { userProfile } = useAuth();
  const { toast } = useDialog();
  const [to, setTo] = useState(addrOf(reply.from));
  const [subject, setSubject] = useState(reSubject(reply.subject));
  const [cardName, setCardName] = useState(userProfile?.name || '');
  const [body, setBody] = useState(() => `안녕하세요. ${senderLine(userProfile?.name || '')}\n\n`);

  function send(e) {
    e.preventDefault();
    const addr = to.trim();
    if (!EMAIL.test(addr)) return toast('받는 사람 메일 주소를 확인해 주세요', 'error');
    if (!body.trim()) return toast('회신 내용을 적어 주세요', 'error');
    onClose(); // 창은 바로 닫고 뒤에서 보낸다
    (async () => {
      try {
        const thread = await getMailThread(reply.threadKey).catch(() => null);
        const quote =
          `<br><br><div style="border-left:2px solid #ccc;padding-left:10px;color:#555">` +
          `-----Original Message-----<br>` +
          `From: ${escapeBody(reply.from || '')}<br>` +
          `Sent: ${escapeBody(fmtAt(reply.receivedAt))}<br>` +
          `Subject: ${escapeBody(reply.subject || '')}<br><br>` +
          `${escapeBody(reply.text || '')}</div>`;
        const html = buildMailHtml({ to: reply.vendor || addr, body, cardName }) + quote;
        const attachments = await cardAttachment(cardName);
        // 같은 대화로 잇는 머리글 — 업체 답장의 고유번호와 처음 우리가 보낸 메일 번호
        const inReplyTo = reply.messageId || '';
        const references = [thread?.messageId, reply.messageId].filter(Boolean).join(' ');
        await sendTrackedMail(
          { to: addr, subject: subject.trim(), html, attachments, inReplyTo, references },
          {
            kind: thread?.kind || reply.kind || 'mail-send',
            purchaseId: reply.purchaseId || thread?.purchaseId || '',
            vendor: reply.vendor || thread?.vendor || '',
            monthKey: reply.monthKey || thread?.monthKey || '',
            by: userProfile?.name || '',
            text: body.trim(), // 보낸 회신을 그 건 대화에 다시 보여 준다
            replyTo: reply.id || '',
          },
        );
        toast(`${reply.vendor || addr} 에 회신했습니다`, 'success', 0);
      } catch (err) {
        console.error('회신 실패', err);
        toast(`회신을 보내지 못했습니다 — ${err?.message || err}`, 'error', 0);
      }
    })();
  }

  return (
    <Modal isOpen onClose={onClose} title="회신" size="lg">
      <form onSubmit={send} className="reply-mail-form">
        <div className="form-group">
          <label htmlFor="reply-to">받는 사람</label>
          <input
            id="reply-to"
            type="email"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            autoComplete="off"
            required
          />
        </div>
        <div className="form-group">
          <label htmlFor="reply-subject">제목</label>
          <input
            id="reply-subject"
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            autoComplete="off"
          />
        </div>
        <div className="form-group">
          <label htmlFor="reply-body">내용</label>
          <textarea id="reply-body" rows={8} value={body} onChange={(e) => setBody(e.target.value)} autoFocus />
          <p className="field-hint">아래에 업체가 보낸 원문이 인용되어 함께 나갑니다.</p>
        </div>
        <div className="form-group">
          <label>명함</label>
          <CardPicker value={cardName} onChange={setCardName} />
        </div>
        <details className="reply-mail-quote">
          <summary>업체 원문 보기</summary>
          <pre>{reply.text || '(본문 없음)'}</pre>
        </details>
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="btn btn-primary">
            <Icon name="mail" className="btn-ic" />
            회신 보내기
          </button>
        </div>
      </form>
    </Modal>
  );
}
