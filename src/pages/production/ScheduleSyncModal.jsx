import { useMemo, useRef, useState } from 'react';
import Modal from '../../components/common/Modal';
import Icon from '../../components/common/Icon';
import { useDialog } from '../../components/common/useDialog';
import { bulkWritePanels, savePanelOrder } from '../../services/productionService';
import { emptyPanel, withAutoDir } from '../../domain/production';
import { fileToBase64, visionOcr } from '../../domain/productionOcr';
import { parseScheduleText, diffSchedule } from '../../domain/scheduleSync';

// 일정 가져오기 — 설비호기·판넬납기·턴온 목록을 넣으면 지금 생산현황과 비교해 차이를 보여 주고,
// 고른 것만 적용한다 (2026-09-28 대표님 「부족하거나 순서 달라진거 리스트 띄워서 적용하기」).
// 목록에 없는 호기는 표시만 · 적용하면 표 순서를 목록 순서대로 · 붙여넣기와 사진 둘 다 (대표님 답).
// 예전 「사진 가져오기」(사진을 읽어 새 호기로만 추가)를 이 창이 대신한다 — 새 호기 추가도 여기서 된다.
const EXAMPLE = [
  ['YS-TEPS0926149', '2026-07-27', '2026-08-27'],
  ['YS-TEPS0926273', '2026-07-27', '2026-08-27'],
];
const md = (d) => (d ? String(d).slice(5).replace('-', '.') : '없음');

