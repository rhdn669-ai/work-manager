import { useMemo, useState } from 'react';
import Modal from '../../components/common/Modal';
import { useDialog } from '../../components/common/useDialog';
import { bulkWritePanels } from '../../services/productionService';
import { parseGroupText, groupImportPlan } from '../../domain/projectGroup';

// 프로젝트 묶음 붙여넣기 — 디에이치 종이 목록(설비코드 · WBS · 모델 · 사양 · JET 일정 · 프로젝트 · 순번)을
// 엑셀에서 복사해 붙이면 호기마다 묶음 · JET · 순번이 들어간다. 넣기 전에 맞춰 본 결과를 먼저 보여 준다
// (2026-11-05 대표님 「엑셀 붙여넣기」). 묶음 칸만 쓰고 다른 칸은 건드리지 않는다.
// 안내는 「일정 가져오기」와 같은 꼴 — 넣는 순서를 예시 표로 (2026-11-05 대표님 「이렇게 똑같이 예시 넣어줘」).
// 종이의 JET 일정 = 자재 입고예정일이다
const EX_HEAD = ['설비호기', 'WBS', '모델', '사양', '자재 입고예정', '프로젝트', '순번'];
const EXAMPLE = [
  ['YS-TEPS0926247', 'S202615000954-93', 'PRIME', 'T5391', '2026-10-28', 'H1210Z_7', '5'],
  ['YS-TEPS1026128', 'S202615000812-01', 'SMART', 'RND520', '2026-10-08', 'H1213Z', '6'],
];

export default function GroupImportModal({ panels, onClose }) {
  const { toast } = useDialog();
  const [text, setText] = useState('');
  const plan = useMemo(() => groupImportPlan(parseGroupText(text), panels), [text, panels]);
  const changed = plan.rows.filter((r) => r.changed);
  const read = plan.rows.length + plan.missing.length;

  const apply = () => {
    const updates = changed.map((r) => ({
      id: r.panel.id,
      patch: { 프로젝트묶음: r.group, JET: r.jet || '', 순번: r.seq ?? null },
    }));
    onClose(); // 저장은 뒤에서 — 끝나면 결과만 알린다
    bulkWritePanels({ updates })
      .then(() => toast(`호기 ${updates.length}대에 프로젝트 묶음을 넣었습니다`, 'success', 0))
      .catch(() => toast('프로젝트 묶음 저장에 실패했습니다', 'error', 0));
  };

  return (
    <Modal isOpen onClose={onClose} title="프로젝트 묶음 붙여넣기" size="lg">
      <div className="ss-guide">
        <b>이 순서로 넣어 주세요 — 설비호기 · WBS · 모델 · 사양 · 자재 입고예정 · 프로젝트 · 순번</b>
        <div className="ss-example gimp-example" role="table" aria-label="넣는 순서 예시">
          <div className="ss-ex-row is-head" role="row">
            {EX_HEAD.map((h) => (
              <span role="columnheader" key={h}>
                {h}
              </span>
            ))}
          </div>
          {EXAMPLE.map((r) => (
            <div className="ss-ex-row" role="row" key={r[0]}>
              {r.map((c, i) => (
                <span role="cell" key={i}>
                  {c}
                </span>
              ))}
            </div>
          ))}
        </div>
        <p>
          엑셀에서 그대로 긁어 붙여넣으세요 — WBS·모델·사양 칸은 없어도 됩니다. 자재 입고예정은 종이의 「JET 일정」
          칸입니다.
        </p>
      </div>
      <textarea
        id="group-import-text"
        className="ss-text"
        rows={10}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'YS-TEPS0926247\tS202615000954-93\tPRIME\tT5391\t2026-10-28\tH1210Z_7\t5\n…'}
        aria-label="프로젝트 묶음 목록"
        spellCheck={false}
      />
      <div className="ss-count">
        {read > 0 ? (
          <>
            맞는 호기 <b>{plan.rows.length}</b>대 · 바뀌는 호기 <b>{changed.length}</b>대
            {plan.missing.length > 0 && <em className="ss-warn"> · 못 찾은 코드 {plan.missing.length}개</em>}
          </>
        ) : (
          '아직 읽은 호기가 없습니다'
        )}
      </div>
      {read > 0 && (
        <>
          {plan.missing.length > 0 && <p className="field-hint">못 찾음: {plan.missing.join(', ')}</p>}
          <div className="table-scroll-x gimp-table">
            <table className="table">
              <thead>
                <tr>
                  <th>설비호기</th>
                  <th>프로젝트</th>
                  <th>자재 입고예정</th>
                  <th className="num">순번</th>
                  <th>지금</th>
                </tr>
              </thead>
              <tbody>
                {plan.rows.map((r) => (
                  <tr key={r.panel.id} className={r.changed ? '' : 'is-same'}>
                    <td>{r.panel.프로젝트}</td>
                    <td>{r.group}</td>
                    <td>{r.jet || '—'}</td>
                    <td className="num">{r.seq ?? '—'}</td>
                    <td>{r.changed ? r.panel.프로젝트묶음 || '없음' : '그대로'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="modal-actions">
        <button type="button" className="btn btn-outline" onClick={onClose}>
          취소
        </button>
        <button type="button" className="btn btn-primary" disabled={changed.length === 0} onClick={apply}>
          {changed.length}대 넣기
        </button>
      </div>
    </Modal>
  );
}
