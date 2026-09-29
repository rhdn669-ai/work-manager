import { useMemo, useState } from 'react';
import Modal from '../common/Modal';
import Icon from '../common/Icon';
import FileImage from '../common/FileImage';
import ImageLightbox from '../common/ImageLightbox';
import { useDialog } from '../common/useDialog';
import { mutateDefect } from '../../services/productionService';
import { waitingChecks, markChecked, markRedo } from '../../domain/workers';

// 검수자 「확인 대기」 — 작업자가 조치를 끝냈다고 올린 불량을 사진으로 보고 끝낸다
// (2026-09-28 대표님 인터뷰 「검수자 확인까지」).
//   확인  → 완료(박스 상태·부적합 실적도 이때 완료로)
//   다시  → 사유 한 줄과 함께 작업자에게 되돌림(조치 사진은 비워 새로 찍게)
const today = () => new Date().toISOString().slice(0, 10);
const mmdd = (d) => (d ? String(d).slice(5, 10).replace('-', '.') : '');
const unitNo = (p) => {
  const m = /(\d{3})\s*$/.exec(String(p?.프로젝트 || ''));
  return m ? m[1] : String(p?.프로젝트 || '');
};
const keyOf = (d) => `${d.panel.id}|${d.item.id || `${d.round}|${d.box}|${d.index}`}`;

export default function CheckQueueModal({ isOpen, onClose, panels, checker }) {
  const { toast } = useDialog();
  const list = useMemo(() => waitingChecks(panels), [panels]);
  const [redoOf, setRedoOf] = useState(''); // 사유를 적는 중인 카드
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [viewer, setViewer] = useState(null);

  async function act(d, kind) {
    const k = keyOf(d);
    if (kind === 'redo' && !reason.trim()) {
      toast('무엇을 다시 해야 하는지 한 줄 적어 주세요', 'error');
      return;
    }
    setBusy(k);
    try {
      await mutateDefect(
        d.panel.id,
        { part: d.box, round: d.round, index: d.index, id: d.item.id },
        (it) => {
          if (!it.확인대기) return false; // 그사이 다른 검수자가 먼저 처리했다
          if (kind === 'ok') markChecked(it, { checker, today: today() });
          else markRedo(it, { checker, today: today(), reason });
        },
        { checker },
      );
      toast(
        kind === 'ok'
          ? `${unitNo(d.panel)}호기 ${d.box} 확인 — 완료했습니다`
          : `${d.item.작업자} 님에게 다시 보냈습니다`,
        'success',
      );
      setRedoOf('');
      setReason('');
    } catch (err) {
      console.error(err);
      if (err?.ncrSync) {
        toast('저장했습니다. 품질보증 연동만 늦어졌습니다 — 품질보증 화면을 열면 다시 맞춥니다.', 'success', 0);
        setRedoOf('');
        setReason('');
      } else toast('저장하지 못했습니다', 'error', 0);
    } finally {
      setBusy('');
    }
  }

  const photos = (d) => [
    ...(d.item.사진 ? [{ downloadURL: d.item.사진, name: '불량' }] : []),
    ...(d.item.조치사진 ? [{ downloadURL: d.item.조치사진, name: '조치' }] : []),
  ];

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`확인 대기 ${list.length}건`} size="lg">
      {list.length === 0 ? (
        <div className="cq-empty">
          <Icon name="check" />
          <b>확인할 조치가 없습니다</b>
          <span>작업자가 조치를 끝내면 여기에 모입니다.</span>
        </div>
      ) : (
        <div className="cq-list">
          {list.map((d) => {
            const k = keyOf(d);
            const it = d.item;
            return (
              <article key={k} className="cq-card">
                <div className="cq-head">
                  <b className="cq-unit">{unitNo(d.panel)}호기</b>
                  <span className="cq-box">{d.box}</span>
                  {d.round === 2 && <span className="wt-round">2차</span>}
                  {it.유형 && <span className="wt-type">{it.유형}</span>}
                  <span className="cq-who">
                    <Icon name="user" /> {it.작업자} · {mmdd(it.조치일)} 조치
                  </span>
                </div>
                {it.내용 && <p className="cq-desc">{it.내용}</p>}
                <div className="cq-ba">
                  {[
                    ['불량', it.사진, 0],
                    ['조치', it.조치사진, it.사진 ? 1 : 0],
                  ].map(([label, src, idx]) => (
                    <figure key={label} className={`cq-shot is-${label === '불량' ? 'before' : 'after'}`}>
                      <figcaption>{label}</figcaption>
                      {src ? (
                        <button type="button" onClick={() => setViewer({ images: photos(d), index: idx })}>
                          <FileImage src={src} alt={`${label} 사진`} loading="lazy" />
                        </button>
                      ) : (
                        <div className="cq-noshot">사진 없음</div>
                      )}
                    </figure>
                  ))}
                </div>
                {redoOf === k ? (
                  <form
                    className="cq-redo"
                    onSubmit={(e) => {
                      e.preventDefault();
                      act(d, 'redo');
                    }}
                  >
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="다시 할 내용 (예: 3번 단자 체결 안 됨)"
                      aria-label="다시 할 내용"
                      autoFocus
                      maxLength={80}
                    />
                    <button type="button" className="btn btn-sm btn-outline" onClick={() => setRedoOf('')}>
                      취소
                    </button>
                    <button type="submit" className="btn btn-sm btn-danger-outline" disabled={busy === k}>
                      다시 보내기
                    </button>
                  </form>
                ) : (
                  <div className="cq-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      disabled={busy === k}
                      onClick={() => {
                        setRedoOf(k);
                        setReason('');
                      }}
                    >
                      다시
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-pastel-green"
                      disabled={busy === k}
                      onClick={() => act(d, 'ok')}
                    >
                      <Icon name="check" className="btn-ic" />
                      확인
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
      {viewer && (
        <ImageLightbox
          images={viewer.images}
          index={viewer.index}
          onIndex={(i) => setViewer((v) => ({ ...v, index: i }))}
          onClose={() => setViewer(null)}
        />
      )}
    </Modal>
  );
}
