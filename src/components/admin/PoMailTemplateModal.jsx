import { useEffect, useState } from 'react';
import Modal from '../common/Modal';
import { useDialog } from '../common/useDialog';
import { subscribePoMailTemplate, savePoMailTemplate } from '../../services/poMailTemplateService';
import { DEFAULT_PO_MAIL_TEMPLATE, SENDER_TOKEN, renderPoMailBody } from '../../utils/poMailBody';

// 발주 요청 메일 공통 문구 — 발주현황 머리의 「메일 공통 문구」에서 고친다 (2026-10-14 대표님
// 「발주 요청 메일에 공용 문구 하드코딩 내역을 발주현황에서 등록 할수있게」).
// 발주서마다 본문을 따로 고칠 수 있고, 비워 둔 발주서는 보낼 때 이 문구가 들어간다.
export default function PoMailTemplateModal({ isOpen, onClose, byName = '' }) {
  const { toast } = useDialog();
  const [saved, setSaved] = useState('');
  // 손대기 전에는 저장된 글(없으면 기본 문구)을 그대로 보인다 — 창은 열 때마다 새로 그려진다(부르는 쪽)
  const [edited, setDraft] = useState(null);
  useEffect(() => subscribePoMailTemplate(setSaved), []);
  const draft = edited ?? (saved.trim() ? saved : DEFAULT_PO_MAIL_TEMPLATE);

  function submit(e) {
    e.preventDefault();
    const body = draft.trim() === DEFAULT_PO_MAIL_TEMPLATE.trim() ? '' : draft;
    onClose();
    // 창은 바로 닫고 저장은 뒤에서 — 결과만 알린다(앱 저장 원칙)
    savePoMailTemplate(body, byName)
      .then(() => toast('메일 공통 문구를 저장했습니다 — 이제부터 보내는 발주 메일에 들어갑니다', 'success', 0))
      .catch(() => toast('메일 공통 문구를 저장하지 못했습니다', 'error', 0));
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="발주 메일 공통 문구" size="md">
      <form onSubmit={submit}>
        <div className="form-group">
          <label htmlFor="po-mail-tpl">본문</label>
          <textarea
            id="po-mail-tpl"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={8}
            style={{ fontSize: 15, lineHeight: 1.6 }}
          />
          <p className="field-hint">
            <b>{SENDER_TOKEN}</b> 자리는 보낼 때 「주식회사 아이오피엔 (담당자)입니다.」로 바뀝니다. 발주서마다 본문을
            따로 고친 건은 그 글이 우선이고, 비워 둔 발주서에 이 문구가 들어갑니다. 발신·수신 줄과 담당자 명함은
            자동으로 붙습니다.
          </p>
        </div>
        <div className="form-group">
          <label>미리보기</label>
          <pre className="po-mail-tpl-preview">{renderPoMailBody(draft, byName)}</pre>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={() => setDraft(DEFAULT_PO_MAIL_TEMPLATE)}>
            기본 문구로
          </button>
          <button type="button" className="btn btn-outline" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="btn btn-primary">
            저장
          </button>
        </div>
      </form>
    </Modal>
  );
}
