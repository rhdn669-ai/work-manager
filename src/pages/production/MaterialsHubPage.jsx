import CompanyTabs from '../../components/production/CompanyTabs';
import { getProdCompany, setProdCompany } from '../../utils/prodCompany';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Icon from '../../components/common/Icon';
import ProjectName from '../../components/common/ProjectName';
import { isFinePointer } from '../../utils/finePointer';
import ViewSwitch from '../../components/common/ViewSwitch';
import { useArrived } from '../../utils/useArrived';
import Select from '../../components/common/Select';
import { subscribePanels, updatePanel } from '../../services/productionService';
import { useDialog } from '../../components/common/useDialog';
import { subscribeAllMaterials } from '../../services/panelMaterialsService';
import { getBomBySite } from '../../services/bomService';
import { rowsForPanel } from '../../domain/panelBom';
import { panelShortageBySupply } from '../../domain/paidSets';
import { COMPANIES } from '../../domain/production';
import { hasPaidStock, usesProjectGroups } from '../../domain/projectGroup';
import ProjectStockPage from './ProjectStockPage';
import { MADE } from '../../domain/itemKind';
import PanelMaterialsPage from './PanelMaterialsPage';
import ShortagePage from './ShortagePage';
import FreeStockPage from './FreeStockPage';
import PaidStockPage from './PaidStockPage';
import MatLogPage from './MatLogPage';
import IntakeLogPage from './IntakeLogPage';
import { PARITY, PARITY_LABEL, parityOf } from '../../domain/panelParity';
import { useAuth } from '../../contexts/useAuth';
import { isDefectOnly } from '../../utils/workspace';
import { useOutShort } from '../../utils/useOutShort';
import FieldMissing from '../../components/production/FieldMissing';

// 자재 허브 — 호기 자재 체크와 갈래별 재고를 한 화면의 탭으로
// (2026-09-05 대표님 안 B 2단계 「자재 화면 3 → 1」). 옛 주소(/production/:id/materials,
// /production/shortage, /production/paid-sets)는 라우터가 여기로 넘긴다.
//   ?company=메티스&tab=check|shortage|freestock|paidstock|madestock&panel=<호기 id>
// 「도급 배정」 탭은 뺐다 — 발주서에 호기를 걸면 입고 때 자동 배정되므로 (2026-09-05 대표님)
// 「부족 집계」는 잠시 걷었다가 되살렸다 — 재고 칸에 부족분을 겹쳐 적으니 「실물이 몇 개인지」와
// 「얼마가 모자란지」가 한 칸에서 엉켰다. 재고는 배정 안 된 실물만, 부족은 이 탭에서 본다
// (2026-09-14 대표님 「부족집계를 살려서 현재 체크 진행중인 호기의 배정된 부족수량을 표시하고
// 재고에는 배정안된 실제 수량만 표시하자」)
const TABS = [
  { value: 'check', label: '호기 자재 체크' }, // 이름 (2026-10-20 대표님)
  { value: 'shortage', label: '부족 집계' },
  // 호기를 정하지 않고 들어온 사급을 모아 두는 곳 (2026-09-10 대표님 「사급 재고를 따로」)
  { value: 'freestock', label: '사급 재고' },
  // 디에이치만 — 사급을 프로젝트 단위로 받고 호기 분배는 따로 (2026-11-05 대표님)
  { value: 'projectstock', label: '프로젝트 재고' },
  // 도급도 같은 모양으로 — 들어온 것 중 아직 호기에 안 간 양 (2026-09-11 대표님)
  { value: 'paidstock', label: '도급 재고' },
  // 판금도 같은 모양으로 — BOM 판금 탭에 담은 줄만 센다 (2026-09-12 대표님 「판금 재고 탭을 따로」)
  { value: 'madestock', label: '판금 재고' },
  // 호기 줄에서 한 일(왜 없나 / 어떻게 채웠나)이 자동으로 쌓이는 이력 (2026-09-15 대표님)
  { value: 'matlog', label: '자재 이력' },
  // 사급·도급 통에 들어온 기록 (2026-10-29 대표님 「입고이력」)
  { value: 'intake', label: '입고 이력' },
];

