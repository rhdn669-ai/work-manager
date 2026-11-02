import { useRef, useState } from 'react';
import Modal from '../../components/common/Modal';
import Icon from '../../components/common/Icon';
import { useDialog } from '../../components/common/useDialog';
import {
  SHIP_CERT,
  SHIP_PHOTO_SIDES,
  boxShipPhotos,
  shipExtraKeys,
  shipCertKeys,
  needsShipCert,
  isCertKey,
} from '../../domain/production';
import { uploadShipPhoto, attachShipPhoto } from '../../services/productionService';
import FileImage from '../../components/common/FileImage';
import { useUploads } from '../../contexts/useUploads';

const today = () => new Date().toISOString().slice(0, 10);
const NEW_CERT = '__new_cert';
const NEW_PHOTO = '__new_photo';
// 새 칸 이름 — 누른 시각으로 붙여 겹치지 않게
const newKey = (prefix) => `${prefix}${Date.now()}`;

// 출고사진 — 박스를 내보내기 전 남기는 근거.
// 현장에서 파손 시비가 붙었을 때 나갈 때 상태를 보여 줄 근거가 된다 (2026-08-22 대표님).
// 성적서 한 장은 고정 칸 — 없으면 출고완료를 못 누른다. 나머지 사진은 「+ 추가」로 원하는 만큼
// (2026-10-27 대표님 「성적서 하나만 고정, 미등록시 출고처리 불가, 나머지는 +추가」).
export default function ShipPhotoModal({ panel, box, canEdit, checkerName, onClose }) {
  const { toast, confirm } = useDialog();
  const { runUpload } = useUploads();
  const fileRef = useRef(null);
  const targetRef = useRef(null);
  const [busy, setBusy] = useState({}); // { 칸: 진행률 }
  const [view, setView] = useState(null); // 크게 보기

  const photos = boxShipPhotos(panel, box);
  const extras = shipExtraKeys(panel, box);
  // 성적서 — 여러 장(페이지). 없으면 빈 「성적서」 칸 하나 (2026-10-28 대표님 「성적서 여러장」)
  const certs = shipCertKeys(panel, box);
  const certSlots = certs.length ? certs : [SHIP_CERT];
  // 디에이치는 성적서 칸이 없다 — 사진만 (2026-11-02 대표님 「디에이치는 성적서 출고전 등록 과정 삭제」)
  const withCert = needsShipCert(panel?.회사);
  // 올리는 중인 새 칸도 자리에 보인다
  const pendingNew = Object.keys(busy).filter((k) => !certSlots.includes(k) && !extras.includes(k));
  const pendingCert = pendingNew.filter(isCertKey);
  const pendingPhoto = pendingNew.filter((k) => !isCertKey(k));
  const labelOf = (key, i) => (SHIP_PHOTO_SIDES.includes(key) ? key : `사진 ${i + 1}`);

  // 성적서는 촬영 강제 없이(갤러리·파일에서도 고르게), 사진은 카메라로 바로
  function pick(want) {
    if (!canEdit) return;
    // 새 칸 이름은 누르는 순간 만든다 — 성적서 다음 쪽은 「성적서#…」, 사진은 「추가_…」
    const key = want === NEW_CERT ? newKey(`${SHIP_CERT}#`) : want === NEW_PHOTO ? newKey('추가_') : want;
    targetRef.current = key;
    const input = fileRef.current;
    if (!input) return;
    if (isCertKey(key)) input.removeAttribute('capture');
    else input.setAttribute('capture', 'environment');
    input.click();
  }

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    const side = targetRef.current;
    if (!file || !side) return;
    const panelId = panel.id;
    setBusy((m) => ({ ...m, [side]: 0 }));
    // 화면을 닫아도 이어지도록 전역 업로드에 맡긴다 (불량 사진과 같은 방식)
    runUpload(`출고사진 ${box} ${isCertKey(side) ? SHIP_CERT : '사진'}`, (onProgress) =>
      uploadShipPhoto(file, (pct) => {
        onProgress(pct);
        setBusy((m) => (side in m ? { ...m, [side]: pct } : m));
      }),
    )
      .then((url) => attachShipPhoto(panelId, { box, side, url, by: checkerName, today: today() }))
      .catch(() => toast('사진 업로드에 실패했습니다. 다시 시도해 주세요.', 'error', 0))
      .finally(() =>
        setBusy((m) => {
          const n = { ...m };
          delete n[side];
          return n;
        }),
      );
  }

  async function remove(key, label) {
    if (!canEdit) return;
    if (!(await confirm(`${box} ${label}을(를) 지울까요?`))) return;
    try {
      await attachShipPhoto(panel.id, { box, side: key, url: '', by: checkerName, today: today() });
    } catch {
      toast('사진을 지우지 못했습니다', 'error');
    }
  }

  const slot = (key, label, { cert = false } = {}) => {
    const url = photos[key];
    const info = photos[`${key}_정보`];
    const pct = busy[key];
    return (
      <div className={`ship-photo-slot${url ? ' has-photo' : ''}${cert ? ' is-cert' : ''}`} key={key}>
        <div className="ship-photo-head">
          <strong>
            {label}
            {cert && !url && <em className="ship-photo-need">필수</em>}
          </strong>
          {url && canEdit && (
            <button type="button" className="ship-photo-del" onClick={() => remove(key, label)} aria-label="삭제">
              <Icon name="trash" />
            </button>
          )}
        </div>
        {pct != null ? (
          <div className="ship-photo-box is-busy">올리는 중 {pct}%</div>
        ) : url ? (
          <button type="button" className="ship-photo-box" onClick={() => setView({ url, side: label })}>
            <FileImage src={url} alt={`${box} ${label}`} loading="lazy" />
          </button>
        ) : (
          <button type="button" className="ship-photo-box is-empty" disabled={!canEdit} onClick={() => pick(key)}>
            <Icon name={cert ? 'doc' : 'image'} />
            <span>{canEdit ? (cert ? '성적서 등록' : '사진 촬영·선택') : '없음'}</span>
          </button>
        )}
        <div className="ship-photo-foot">{url ? `${info?.by || ''}${info?.at ? ` · ${info.at}` : ''}` : ''}</div>
        {url && canEdit && cert && certSlots.length === 1 && (
          <button type="button" className="ship-photo-again" onClick={() => pick(key)}>
            다시 등록
          </button>
        )}
      </div>
    );
  };

  return (
    <Modal isOpen onClose={onClose} title={`출고사진 — ${box}`} size="lg">
      {withCert ? (
        <p className="field-hint" style={{ marginTop: 0 }}>
          <strong>성적서</strong>를 등록해야 출고완료를 할 수 있습니다(여러 쪽이면 <strong>페이지 추가</strong>). 사진은
          원하는 만큼 남깁니다 · 성적서 {certs.length}쪽 · 사진 {extras.length}장
        </p>
      ) : (
        <p className="field-hint" style={{ marginTop: 0 }}>
          사진은 원하는 만큼 남깁니다 · 사진 {extras.length}장
        </p>
      )}
      {withCert && (
        <>
          <h4 className="ship-photo-group">성적서</h4>
          <div className="ship-photo-grid">
            {certSlots.map((k, i) => slot(k, certSlots.length > 1 ? `성적서 ${i + 1}쪽` : SHIP_CERT, { cert: true }))}
            {pendingCert.map((k) => (
              <div className="ship-photo-slot" key={k}>
                <div className="ship-photo-head">
                  <strong>성적서</strong>
                </div>
                <div className="ship-photo-box is-busy">올리는 중 {busy[k]}%</div>
              </div>
            ))}
            {/* 첫 장이 올라간 뒤에만 — 빈 성적서 칸이 이미 「등록」 자리다 */}
            {canEdit && certs.length > 0 && (
              <button type="button" className="ship-photo-add" onClick={() => pick(NEW_CERT)}>
                <Icon name="plus" />
                <span>페이지 추가</span>
              </button>
            )}
          </div>
        </>
      )}
      <h4 className="ship-photo-group">사진</h4>
      <div className="ship-photo-grid">
        {extras.map((k, i) => slot(k, labelOf(k, i)))}
        {pendingPhoto.map((k) => (
          <div className="ship-photo-slot" key={k}>
            <div className="ship-photo-head">
              <strong>사진</strong>
            </div>
            <div className="ship-photo-box is-busy">올리는 중 {busy[k]}%</div>
          </div>
        ))}
        {canEdit && (
          <button type="button" className="ship-photo-add" onClick={() => pick(NEW_PHOTO)}>
            <Icon name="plus" />
            <span>사진 추가</span>
          </button>
        )}
        {!canEdit && extras.length === 0 && <p className="field-hint">사진 없음</p>}
      </div>
      <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onFile} />
      {view && (
        <Modal isOpen onClose={() => setView(null)} title={`${box} · ${view.side}`} size="lg">
          <FileImage src={view.url} alt={view.side} style={{ width: '100%', borderRadius: 'var(--radius-sm)' }} />
        </Modal>
      )}
    </Modal>
  );
}
