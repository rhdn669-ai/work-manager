import { useState } from 'react';
import Modal from '../common/Modal';
import Icon from '../common/Icon';
import { useDialog } from '../common/useDialog';
import { saveWorkers } from '../../services/workerService';
import { addWorker, cleanRoster, toggleWorker, tasksFor } from '../../domain/workers';

// 작업자 명단 — 관리자가 이름만 넣는다 (2026-09-28 대표님 「관리자 화면에서 이름만」).
// 지우지 않고 「퇴사」로 — 고르는 목록에서만 빠지고 옛 불량 기록의 이름은 그대로 남는다.
export default function WorkerRosterModal({ isOpen, onClose, roster = [], panels = [] }) {
  const { toast, confirm } = useDialog();
  // 사람마다 아직 안 끝난 불량 — 퇴사하면 작업자 화면에서 볼 사람이 없어진다 (2026-09-28 잔상 검토 D7)
  const openOf = (name) => {
    const t = tasksFor(panels, name);
    return t.todo.length + t.wait.length;
  };
  async function retire(w) {
    const n = openOf(w.name);
    if (
      w.active &&
      n > 0 &&
      !(await confirm(
        `${w.name} 님에게 맡겨진 미조치 불량이 ${n}건 있습니다.
퇴사하면 작업자 화면에서 이 불량을 볼 사람이 없습니다 — 판넬 불량 창에서 작업자를 다른 사람으로 바꿔 주세요.

그래도 퇴사 처리할까요?`,
      ))
    )
      return;
    commit(toggleWorker(roster, w.id));
  }
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const list = cleanRoster(roster);
  const active = list.filter((w) => w.active);
  const left = list.filter((w) => !w.active);

  async function commit(next, done) {
    setBusy(true);
    try {
      await saveWorkers(next);
      done?.();
    } catch (err) {
      console.error(err);
      toast('명단을 저장하지 못했습니다', 'error', 0);
    } finally {
      setBusy(false);
    }
  }

  function add(e) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    const was = list.find((w) => w.name === n);
    commit(addWorker(roster, n), () => {
      setName('');
      toast(was ? `${n} 님을 다시 사용 중으로 돌렸습니다` : `${n} 님을 넣었습니다`, 'success');
    });
  }

  const row = (w) => (
    <li key={w.id} className={`wk-row${w.active ? '' : ' is-left'}`}>
      <span className="wk-initial" aria-hidden="true">
        {w.name.slice(0, 1)}
      </span>
      <span className="wk-row-name">{w.name}</span>
      {!w.active && <span className="wk-row-badge">퇴사</span>}
      {openOf(w.name) > 0 && <span className="wk-row-badge is-open">미조치 {openOf(w.name)}</span>}
      <button type="button" className="btn btn-sm btn-outline" disabled={busy} onClick={() => retire(w)}>
        {w.active ? '퇴사 처리' : '복귀'}
      </button>
    </li>
  );

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="작업자 명단">
      <p className="wk-roster-lede">
        불량을 맡길 사람들입니다. 검수자가 불량을 등록할 때, 작업자가 공용 아이디로 들어올 때 이 이름들 중에서 고릅니다.
      </p>
      <form className="wk-add" onSubmit={add}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="이름 (예: 홍길동)"
          aria-label="새 작업자 이름"
          maxLength={20}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
          <Icon name="plus" className="btn-ic" />
          넣기
        </button>
      </form>
      <div className="wk-roster-head">
        사용 중 <b>{active.length}</b>명
      </div>
      {active.length > 0 ? (
        <ul className="wk-rows">{active.map(row)}</ul>
      ) : (
        <p className="wk-roster-empty">아직 아무도 없습니다. 위 칸에 이름을 넣어 주세요.</p>
      )}
      {left.length > 0 && (
        <details className="wk-left">
          <summary>퇴사 {left.length}명</summary>
          <ul className="wk-rows">{left.map(row)}</ul>
        </details>
      )}
      <div className="modal-actions">
        <button type="button" className="btn btn-outline" onClick={onClose} style={{ marginLeft: 'auto' }}>
          닫기
        </button>
      </div>
    </Modal>
  );
}