export default function ScheduleSyncModal({ company, panels, onClose }) {
  const { toast } = useDialog();
  const [text, setText] = useState('');
  const [phase, setPhase] = useState('input'); // input | ocr | review
  const [pickAdd, setPickAdd] = useState({});
  const [pickChange, setPickChange] = useState({});
  const [applyOrder, setApplyOrder] = useState(true);
  const fileRef = useRef(null);

  const rows = useMemo(() => parseScheduleText(text), [text]);
  const diff = useMemo(() => (phase === 'review' ? diffSchedule(rows, panels) : null), [phase, rows, panels]);
  const noDate = useMemo(() => rows.filter((r) => !r.납기 || !r.턴온), [rows]);

  async function readPhoto(file) {
    if (!file || !file.type.startsWith('image/')) return;
    setPhase('ocr');
    try {
      const got = parseScheduleText(await visionOcr(await fileToBase64(file)));
      if (!got.length) {
        toast('사진에서 호기를 찾지 못했습니다 — 화질·범위를 확인하거나 붙여넣어 주세요', 'error', 0);
        setPhase('input');
        return;
      }
      // 읽은 것을 글자로 펼쳐 둔다 — 사진 글자읽기는 가끔 틀리므로 비교 전에 눈으로 보고 고칠 수 있게
      setText(got.map((r) => [r.프로젝트, r.납기, r.턴온].join('\t')).join('\n'));
      setPhase('input');
      toast(`사진에서 ${got.length}대를 읽었습니다 — 틀린 곳이 없는지 보고 「비교하기」를 누르세요`, 'success');
    } catch (err) {
      toast(err?.message || '사진을 읽지 못했습니다', 'error', 0);
      setPhase('input');
    }
  }

  function compare() {
    const d = diffSchedule(rows, panels);
    setPickAdd(Object.fromEntries(d.adds.map((r) => [r.프로젝트, true])));
    setPickChange(Object.fromEntries(d.changes.map((c) => [c.panel.id, true])));
    setApplyOrder(d.moves.length > 0 || d.adds.length > 0);
    setPhase('review');
  }

  const addN = diff ? diff.adds.filter((r) => pickAdd[r.프로젝트]).length : 0;
  const changeN = diff ? diff.changes.filter((c) => pickChange[c.panel.id]).length : 0;
  const orderOn = !!diff && applyOrder && (diff.moves.length > 0 || addN > 0);
  const total = addN + changeN + (orderOn ? 1 : 0);

  // 저장은 창을 닫고 뒤에서 — 끝나면 결과만 알린다(닫기 전까지 남는 알림)
  function apply() {
    if (!diff || total === 0) return;
    const adds = diff.adds.filter((r) => pickAdd[r.프로젝트]);
    const changes = diff.changes.filter((c) => pickChange[c.panel.id]);
    const orderIds = diff.orderIds;
    const doOrder = orderOn;
    onClose();
    (async () => {
      try {
        const made = await bulkWritePanels({
          creates: adds.map((r) =>
            withAutoDir(
              emptyPanel({
                회사: company && company !== '전체' ? company : '',
                프로젝트: r.프로젝트,
                납기: r.납기,
                턴온: r.턴온,
              }),
            ),
          ),
          updates: changes.map((c) => ({
            id: c.panel.id,
            patch: Object.fromEntries(Object.entries(c.diff).map(([k, v]) => [k, v.to])),
          })),
        });
        if (doOrder) {
          const newId = new Map(made.map((p) => [p.프로젝트, p.id]));
          const ids = orderIds.map((id) => (id.startsWith('new:') ? newId.get(id.slice(4)) : id)).filter(Boolean);
          await savePanelOrder(ids);
        }
        const parts = [
          adds.length && `새 호기 ${adds.length}대`,
          changes.length && `날짜 ${changes.length}대`,
          doOrder && '순서',
        ].filter(Boolean);
        toast(`일정을 적용했습니다 — ${parts.join(' · ')}`, 'success', 0);
      } catch (err) {
        console.error(err);
        toast('일정 적용 중 오류가 났습니다 — 생산현황을 확인하고 다시 넣어 주세요', 'error', 0);
      }
    })();
  }

  const title = phase === 'review' ? '일정 비교 — 고른 것만 적용' : '일정 가져오기';
  return (
    <Modal isOpen onClose={onClose} title={title} size="lg">
      {phase !== 'review' ? (
        <div className="ss-input">
          <div className="ss-guide">
            <b>이 순서로 넣어 주세요 — 설비호기 · 판넬납기 · 턴온</b>
            <div className="ss-example" role="table" aria-label="넣는 순서 예시">
              <div className="ss-ex-row is-head" role="row">
                <span role="columnheader">설비호기</span>
                <span role="columnheader">판넬납기</span>
                <span role="columnheader">턴온</span>
              </div>
              {EXAMPLE.map((r) => (
                <div className="ss-ex-row" role="row" key={r[0]}>
                  {r.map((c) => (
                    <span role="cell" key={c}>
                      {c}
                    </span>
                  ))}
                </div>
              ))}
            </div>
            <p>
              엑셀에서 세 칸을 그대로 긁어 붙여넣으세요(위에서 아래 순서가 곧 생산현황 순서). 캡처 사진도 됩니다 —
              사진은 글자로 읽어 아래 칸에 펼쳐 주니, 틀린 곳을 고친 뒤 비교하세요.
            </p>
          </div>
          <textarea
            className="ss-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={'YS-TEPS0926149\t2026-07-27\t2026-08-27\n…'}
            aria-label="설비호기·판넬납기·턴온 목록"
            spellCheck={false}
            rows={10}
          />
          <div className="ss-count">
            {rows.length > 0 ? (
              <>
                읽은 호기 <b>{rows.length}</b>대
                {noDate.length > 0 && <em className="ss-warn"> · 날짜를 못 읽은 줄 {noDate.length}개</em>}
              </>
            ) : (
              '아직 읽은 호기가 없습니다'
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              readPhoto(f);
            }}
          />
          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-outline"
              disabled={phase === 'ocr'}
              onClick={() => fileRef.current?.click()}
              style={{ marginRight: 'auto' }}
            >
              <Icon name="image" className="btn-ic" />
              {phase === 'ocr' ? '사진 읽는 중…' : '사진으로 넣기'}
            </button>
            <button type="button" className="btn btn-outline" onClick={onClose}>
              취소
            </button>
            <button type="button" className="btn btn-primary" disabled={rows.length === 0} onClick={compare}>
              비교하기
            </button>
          </div>
        </div>
      ) : (
        <div className="ss-review">
          <div className="ss-chips">
            <span className="ss-chip is-add">새로 추가 {diff.adds.length}</span>
            <span className="ss-chip is-change">날짜 바뀜 {diff.changes.length}</span>
            <span className="ss-chip is-move">순서 다름 {diff.moves.length}</span>
            <span className="ss-chip">목록에 없음 {diff.missing.length}</span>
          </div>

          {(diff.dupes.length > 0 || noDate.length > 0) && (
            <div className="ss-alert">
              {diff.dupes.length > 0 && (
                <div>목록에 두 번 들어간 호기(뒤의 것은 뺐습니다): {diff.dupes.join(', ')}</div>
              )}
              {noDate.length > 0 && (
                <div>
                  날짜를 못 읽은 줄 {noDate.length}개 — 그 날짜는 바꾸지 않습니다:{' '}
                  {noDate.map((r) => r.프로젝트).join(', ')}
                </div>
              )}
            </div>
          )}

          {diff.adds.length > 0 && (
            <section className="ss-sec">
              <h4>새로 추가 — 목록에는 있는데 생산현황에 없는 호기</h4>
              <ul className="ss-list">
                {diff.adds.map((r) => (
                  <li key={r.프로젝트}>
                    <label>
                      <input
                        type="checkbox"
                        checked={!!pickAdd[r.프로젝트]}
                        onChange={(e) => setPickAdd((m) => ({ ...m, [r.프로젝트]: e.target.checked }))}
                      />
                      <b>{r.프로젝트}</b>
                      <span>
                        납기 {md(r.납기)} · 턴온 {md(r.턴온)}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {diff.changes.length > 0 && (
            <section className="ss-sec">
              <h4>날짜 바뀜</h4>
              <ul className="ss-list">
                {diff.changes.map((c) => (
                  <li key={c.panel.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={!!pickChange[c.panel.id]}
                        onChange={(e) => setPickChange((m) => ({ ...m, [c.panel.id]: e.target.checked }))}
                      />
                      <b>{c.panel.프로젝트}</b>
                      <span className="ss-diffs">
                        {Object.entries(c.diff).map(([k, v]) => (
                          <span key={k}>
                            {k === '납기' ? '판넬납기' : '턴온'} <s>{md(v.from)}</s> → <strong>{md(v.to)}</strong>
                          </span>
                        ))}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {(diff.moves.length > 0 || addN > 0) && (
            <section className="ss-sec">
              <label className="ss-order">
                <input type="checkbox" checked={applyOrder} onChange={(e) => setApplyOrder(e.target.checked)} />
                <b>생산현황 순서를 목록 순서대로 맞춤</b>
                <span>
                  {diff.moves.length > 0
                    ? `자리가 바뀌는 호기 ${diff.moves.length}대`
                    : '새 호기가 목록 자리에 들어갑니다'}
                  · 목록에 없는 호기는 뒤로
                </span>
              </label>
              {diff.moves.length > 0 && (
                <details className="ss-moves">
                  <summary>바뀌는 자리 보기</summary>
                  <ul className="ss-list is-plain">
                    {diff.moves.map((m) => (
                      <li key={m.panel.id}>
                        <b>{m.panel.프로젝트}</b>
                        <span>
                          {m.from}번째 → {m.to}번째
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}

          {diff.missing.length > 0 && (
            <section className="ss-sec is-info">
              <h4>목록에 없음 — 생산현황에만 있는 진행 중 호기 (표시만, 건드리지 않음)</h4>
              <p className="ss-names">{diff.missing.map((p) => p.프로젝트 || '(이름 없음)').join(', ')}</p>
            </section>
          )}

          {diff.closed.length > 0 && (
            <section className="ss-sec is-info">
              <h4>이미 출고·종결된 호기 — 목록에 있어 날짜·순서는 맞춥니다</h4>
              <p className="ss-names">{diff.closed.map((c) => c.panel.프로젝트).join(', ')}</p>
            </section>
          )}

          {total === 0 && (
            <p className="ss-same">
              <Icon name="check" /> 생산현황이 목록과 같습니다 — 바꿀 것이 없습니다.
            </p>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setPhase('input')}
              style={{ marginRight: 'auto' }}
            >
              다시 넣기
            </button>
            <button type="button" className="btn btn-outline" onClick={onClose}>
              취소
            </button>
            <button type="button" className="btn btn-primary" disabled={total === 0} onClick={apply} data-no-enter>
              적용하기{total > 0 ? ` (${total}건)` : ''}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
