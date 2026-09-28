import { useMemo, useState } from 'react';
import Icon from '../common/Icon';

// 작업자 이름 격자 — 손가락으로 한 번 누르면 끝나는 큰 이름 버튼.
// 검수자가 불량에 작업자를 붙일 때(모달 안)와, 작업자가 공용 아이디로 들어올 때(첫 화면) 같이 쓴다.
// (2026-09-28 대표님 「작업자 리스트를 고정 해놓고 … 모달로 선택」)
//
// 사람이 많아지면 위에 찾기 칸이 뜬다 — 열두 명 이하는 한눈에 다 보이는 게 더 빠르다.
export default function WorkerPicker({ workers = [], value = '', onPick, emptyHint }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const k = q.trim();
    return k ? workers.filter((w) => w.name.includes(k)) : workers;
  }, [workers, q]);

  if (workers.length === 0) {
    return (
      <div className="wk-empty">
        <Icon name="users" />
        <p>{emptyHint || '작업자 명단이 비어 있습니다. 관리자가 「작업자 명단」에서 이름을 넣어 주세요.'}</p>
      </div>
    );
  }

  return (
    <div className="wk-picker">
      {workers.length > 12 && (
        <input
          className="wk-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="이름 찾기"
          aria-label="작업자 이름 찾기"
        />
      )}
      <div className="wk-grid" role="listbox" aria-label="작업자">
        {shown.map((w) => (
          <button
            key={w.id}
            type="button"
            role="option"
            aria-selected={w.name === value}
            className={`wk-name${w.name === value ? ' on' : ''}`}
            onClick={() => onPick?.(w.name)}
          >
            <span className="wk-initial" aria-hidden="true">
              {w.name.slice(0, 1)}
            </span>
            <span className="wk-label">{w.name}</span>
          </button>
        ))}
        {shown.length === 0 && <p className="wk-none">「{q.trim()}」 이름이 없습니다</p>}
      </div>
    </div>
  );
}
