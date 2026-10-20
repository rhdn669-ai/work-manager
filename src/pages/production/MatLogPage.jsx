import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtShort } from '../../utils/dateUtils';
import Icon from '../../components/common/Icon';
import Modal from '../../components/common/Modal';
import { useDialog } from '../../components/common/useDialog';
import { useAuth } from '../../contexts/useAuth';
import { useArrived } from '../../utils/useArrived';
import { useFillHeight } from '../../utils/useFillHeight';
import { subscribePanels } from '../../services/productionService';
import { subscribeAllMaterials } from '../../services/panelMaterialsService';
import { subscribePurchaseItems } from '../../services/purchaseService';
import { getBomBySite } from '../../services/bomService';
import { subscribePaidSetSettings } from '../../services/paidSetService';
import { removeMatLog, setMatLogBack, finalizeChain } from '../../services/matLogService';
import { hasBomLink, bomRowsForBox, rowsForPanel } from '../../domain/panelBom';
import { allLogs, logLabel, whyOf, whyLabel, shortPanel, canComeBack } from '../../domain/matLog';
import { buildChains, isChainLink } from '../../domain/matChain';
import { ledgerOn, stockKindOf } from '../../domain/stockLedger';

// 자재 이력 — 호기 줄에서 한 일(왜 없나 / 어떻게 채웠나)이 여기에 자동으로 쌓인다.
// 적는 곳은 호기 체크 줄이고, 이 탭은 «보는 곳»이다 (2026-09-15 대표님 「이력 확인 용으로
// 줄에서 한 내용들 자동 기록」).
//
// 2026-10-06 대표님 「자재 이력에 내용 비우고 빼기 기록만 남기고싶어」 — 「빼기」만 보인다.
// 채움·사유 기록은 호기 줄 셈(취소·사유 표시)에 쓰이므로 저장은 계속하되 여기에 안 띄운다.
//   · 불량·대여 빼기 → 「들어옴」 체크로 그 수량을 재고 통에 넣는다
//   · 꼬리물기(다른 호기로 빼기가 이어진 것) → 품목당 한 줄, 누르면 고리 창 + 「최종 입고」
const nameOf = (p) => `${p?.프로젝트 || ''}${p?.호기 ? ` ${p.호기}` : ''}`.trim() || p?.id || '';
const today = () => new Date().toISOString().slice(0, 10);
const mmdd = (d) => fmtShort(d).slice(-5); // 앱 공통 짧은 표기 10.20 — 칸이 좁아 연도는 늘 뺀다

