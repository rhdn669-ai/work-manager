import { Fragment, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Icon from '../../components/common/Icon';
import Modal from '../../components/common/Modal';
import Select from '../../components/common/Select';
import GroupImportModal from './GroupImportModal';
import { useAuth } from '../../contexts/useAuth';
import { useDialog } from '../../components/common/useDialog';
import { subscribePanels, bulkWritePanels } from '../../services/productionService';
import { subscribeAllMaterials } from '../../services/panelMaterialsService';
import { subscribeFreeStock } from '../../services/freeStockService';
import { getBomBySite, getBomProjectById } from '../../services/bomService';
import { receiveProjectStock, runDistribution, undoDistribution } from '../../services/projectStockService';
import { rowsForPanel, defaultBomProjectId } from '../../domain/panelBom';
import { variantForType } from '../../domain/scheduleSync';
import { projectGroupsOf } from '../../domain/projectGroup';
import {
  groupItems,
  groupTally,
  groupAvail,
  distributePlan,
  distributionsOf,
  boxShortOf,
} from '../../domain/projectStock';
import { MATRIX_BOXES } from '../../domain/production';
import { useArrived } from '../../utils/useArrived';
import { useFillHeight } from '../../utils/useFillHeight';

// 프로젝트 재고 — 디에이치 사급을 프로젝트(묶음) 단위로 받고, 호기 분배는 따로 누른다
// (2026-11-05 대표님 「프로젝트단위로 입고된 수량 입력하면 분배되는 방식, 수량은 디에이치 사급재고통으로」).
// 받은 수량은 디에이치 사급 통 하나에 들어가고, 기록에 프로젝트 꼬리표가 붙는다(domain/projectStock.js).
const won = (n) => Number(n || 0).toLocaleString('ko-KR');
const when = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export default function ProjectStockPage({ company }) {
  const { userProfile } = useAuth();
  const me = userProfile?.name || '';
  const { toast, confirm } = useDialog();
  const [panels, setPanels] = useState([]);
  const [materials, setMaterials] = useState({});
  const [stock, setStock] = useState({});
  const [bomRows, setBomRows] = useState({}); // { projectId: rows }
  const { take, has } = useArrived();
  useEffect(() => subscribePanels(take('panels', setPanels)), [take]);
  useEffect(() => subscribeAllMaterials(take('materials', setMaterials)), [take]);
  useEffect(() => subscribeFreeStock(company, take('stock', setStock)), [company, take]);

  const companyPanels = useMemo(() => panels.filter((p) => p.회사 === company), [panels, company]);
  // 숨긴 호기 — 호기 체크의 「이 호기 숨김」과 같은 값(자재숨김)을 쓴다. 프로젝트 줄의 「숨김」은 그 프로젝트
  // 호기를 한꺼번에 숨긴다. 위 「숨긴 호기 N」을 누르면 잠깐 같이 본다 (2026-11-06 대표님 「여기도 숨김 처리 기능 삽입」)
  const [showHidden, setShowHidden] = useState(false);
  const hiddenCount = useMemo(() => companyPanels.filter((p) => p.자재숨김).length, [companyPanels]);
  const anyGroup = useMemo(() => projectGroupsOf(companyPanels).length > 0, [companyPanels]);
  const groups = useMemo(
    () => projectGroupsOf(showHidden ? companyPanels : companyPanels.filter((p) => !p.자재숨김)),
    [companyPanels, showHidden],
  );
  const toggleGroupHide = (g) => {
    const hide = !g.panels.every((x) => x.panel.자재숨김);
    bulkWritePanels({ updates: g.panels.map((x) => ({ id: x.panel.id, patch: { 자재숨김: hide } })) })
      .then(() =>
        toast(
          hide ? `${g.group} 호기 ${g.panels.length}대를 숨겼습니다` : `${g.group} 숨김을 풀었습니다`,
          'success',
          0,
        ),
      )
      .catch(() => toast('숨김을 저장하지 못했습니다', 'error', 0));
  };
  // 프로젝트 묶음 붙여넣기 — 이 탭 안에서 (2026-11-05 대표님 「프로젝트 묶음은 자재 프로젝트 재고 안에서 작동하는 기능」)
  const [showGroups, setShowGroups] = useState(false);
  const groupModal = showGroups && <GroupImportModal panels={companyPanels} onClose={() => setShowGroups(false)} />;
  // 첫 화면은 «전체» — 프로젝트별 호기 줄 × BOX 칸 미입고 (2026-11-05 대표님 「첫화면은 각 박스별 미입고 수량이
  // 보이고 전체 호기가 보여야함」). 프로젝트를 고르면 품목표·입고·분배
  // 고른 프로젝트는 주소(?pg=)에 «쌓아» 둔다 — 뒤로가기가 사이드바 탭이 아니라 바로 앞 화면(전체 표)으로
  // 돌아오게 (2026-11-05 대표님 「개별 자재 이동 후 뒤로가기시에 … 바로 이전화면으로」)
  const [sp, setSp] = useSearchParams();
  // 표 상자를 화면 아래까지 늘려 그 안에서 스크롤 — 머리줄·앞 칸이 붙어 있게 (2026-11-06 대표님 「셀 고정 해줘야함」).
  // 첫 화면 표와 품목 표는 한 번에 하나만 그려지므로 하나를 같이 쓴다
  const fillRef = useFillHeight();
  const pick = sp.get('pg') || '';
  const setPick = (v) => {
    const q = new URLSearchParams(sp);
    if (v) q.set('pg', v);
    else q.delete('pg');
    setSp(q); // replace 아님 — 기록에 쌓는다
  };
  const overview = !groups.some((g) => g.group === pick);
  const group = overview ? '' : pick;
  const cur = groups.find((g) => g.group === group) || null;

  // BOM 을 연결 안 한 호기는 회사 기본 BOM 에서 호기 「자재」 타입과 같은 타입으로 센다 — 호기 데이터는 안 바꾸고
  // 이 화면 셈에만 (2026-11-05 대표님 「왜안뜨지」 → A안: 묶음 118대가 전부 BOM 미연결이었다)
  const defaultPid = useMemo(() => defaultBomProjectId(companyPanels, [], company), [companyPanels, company]);
  const [defaultProj, setDefaultProj] = useState(null);
  useEffect(() => {
    if (!defaultPid) return undefined;
    let alive = true;
    getBomProjectById(defaultPid).then((proj) => alive && setDefaultProj(proj));
    return () => {
      alive = false;
    };
  }, [defaultPid]);
  const linkOf = (p) => {
    if (p.bomLink?.projectId) return p.bomLink;
    const v = defaultProj && variantForType(p.자재, defaultProj.variants || []);
    return v ? { projectId: defaultPid, variantKey: v.key, variantLabel: v.label, auto: true } : null;
  };

  // 이 묶음 호기들이 쓰는 BOM 을 읽어 둔다
  useEffect(() => {
    const shown = overview ? groups.flatMap((g) => g.panels) : cur?.panels || [];
    const ids = [...new Set(shown.map((p) => linkOf(p)?.projectId).filter(Boolean))].filter((id) => !(id in bomRows));
    if (ids.length === 0) return undefined;
    let alive = true;
    Promise.all(ids.map((id) => getBomBySite(id).then((rows) => [id, rows || []]))).then((pairs) => {
      if (alive) setBomRows((prev) => ({ ...prev, ...Object.fromEntries(pairs) }));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur, bomRows, defaultProj, overview, groups]);

  const entryOf = (p) => {
    const link = linkOf(p);
    const pid = link?.projectId;
    return {
      panel: p,
      link,
      rows: pid && bomRows[pid] ? rowsForPanel(bomRows[pid], { ...p, bomLink: link }) : null,
      mats: materials[p.id] || {},
    };
  };
  // 첫 화면 — 프로젝트마다 호기 줄 · BOX 별 미입고
  const sheet = useMemo(() => {
    if (!overview) return null;
    const used = new Set();
    const projs = groups.map((g) => {
      const panelsOf = g.panels.map((p) => {
        const e = entryOf(p);
        const short = boxShortOf(e.rows, e.mats);
        Object.keys(short || {}).forEach((b) => used.add(b));
        return { ...e, short };
      });
      const sum = {};
      for (const x of panelsOf) for (const [b, n] of Object.entries(x.short || {})) sum[b] = (sum[b] || 0) + n;
      return { group: g.group, panels: panelsOf, sum };
    });
    const boxes = [...MATRIX_BOXES.filter((b) => used.has(b)), ...[...used].filter((b) => !MATRIX_BOXES.includes(b))];
    return { projs, boxes };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview, groups, bomRows, materials, defaultProj]);

  // 호기마다 { panel, rows(BOM 없으면 null), mats } — 차례는 JET → 순번
  const list = useMemo(
    () => (cur?.panels || []).map(entryOf),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cur, bomRows, materials, defaultProj],
  );
  const loading =
    !has('materials') ||
    !has('stock') ||
    (!!defaultPid && !defaultProj) ||
    list.some((x) => x.link && !x.rows) ||
    (!!sheet && sheet.projs.some((g) => g.panels.some((x) => x.link && !x.rows)));
  const noBom = list.filter((x) => !x.link).length;

  const items = useMemo(
    () =>
      groupItems(list).map((it) => {
        const t = groupTally(stock[it.itemId]?.log, group);
        return { ...it, pin: t.in, pout: t.out, left: Math.max(0, t.in - t.out) };
      }),
    [list, stock, group],
  );
  const sums = useMemo(
    () => ({
      need: items.reduce((a, r) => a + r.need, 0),
      got: items.reduce((a, r) => a + r.got, 0),
      left: items.reduce((a, r) => a + r.left, 0),
    }),
    [items],
  );

  // ── 입고 — 표에서 바로 적는다 (사급 재고 화면과 같은 손) ──
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState('');
  const commit = async (r) => {
    const n = Math.max(0, Math.floor(Number(draft[r.itemId]) || 0));
    setDraft((d) => {
      const nd = { ...d };
      delete nd[r.itemId];
      return nd;
    });
    if (!n) return;
    setSaving(r.itemId);
    try {
      const s = stock[r.itemId] || {};
      await receiveProjectStock(
        company,
        group,
        {
          itemId: r.itemId,
          code: s.code || r.code,
          name: s.name || r.name,
          spec: s.spec || r.spec,
          unit: s.unit || r.unit,
          drawingNo: s.drawingNo || r.drawingNo,
        },
        n,
        me,
      );
      toast(`${r.name} ${n}개를 ${group} 로 받았습니다`, 'success');
    } catch {
      toast('입고 저장에 실패했습니다', 'error', 0);
    } finally {
      setSaving('');
    }
  };

  // ── 분배 — 미리보기 → 확인 ──
  const [preview, setPreview] = useState(null);
  const openPreview = () => {
    const avail = {};
    for (const it of items) avail[it.itemId] = groupAvail(stock[it.itemId], group);
    setPreview(distributePlan(list, avail));
  };
  const ctx = () => ({
    panels: Object.fromEntries(list.map((x) => [x.panel.id, x.panel])),
    rows: Object.fromEntries(list.filter((x) => x.rows).map((x) => [x.panel.id, x.rows])),
  });
  const runIt = () => {
    const moves = preview?.moves || [];
    setPreview(null); // 창은 바로 닫고 뒤에서 — 끝나면 결과만 알린다
    runDistribution(company, group, moves, me, ctx())
      .then(({ total }) => toast(`${group} — 호기에 ${won(total)}개를 나눴습니다`, 'success', 0))
      .catch(() => toast('분배 중 오류가 났습니다 — 아래 분배 기록을 확인해 주세요', 'error', 0));
  };

  const dists = useMemo(() => distributionsOf(stock, group), [stock, group]);
  const undo = async (d) => {
    if (!(await confirm(`${when(d.at)} 분배(${won(d.n)}개)를 되돌릴까요? 호기에서 빼고 재고로 돌려놓습니다.`))) return;
    undoDistribution(company, group, d, me, ctx())
      .then((n) => toast(`${won(n)}개를 재고로 되돌렸습니다`, 'success', 0))
      .catch(() => toast('되돌리기에 실패했습니다', 'error', 0));
  };

  if (!anyGroup)
    return (
      <div className="empty-state">
        <Icon name="list" />
        <p>프로젝트 묶음이 없습니다</p>
        <span>설비호기 · 사양 · 자재 입고예정 · 프로젝트 목록을 붙여 넣으면 여기에 나옵니다.</span>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowGroups(true)}>
          프로젝트 묶음 넣기
        </button>
        {groupModal}
      </div>
    );

  const picker = (
    <Select
      value={group}
      onChange={setPick}
      ariaLabel="프로젝트"
      className="pstock-pick"
      options={[
        { value: '', label: `전체 · ${groups.reduce((a, g) => a + g.panels.length, 0)}대` },
        ...groups.map((g) => ({ value: g.group, label: `${g.group} · ${g.panels.length}대` })),
      ]}
    />
  );

  if (overview)
    return (
      <div className="pstock">
        <div className="pstock-head no-print">
          {picker}
          <span className="field-hint">BOX 별 사급 미입고 수 — 프로젝트 줄을 누르면 품목·입고·분배</span>
          {hiddenCount > 0 && (
            <button
              type="button"
              className={`filter-chip${showHidden ? ' on' : ''}`}
              aria-pressed={showHidden}
              onClick={() => setShowHidden((v) => !v)}
              title={showHidden ? '숨긴 호기까지 보이는 중' : `숨긴 호기 ${hiddenCount}대를 감추는 중`}
            >
              {showHidden ? `숨긴 호기 ${hiddenCount} 표시 중` : `숨긴 호기 ${hiddenCount}`}
            </button>
          )}
          <button type="button" className="btn btn-outline btn-sm pstock-dist" onClick={() => setShowGroups(true)}>
            프로젝트 묶음
          </button>
        </div>
        {groupModal}
        {loading ? (
          <div className="empty-state">
            <p>불러오는 중…</p>
          </div>
        ) : (
          <div className="table-scroll-x pmat-scroll" ref={fillRef}>
            <table className="table pmat-table pstock-sheet">
              {/* 이름 · 날짜만 폭을 정하고 BOX · 합계는 남은 폭을 고르게 — 화면을 꽉 채운다 */}
              <colgroup>
                <col style={{ width: 200 }} />
                <col style={{ width: 116 }} />
                {sheet.boxes.map((b) => (
                  <col key={b} />
                ))}
                <col />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">프로젝트 · 호기</th>
                  <th scope="col" className="col-center">
                    자재 입고예정
                  </th>
                  {sheet.boxes.map((b) => (
                    <th scope="col" key={b} className="col-num">
                      {b}
                    </th>
                  ))}
                  <th scope="col" className="col-num">
                    합계
                  </th>
                </tr>
              </thead>
              <tbody>
                {sheet.projs.map((g) => {
                  const total = Object.values(g.sum).reduce((a, n) => a + n, 0);
                  const allHidden = g.panels.every((x) => x.panel.자재숨김);
                  return (
                    <Fragment key={g.group}>
                      <tr
                        className="pstock-grow"
                        onClick={() => setPick(g.group)}
                        title={`${g.group} 품목·입고·분배 보기`}
                      >
                        <td className="pstock-gname">
                          <span className="pstock-gname-in">
                            {g.group}
                            <em>{g.panels.length}대</em>
                            <button
                              type="button"
                              className="btn btn-outline btn-sm pstock-hide"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleGroupHide(g);
                              }}
                              title={allHidden ? '이 프로젝트 호기를 다시 보이게' : '이 프로젝트 호기를 모두 숨김'}
                            >
                              {allHidden ? '숨김 풀기' : '숨김'}
                            </button>
                          </span>
                        </td>
                        <td />
                        {sheet.boxes.map((b) => (
                          <td key={b} className={`col-num${g.sum[b] ? ' pstock-bad' : ''}`}>
                            {g.sum[b] ? won(g.sum[b]) : ''}
                          </td>
                        ))}
                        <td className={`col-num${total ? ' pstock-bad' : ''}`}>{total ? won(total) : ''}</td>
                      </tr>
                      {g.panels.map(({ panel: p, link, short }) => {
                        const t = Object.values(short || {}).reduce((a, n) => a + n, 0);
                        return (
                          <tr key={p.id} className={`${link ? '' : 'is-nobom'}${p.자재숨김 ? ' is-hid' : ''}`}>
                            <td className="pstock-pname">{p.프로젝트}</td>
                            <td className="col-center">{p.JET ? p.JET.slice(2).replace(/-/g, '.') : ''}</td>
                            {short ? (
                              sheet.boxes.map((b) => (
                                <td key={b} className={`col-num${short[b] ? ' pstock-bad' : ''}`}>
                                  {b in short ? short[b] ? won(short[b]) : <span className="pstock-zero">0</span> : ''}
                                </td>
                              ))
                            ) : (
                              <td colSpan={sheet.boxes.length} className="pstock-nobom-cell">
                                BOM 없음 · 자재 타입 「{p.자재 || '없음'}」
                              </td>
                            )}
                            <td className={`col-num${t ? ' pstock-bad' : ''}`}>{short ? (t ? won(t) : '완료') : ''}</td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );

  return (
    <div className="pstock">
      <div className="pstock-head no-print">
        {picker}
        <div className="fstock-sums">
          <span className="fstock-sum">
            품목 <b>{items.length}종</b>
          </span>
          <span className="fstock-sum" title="BOM 연결된 호기들의 사급 필요 합계">
            필요 <b>{won(sums.need)}</b>
          </span>
          <span className="fstock-sum" title="호기에 들어간 수">
            호기에 들어감 <b>{won(sums.got)}</b>
          </span>
          <span className="fstock-sum" title="이 프로젝트로 받았는데 아직 호기에 안 나눈 수">
            남음 <b>{won(sums.left)}</b>
          </span>
          {noBom > 0 && (
            <span
              className="fstock-sum pstock-warn"
              title="BOM 연결도 없고 자재 타입도 BOM 에 없어 필요 수량을 모르는 호기 — 분배에서 빠집니다"
            >
              BOM 미연결 <b>{noBom}대</b>
            </span>
          )}
        </div>
        <button type="button" className="btn btn-outline btn-sm pstock-dist" onClick={() => setShowGroups(true)}>
          프로젝트 묶음
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={loading || sums.left === 0}
          onClick={openPreview}
          title={sums.left === 0 ? '나눌 수량이 없습니다 — 먼저 입고를 적어 주세요' : ''}
        >
          호기 분배
        </button>
      </div>

      {groupModal}
      <p className="pstock-panels no-print">
        {list.map(({ panel: p, link }, i) => (
          <span
            key={p.id}
            className={link ? '' : 'is-nobom'}
            title={
              link
                ? link.auto
                  ? `BOM 미연결 — 자재 타입 ${p.자재}로 「${link.variantLabel}」 기준 셈`
                  : ''
                : `BOM 미연결 · 자재 타입 「${p.자재 || '없음'}」이 BOM 에 없음`
            }
          >
            {i > 0 && ' · '}
            {p.프로젝트}
          </span>
        ))}
      </p>

      {loading ? (
        <div className="empty-state">
          <p>불러오는 중…</p>
        </div>
      ) : items.length === 0 ? (
        <div className="empty-state">
          <p>이 프로젝트 호기들의 필요 수량을 셀 BOM 이 없습니다</p>
          <span>
            자재 타입 「{[...new Set(list.map((x) => x.panel.자재 || '없음'))].join(', ')}」이 디에이치 BOM 타입에
            없습니다 — BOM 에 그 타입을 추가하거나 호기 자재 체크에서 BOM 을 연결해 주세요.
          </span>
        </div>
      ) : (
        <div className="table-scroll-x pmat-scroll" ref={fillRef}>
          <table className="table pmat-table pstock-table">
            <colgroup>
              <col style={{ width: 48 }} />
              <col style={{ width: 132 }} />
              <col />
              <col style={{ width: 180 }} />
              <col style={{ width: 72 }} />
              <col style={{ width: 80 }} />
              <col style={{ width: 72 }} />
              <col style={{ width: 72 }} />
              <col style={{ width: 72 }} />
              <col style={{ width: 132 }} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className="col-no">
                  No
                </th>
                <th scope="col">도번</th>
                <th scope="col">품명</th>
                <th scope="col">규격</th>
                <th scope="col" className="col-num" title="BOM 연결된 호기들의 합계">
                  필요
                </th>
                <th scope="col" className="col-num" title="호기 체크에 이미 들어간 수">
                  들어감
                </th>
                <th scope="col" className="col-num" title="이 프로젝트로 받은 수">
                  입고
                </th>
                <th scope="col" className="col-num" title="이 프로젝트 몫에서 호기로 나눈 수">
                  분배함
                </th>
                <th scope="col" className="col-num" title="받았는데 아직 안 나눈 수">
                  남음
                </th>
                <th
                  scope="col"
                  className="col-action"
                  title="이번에 들어온 개수 — 이 프로젝트 몫으로 사급 재고에 더해집니다"
                >
                  이번 입고
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((r, i) => {
                const short = Math.max(0, r.need - r.got - r.left);
                return (
                  <tr key={r.itemId}>
                    <td className="col-no">{i + 1}</td>
                    <td>{r.drawingNo || r.code}</td>
                    <td>{r.name}</td>
                    <td>{r.spec}</td>
                    <td className="col-num">{won(r.need)}</td>
                    <td className={`col-num${r.got >= r.need ? ' pstock-ok' : ''}`}>{won(r.got)}</td>
                    <td className="col-num">{won(r.pin)}</td>
                    <td className="col-num">{won(r.pout)}</td>
                    <td className="col-num">
                      <b>{won(r.left)}</b>
                      {short > 0 && <em className="pstock-short">모자람 {won(short)}</em>}
                    </td>
                    <td className="col-action">
                      <input
                        id={`pstock-in-${r.itemId}`}
                        className="num-input pmat-input"
                        type="number"
                        min="0"
                        inputMode="numeric"
                        placeholder="0"
                        disabled={saving === r.itemId}
                        value={draft[r.itemId] ?? ''}
                        onChange={(e) => setDraft((d) => ({ ...d, [r.itemId]: e.target.value }))}
                        onBlur={() => commit(r)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.currentTarget.blur();
                        }}
                        aria-label={`${r.name} 이번 입고 개수`}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {dists.length > 0 && (
        <section className="pstock-log">
          <h4>분배 기록</h4>
          <ul>
            {dists.map((d) => (
              <li key={d.dist}>
                <span>
                  {when(d.at)} · {d.by || '—'} · <b>{won(d.n)}개</b> · 호기{' '}
                  {new Set(d.moves.map((m) => m.panelId)).size}대
                </span>
                {d.undone ? (
                  <em>되돌림</em>
                ) : (
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => undo(d)}>
                    되돌리기
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {preview && (
        <Modal isOpen onClose={() => setPreview(null)} title={`${group} 호기 분배`} size="md">
          <p className="field-hint">JET 일정 → 순번이 빠른 호기부터 모자란 만큼 채웁니다.</p>
          <div className="table-scroll-x">
            <table className="table pstock-preview">
              <thead>
                <tr>
                  <th>호기</th>
                  <th className="num">이번에 넣음</th>
                  <th className="num">그래도 모자람</th>
                </tr>
              </thead>
              <tbody>
                {preview.panels.map((p) => (
                  <tr key={p.panelId}>
                    <td>{p.name}</td>
                    <td className="num">{won(p.n)}</td>
                    <td className={`num${p.short > 0 ? ' pstock-short-cell' : ''}`}>{won(p.short)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.noBom.length > 0 && <p className="field-hint">BOM 미연결로 건너뜀: {preview.noBom.join(', ')}</p>}
          <p className="field-hint">
            재고에 남음: {won(Object.values(preview.left).reduce((a, n) => a + Math.max(0, n), 0))}개
          </p>
          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={() => setPreview(null)}>
              취소
            </button>
            <button type="button" className="btn btn-primary" disabled={preview.moves.length === 0} onClick={runIt}>
              {won(preview.moves.reduce((a, m) => a + m.n, 0))}개 나누기
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