// 공용 아이디에게 안 보이는 탭 — 호기 체크만 남긴다
// (2026-09-28 대표님 「사급,도급 재고 안보이게」 → 「부족집계 판금재고 자재이력 필요없음」)
const HIDDEN_FOR_SHARED = new Set([
  'freestock',
  'projectstock',
  'paidstock',
  'shortage',
  'madestock',
  'matlog',
  'intake',
]);

export default function MaterialsHubPage() {
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();
  // 현장 공용 아이디는 사급·도급 재고를 보지 않는다 — 탭을 숨기고, 주소로 들어와도 호기 체크로
  // (2026-09-28 대표님 「공용아이디는 사급,도급 재고 안보이게해줘」)
  const { userProfile } = useAuth();
  const panelId = sp.get('panel') || '';
  const [panels, setPanels] = useState([]);
  const { take, has } = useArrived(); // 어느 구독이 첫 값을 줬는지
  useEffect(() => subscribePanels(take('panels', setPanels)), [take]);
  // 호기 점 색 — 초록: 도급 다 들어옴 · 주황: 배정됐는데 부족 · 없음: 아직 발주에 안 걸림
  const [materials, setMaterials] = useState({});
  const [bomRowsByProject, setBomRowsByProject] = useState({});
  useEffect(() => subscribeAllMaterials(take('materials', setMaterials)), [take]);

  // 회사 — 주소에 없으면 고른 호기의 회사, 그것도 없으면 첫 회사
  const picked = panels.find((p) => p.id === panelId) || null;
  // 생산현황·불량 메뉴와 고른 회사를 함께 쓴다 (2026-10-20 생산 메뉴 분리)
  const company = sp.get('company') || picked?.회사 || getProdCompany();
  // 디에이치는 도급 줄이 없어 도급 재고 탭을 뺀다 (2026-11-05 대표님 「디에이치 자재쪽 도급재고를 없애고」)
  const tabs = (isDefectOnly(userProfile) ? TABS.filter((t) => !HIDDEN_FOR_SHARED.has(t.value)) : TABS).filter(
    (t) =>
      (t.value !== 'paidstock' || hasPaidStock(company)) && (t.value !== 'projectstock' || usesProjectGroups(company)),
  );
  const tab = tabs.some((t) => t.value === sp.get('tab')) ? sp.get('tab') : 'check';
  // 현장 미입고 — 공용 아이디가 「미입고」로 표시한 품목을 맨 위에 모아 보인다 (2026-11-13 대표님).
  // 공용 아이디 자신에겐 안 띄운다(자기 화면에서 이미 본다)
  const shared = isDefectOnly(userProfile);
  const fieldPanels = useMemo(
    () => (shared ? [] : panels.filter((p) => !p.회사 || p.회사 === company)),
    [shared, panels, company],
  );
  const field = useOutShort(fieldPanels, has('materials') ? materials : null);

  // push — 화면이 바뀌는 이동(탭)은 기록에 쌓아 뒤로가기가 바로 앞 화면으로 오게 한다
  // (2026-11-05 대표님 「뒤로가기시 바로 이전화면으로」). 호기 고르기처럼 자주 바뀌는 것은 그대로 덮어쓴다
  const patch = (next, { push = false } = {}) => {
    const q = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(next)) {
      if (v) q.set(k, v);
      else q.delete(k);
    }
    setSp(q, { replace: !push });
  };

  // 숨긴 호기 — 출고완료라고 저절로 숨기지 않고, 맨 윗줄 「이 호기 숨김」을 누른 호기만 감춘다
  // (2026-10-23 대표님 「출고완료 호기 자동숨김 말고 숨김 버튼 누른것만 숨김」 — 09-08·10-20 자동 숨김을 바꿈).
  // 목록 위 「숨긴 호기 N」 단추로 숨긴 호기까지 잠깐 볼 수 있다
  const [hideDone, setHideDone] = useState(true);
  const { toast } = useDialog();
  // 호기 체크의 「체크리스트 출력」이 들어올 자리 — 맨 윗줄 오른쪽 (2026-10-16 대표님 「출력버튼 위로 올려서 한줄 공간 확보」)
  const [printSlot, setPrintSlot] = useState(null);
  const isDone = (p) => !!p.자재숨김;
  const doneCount = useMemo(
    () => panels.filter((p) => (!p.회사 || p.회사 === company) && isDone(p)).length,
    [panels, company],
  );

  // 홀수·짝수 호기만 — 호기 번호 끝자리로 가른다 (2026-09-28 대표님 「호기체크에서 짝수,홀수 호기만
  // 표시하기 필터」). 누를 때마다 전체 → 홀수 → 짝수. 주소에 남겨 새로고침해도 그대로다.
  // 번호를 못 읽는 호기(「(이름 없음)」)는 홀·짝 어디에도 안 넣는다.
  const parity = PARITY.includes(sp.get('par')) ? sp.get('par') : '';

  // 호기 목록 — 생산현황 순서 그대로. BOM 연결 호기를 먼저 모으던 규칙은 뺐다 — 연결 안 된 호기가 아래로 빠지면
  // 남은 호기가 붙어 보여 순서가 끼어든 것처럼 보였다 (2026-11-06 대표님 「자재 목록을 생산현황과 완전히 똑같이」)
  const list = useMemo(() => {
    const ordered = panels.filter(
      (p) => (!p.회사 || p.회사 === company) && (!hideDone || !isDone(p)) && (!parity || parityOf(p) === parity),
    );
    // 숨긴 호기를 펼쳐도 맨 위에 모으지 않는다 — 생산현황 순서와 어긋났다 (2026-11-06 대표님 「아직 생산현황 순서랑
    // 자재에 있는 호기 순서 안맞음」). 예전에 모은 까닭(BOM 없는 호기 사이에 섞임)은 BOM 먼저 규칙을 빼며 없어졌다
    return ordered;
  }, [panels, company, hideDone, parity]);
  // 홀짝을 바꿨는데 보던 호기가 빠지면 새 목록의 첫 호기로 — 목록에 없는 호기를 보고 있으면 헷갈린다
  const cycleParity = () => {
    const next = PARITY[(PARITY.indexOf(parity) + 1) % PARITY.length];
    const keep = panels.find((p) => p.id === panelId);
    const stays = keep && (!next || parityOf(keep) === next);
    const first = stays
      ? null
      : panels.find(
          (p) =>
            (!p.회사 || p.회사 === company) &&
            (!hideDone || !isDone(p)) &&
            (!next || parityOf(p) === next) &&
            p.bomLink?.projectId,
        );
    patch({ par: next, ...(first ? { panel: first.id } : {}) });
  };
  // 지금 보는 호기 숨기기·풀기. 숨기면 목록의 다음 호기로 넘어간다
  const cur = panels.find((p) => p.id === panelId) || null;
  const toggleHide = () => {
    if (!cur) return;
    const hide = !cur.자재숨김;
    if (hide && hideDone) {
      const at = list.findIndex((p) => p.id === cur.id);
      const next = list[at + 1] || list[at - 1];
      if (next) patch({ panel: next.id });
    }
    updatePanel(cur.id, { 자재숨김: hide }).catch(() => toast('숨김을 저장하지 못했습니다', 'error', 0));
  };
  // 호기 탭인데 아직 안 골랐으면 BOM 연결된 첫 호기
  useEffect(() => {
    if (tab === 'check' && !panelId && list.length) patch({ panel: list[0].id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, panelId, list.length]);

  useEffect(() => {
    const ids = [...new Set(list.map((p) => p.bomLink?.projectId).filter(Boolean))].filter(
      (id) => !(id in bomRowsByProject),
    );
    if (ids.length === 0) return undefined;
    let alive = true;
    Promise.all(ids.map((id) => getBomBySite(id).then((rows) => [id, rows || []]))).then((pairs) => {
      if (alive) setBomRowsByProject((prev) => ({ ...prev, ...Object.fromEntries(pairs) }));
    });
    return () => {
      alive = false;
    };
  }, [list, bomRowsByProject]);
  // 도급·사급 상태를 따로 (2026-09-05 대표님 「사급 도급 열 만들어서 각자 상태도」)
  const stateOf = (p) => {
    if (!p.bomLink?.projectId) return null;
    // BOM 이나 입고 기록이 아직 안 왔으면 셈하지 않는다 — 「–」가 떴다가 「대기」로 바뀌던 잔상
    if (!has('materials') || !(p.bomLink.projectId in bomRowsByProject)) return 'loading';
    const rows = rowsForPanel(bomRowsByProject[p.bomLink.projectId] || [], p);
    const s = panelShortageBySupply(rows, materials[p.id] || {});
    const one = (kind, k) => {
      if (s[k].total === 0) return { cls: 'is-none', label: '–', title: `${kind} 줄 없음` };
      // 아직 아무것도 안 적었으면 「대기」 — 부족 숫자를 띄워 봤자 계획만 있는 호기다
      // (2026-09-14 대표님 「도급도 수량 하나도안넣은거 대기로」)
      if (s[k].entered === 0) return { cls: 'is-wait', label: '대기', title: `${kind} 수량을 아직 적지 않았습니다` };
      return s[k].short > 0
        ? { cls: 'is-short', label: String(s[k].short), title: `${kind} ${s[k].short}줄 부족` }
        : { cls: 'is-ok', label: '완료', title: `${kind} 자재 다 들어옴` };
    };
    const out = { paid: one('도급', 'paid'), free: one('사급', 'free') };
    if (s.made.total > 0) out.made = one(MADE, 'made');
    return out;
  };
  const nameOf = (p) => `${p.프로젝트 || ''}${p.호기 ? ` ${p.호기}` : ''}`.trim() || '(이름 없음)';

  // 터치 기기(태블릿)에서는 호기 목록을 옆이 아니라 «위쪽 칩 줄»로 — 옆 목록 232px 가 표로
  // 돌아와 열 잘림이 풀리고, 호기 바꾸는 손도 위에서 끝난다. 마우스 PC 는 정보가 더 많은
  // 옆 목록 그대로 (2026-09-18 대표님 「사이드에 있는 호기 표시를 상단으로 옮긴다면」).
  const strip = !isFinePointer();
  const stripRef = useRef(null);
  const centeredFor = useRef(''); // 마지막으로 가운데로 끌어온 호기
  useEffect(() => {
    if (!strip || !panelId) return;
    // 지금 호기가 보이게 — 44대 중 어디에 있든 가운데로 끌어온다. 단 «호기를 바꿨을 때 한 번»만.
    // 목록(list)은 누가 체크할 때마다 새로 셈해져, 다른 호기를 둘러보던 중에도 자꾸 선택한
    // 호기로 끌려 돌아왔다 (2026-10-02 대표님 「자동으로 복귀 안되게」)
    if (centeredFor.current === panelId) return;
    const el = stripRef.current?.querySelector('.pstrip-chip.on');
    if (!el) return; // 목록이 아직 안 그려졌다 — 그려지면 다시 온다
    el.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    centeredFor.current = panelId;
  }, [strip, panelId, list]);

  return (
    <div className="page mhub-page">
      <div className="page-header no-print">
        {/* [← 생산현황] 은 뺐다 — 이제 사이드바 「자재」 메뉴로 오간다 (2026-10-20).
            사이드바가 없는 현장 공용 아이디만 「내 할 일」로 돌아가는 단추를 둔다 */}
        <div className="mhub-head-left">
          {isDefectOnly(userProfile) && (
            <button type="button" className="btn btn-sm btn-outline" onClick={() => navigate('/production')}>
              <Icon name="chevronLeft" className="btn-ic" />홈
            </button>
          )}
          <h2>자재</h2>
        </div>
        <div className="page-actions">
          {tab === 'check' && <span ref={setPrintSlot} className="mhub-print-slot" />}
          {/* 탭이 하나뿐이면(공용 아이디) 줄 자체를 안 그린다 — 누를 것 없는 단추 하나는 군더더기 */}
          {tabs.length > 1 && (
            <ViewSwitch
              options={tabs}
              value={tab}
              onChange={(v) => patch({ tab: v, pg: '' }, { push: true })}
              ariaLabel="자재 보기"
            />
          )}
        </div>
      </div>

      <div className="no-print">
        <CompanyTabs
          value={company}
          onChange={(c) => {
            setProdCompany(c);
            patch({ company: c, panel: '' });
          }}
        />
        <FieldMissing
          list={field.list}
          onOpen={(p, box) => patch({ tab: 'check', panel: p.id, box, sup: '', pg: '' }, { push: true })}
        />
      </div>

      {tab === 'shortage' ? (
        <ShortagePage embedded company={company} />
      ) : tab === 'freestock' ? (
        <FreeStockPage company={company} />
      ) : tab === 'projectstock' ? (
        <ProjectStockPage company={company} />
      ) : tab === 'paidstock' ? (
        <PaidStockPage company={company} kind="paid" />
      ) : tab === 'madestock' ? (
        <PaidStockPage company={company} kind="made" />
      ) : tab === 'matlog' ? (
        <MatLogPage company={company} />
      ) : tab === 'intake' ? (
        <IntakeLogPage company={company} />
      ) : (
        <div className={`mhub-body${strip ? ' is-strip' : ''}`}>
          {/* 호기 칩 줄 — 터치 기기. 번호·호기·타입 + 도급/사급(판금) 점. 끝난 호기는 흐리게 */}
          {strip && (
            <div className="pstrip no-print">
              {/* 굴림칸을 한 겹 감싼다 — 오른쪽 «더 있다» 흐림을 굴리는 칸에 mask 로 걸면
                태블릿에서 칩이 번지는 잔상이 남는다 (2026-09-22 대표님 「잔상없이」) */}
              <div className="pstrip-fade">
                <div className="pstrip-scroll" ref={stripRef} role="tablist" aria-label="호기">
                  {list.map((p, i) => {
                    const st = stateOf(p);
                    // 도급·사급(·판금) 상태를 이름 붙은 알약으로 — 점만 있으면 어느 쪽인지 안 읽힌다
                    // (2026-09-18 대표님 「동그라미를 사급 도급 토글로 잘보이게」)
                    const states =
                      st && st !== 'loading'
                        ? [['도급', st.paid], ['사급', st.free], ...(st.made ? [[MADE, st.made]] : [])]
                        : [];
                    // 사급을 당사 통에서 댄 줄이 있는 호기는 「사급」 알약을 보라로
                    // (2026-10-08 대표님 「도급사급판금 토글도 당사껄 쓴게있으면 보라색」 — 호기 칩 쪽)
                    const ours = Object.values(materials[p.id] || {}).some((bx) =>
                      Object.values(bx || {}).some((x) => Number(x?.fromOurs) > 0),
                    );
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="tab"
                        aria-selected={p.id === panelId}
                        className={`pstrip-chip${p.id === panelId ? ' on' : ''}${isDone(p) ? ' is-done' : ''}${
                          p.bomLink?.projectId ? '' : ' no-bom'
                        }`}
                        onClick={() => patch({ panel: p.id })}
                        title={`${nameOf(p)}${p.bomLink?.projectId ? '' : ' · BOM 을 아직 연결하지 않은 호기'}`}
                      >
                        <span className="pstrip-no">{i + 1}</span>
                        <ProjectName name={nameOf(p)} className="pstrip-name" />
                        {/* 아랫줄: 타입 + 도급/사급 상태 — 타입을 옆에 두면 칩이 길어져 한 화면에 몇 개 못 본다 */}
                        <span className="pstrip-sub">
                          {/* 타입은 앞 토막만 — 「T5391 / MT8311」을 다 적으면 그 칩만 50px 더 길어진다 */}
                          {p.bomLink?.variantLabel && (
                            <span className="pstrip-tag" title={p.bomLink.variantLabel}>
                              {String(p.bomLink.variantLabel).split('/')[0].trim()}
                            </span>
                          )}
                          {states.map(([kind, d]) => (
                            <span
                              key={kind}
                              className={`pstrip-st ${d.cls}${kind === '사급' && ours ? ' is-ours' : ''}`}
                              title={kind === '사급' && ours ? `${d.title} · 당사 사용` : d.title}
                            >
                              {kind}
                              {d.cls === 'is-short' ? ` ${d.label}` : ''}
                            </span>
                          ))}
                        </span>
                      </button>
                    );
                  })}
                  {list.length === 0 && <span className="mhub-empty">호기가 없습니다</span>}
                </div>
              </div>
              <div className="pstrip-side">
                <button
                  type="button"
                  className={`filter-chip mhub-parity${parity ? ' on' : ''}`}
                  onClick={cycleParity}
                  title="누를 때마다 전체 → 홀수 → 짝수 호기"
                >
                  {PARITY_LABEL[parity]}
                </button>
                {doneCount > 0 && (
                  <button
                    type="button"
                    className={`filter-chip mhub-done-toggle${hideDone ? '' : ' on'}`}
                    aria-pressed={!hideDone}
                    onClick={() => setHideDone((v) => !v)}
                    title={hideDone ? `숨긴 호기 ${doneCount}대를 감추는 중` : '숨긴 호기까지 보이는 중'}
                  >
                    숨김 {doneCount}
                  </button>
                )}
                <span className="pstrip-count">
                  {Math.max(0, list.findIndex((p) => p.id === panelId) + 1) || '–'}
                  <em>/ {list.length}</em>
                </span>
              </div>
            </div>
          )}
          {/* 호기 목록 — 마우스 PC 는 왼쪽 세로, 모바일은 위쪽 선택 상자 */}
          {!strip && (
            <aside className="mhub-list no-print">
              <div className="mhub-list-title">
                호기
                <button
                  type="button"
                  className={`filter-chip mhub-parity${parity ? ' on' : ''}`}
                  onClick={cycleParity}
                  title="누를 때마다 전체 → 홀수 → 짝수 호기"
                >
                  {PARITY_LABEL[parity]}
                </button>
                {doneCount > 0 && (
                  <button
                    type="button"
                    className={`filter-chip mhub-done-toggle${hideDone ? '' : ' on'}`}
                    aria-pressed={!hideDone}
                    onClick={() => setHideDone((v) => !v)}
                    title={hideDone ? `숨긴 호기 ${doneCount}대를 감추는 중` : '숨긴 호기까지 보이는 중'}
                  >
                    {/* 옆 목록은 좁아 「숨긴 호기 77 표시 중」이 잘렸다 — 「숨김 77」만, 펼친 상태는 칩 색(on)으로
                        (2026-11-06 대표님 「짤리는것도 문제」) */}
                    숨김 {doneCount}
                  </button>
                )}
              </div>
              <ul>
                {list.map((p, i) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className={`mhub-item${p.id === panelId ? ' on' : ''}${p.bomLink?.projectId ? '' : ' no-bom'}${isDone(p) ? ' is-done' : ''}`}
                      onClick={() => patch({ panel: p.id })}
                      title={p.bomLink?.projectId ? '' : 'BOM 을 아직 연결하지 않은 호기'}
                    >
                      {/* 몇 번째인지 — 긴 목록에서 위치를 잡는다 (2026-09-12 대표님 「앞에 no 표시」) */}
                      <span className="mhub-item-no">{i + 1}</span>
                      <ProjectName name={nameOf(p)} className="mhub-item-name" />
                      {p.bomLink?.variantLabel && <span className="mhub-item-tag">{p.bomLink.variantLabel}</span>}
                      {(() => {
                        const st = stateOf(p);
                        if (!st) return <span className="mhub-item-state is-none">BOM 없음</span>;
                        if (st === 'loading') return <span className="mhub-item-state is-none">…</span>;
                        return (
                          <span className="mhub-item-states">
                            <span className={`mhub-item-state ${st.paid.cls}`} title={st.paid.title}>
                              <b>도급</b>
                              {st.paid.label}
                            </span>
                            <span className={`mhub-item-state ${st.free.cls}`} title={st.free.title}>
                              <b>사급</b>
                              {st.free.label}
                            </span>
                            {st.made && (
                              <span className={`mhub-item-state ${st.made.cls}`} title={st.made.title}>
                                <b>{MADE}</b>
                                {st.made.label}
                              </span>
                            )}
                          </span>
                        );
                      })()}
                    </button>
                  </li>
                ))}
                {list.length === 0 && <li className="mhub-empty">호기가 없습니다</li>}
              </ul>
            </aside>
          )}
          {!strip && (
            <div className="mhub-pick no-print">
              <Select
                value={panelId}
                onChange={(v) => patch({ panel: v })}
                options={list.map((p) => ({ value: p.id, label: nameOf(p) }))}
                placeholder="호기 선택"
                ariaLabel="호기 선택"
                native
              />
            </div>
          )}
          <div className="mhub-main">
            {panelId ? (
              <PanelMaterialsPage
                embedded
                panelId={panelId}
                printSlot={printSlot}
                // 「이 호기 숨김」은 맨 윗줄에서 전체·부족·완료 옆으로 (2026-11-06 대표님)
                hideBtn={
                  cur && (
                    <button type="button" className="btn btn-sm btn-outline" onClick={toggleHide}>
                      {cur.자재숨김 ? '숨김 풀기' : '이 호기 숨김'}
                    </button>
                  )
                }
              />
            ) : (
              <div className="card sht-empty">
                <strong>호기를 고르세요</strong>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
