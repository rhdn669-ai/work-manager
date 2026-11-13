import { useEffect, useState } from 'react';
import Modal from '../common/Modal';
import Icon from '../common/Icon';
import Select from '../common/Select';
import { useDialog } from '../common/useDialog';
import { saveBoxOwner, saveWorkers, subscribeBoxOwners } from '../../services/workerService';
import { addWorker, cleanRoster, removeWorker, tasksFor } from '../../domain/workers';

// 작업자 명단 — 생산 권한자가 이름만 넣고 뺀다 (2026-09-28 대표님 「관리자 화면에서 이름만」
// → 「생산 권한준 사람들 작업자 추가 가능하게」 → 「퇴사처리말고 삭제」).
// 빼도 지난 불량에 남은 이름은 그대로다(기록은 이름 글자로 남는다). 잘못 뺐으면 같은 이름을 다시 넣는다.
// inline: 창 대신 페이지 안에 — 불량 메뉴 「작업자 명단」 탭 (2026-10-20 생산 메뉴 분리)
// company · boxes 를 주면 「BOX 고정 담당」 칸이 함께 나온다 — 회사마다 BOX 를 맡은 사람을 정해 두면
// 새 호기에서도 그 사람이 BOX 작업자로 들어간다 (2026-11-13 대표님 「박스당 작업자 고정할수있게」)
export default function WorkerRosterModal({
  isOpen,
  onClose,
  roster = [],
  panels = [],
  inline = false,
  company = '',
  boxes = [],
}) {
  const { toast, confirm } = useDialog();
  const [owners, setOwners] = useState({});
  useEffect(() => (company ? subscribeBoxOwners(setOwners) : undefined), [company]);
  const mine = owners?.[company] || {};
  async function setOwner(box, name) {
    try {
      await saveBoxOwner(company, box, name);
      toast(name ? `${company} ${box} 고정 담당: ${name}` : `${company} ${box} 고정 담당을 비웠습니다`, 'success', 0);
    } catch (err) {
      console.error(err);
      toast('고정 담당을 저장하지 못했습니다', 'error', 0);
    }
  }
  // 사람마다 아직 안 끝난 불량 — 빼면 작업자 화면에서 볼 사람이 없어진다 (2026-09-28 잔상 검토 D7)
  const openOf = (name) => {
    const t = tasksFor(panels, name);
    return t.todo.length + t.wait.length;
  };
  async function remove(w) {
    const n = openOf(w.name);
    const msg =
      n > 0
        ? `${w.name} 님에게 맡겨진 미조치 불량이 ${n}건 있습니다.
명단에서 빼면 작업자 화면에서 이 불량을 볼 사람이 없습니다 — 판넬 불량 창에서 작업자를 다른 사람으로 바꿔 주세요.

그래도 삭제할까요?`
        : `${w.name} 님을 작업자 명단에서 삭제할까요?
지난 불량 기록에 남은 이름은 그대로 남습니다.`;
    if (!(await confirm(msg))) return;
    commit(removeWorker(roster, w.id), () => toast(`${w.name} 님을 명단에서 뺐습니다`, 'success'));
  }
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const list = cleanRoster(roster);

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
    if (list.some((w) => w.name === n && w.active)) {
      toast(`${n} 님은 이미 명단에 있습니다`, 'error');
      return;
    }
    commit(addWorker(roster, n), () => {
      setName('');
      toast(`${n} 님을 넣었습니다`, 'success');
    });
  }

  const row = (w) => (
    <li key={w.id} className="wk-row">
      <span className="wk-initial" aria-hidden="true">
        {w.name.slice(0, 1)}
      </span>
      <span className="wk-row-name">{w.name}</span>
      {openOf(w.name) > 0 && <span className="wk-row-badge is-open">미조치 {openOf(w.name)}</span>}
      <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => remove(w)}>
        <Icon name="trash" className="btn-ic" />
        삭제
      </button>
    </li>
  );

  const body = (
    <>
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
        명단 <b>{list.length}</b>명
      </div>
      {list.length > 0 ? (
        <ul className="wk-rows">{list.map(row)}</ul>
      ) : (
        <p className="wk-roster-empty">아직 아무도 없습니다. 위 칸에 이름을 넣어 주세요.</p>
      )}
      {company && boxes.length > 0 && (
        <>
          <div className="wk-roster-head wk-owner-head">
            {company} BOX 고정 담당
            <span className="wk-owner-note">
              정해 두면 호기마다 고르지 않아도 그 BOX 작업자로 들어갑니다. 호기에서 바꾸면 그 호기만 바뀝니다.
            </span>
          </div>
          <ul className="wk-rows wk-owner-rows">
            {boxes.map((b) => {
              const cur = mine[b] || '';
              // 명단에서 빠진 사람이 고정돼 있으면 그 이름도 보여 준다 — 보이지 않는 채로 계속 들어가지 않게
              const names = [...list.map((w) => w.name), ...(cur && !list.some((w) => w.name === cur) ? [cur] : [])];
              return (
                <li key={b} className="wk-row wk-owner-row">
                  <span className="wk-row-name">{b}</span>
                  <Select
                    className="wk-owner-select"
                    value={cur}
                    onChange={(v) => v !== cur && setOwner(b, v)}
                    options={[{ value: '', label: '고정 없음' }, ...names.map((n) => ({ value: n, label: n }))]}
                    ariaLabel={`${b} 고정 담당`}
                  />
                </li>
              );
            })}
          </ul>
        </>
      )}
      {!inline && (
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={onClose} style={{ marginLeft: 'auto' }}>
            닫기
          </button>
        </div>
      )}
    </>
  );
  if (inline) return <section className="card wk-roster-inline">{body}</section>;
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="작업자 명단">
      {body}
    </Modal>
  );
}
