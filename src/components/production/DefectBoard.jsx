import { useMemo, useState } from 'react';
import Icon from '../common/Icon';
import FileImage from '../common/FileImage';
import ImageLightbox from '../common/ImageLightbox';
import { useDialog } from '../common/useDialog';
import { mutateDefect, deleteDefect } from '../../services/productionService';
import { getToday } from '../../utils/dateUtils';
import { defectsOf, markChecked, markRedo, STAGE_TEXT } from '../../domain/workers';
import { boxLabel } from '../../domain/production';

// 불량 모아 보기 — 확인 대기와 지금 등록된 불량을 한곳에서 (2026-09-28 대표님 「확인대기랑 현재등록된 불량
// 모아서 볼수있는곳필요」). 생산현황 「불량 목록」 탭과 머리 줄 「확인 대기」 창이 이 한 벌을 같이 쓴다 —
// 두 곳이 늘 같은 모양·같은 규칙으로 보인다.
//
//   확인 대기  작업자가 조치 사진을 올린 것 — 여기서 바로 확인 / 다시
//   조치 중    작업자에게 맡겨져 아직 사진이 없는 것
//   다시 조치  검수자가 돌려보낸 것
//   미조치     작업자 없이 등록된 옛 불량 중 안 끝난 것
//   최근 완료  끝난 것 전부(최근 것부터)
// 한국 날짜 — toISOString 은 UTC 라 00~09시 작업이 전날로 남았다 (2026-10-13 점검 10번)
const today = () => getToday();
const mmdd = (d) => (d ? String(d).slice(5, 10).replace('-', '.') : '');
const unitNo = (p) => {
  const m = /(\d{3})\s*$/.exec(String(p?.프로젝트 || ''));
  return m ? m[1] : String(p?.프로젝트 || '');
};
const keyOf = (d) => `${d.panel.id}|${d.item.id || `${d.round}|${d.box}|${d.index}`}`;
const FILTERS = [
  ['wait', '확인 대기'],
  ['todo', '조치 중'],
  ['redo', '다시 조치'],
  ['none', '미조치'],
  ['open', '미완료 전체'],
  ['done', '최근 완료'],
];
// 안 끝난 것 중 먼저 볼 순서 — 확인 대기가 맨 위
const ORDER = { wait: 0, redo: 1, todo: 2, none: 3, done: 4 };

