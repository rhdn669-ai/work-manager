import DefectTypesTab from '../../components/production/DefectTypesTab';
import { useEffect, useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import Icon from '../../components/common/Icon';
import ProjectName from '../../components/common/ProjectName';
import { isFinePointer } from '../../utils/finePointer';
import ViewSwitch from '../../components/common/ViewSwitch';
import { useAuth } from '../../contexts/useAuth';
import { subscribePanels } from '../../services/productionService';
import { subscribeAllMaterials } from '../../services/panelMaterialsService';
import { subscribeWorkers } from '../../services/workerService';
import { activeWorkers, waitingChecks, defectStatsByWorker, STAGE_TEXT } from '../../domain/workers';
import {
  BUPMOK,
  subsOf,
  sectionsOf,
  subLabel,
  isLiteBox,
  boxStage,
  STAGE_TONE,
  stageLabel,
  noMatOut,
  floorChecked,
} from '../../domain/production';
import { PANEL_BOXES } from '../../domain/boxes';
import { isDefect } from '../../domain/defectRule';
import DefectBoard from '../../components/production/DefectBoard';
import WorkerRosterModal from '../../components/production/WorkerRosterModal';
import StageFlow from '../../components/production/StageFlow';
import CompanyTabs from '../../components/production/CompanyTabs';
import SummaryCard from '../../components/production/SummaryCard';
import ProductionPanelModal from './ProductionPanelModal';
import { canProduction, canEnterProduction, isDefectOnly } from '../../utils/workspace';
import { useProdCompany } from '../../utils/prodCompany';
import '../../styles/production.css';
import '../../styles/workers.css';

// 불량 — 생산현황에서 떼어 낸 품질 업무 화면 (2026-10-20 대표님 「본인 업무 별로 분리」)
//   등록       호기 → BOX 큰 단추 → 페이지 안에서 불량 등록 (BOX 잘못 고르는 실수를 막는다)
//   목록       확인 대기 · 조치 중 · 다시 조치 · 미조치 · 완료
//   현황       작업자별 · 유형별
//   작업자 명단
// 명세: docs/specs/2026-10-20-생산메뉴-분리-명세.md
const TABS = [
  { value: 'register', label: '등록' },
  { value: 'list', label: '목록' },
  { value: 'stats', label: '현황' },
  { value: 'workers', label: '작업자 명단' },
  // 대분류 › 유형 › 세부를 여기서 더하고 지운다 (2026-10-29 대표님 「불량유형 탭 하나 신설」)
  { value: 'types', label: '불량 유형' },
];

const unitNo = (p) => {
  const m = /(\d{3})\s*$/.exec(String(p?.프로젝트 || ''));
  return m ? m[1] : String(p?.프로젝트 || '');
};
// 안 끝난 불량 수 — box 를 주면 그 BOX 만, sub 를 주면 MP 의 그 항목만
function openCount(p, box = null, sub = null) {
  const insp = p?.검수 || {};
  let n = 0;
  for (const r of [1, 2]) {
    const byBox = insp[`차${r}`]?.공정비고 || {};
    for (const b of Object.keys(byBox)) {
      if (box && b !== box) continue;
      for (const it of byBox[b]?.항목 || []) {
        if (!isDefect(it) || it.완료) continue;
        if (sub && (it.하위 || (b === 'MP' ? 'MAIN' : '')) !== sub) continue; // P/W 층 미지정은 어느 층에도 안 센다
        n += 1;
      }
    }
  }
  return n;
}
// 호기 목록의 불량 알약 — 안 끝난 불량이 있으면 그 수, BOX 를 모두 확인했으면 「없음」, 아직 덜 봤으면 「대기」
// (2026-10-20 대표님 「체크 전은 대기로, 없음 말고」)
function unitDefect(p, boxes) {
  const n = openCount(p);
  if (n > 0) return { cls: 'is-short', n };
  // 생산현황 BOX 칸이 모두 「검수완료」일 때만 없음 — 두 화면이 같은 잣대로 읽힌다
  const keys = boxes.map((b) => boxStage(p, b).key);
  if (keys.every((k) => ['검수완료', '성적완료', '출고', '출하'].includes(k))) return { cls: 'is-ok', text: '없음' };
  // 몇 BOX 라도 검수에 들어갔으면 「진행중」 — 하나도 안 봤을 때만 대기 (2026-10-20 대표님 472호기)
  if (keys.some((k) => k === '검수' || k === '검수완료' || k === '성적완료')) return { cls: 'is-prog', text: '진행중' };
  return { cls: 'is-wait', text: '대기' };
}
// 등록된 불량 전체 수(끝난 것 포함)
function totalCount(p, box) {
  return [1, 2].reduce((a, r) => a + (p?.검수?.[`차${r}`]?.공정비고?.[box]?.항목 || []).filter(isDefect).length, 0);
}
const shippedOf = (p) => p.overallStatus === '출고완료' || p.overallStatus === '출고숨김';

export default function DefectsPage() {
  const { userProfile } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab = TABS.some((t) => t.value === sp.get('tab')) ? sp.get('tab') : 'register';
  const panelId = sp.get('panel') || '';
  const box = sp.get('box') || '';
  const sub = sp.get('sub') || '';
  const patch = (next) => {
    const q = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(next)) {
      if (v) q.set(k, v);
      else q.delete(k);
    }
    setSp(q, { replace: true });
  };

  const [company, setCompany] = useProdCompany();
  const [panels, setPanels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [roster, setRoster] = useState(null);
  const [q, setQ] = useState('');
  const strip = !isFinePointer(); // 터치 기기(태블릿·폰) — 호기를 위쪽 칩 줄로
  const allowed = canEnterProduction(userProfile);
  const canEdit = canProduction(userProfile);
  const checker = userProfile?.name || '';
  useEffect(() => {
    if (!allowed) return undefined;
    return subscribePanels((rows) => {
      setPanels(rows);
      setLoading(false);
    });
  }, [allowed]);
  // BOX 카드 단계 「자재중」 판단용 구성품 체크 — 생산현황과 같은 단계가 나오게 (2026-10-20)
  const [materials, setMaterials] = useState({});
  useEffect(() => (allowed ? subscribeAllMaterials(setMaterials) : undefined), [allowed]);
  useEffect(() => subscribeWorkers(setRoster), []);
  const workers = useMemo(() => activeWorkers(roster || []), [roster]);
  const rosterNames = useMemo(() => new Set(workers.map((w) => w.name)), [workers]);

  const companyPanels = useMemo(() => panels.filter((p) => !p.회사 || p.회사 === company), [panels, company]);
  const waitCount = useMemo(() => waitingChecks(companyPanels).length, [companyPanels]);
  const counts = useMemo(() => {
    const c = {};
    for (const p of panels) c[p.회사 || ''] = (c[p.회사 || ''] || 0) + 1;
    return c;
  }, [panels]);

  // 등록 탭 — 출고·종결된 호기는 평소엔 뺀다. 「끝난 호기 N」 단추로 함께 볼 수 있다 — 자재 화면 「숨김」과 같은 단추
  // (2026-11-14 대표님 「끝난 호기를 볼 수 있는 버튼 생성」). 번호로 찾는다
  const [showDone, setShowDone] = useState(false);
  const doneN = useMemo(() => companyPanels.filter(shippedOf).length, [companyPanels]);
  const units = useMemo(() => {
    const needle = q.trim();
    return companyPanels.filter(
      (p) => (showDone || !shippedOf(p)) && (!needle || String(p.프로젝트 || '').includes(needle)),
    );
  }, [companyPanels, q, showDone]);
  const doneBtn =
    doneN > 0 ? (
      <button
        type="button"
        className={`filter-chip mhub-done-toggle${showDone ? ' on' : ''}`}
        aria-pressed={showDone}
        onClick={() => setShowDone((v) => !v)}
      >
        끝난 호기 {doneN}
      </button>
    ) : null;
  const picked = panels.find((p) => p.id === panelId) || null;
  // 준비작업도 검수한다 — 맨 앞에 (2026-10-30 대표님 「준비작업도 나머지 판넬과 동일한 순서로」).
  // 메티스 짝수 호기는 준비작업이 없다 — 그 호기에서만 뺀다
  const companyBoxes = ['준비작업', ...PANEL_BOXES.filter((b) => !isLiteBox(company, b))];
  const boxesFor = (p) => companyBoxes.filter((b) => !(b === '준비작업' && noMatOut(p, b)));
  const boxes = picked ? boxesFor(picked) : companyBoxes;

  // 현황 탭
  const workerStats = useMemo(() => defectStatsByWorker(companyPanels, ['준비작업', ...BUPMOK]), [companyPanels]);
  const maxRate = Math.max(...workerStats.map((s) => s.rate || 0), 1);

  if (userProfile && !allowed) return <Navigate to="/dashboard" replace />;
  // 현장 공용 아이디는 「내 할 일」 한 화면만 쓴다
  if (isDefectOnly(userProfile)) return <Navigate to="/production" replace />;

  const pickCompany = (c) => {
    setCompany(c);
    patch({ panel: '', box: '', sub: '' });
  };

  return (
    <div className="pr-page dfx-page">
      <div className="page-header">
        <h2>품질검수</h2>
      </div>
      <CompanyTabs value={company} onChange={pickCompany} counts={counts}>
        <ViewSwitch
          className="company-tabs-right pr-views"
          options={TABS.map((t) => ({
            ...t,
            count: t.value === 'list' && waitCount > 0 ? waitCount : undefined,
          }))}
          value={tab}
          onChange={(v) => patch({ tab: v })}
          ariaLabel="불량 보기"
        />
      </CompanyTabs>

      {loading ? (
        <div className="empty">불러오는 중…</div>
      ) : tab === 'register' ? (
        // 호기 고르기는 자재 화면과 같은 부품 — PC 는 왼쪽 목록, 태블릿·폰은 위쪽 호기 칩 줄
        // (2026-10-20 대표님 「호기 표시하는 스타일도 자재쪽과 비슷하게 하고 태블릿에서는 상단으로」)
        <div className={`mhub-body dreg${strip ? ' is-strip' : ''}`}>
          {strip ? (
            <div className="pstrip">
              <div className="pstrip-fade">
                <div className="pstrip-scroll" role="tablist" aria-label="호기">
                  {units.map((p, i) => {
                    const st = unitDefect(p, boxesFor(p));
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="tab"
                        aria-selected={p.id === panelId}
                        className={`pstrip-chip${p.id === panelId ? ' on' : ''}${shippedOf(p) ? ' is-done' : ''}`}
                        onClick={() => patch({ panel: p.id, box: '', sub: '' })}
                      >
                        <span className="pstrip-no">{i + 1}</span>
                        <ProjectName name={p.프로젝트 || '(이름 없음)'} className="pstrip-name" />
                        <span className="pstrip-sub">
                          {p.bomLink?.variantLabel && (
                            <span className="pstrip-tag">{String(p.bomLink.variantLabel).split('/')[0].trim()}</span>
                          )}
                          <span className={`pstrip-st ${st.cls}`}>불량 {st.n || st.text}</span>
                        </span>
                      </button>
                    );
                  })}
                  {units.length === 0 && <span className="mhub-empty">호기 없음</span>}
                </div>
              </div>
              <div className="pstrip-side">
                {doneBtn}
                <input
                  className="dreg-search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="호기 번호"
                  aria-label="호기 찾기"
                  inputMode="numeric"
                />
              </div>
            </div>
          ) : (
            <aside className="mhub-list no-print">
              <div className="mhub-list-title">
                호기
                <input
                  className="dreg-search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="번호 (예: 471)"
                  aria-label="호기 찾기"
                  inputMode="numeric"
                />
                {doneBtn}
              </div>
              <ul>
                {units.map((p, i) => {
                  const st = unitDefect(p, boxesFor(p));
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        className={`mhub-item${p.id === panelId ? ' on' : ''}${shippedOf(p) ? ' is-done' : ''}`}
                        onClick={() => patch({ panel: p.id, box: '', sub: '' })}
                      >
                        <span className="mhub-item-no">{i + 1}</span>
                        <ProjectName name={p.프로젝트 || '(이름 없음)'} className="mhub-item-name" />
                        {p.bomLink?.variantLabel && <span className="mhub-item-tag">{p.bomLink.variantLabel}</span>}
                        <span className="mhub-item-states">
                          <span className={`mhub-item-state ${st.cls}`}>
                            <b>불량</b>
                            {st.n || st.text}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
                {units.length === 0 && <li className="mhub-empty">호기 없음</li>}
              </ul>
            </aside>
          )}
          <section className="dreg-main mhub-main">
            {!picked ? (
              <div className="empty dreg-empty">
                <Icon name="list" className="empty-ic" />
                <div>호기 선택</div>
                <div className="empty-sub">왼쪽에서 호기, BOX 순으로 선택</div>
              </div>
            ) : (
              <>
                {/* 지금 어느 호기·어느 BOX 에 올리는지 크게 — H/T 불량을 S/D 에 올리는 일이 있었다
                    (2026-10-19 470·472호기) */}
                <div className="dreg-title card">
                  <div className="dreg-title-where">
                    <span className="dreg-title-label">불량 등록</span>
                    <b className="dreg-title-unit">{unitNo(picked)}호기</b>
                    {/* BOX 를 안 골랐을 땐 호기만 — 「BOX를 고르세요」 안내는 뺐다 (2026-10-20 대표님) */}
                    {box && (
                      <>
                        <Icon name="chevronRight" className="dreg-title-sep" />
                        <b className="dreg-title-box">{`${box}${subsOf(box) && sub ? ` · ${subLabel(box, sub)}` : ''}`}</b>
                      </>
                    )}
                  </div>
                  <span className="dreg-title-proj">
                    {picked.프로젝트} · {picked.자재 || '타입 미정'}
                  </span>
                  <StageFlow company={company} />
                </div>
                {/* BOX 카드 — 한 줄에 고르게 나눠 채운다. 단계 색을 카드 바탕에 옅게 깔고, 등록·확인 건수를 함께
                    (2026-10-20 대표님 「여기 스타일도 좀 구린데」) */}
                <div className="dreg-boxes" role="tablist" aria-label="BOX" style={{ '--dreg-cols': boxes.length }}>
                  {boxes.map((b) => {
                    const n = openCount(picked, b);
                    const st = boxStage(picked, b, materials[picked.id]?.[b]);
                    const total = totalCount(picked, b);
                    const tone = STAGE_TONE[st.key];
                    return (
                      <button
                        key={b}
                        type="button"
                        role="tab"
                        aria-selected={box === b}
                        className={`dreg-box is-${tone}${box === b ? ' on' : ''}`}
                        onClick={() => patch({ box: b, sub: subsOf(b)?.[0] || '' })}
                      >
                        <span className="dreg-box-name">{b}</span>
                        <span className="dreg-box-stage">
                          <Icon name={tone === 'done' ? 'check' : tone === 'bad' ? 'alert' : 'clock'} />
                          {st.key === '불량' ? `불량 ${n}건` : stageLabel(st)}
                        </span>
                        <span className="dreg-box-meta">
                          {total > 0 ? `등록 ${total} · 확인 ${total - n}` : '등록한 불량 없음'}
                        </span>
                        {box === b && (
                          <span className="dreg-box-picked" aria-hidden="true">
                            <Icon name="check" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                {subsOf(box) && (
                  <div className="dreg-subs" role="tablist" aria-label={box === 'MP' ? 'MP 항목' : `${box} 칸`}>
                    {subsOf(box).map((k) => {
                      const n = openCount(picked, box, k);
                      // P/W 층은 끝났는지도 — 세 층이 다 끝나야 BOX 검수완료
                      const fin = !!sectionsOf(box) && n === 0 && floorChecked(picked.검수, box, k);
                      return (
                        <button
                          key={k}
                          type="button"
                          role="tab"
                          aria-selected={sub === k}
                          className={`dreg-sub${sub === k ? ' on' : ''}`}
                          onClick={() => patch({ sub: k })}
                        >
                          {fin && <Icon name="check" className="dreg-sub-ok" />}
                          {subLabel(box, k)}
                          {n > 0 && <em className="dreg-n">{n}</em>}
                        </button>
                      );
                    })}
                  </div>
                )}
                {box && (
                  <ProductionPanelModal
                    key={`${picked.id}|${box}|${sub}`}
                    inline
                    panel={picked}
                    panels={panels}
                    mode="defect"
                    part={box}
                    sub={subsOf(box) ? sub : ''}
                    canEdit={canEdit}
                    canDefect={allowed}
                    checkerName={checker}
                    workers={workers}
                    onClose={() => patch({ box: '', sub: '' })}
                  />
                )}
              </>
            )}
          </section>
        </div>
      ) : tab === 'list' ? (
        <DefectBoard
          panels={companyPanels}
          checker={checker}
          onOpen={(d) =>
            patch({
              tab: 'register',
              panel: d.panel.id,
              box: d.box,
              sub: subsOf(d.box) ? d.item.하위 || subsOf(d.box)[0] : '',
            })
          }
          emptyNote="불량 없음"
          canDelete={canEdit && allowed}
        />
      ) : tab === 'stats' ? (
        <div className="ws-view">
          <div className="summary-grid">
            <SummaryCard label="작업자" value={workerStats.length} tone="primary" />
            <SummaryCard label="총 불량" value={workerStats.reduce((a, s) => a + s.total, 0)} tone="warning" />
            <SummaryCard label="남은 조치" value={workerStats.reduce((a, s) => a + s.open, 0)} tone="danger" />
          </div>
          {workerStats.length === 0 ? (
            <div className="empty">
              <Icon name="list" className="empty-ic" />
              <div>집계할 불량 없음</div>
            </div>
          ) : (
            workerStats.map((s) => {
              const level =
                s.rate === null ? 'none' : s.rate >= 50 ? 'high' : s.rate >= 25 ? 'mid' : s.rate > 0 ? 'low' : 'zero';
              return (
                <section className="card ws-card" key={s.name}>
                  <div className="ws-head">
                    <div className="ws-title">
                      <b>{s.name}</b>
                      <span className="ws-chip">담당 BOX {s.담당}</span>
                      {s.open > 0 && <span className="ws-chip is-open">남은 조치 {s.open}</span>}
                      {roster !== null && s.open > 0 && !rosterNames.has(s.name) && (
                        <span className="ws-chip is-left">명단에 없음 · 다른 작업자로 변경 필요</span>
                      )}
                      <span className={`ws-rate is-${level}`}>
                        {s.rate === null ? '맡은 BOX 없음' : `불량률 ${s.rate}%`}
                      </span>
                    </div>
                    {s.byType.length > 0 && (
                      <div className="worker-types">
                        {s.byType.map(([t, n]) => (
                          <span key={t} className={`worker-type ${t === '유형 미지정' ? 'is-none' : ''}`}>
                            {t}
                            <b>{n}</b>
                          </span>
                        ))}
                      </div>
                    )}
                    {s.rate !== null && (
                      <div className="prog-track ws-bar">
                        <div
                          className={`ws-bar-fill is-${level}`}
                          style={{ width: `${Math.max((s.rate / maxRate) * 100, 2)}%` }}
                        />
                      </div>
                    )}
                  </div>
                  {s.items.length > 0 && (
                    <ul className="ws-items">
                      {s.items.map((d, i) => (
                        <li key={i}>
                          <span className={`defect-stage is-${d.stage}`}>{STAGE_TEXT[d.stage]}</span>
                          <span className={`worker-type sm ${d.유형 ? '' : 'is-none'}`}>{d.유형 || '유형 미지정'}</span>
                          <span className="ws-where">
                            {d.proj} · {d.box} · {d.round}차
                          </span>
                          <span className="ws-desc">{d.내용}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })
          )}
        </div>
      ) : tab === 'types' ? (
        <DefectTypesTab panels={panels} canEdit={canEdit} checkerName={checker} />
      ) : canEdit ? (
        <WorkerRosterModal
          inline
          roster={roster || []}
          panels={panels}
          company={company}
          boxes={companyBoxes}
          onClose={() => {}}
        />
      ) : (
        <div className="empty">작업자 명단은 생산·품질 권한자만 수정</div>
      )}
    </div>
  );
}
