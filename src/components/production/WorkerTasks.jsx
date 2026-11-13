import { useMemo, useRef, useState } from 'react';
import Icon from '../common/Icon';
import FileImage from '../common/FileImage';
import ImageLightbox from '../common/ImageLightbox';
import PhotoMarker from './PhotoMarker';
import { useDialog } from '../common/useDialog';
import { useUploads } from '../../contexts/useUploads';
import { uploadDefectPhoto, attachDefectPhoto } from '../../services/productionService';
import { tasksFor } from '../../domain/workers';
import { getToday } from '../../utils/dateUtils';
import { boxLabel } from '../../domain/production';

// 작업자(공용 아이디) 첫 화면 — «내 불량만» 할 일 카드 (2026-09-28 대표님 인터뷰 「할 일 카드」).
//
// 현장에서 장갑 낀 손으로 태블릿을 누르는 사람을 기준으로 만든다:
//   · 한 카드에 할 일 하나 — 사진·위치·내용이 크게, 누를 곳은 둘(사진 찍기 · 조치 완료)
//   · 조치 사진을 올리면 그걸로 조치 완료 — 따로 누르는 단추가 없다(2026-09-28 대표님
//     「사진 올리면 자동완료로하고 검수자 확인대기에 집계」). 카드는 곧장 「확인 대기」로 내려간다
//   · 검수자가 「다시」로 돌려보낸 건은 빨간 띠와 사유를 달고 맨 위
//   · 끝낸 것은 접어 두고, 검수자 확인을 기다리는 건 따로 모아 «내 손을 떠났다»가 보이게
// 한국 날짜 — toISOString 은 UTC 라 00~09시 작업이 전날로 남았다 (2026-10-13 점검 10번)
const today = () => getToday();
const mmdd = (d) => (d ? String(d).slice(5, 10).replace('-', '.') : '');
// 「YS-TEPS0926467」 → 「467」 — 현장은 호기를 끝 세 자리로 부른다
const unitNo = (p) => {
  const m = /(\d{3})\s*$/.exec(String(p?.프로젝트 || ''));
  return m ? m[1] : String(p?.프로젝트 || '').slice(-6) || '호기';
};
// 번호가 있으면 번호로 — 앞 불량이 지워져도 진행률이 다른 카드로 옮겨 가지 않는다 (D2)
const keyOf = (d) => `${d.panel.id}|${d.item.id || `${d.round}|${d.box}|${d.index}`}`;