export default function DefectBoard({ panels, checker, only = '', onOpen, emptyNote, canDelete = false }) {
  const { toast, confirm } = useDialog();
  const [filter, setFilter] = useState(only || 'wait');
  const [redoOf, setRedoOf] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [viewer, setViewer] = useState(null);
  // 호기별 묶음 — 기본은 접어 두고 눌러서 펼친다. 호기 번호로 찾으면 찾은 호기는 펼쳐 보인다
  // (2026-10-16 대표님 「불량 목록에 호기수 별로 펼쳐서 볼수있게 해주고 호기수 검색 가능하게」)
  const [q, setQ] = useState('');
  const [openUnits, setOpenUnits] = useState(() => new Set());

  // 빈 줄은 defectsOf 가 이미 뺀다 — 머리 줄 숫자·불량현황·품질 연동과 같은 규칙(domain/defectRule)
  const all = useMemo(
    () => defectsOf(panels).map((d) => ({ ...d, stage: d.stage === 'none' && d.item.완료 ? 'done' : d.stage })),
    [panels],
  );
  const counts = useMemo(() => {
    const c = { wait: 0, todo: 0, redo: 0, none: 0, open: 0, done: 0 };
    for (const d of all) {
      c[d.stage] += 1;
      if (d.stage !== 'done') c.open += 1;
    }
    return c;
  }, [all]);
  const list = useMemo(() => {
    const f = only || filter;
    const picked = f === 'open' ? all.filter((d) => d.stage !== 'done') : all.filter((d) => d.stage === f);
    const when = (d) => String(d.item.확인일 || d.item.조치일 || d.item.다시?.일자 || d.item.일자 || '');
    // 끝난 것은 전부 — 30건에서 자르면 머리 숫자(120)와 목록이 달라 오래 전에 끝난 것을 찾을 수 없었다.
    // 호기별로 접혀 있어 길어도 괜찮다 (2026-10-20 대표님 「완료 목록에도 안뜨고」)
    if (f === 'done') return [...picked].sort((a, b) => when(b).localeCompare(when(a)));
    // 오래 기다린 것부터, 미완료 전체는 단계 순
    return [...picked].sort((a, b) => ORDER[a.stage] - ORDER[b.stage] || when(a).localeCompare(when(b)));
  }, [all, filter, only]);

  // 확인 대기 창(only)은 묶지 않고 예전처럼 카드만 늘어놓는다
  const grouped = !only;
  const needle = q.trim().toLowerCase();
  const shown = useMemo(
    () =>
      needle
        ? list.filter(
            (d) =>
              unitNo(d.panel).includes(needle) ||
              String(d.panel?.프로젝트 || '')
                .toLowerCase()
                .includes(needle),
          )
        : list,
    [list, needle],
  );
  const groups = useMemo(() => {
    const m = new Map();
    for (const d of shown) {
      const id = d.panel.id;
      if (!m.has(id)) m.set(id, { id, panel: d.panel, items: [] });
      m.get(id).items.push(d);
    }
    return [...m.values()].sort((a, b) =>
      String(a.panel?.프로젝트 || '').localeCompare(String(b.panel?.프로젝트 || ''), 'ko', { numeric: true }),
    );
  }, [shown]);
  const isOpen = (id) => !!needle || openUnits.has(id);
  const toggleUnit = (id) =>
    setOpenUnits((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allOpen = groups.length > 0 && groups.every((g) => openUnits.has(g.id));

  async function act(d, kind) {
    const k = keyOf(d);
    if (kind === 'redo' && !reason.trim()) {
      toast('무엇을 다시 해야 하는지 한 줄 적어 주세요', 'error');
      return;
    }
    setBusy(k);
    try {
      const saved = await mutateDefect(
        d.panel.id,
        { part: d.box, round: d.round, index: d.index, id: d.item.id },
        (it) => {
          if (!it.확인대기) return false; // 그사이 다른 검수자가 먼저 처리했다
          if (kind === 'ok') markChecked(it, { checker, today: today() });
          else markRedo(it, { checker, today: today(), reason });
        },
        { checker },
      );
      // 그사이 다른 검수자가 먼저 처리했거나 불량이 지워졌으면 저장되지 않는다 — 성공처럼 알리지 않는다
      // (2026-10-13 점검 5번)
      if (!saved) {
        toast('그사이 다른 사람이 먼저 처리했습니다 — 목록을 다시 확인해 주세요', 'error');
        setRedoOf('');
        setReason('');
        return;
      }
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

  // 목록에서 바로 지우기 — 묻고, 휴지통에 담고 뺀다(생산현황 휴지통에서 되살림)
  async function remove(d) {
    const it = d.item;
    const what = it.내용 || it.유형 || (it.사진 ? '사진 불량' : '불량');
    const ok = await confirm({
      title: '불량 삭제',
      message: `${unitNo(d.panel)}호기 ${boxLabel(d.box, it)} 불량 「${what}」을(를) 지울까요?\n휴지통에서 되살릴 수 있습니다.`,
    });
    if (!ok) return;
    const k = keyOf(d);
    setBusy(k);
    try {
      const saved = await deleteDefect(
        d.panel,
        { part: d.box, round: d.round, index: d.index, id: it.id, item: it },
        checker,
      );
      toast(
        saved ? '삭제했습니다 — 휴지통에서 되살릴 수 있습니다' : '그사이 이미 지워졌습니다',
        saved ? 'success' : 'error',
      );
    } catch (err) {
      console.error(err);
      if (err?.ncrSync)
        toast('삭제했습니다. 품질보증 연동만 늦어졌습니다 — 품질보증 화면을 열면 다시 맞춥니다.', 'success', 0);
      else toast('삭제하지 못했습니다', 'error', 0);
    } finally {
      setBusy('');
    }
  }

  const photos = (d) => [
    ...(d.item.사진 ? [{ downloadURL: d.item.사진, name: '불량' }] : []),
    ...(d.item.조치사진 ? [{ downloadURL: d.item.조치사진, name: '조치' }] : []),
  ];

  const card = (d) => {
    const k = keyOf(d);
    const it = d.item;
    return (
      <article key={k} className={`cq-card db-card is-${d.stage}`}>
        <div className="cq-head">
          <b className="cq-unit">{unitNo(d.panel)}호기</b>
          <span className="cq-box">{boxLabel(d.box, it)}</span>
          {d.round === 2 && <span className="wt-round">2차</span>}
          <span className={`defect-stage is-${d.stage}`}>{STAGE_TEXT[d.stage]}</span>
          {it.유형 && <span className="wt-type">{it.유형}</span>}
          <span className="cq-who">
            {it.작업자 ? (
              <>
                <Icon name="user" /> {it.작업자}
              </>
            ) : null}
            {it.검수자 ? ` · 검수 ${it.검수자}` : ''} · {mmdd(it.일자)}
          </span>
        </div>
        {(it.내용 || d.stage === 'redo') && (
          <p className="cq-desc">
            {it.내용}
            {d.stage === 'redo' && it.다시?.사유 && <em className="db-redo"> 다시: {it.다시.사유}</em>}
          </p>
        )}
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
        {d.stage === 'wait' && redoOf === k ? (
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
            {/* 삭제는 왼쪽 끝 — 확인·다시와 멀리 둬 잘못 누르지 않게 (2026-10-16 대표님 「삭제 버튼 좌측에」) */}
            {canDelete && (
              <button
                type="button"
                className="btn btn-sm btn-danger-outline db-del"
                disabled={busy === k}
                onClick={() => remove(d)}
              >
                <Icon name="trash" className="btn-ic" />
                삭제
              </button>
            )}
            {onOpen && (
              <button type="button" className="btn btn-sm btn-outline" onClick={() => onOpen(d)}>
                열기
              </button>
            )}
            {d.stage === 'wait' && (
              <>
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
              </>
            )}
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="db-board">
      {!only && (
        <div className="db-filters" role="tablist" aria-label="불량 거르기">
          {FILTERS.map(([v, label]) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={filter === v}
              className={`filter-chip db-filter is-${v}${filter === v ? ' on' : ''}`}
              onClick={() => setFilter(v)}
            >
              {label}
              <b>{counts[v]}</b>
            </button>
          ))}
          <input
            className="fstock-search db-search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="호기 찾기 (예: 251)"
            aria-label="호기 찾기"
            inputMode="search"
          />
          {!needle && groups.length > 1 && (
            <button
              type="button"
              className="btn btn-sm btn-outline db-openall"
              onClick={() => setOpenUnits(allOpen ? new Set() : new Set(groups.map((g) => g.id)))}
            >
              {allOpen ? '모두 접기' : '모두 펼치기'}
            </button>
          )}
        </div>
      )}

      {shown.length === 0 ? (
        <div className="cq-empty">
          <Icon name="check" />
          <b>
            {needle
              ? `「${q.trim()}」 호기의 불량이 없습니다`
              : (only || filter) === 'wait'
                ? '확인할 조치가 없습니다'
                : '해당하는 불량이 없습니다'}
          </b>
          {emptyNote && <span>{emptyNote}</span>}
        </div>
      ) : grouped ? (
        <div className="db-units">
          {groups.map((g) => {
            const open = isOpen(g.id);
            const by = {};
            for (const d of g.items) by[d.stage] = (by[d.stage] || 0) + 1;
            return (
              <section key={g.id} className={`db-unit${open ? ' is-open' : ''}`}>
                <button
                  type="button"
                  className="db-unit-head"
                  aria-expanded={open}
                  onClick={() => toggleUnit(g.id)}
                  disabled={!!needle}
                >
                  <Icon name={open ? 'chevronUp' : 'chevronDown'} className="db-unit-chev" />
                  <b className="db-unit-no">{unitNo(g.panel)}호기</b>
                  <span className="db-unit-name">{g.panel?.프로젝트}</span>
                  <span className="db-unit-stages">
                    {Object.keys(ORDER)
                      .filter((st) => by[st])
                      .map((st) => (
                        <span key={st} className={`defect-stage is-${st}`}>
                          {STAGE_TEXT[st]} {by[st]}
                        </span>
                      ))}
                  </span>
                  <span className="db-unit-count">{g.items.length}건</span>
                </button>
                {open && <div className="cq-list db-list">{g.items.map(card)}</div>}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="cq-list db-list">{shown.map(card)}</div>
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
