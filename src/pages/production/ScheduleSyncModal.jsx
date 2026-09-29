import { useMemo, useRef, useState } from 'react';
import Modal from '../../components/common/Modal';
import Icon from '../../components/common/Icon';
import { useDialog } from '../../components/common/useDialog';
import { bulkWritePanels, savePanelOrder } from '../../services/productionService';
import { emptyPanel, withAutoDir } from '../../domain/production';
import { fileToBase64, visionOcr } from '../../domain/productionOcr';
import { parseScheduleText, diffSchedule, keyOfName, variantForType } from '../../domain/scheduleSync';
import { defaultBomProjectId, makeBomLink, variantOptionsFor } from '../../domain/panelBom';
import { variantChangePlan } from '../../domain/variantShift';
import { getBomBySite } from '../../services/bomService';
import { getPanelMaterials } from '../../services/panelMaterialsService';

// 일정 가져오기 — 설비호기·판넬납기·턴온 목록을 넣으면 지금 생산현황과 비교해 차이를 보여 주고,
// 고른 것만 적용한다 (2026-09-28 대표님 「부족하거나 순서 달라진거 리스트 띄워서 적용하기」).
// 목록에 없는 호기는 표시만 · 적용하면 표 순서를 목록 순서대로 · 붙여넣기와 사진 둘 다 (대표님 답).
// 예전 「사진 가져오기」(사진을 읽어 새 호기로만 추가)를 이 창이 대신한다 — 새 호기 추가도 여기서 된다.
// 넣는 순서 — 설비호기 · 자재(타입) · 판넬납기 · 턴온. 자재·턴온은 없어도 된다
// (2026-09-28 대표님 「호기 자재 판넬납기 턴온 순서로 자재타입 인식 추가해줘」)
const EXAMPLE = [
  ['YS-TEPS0926273', 'MT8311', '2026-07-27', '2026-08-27'],
  ['YS-TEPS0926467', 'M7HSV', '2026-09-30', ''],
];
// 비교 표의 거르기 칩 · 할 일 배지 이름
const SS_FILTERS = [
  ['all', '전체'],
  ['add', '새로 추가'],
  ['change', '바뀜'],
  ['move', '순서 바뀜'],
  ['missing', '목록에 없음'],
  ['same', '그대로'],
];
const KIND_TEXT = {
  add: '새로 추가',
  change: '날짜 바뀜',
  missing: '목록에 없음 · 건드리지 않음',
  same: '그대로',
  move: '순서만 바뀜',
};
// 무엇이 바뀌었나 — 「타입·날짜 바뀜」
const changeText = (diff) => {
  const k = Object.keys(diff || {});
  const t = [k.includes('자재') && '타입', (k.includes('납기') || k.includes('턴온')) && '날짜'].filter(Boolean);
  return `${t.join('·')} 바뀜`;
};
const md = (d) => (d ? String(d).slice(5).replace('-', '.') : '없음');