export default function WorkerTasks({ panels, worker, onSwitch, onShort, shortCount = 0 }) {
  const { toast } = useDialog();
  const { runUpload } = useUploads();
  const { todo, wait, done } = useMemo(() => tasksFor(panels, worker), [panels, worker]);
  const [uploading, setUploading] = useState({}); // key → 0~100
  const [viewer, setViewer] = useState(null); // { images, index }
  // 찍은 조치 사진에 펜·동그라미로 표시한 뒤 올린다 — 불량 등록과 같은 표시 창
  // (2026-10-13 대표님 「작업자가 등록하는 불량조치사진에도 펜으로 표시할수있게」)
  const [marking, setMarking] = useState(null); // { file, d }
  const fileRef = useRef(null);
  const targetRef = useRef(null);

  function shoot(d) {
    targetRef.current = d;
    fileRef.current?.click();
  }

  function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    const d = targetRef.current;
    if (!file || !d) return;
    setMarking({ file, d });
  }

  function startUpload(file, d) {
    const k = keyOf(d);
    setUploading((m) => ({ ...m, [k]: 0 }));
    // 화면을 나가도 끝까지 올라가고 스스로 붙는다(전역 업로드) — 기다리게 하지 않는다
    runUpload(file.name || '조치 사진', (onProgress) =>
      uploadDefectPhoto(file, (pct) => {
        onProgress(pct);
        setUploading((m) => (k in m ? { ...m, [k]: pct } : m));
      }),
    )
      .then((url) =>
        attachDefectPhoto(d.panel.id, {
          part: d.box,
          round: d.round,
          index: d.index,
          id: d.item.id || '',
          kind: '조치사진',
          url,
          checkerName: worker,
          today: today(),
          expectWorker: worker,
        }),
      )
      .then((ok) =>
        ok
          ? toast(`${unitNo(d.panel)}호기 ${d.box} 조치 완료 — 검수자 확인을 기다립니다`, 'success')
          : toast(
              `${unitNo(d.panel)}호기 ${d.box} — 그사이 담당이 바뀌었거나 검수자가 이미 끝낸 불량이라 사진을 붙이지 않았습니다`,
              'error',
              0,
            ),
      )
      .catch((err) =>
        err?.ncrSync
          ? toast('저장했습니다. 품질보증 연동만 늦어졌습니다 — 품질보증 화면을 열면 다시 맞춥니다.', 'success', 0)
          : toast('사진을 올리지 못했습니다. 다시 찍어 주세요.', 'error', 0),
      )
      .finally(() =>
        setUploading((m) => {
          const n = { ...m };
          delete n[k];
          return n;
        }),
      );
  }

  const photoOf = (d) => [
    ...(d.item.사진 ? [{ downloadURL: d.item.사진, name: `${unitNo(d.panel)}호기 ${d.box} · 불량` }] : []),
    ...(d.item.조치사진 ? [{ downloadURL: d.item.조치사진, name: `${unitNo(d.panel)}호기 ${d.box} · 조치` }] : []),
  ];

  const card = (d, kind) => {
    const k = keyOf(d);
    const it = d.item;
    const pct = uploading[k];
    const redo = d.stage === 'redo';
    return (
      <article key={k} className={`wt-card is-${kind}${redo ? ' is-redo' : ''}`}>
        {redo && (
          <div className="wt-redo">
            <Icon name="alert" />
            <span>
              <b>다시 조치해 주세요</b>
              {it.다시?.사유 ? ` — ${it.다시.사유}` : ''}
            </span>
            <em>
              {it.다시?.확인자 || ''} · {mmdd(it.다시?.일자)}
            </em>
          </div>
        )}
        <div className="wt-body">
          <button
            type="button"
            className="wt-shot"
            onClick={() => it.사진 && setViewer({ images: photoOf(d), index: 0 })}
            aria-label="불량 사진 크게 보기"
            disabled={!it.사진}
          >
            {it.사진 ? (
              <FileImage src={it.사진} alt="불량 사진" loading="lazy" fallback={<span>사진 불러오는 중…</span>} />
            ) : (
              <span>사진 없음</span>
            )}
          </button>
          <div className="wt-info">
            <div className="wt-where">
              <b>{unitNo(d.panel)}</b>
              <span className="wt-unit">호기</span>
              <span className="wt-box">{boxLabel(d.box, it)}</span>
              {d.round === 2 && <span className="wt-round">2차</span>}
            </div>
            <div className="wt-what">
              {it.유형 && <span className="wt-type">{it.유형}</span>}
              <span className="wt-desc">{it.내용 || (it.유형 ? '' : '내용 없음')}</span>
            </div>
            <div className="wt-meta">
              검수 {it.검수자 || '-'} · {mmdd(it.일자)}
              <span className="wt-project">{d.panel.프로젝트}</span>
            </div>
          </div>
        </div>

        {kind === 'todo' && (
          <div className="wt-actions">
            {pct !== undefined ? (
              <div className="wt-uploading" role="status" aria-live="polite">
                <div className="wt-bar">
                  <div style={{ width: `${pct || 0}%` }} />
                </div>
                <span>조치 사진 올리는 중 {pct || 0}% — 다 올라가면 자동으로 조치 완료</span>
              </div>
            ) : (
              <button type="button" className="wt-camera" onClick={() => shoot(d)}>
                <Icon name="image" />
                조치 사진 찍기
                <em>찍으면 바로 조치 완료</em>
              </button>
            )}
          </div>
        )}

        {kind === 'wait' && (
          <div className="wt-waiting">
            {it.조치사진 && (
              <button
                type="button"
                className="wt-after is-small"
                onClick={() => setViewer({ images: photoOf(d), index: photoOf(d).length - 1 })}
              >
                <FileImage src={it.조치사진} alt="조치 사진" loading="lazy" />
              </button>
            )}
            <span>
              <Icon name="clock" /> 검수자 확인을 기다리는 중 · {mmdd(it.조치일)} 조치
            </span>
            {/* 잘못 찍었으면 바꾼다 — 확인 대기는 그대로 */}
            {pct !== undefined ? (
              <span className="wt-replace-pct">{pct || 0}%</span>
            ) : (
              <button type="button" className="btn btn-sm btn-outline wt-replace" onClick={() => shoot(d)}>
                사진 바꾸기
              </button>
            )}
          </div>
        )}

        {kind === 'done' && (
          <div className="wt-finished">
            <Icon name="check" /> {it.확인자 ? `${it.확인자} 확인` : '완료'} · {mmdd(it.확인일 || it.조치일)}
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="wt-page">
      {/* 모바일은 후면 카메라가 바로 열린다 */}
      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={onFile} />

      <header className="wt-head">
        <div className="wt-hello">
          <span className="wt-avatar" aria-hidden="true">
            {String(worker).slice(0, 1)}
          </span>
          <div>
            <h2>{worker} 님</h2>
            <p>
              {todo.length > 0 ? (
                <>
                  남은 조치 <b>{todo.length}</b>건
                </>
              ) : (
                '지금 남은 조치가 없습니다'
              )}
              {wait.length > 0 && <span className="wt-hello-wait"> · 확인 대기 {wait.length}건</span>}
            </p>
          </div>
        </div>
        <div className="wt-head-actions">
          {/* 「호기 자재 체크」 자리 — 출고했는데 모자란 자재만 본다 (2026-11-13 대표님) */}
          {onShort && (
            <button type="button" className="btn btn-sm btn-outline" onClick={onShort}>
              <Icon name="archive" className="btn-ic" />
              출고 부족 자재
              {shortCount > 0 && <span className="wt-badge">{shortCount}</span>}
            </button>
          )}
          <button type="button" className="btn btn-sm btn-outline" onClick={onSwitch}>
            <Icon name="user" className="btn-ic" />
            작업자 변경
          </button>
        </div>
      </header>

      {todo.length > 0 ? (
        <section className="wt-section">
          <div className="wt-grid">{todo.map((d) => card(d, 'todo'))}</div>
        </section>
      ) : (
        <div className="wt-clear">
          <Icon name="check" />
          <b>맡은 불량을 모두 조치했습니다</b>
          <span>새 불량이 맡겨지면 여기에 바로 나타납니다.</span>
        </div>
      )}

      {wait.length > 0 && (
        <section className="wt-section">
          <h3 className="wt-sec-title">
            확인 대기 <b>{wait.length}</b>
          </h3>
          <div className="wt-grid">{wait.map((d) => card(d, 'wait'))}</div>
        </section>
      )}

      {done.length > 0 && (
        <details className="wt-section wt-done-list">
          <summary className="wt-sec-title">
            끝난 것 <b>{done.length}</b>
            <Icon name="chevronDown" />
          </summary>
          <div className="wt-grid">{done.slice(0, 30).map((d) => card(d, 'done'))}</div>
        </details>
      )}

      {marking && (
        <PhotoMarker
          file={marking.file}
          title="조치 사진 표시"
          onCancel={() => setMarking(null)}
          onDone={(f) => {
            const { d } = marking;
            setMarking(null);
            startUpload(f, d);
          }}
        />
      )}

      {viewer && (
        <ImageLightbox
          images={viewer.images}
          index={viewer.index}
          onIndex={(i) => setViewer((v) => ({ ...v, index: i }))}
          onClose={() => setViewer(null)}
        />
      )}
    </div>
  );
}