export default function MatLogPage({ company = '' }) {
  const { toast, confirm } = useDialog();
  const { userProfile } = useAuth();
  const scrollRef = useFillHeight();
  const { take, has } = useArrived();

  const [panels, setPanels] = useState([]);
  const [materials, setMaterials] = useState({});
  const [master, setMaster] = useState([]);
  const [bomByProject, setBomByProject] = useState({});
  const [q, setQ] = useState('');
  const [settings, setSettings] = useState({});
  // 고리 창 — key 만 들고, 내용은 매번 최신 기록에서 다시 찾는다(저장 뒤 바로 반영)
  const [chainOpen, setChainOpen] = useState(null);
  const [finalForm, setFinalForm] = useState({ at: '', n: '' });
  const [busy, setBusy] = useState('');
  const busyRef = useRef(false);
  useEffect(() => subscribePanels(take('panels', setPanels)), [take]);
  useEffect(() => subscribePaidSetSettings(take('settings', setSettings)), [take]);
  useEffect(() => subscribeAllMaterials(take('materials', setMaterials)), [take]);
  useEffect(() => subscribePurchaseItems(take('master', setMaster)), [take]);
  const masterMap = useMemo(() => Object.fromEntries(master.map((m) => [m.id, m])), [master]);

  const mine = useMemo(() => panels.filter((p) => (!p.회사 || p.회사 === company) && hasBomLink(p)), [panels, company]);
  const panelById = useMemo(() => Object.fromEntries(mine.map((p) => [p.id, p])), [mine]);

  useEffect(() => {
    const ids = [...new Set(mine.map((p) => p.bomLink.projectId))].filter((id) => !(id in bomByProject));
    if (ids.length === 0) return undefined;
    let alive = true;
    Promise.all(ids.map((id) => getBomBySite(id).then((rows) => [id, rows || []])))
      .then((pairs) => {
        if (alive) setBomByProject((prev) => ({ ...prev, ...Object.fromEntries(pairs) }));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [mine, bomByProject]);

  const rowOf = (panel, box, rowId) => {
    const rows0 = bomByProject[panel?.bomLink?.projectId];
    if (!rows0) return null;
    return bomRowsForBox(rowsForPanel(rows0, panel), box).find((r) => r.id === rowId) || null;
  };
  const itemOf = (row) => (row?.itemId ? masterMap[row.itemId] : null);
  const itemName = (row) => itemOf(row)?.name || row?.name || row?.code || '(품목)';
  const itemDrawing = (row) => itemOf(row)?.drawingNo || row?.drawingNo || '';
  const itemSpec = (row) => itemOf(row)?.spec || row?.spec || '';

  const shortOf = (id) => shortPanel(nameOf(panelById[id]));
  const ledger = (row) => !!company && !!row?.itemId && ledgerOn(settings, company, stockKindOf(row));

  // 빼기만 — 꼬리물기 마디는 고리 한 줄로 묶는다
  const outs = useMemo(
    () => allLogs(materials).filter((x) => panelById[x.panelId] && x.log.kind === 'out'),
    [materials, panelById],
  );
  const inChain = (x) => isChainLink(x.log) && !!panelById[x.log.mate];
  const chains = useMemo(() => buildChains(outs.filter((x) => panelById[x.log.mate])), [outs, panelById]);
  const chainPath = (c) => [c.start, ...c.links.map((l) => l.lender)].map(shortOf).join(' ← ');
  const chainText = (c) =>
    `${chainPath(c)} · ${c.closed ? `종결 ${mmdd(c.final.at)}` : `끝 ${shortOf(c.end)} 입고 대기`}`;

  const list = useMemo(() => {
    const kw = q.trim().toLowerCase();
    const hit = (panelId, x, extra) => {
      if (!kw) return true;
      const row = rowOf(panelById[panelId], x.box, x.rowId);
      return [nameOf(panelById[panelId]), x.box, itemDrawing(row), itemName(row), itemSpec(row), ...extra].some((v) =>
        String(v || '')
          .toLowerCase()
          .includes(kw),
      );
    };
    const singles = outs
      .filter((x) => !inChain(x))
      .filter((x) => hit(x.panelId, x, [whyLabel('out', whyOf(x.log)), x.log.note]))
      .map((x) => ({ type: 'log', key: `${x.panelId}:${x.log.id}`, at: x.log.at, x }));
    const groups = chains
      .filter((c) => hit(c.end, c, ['꼬리물기', chainText(c), ...c.links.map((l) => l.log.note)]))
      .map((c) => ({ type: 'chain', key: c.key, at: c.links[c.links.length - 1].log.at, c }));
    return [...singles, ...groups].sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outs, chains, panelById, bomByProject, masterMap, q]);

  // 한 번에 하나만 — 빨리 두 번 누르면 통에 두 번 들어간다
  async function run(key, fn, ok) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(key);
    try {
      await fn();
      if (ok) toast(ok, 'success');
      return true;
    } catch (err) {
      console.error(err);
      toast(err?.message || '저장하지 못했습니다', 'error', 0);
      return false;
    } finally {
      busyRef.current = false;
      setBusy('');
    }
  }

  async function toggleBack(x, on) {
    const panel = panelById[x.panelId];
    const row = rowOf(panel, x.box, x.rowId);
    if (!row) return toast('BOM 줄을 찾지 못했습니다', 'error');
    if (!on && !(await confirm(`「들어옴」을 풉니다 — 재고 통에서 ${x.log.n}개를 다시 뺍니다. 계속할까요?`))) return;
    await run(
      `back:${x.log.id}`,
      () =>
        setMatLogBack(panel, x.box, row, x.log, on, {
          by: userProfile?.name || '',
          stockKind: stockKindOf(row),
          useStock: ledger(row),
        }),
      on ? `재고 통에 ${x.log.n}개 넣었습니다` : '들어옴을 풀었습니다',
    );
  }

  const openChain = (c) => {
    setFinalForm({ at: today(), n: String(c.links[c.links.length - 1].log.n || 1) });
    setChainOpen(c.key);
  };
  const chain = chainOpen ? chains.find((c) => c.key === chainOpen) || null : null;

  async function submitFinal(e) {
    e.preventDefault();
    if (!chain || chain.closed) return;
    const endPanel = panelById[chain.end];
    const row = rowOf(endPanel, chain.box, chain.rowId);
    if (!row) return toast('BOM 줄을 찾지 못했습니다', 'error');
    const n = Math.max(1, Number(finalForm.n) || 1);
    await run(
      'final',
      () =>
        finalizeChain(endPanel, chain.box, row, chain.links[chain.links.length - 1].log, {
          n,
          at: finalForm.at || today(),
          by: userProfile?.name || '',
          stockKind: stockKindOf(row),
          useStock: ledger(row),
        }),
      `${shortOf(chain.end)}호기를 채우고 꼬리물기를 끝냈습니다`,
    );
  }

  async function remove(x) {
    const panel = panelById[x.panelId];
    const row = rowOf(panel, x.box, x.rowId);
    if (
      !(await confirm(
        `${nameOf(panel)} · ${x.box} · ${itemName(row)} — 「${logLabel(x.log, (id) => nameOf(panelById[id]))}」 기록을 지웁니다.\n수량은 그대로 둡니다(지금 수량이 실물입니다). 계속할까요?`,
      ))
    )
      return;
    try {
      await removeMatLog(x.panelId, x.box, x.rowId, x.log.id, userProfile?.name || '');
      toast('기록을 지웠습니다', 'success');
    } catch (err) {
      console.error(err);
      toast('지우지 못했습니다', 'error');
    }
  }

  const ready =
    has('panels', 'materials', 'master', 'settings') && mine.every((p) => p.bomLink.projectId in bomByProject);
  if (!ready)
    return (
      <div className="fstock">
        <p className="text-muted fstock-loading">불러오는 중…</p>
      </div>
    );

  return (
    <div className="fstock">
      <div className="fstock-head no-print">
        <div className="fstock-sums">
          <span className="fstock-sum">
            기록 <b>{list.length}건</b>
          </span>
          <span className="fstock-sum fstock-sum-other">호기 체크 줄에서 「빼기」를 하면 여기에 쌓입니다</span>
        </div>
        <input
          className="fstock-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="호기·품목·사유로 찾기"
          aria-label="이력 찾기"
        />
      </div>

      {list.length === 0 ? (
        <div className="empty-state">
          <Icon name="box" />
          <p>{company} 자재 이력이 없습니다</p>
          <span>호기 체크 줄에서 「빼기」를 하면 여기에 남습니다.</span>
        </div>
      ) : (
        <div className="table-scroll-x pmat-scroll no-print" ref={scrollRef}>
          <table className="table pmat-table inc-table">
            <colgroup>
              {['44px', '88px', '11%', '7%', '10%', '14%', null, '8%', '14%', '10%', '112px', '88px'].map((w, i) => (
                <col key={i} style={w ? { width: w } : undefined} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className="col-no">
                  No
                </th>
                <th scope="col">날짜</th>
                <th scope="col">호기</th>
                <th scope="col">BOX</th>
                <th scope="col">도번</th>
                <th scope="col">품명</th>
                <th scope="col">규격</th>
                <th scope="col">구분</th>
                <th scope="col">내용</th>
                <th scope="col">비고</th>
                <th scope="col">들어옴</th>
                <th scope="col" className="col-action">
                  {' '}
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((it, i) => {
                if (it.type === 'chain') {
                  const c = it.c;
                  const panel = panelById[c.end];
                  const row = rowOf(panel, c.box, c.rowId);
                  return (
                    <tr key={it.key}>
                      <td className="col-no">{i + 1}</td>
                      <td className="pmat-meta">{it.at}</td>
                      <td className="u-wrap">{nameOf(panelById[c.start])}</td>
                      <td>{c.box}</td>
                      <td className="pmat-drawing">{itemDrawing(row)}</td>
                      <td className="u-wrap">{itemName(row)}</td>
                      <td className="pmat-spec u-wrap" title={itemSpec(row)}>
                        {itemSpec(row)}
                      </td>
                      <td>
                        <span className={`status-badge ${c.closed ? 'status-badge--done' : 'status-badge--wait'}`}>
                          꼬리물기
                        </span>
                      </td>
                      <td className="u-wrap">{chainText(c)}</td>
                      <td className="u-wrap">
                        {c.links
                          .map((l) => l.log.note)
                          .filter(Boolean)
                          .join(' · ')}
                      </td>
                      <td />
                      <td className="col-action">
                        <button type="button" className="btn btn-sm btn-outline" onClick={() => openChain(c)}>
                          열기
                        </button>
                      </td>
                    </tr>
                  );
                }
                const x = it.x;
                const panel = panelById[x.panelId];
                const row = rowOf(panel, x.box, x.rowId);
                return (
                  <tr key={it.key}>
                    <td className="col-no">{i + 1}</td>
                    <td className="pmat-meta">{x.log.at}</td>
                    <td className="u-wrap">{nameOf(panel)}</td>
                    <td>{x.box}</td>
                    <td className="pmat-drawing">{itemDrawing(row)}</td>
                    <td className="u-wrap">{itemName(row)}</td>
                    <td className="pmat-spec u-wrap" title={itemSpec(row)}>
                      {itemSpec(row)}
                    </td>
                    <td>
                      <span className="status-badge status-badge--cancel">빼기</span>
                    </td>
                    <td className="u-wrap">{logLabel(x.log, shortOf)}</td>
                    <td className="u-wrap">{x.log.note || ''}</td>
                    <td>
                      {canComeBack(x.log) && (
                        <label className="mlog-back" title="돌아온 수량을 재고 통에 넣습니다">
                          <input
                            type="checkbox"
                            checked={!!x.log.back}
                            disabled={!!busy}
                            onChange={(e) => toggleBack(x, e.target.checked)}
                            aria-label="들어옴"
                          />
                          <span>{x.log.back ? `재고통 ${mmdd(x.log.back.at)}` : '들어옴'}</span>
                        </label>
                      )}
                    </td>
                    <td className="col-action">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() => remove(x)}
                        title="기록만 지웁니다"
                      >
                        삭제
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {chain && (
        <Modal isOpen onClose={() => setChainOpen(null)} title="꼬리물기" size="md">
          {(() => {
            const row = rowOf(panelById[chain.end], chain.box, chain.rowId);
            return (
              <p className="field-hint" style={{ marginTop: 0 }}>
                <strong>{itemName(row)}</strong>
                {itemSpec(row) ? ` · ${itemSpec(row)}` : ''} · {chain.box}
              </p>
            );
          })()}
          <ol className="mlog-chain">
            {chain.links.map((l) => (
              <li key={l.log.id}>
                <span className="mlog-chain-who">
                  {shortOf(l.borrower)} ← {shortOf(l.lender)}
                </span>
                <span className="mlog-chain-meta">
                  {l.log.n}개 · {l.log.at}
                  {l.log.note ? ` · ${l.log.note}` : ''}
                </span>
              </li>
            ))}
          </ol>
          {chain.closed ? (
            <p className="field-hint">
              <strong>종결</strong> — {chain.final.at} 최종 입고 {chain.final.n}개로 {shortOf(chain.end)}호기를
              채웠습니다{chain.final.by ? ` (${chain.final.by})` : ''}.
            </p>
          ) : (
            <form onSubmit={submitFinal}>
              <p className="field-hint">
                발주 물건이 오면 <strong>맨 끝 {shortOf(chain.end)}호기</strong>를 채우고 끝냅니다. 발주서 입고로 재고
                통에 들어온 것을 꺼내 쓰므로, 통이 비어 있으면 저장되지 않습니다.
              </p>
              <div className="form-row">
                <div className="form-group">
                  <label htmlFor="mlog-final-at">입고일</label>
                  <input
                    id="mlog-final-at"
                    type="date"
                    value={finalForm.at}
                    onChange={(e) => setFinalForm((f) => ({ ...f, at: e.target.value }))}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="mlog-final-n">개수</label>
                  <input
                    id="mlog-final-n"
                    type="number"
                    min="1"
                    inputMode="numeric"
                    value={finalForm.n}
                    onChange={(e) => setFinalForm((f) => ({ ...f, n: e.target.value.replace(/[^0-9]/g, '') }))}
                  />
                </div>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn btn-outline" onClick={() => setChainOpen(null)}>
                  닫기
                </button>
                <button type="submit" className="btn btn-primary" disabled={!!busy}>
                  {busy === 'final' ? '저장 중…' : '최종 입고'}
                </button>
              </div>
            </form>
          )}
          {chain.closed && (
            <div className="modal-actions">
              <button type="button" className="btn btn-outline" onClick={() => setChainOpen(null)}>
                닫기
              </button>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