export default function ScheduleSyncModal({ company, panels, bomProjects = [], onClose }) {
  // 새 호기·BOM 연결이 없는 호기가 쓸 기본 BOM — 생산표 「자재」 칸과 같은 규칙
  const defaultProjectId = useMemo(
    () => defaultBomProjectId(panels, bomProjects, company),
    [panels, bomProjects, company],
  );
  // 타입을 바꾸면 빠지는 «체크된 줄» 수 — 비교할 때 미리 센다 { panelId: { leaving, variant } }
  const [typeImpact, setTypeImpact] = useState({});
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
      setText(
        got.map((r) => [r.프로젝트, r.자재, r.납기, r.턴온].filter((x, i) => i === 0 || x).join('\t')).join('\n'),
      );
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
    // 타입이 바뀌는 호기 — 새 타입이 BOM 에 있나, 바꾸면 자재 체크된 줄이 몇 개 빠지나(생산표와 같은 셈)
    setTypeImpact({});
    const typed = d.changes.filter((c) => c.diff.자재);
    if (typed.length === 0) return;
    (async () => {
      const bomOf = new Map();
      const out = {};
      for (const c of typed) {
        const { project, options } = variantOptionsFor(c.panel, bomProjects, defaultProjectId);
        const v = variantForType(c.diff.자재.to, options);
        out[c.panel.id] = { variant: v, project, leaving: 0 };
        if (!project || !v) continue;
        try {
          if (!bomOf.has(project.id)) bomOf.set(project.id, await getBomBySite(project.id));
          const mats = await getPanelMaterials(c.panel.id);
          const plan = variantChangePlan(
            bomOf.get(project.id),
            c.panel.bomLink?.variantKey || '',
            v.key,
            (r) => mats?.[r.box]?.[r.id]?.qty || 0,
          );
          out[c.panel.id].leaving = plan.leaving.length;
        } catch (err) {
          console.error('[일정 가져오기] 타입 영향 계산 실패', err);
        }
      }
      setTypeImpact(out);
    })();
  }

  const addN = diff ? diff.adds.filter((r) => pickAdd[r.프로젝트]).length : 0;
  const changeN = diff ? diff.changes.filter((c) => pickChange[c.panel.id]).length : 0;
  const orderOn = !!diff && applyOrder && (diff.moves.length > 0 || addN > 0);
  const total = addN + changeN + (orderOn ? 1 : 0);

  // 비교 표 한 벌 — 목록 순서대로 목록의 호기, 그 뒤에 생산현황에만 있는 호기
  const [ssFilter, setSsFilter] = useState('all');
  const tableRows = useMemo(() => {
    if (!diff) return [];
    const byName = new Map(panels.map((p) => [keyOfName(p.프로젝트), p]));
    const changeOf = new Map(diff.changes.map((c) => [c.panel.id, c.diff]));
    const moveOf = new Map(diff.moves.map((m) => [m.panel.id, m]));
    const closedIds = new Set(diff.closed.map((c) => c.panel.id));
    const out = diff.listed.map((row, i) => {
      const panel = byName.get(row.프로젝트) || null;
      const d = panel ? changeOf.get(panel.id) : null;
      const move = panel ? moveOf.get(panel.id) : null;
      const kind = !panel ? 'add' : d ? 'change' : move ? 'move' : 'same';
      return {
        key: `l|${row.프로젝트}`,
        pos: i + 1,
        name: row.프로젝트,
        row,
        panel,
        inList: true,
        inApp: !!panel,
        diff: d,
        move: move || null,
        closed: panel ? closedIds.has(panel.id) : false,
        kind,
      };
    });
    for (const p of diff.missing)
      out.push({ key: `m|${p.id}`, pos: 0, name: p.프로젝트, panel: p, inList: false, inApp: true, kind: 'missing' });
    return out;
  }, [diff, panels]);
  const tableCounts = useMemo(() => {
    const c = { all: tableRows.length, add: 0, change: 0, move: 0, missing: 0, same: 0 };
    for (const r of tableRows) {
      c[r.kind] += 1;
      if (r.kind !== 'move' && r.move) c.move += 1;
    }
    return c;
  }, [tableRows]);
  const shownRows = useMemo(
    () =>
      ssFilter === 'all'
        ? tableRows
        : ssFilter === 'move'
          ? tableRows.filter((r) => r.move)
          : tableRows.filter((r) => r.kind === ssFilter),
    [tableRows, ssFilter],
  );

  // 저장은 창을 닫고 뒤에서 — 끝나면 결과만 알린다(닫기 전까지 남는 알림)
  // 타입 바꾸기 — 생산표 「자재」 칸과 같다: BOM 타입이 있으면 BOM 연결까지, 없으면 자재 글자만
  function typePatch(panel, type) {
    if (!type) return {};
    const { project, options } = variantOptionsFor(panel || {}, bomProjects, defaultProjectId);
    const v = variantForType(type, options);
    if (!project || !v) return { 자재: type };
    return {
      자재: v.label,
      bomLink: makeBomLink({
        projectId: project.id,
        projectName: project.name,
        variantKey: v.key,
        variantLabel: v.label,
      }),
    };
  }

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
                ...typePatch(null, r.자재),
              }),
            ),
          ),
          updates: changes.map((c) => ({
            id: c.panel.id,
            patch: Object.fromEntries(
              Object.entries(c.diff).flatMap(([k, v]) =>
                k === '자재' ? Object.entries(typePatch(c.panel, v.to)) : [[k, v.to]],
              ),
            ),
          })),
        });
        if (doOrder) {
          const newId = new Map(made.map((p) => [p.프로젝트, p.id]));
          const ids = orderIds.map((id) => (id.startsWith('new:') ? newId.get(id.slice(4)) : id)).filter(Boolean);
          await savePanelOrder(ids);
        }
        const parts = [
          adds.length && `새 호기 ${adds.length}대`,
          changes.length && `바뀐 호기 ${changes.length}대`,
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
            <b>이 순서로 넣어 주세요 — 설비호기 · 자재 · 판넬납기 · 턴온</b>
            <div className="ss-example" role="table" aria-label="넣는 순서 예시">
              <div className="ss-ex-row is-head" role="row">
                <span role="columnheader">설비호기</span>
                <span role="columnheader">자재</span>
                <span role="columnheader">판넬납기</span>
                <span role="columnheader">턴온</span>
              </div>
              {EXAMPLE.map((r) => (
                <div className="ss-ex-row" role="row" key={r[0]}>
                  {r.map((c, i) => (
                    // 턴온이 없는 예시 줄은 「없음」을 흐리게 — 없어도 된다는 걸 보여 준다
                    <span role="cell" key={i} className={c ? '' : 'is-empty'}>
                      {c || '없음'}
                    </span>
                  ))}
                </div>
              ))}
            </div>
            <p>
              엑셀에서 그대로 긁어 붙여넣으세요 — 자재·턴온 칸은 없어도 됩니다(위에서 아래 순서가 곧 생산현황 순서).
              캡처 사진도 됩니다 — 사진은 글자로 읽어 아래 칸에 펼쳐 주니, 틀린 곳을 고친 뒤 비교하세요.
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
          {/* 한 표로 — 줄마다 «목록에 있나 · 생산현황에 있나»를 ✓ / ✗ 로, 끝에 할 일 배지.
              떨어진 목록 여러 개로는 어느 호기가 어디에만 있는지 눈에 안 들어왔다
              (2026-09-28 대표님 「생산현황에만있고 추가리스트에 있고 없는 품목을 나타내는 표시가 확실하게 눈에 안들어오는데」) */}
          <div className="ss-filters" role="tablist" aria-label="보기">
            {SS_FILTERS.map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={ssFilter === v}
                className={`ss-filter is-${v}${ssFilter === v ? ' on' : ''}`}
                onClick={() => setSsFilter(v)}
              >
                {label}
                <b>{tableCounts[v]}</b>
              </button>
            ))}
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

          {(diff.moves.length > 0 || addN > 0) && (
            <label className="ss-order">
              <input type="checkbox" checked={applyOrder} onChange={(e) => setApplyOrder(e.target.checked)} />
              <b>생산현황 순서를 목록 순서대로 맞춤</b>
              <span>
                {diff.moves.length > 0
                  ? `자리가 바뀌는 호기 ${diff.moves.length}대`
                  : '새 호기가 목록 자리에 들어갑니다'}{' '}
                · 목록에 없는 호기는 뒤로
              </span>
            </label>
          )}

          <div className="ss-table-wrap">
            <table className="ss-table">
              <thead>
                <tr>
                  <th scope="col" className="c-no">
                    순서
                  </th>
                  <th scope="col">설비호기</th>
                  <th scope="col" className="c-where">
                    목록
                  </th>
                  <th scope="col" className="c-where">
                    생산현황
                  </th>
                  <th scope="col" className="c-type">
                    자재
                  </th>
                  <th scope="col" className="c-date">
                    판넬납기
                  </th>
                  <th scope="col" className="c-date">
                    턴온
                  </th>
                  <th scope="col" className="c-do">
                    할 일
                  </th>
                </tr>
              </thead>
              <tbody>
                {shownRows.map((r) => {
                  const pick =
                    r.kind === 'add'
                      ? { on: !!pickAdd[r.name], set: (v) => setPickAdd((m) => ({ ...m, [r.name]: v })) }
                      : r.kind === 'change'
                        ? {
                            on: !!pickChange[r.panel.id],
                            set: (v) => setPickChange((m) => ({ ...m, [r.panel.id]: v })),
                          }
                        : null;
                  // 날짜는 「월.일」로, 자재(타입)는 글자 그대로
                  const fmt = (k, v) => (k === '자재' ? v || '—' : md(v));
                  const dateCell = (k) => {
                    const d = r.diff?.[k];
                    if (d)
                      return (
                        <span className="ss-dchg">
                          <s>{fmt(k, d.from)}</s> → <strong>{fmt(k, d.to)}</strong>
                        </span>
                      );
                    return fmt(
                      k,
                      r.row ? r.row[k] : r.panel?.[k] || (k === '자재' ? r.panel?.bomLink?.variantLabel : ''),
                    );
                  };
                  return (
                    <tr key={r.key} className={`is-${r.kind}${pick && !pick.on ? ' is-skip' : ''}`}>
                      <td className="c-no">{r.pos || '—'}</td>
                      <td className="c-name">
                        <b>{r.name || '(이름 없음)'}</b>
                        {r.closed && <span className="ss-tag">출고·종결</span>}
                      </td>
                      <td className="c-where">
                        <span
                          className={`ss-mark ${r.inList ? 'is-yes' : 'is-no'}`}
                          aria-label={r.inList ? '있음' : '없음'}
                        >
                          {r.inList ? '✓' : '✕'}
                        </span>
                      </td>
                      <td className="c-where">
                        <span
                          className={`ss-mark ${r.inApp ? 'is-yes' : 'is-no'}`}
                          aria-label={r.inApp ? '있음' : '없음'}
                        >
                          {r.inApp ? '✓' : '✕'}
                        </span>
                      </td>
                      <td className="c-type">
                        {dateCell('자재')}
                        {r.panel && typeImpact[r.panel.id] && r.diff?.자재 && (
                          <em className={`ss-impact${typeImpact[r.panel.id].variant ? '' : ' is-warn'}`}>
                            {!typeImpact[r.panel.id].variant
                              ? 'BOM 에 없는 타입 — 글자만 바뀜'
                              : typeImpact[r.panel.id].leaving > 0
                                ? `체크된 줄 ${typeImpact[r.panel.id].leaving}개가 보라색으로 남음`
                                : ''}
                          </em>
                        )}
                      </td>
                      <td className="c-date">{dateCell('납기')}</td>
                      <td className="c-date">{dateCell('턴온')}</td>
                      <td className="c-do">
                        <span className="ss-do">
                          {pick && (
                            <input
                              type="checkbox"
                              checked={pick.on}
                              onChange={(e) => pick.set(e.target.checked)}
                              aria-label={`${r.name} 적용`}
                            />
                          )}
                          <span className={`ss-badge is-${r.kind}`}>
                            {r.kind === 'change' ? changeText(r.diff) : KIND_TEXT[r.kind]}
                          </span>
                          {r.move && (
                            <span className="ss-badge is-move">
                              {r.move.from}→{r.move.to}번째
                            </span>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {shownRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="ss-none">
                      해당하는 호기가 없습니다
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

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
