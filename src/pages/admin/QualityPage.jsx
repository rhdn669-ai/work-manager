import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { NO_TYPE, countByType, countUnclassified } from '../../domain/defectTypes';
import { trendBuckets, inWindow, shiftAnchor, anchorBucket } from '../../domain/qualityPeriod';
import { collectPanelDefects } from '../../domain/productionQuality';
import { normalizeBoxKeys } from '../../domain/boxes';
import { subscribePanels } from '../../services/productionService';
import Icon from '../../components/common/Icon';
import { useAuth } from '../../contexts/useAuth';
import { canProduction } from '../../utils/workspace';
import { QUALITY_TABS, VERDICT } from '../../domain/qualityForms';
import { COMPANIES } from '../../domain/production';
import { defectRateTargetOf } from '../../domain/qualityGoalSeed';
import { AreaChart, Donut, Sparkline } from '../../components/quality/QualityCharts';
// 불량 유형 분포 — 등록 화면과 같은 목록을 쓴다 (유형을 더하면 차트도 함께 늘어난다)
import { useDefectTaxonomy } from '../../hooks/useDefectTypes';
import QualityAssetLedger from '../../components/quality/QualityAssetLedger';
import QualityRecordLedger from '../../components/quality/QualityRecordLedger';
import { subscribeAssets } from '../../services/qualityAssetService';
import { backfillNcrFromPanels, subscribeAllRecords } from '../../services/qualityRecordService';
import { assetStatusOf, ASSET_STATUS } from '../../domain/qualityForms';
import { FORM_FIELDS } from '../../domain/qualityFormFields';
import ViewSwitch from '../../components/common/ViewSwitch';
import { useArrived } from '../../utils/useArrived';
import '../../styles/quality.css';

// 품질보증 (MES 모드) — /quality
// 개요 대시보드는 Firestore 실데이터만 집계한다. 가상 데이터를 쓰지 않으므로
// 기록이 없으면 0 과 빈 상태를 그대로 보여준다 — 없는 실적을 지어내지 않는다.
// 설계 근거: MES-QUALITY-PLAN.md / 서식 정의: MES-QUALITY-FORM-SPEC.md

// ── 실집계 헬퍼 ─────────────────────────────────────────────────────
const VERDICT_KEYS = ['passFailResult', 'overallResult', 'finalResult', 'finalJudgement'];
// 라벨('합격') → 배지 클래스
const VERDICT_LABEL = Object.fromEntries(Object.values(VERDICT).map((v) => [v.label, v]));
const verdictOf = (r) => VERDICT_KEYS.map((k) => r[k]).find(Boolean) || '';
const dateOf = (r) => r.inspectionDate || r.occurredDate || r.applyDate || r.trainingDate || r.evalDate || '';

// 서식키 → 탭키 (oqc.shipment → oqc)
const tabOf = (formKey) => String(formKey || '').split('.')[0];

// 추이 묶음 안의 기록인가 — 실적 날짜로
const inBucket = (r, b) => {
  const d = String(dateOf(r) || '').slice(0, 10);
  return !!d && d >= b.from && d <= b.to;
};

function KpiCard({ item }) {
  return (
    <div className={`admin-stat ${item.hero ? 'q-hero' : ''}`}>
      <div className="admin-stat-label">{item.label}</div>
      <div className="admin-stat-value">
        {item.value}
        {item.unit && <span>{item.unit}</span>}
      </div>
      <div className="q-stat-foot">
        <span className={`q-delta ${item.good ? 'q-delta-good' : 'q-delta-bad'}`}>{item.delta}</span>
        <Sparkline values={item.spark} color={item.hero ? 'rgba(255,255,255,.7)' : 'var(--accent)'} />
      </div>
    </div>
  );
}

function EmptyBox({ text }) {
  return (
    <div className="q-todo">
      <Icon name="doc" style={{ width: 30, height: 30 }} />
      <p>{text}</p>
    </div>
  );
}

function Overview({ assets, records, panels, now, period: trendPeriod, anchor }) {
  const navigate = useNavigate();
  // ── 월별 불량률 추이 — 출하검사·부적합 실적의 (불량수/검사수)
  // 고른 달·주까지 최근 6개월·12주 — 맨 끝 칸이 고른 달·주
  const buckets = useMemo(() => trendBuckets(trendPeriod, anchor), [trendPeriod, anchor]);
  // 전체 · 메티스 · 디에이치 — 발주사별로 불량률이 어떻게 다른지 나눠 본다
  const [trendView, setTrendView] = useState('all');
  const rateOf = (rows) => {
    const insp = rows.reduce((a, r) => a + (Number(r.inspectedQty) || 0), 0);
    const def = rows.reduce((a, r) => a + (Number(r.defectQty) || 0), 0);
    return insp ? Math.round((def / insp) * 10000) / 100 : 0;
  };
  const trendByCompany = useMemo(() => {
    const src = records.filter((r) => tabOf(r.formKey) === 'oqc');
    const of = (filter) => buckets.map((b) => rateOf(src.filter((r) => inBucket(r, b) && filter(r))));
    return {
      all: of(() => true),
      ...Object.fromEntries(COMPANIES.map((c) => [c, of((r) => r.customerName === c)])),
    };
  }, [records, buckets]);
  const trendSeries = useMemo(() => {
    if (trendView !== 'compare')
      return [
        {
          key: trendView,
          name: trendView === 'all' ? '전체' : trendView,
          color: 'var(--accent)',
          fill: true,
          values: trendByCompany[trendView] || [],
        },
      ];
    // 비교 보기 — 전체와 각 발주사를 한 그래프에 겹쳐 본다.
    // 전체선이 있어야 "이 업체가 전사 평균보다 높은가"를 바로 읽는다. 면은 채우지 않는다.
    return [
      { key: 'all', name: '전체', color: 'var(--accent)', fill: false, values: trendByCompany.all || [] },
      ...COMPANIES.map((c, i) => ({
        key: c,
        name: c,
        color: i === 0 ? 'var(--chart-1)' : 'var(--chart-2)',
        fill: false,
        values: trendByCompany[c] || [],
      })),
    ];
  }, [trendView, trendByCompany]);
  const hasTrend = Object.values(trendByCompany).some((arr) => arr.some((v) => v > 0));
  // 목표선 — 기준정보>품질목표에 등록된 '출하검사 불량률' 목표를 쓰고, 없으면 원본 시트 값(7%)
  const target = useMemo(() => defectRateTargetOf(records), [records]);
  const seriesWithTarget = useMemo(
    () => [
      ...trendSeries,
      {
        key: 'target',
        name: `목표 ${target.value}%${target.fromGoal ? '' : ' (임시)'}`,
        color: 'var(--text-muted)',
        dashed: true,
        values: buckets.map(() => target.value),
      },
    ],
    [trendSeries, target, buckets],
  );

  // ── 불량 유형 분포
  const [sliceView, setSliceView] = useState('all');
  // 현장에서 더한 유형까지 — 새 유형이 생기면 분포 차트에 바로 조각이 생긴다 (2026-09-28)
  const { taxonomy } = useDefectTaxonomy();
  const slices = useMemo(() => {
    // 호기의 불량 항목에서 바로 센다 — 위 기간(추이와 같은 기간) 안에 등록된 것만.
    // 예전엔 부적합·출하검사 두 대장을 다 더해 두 배로 셌고(크리닝 75 → 150), 기간도 없었다 (2026-10-29)
    // 고른 달·주 한 칸만 센다 (2026-10-30 대표님 「해당하는 월,주를 보여주는게 맞는듯」)
    const win = { from: buckets[buckets.length - 1].from, to: buckets[buckets.length - 1].to };
    const defects = panels
      .filter((p) => sliceView === 'all' || p.회사 === sliceView)
      .flatMap((p) => collectPanelDefects(normalizeBoxKeys(p)))
      .filter((d) => inWindow(d.일자, win));
    const counts = countByType(defects);
    // 대분류로만 보인다 — 그 안 유형의 건수를 더한다. 색은 묶음의 첫 유형 색
    // (2026-10-30 대표님 「유형 없애고 대분류만 표시」)
    const byType = taxonomy.map((g) => ({
      label: g.label,
      group: g.id,
      color: g.types[0]?.color || 'var(--text-muted)',
      value: g.types.reduce((a, t) => a + (counts[t.key] || 0), 0),
    }));
    // 유형을 고르지 않은 불량 — 이걸 빼 두면 총 불량 수와 분포 합계가 조용히 어긋난다.
    // 몇 건이 분류가 안 됐는지 눈에 보여야 현장에서 채워 넣을 수 있다 (2026-08-22 대표님).
    const unclassified = countUnclassified(defects);
    return [...byType, { label: '유형 미지정', color: 'var(--text-muted)', value: unclassified }].filter(
      (x) => x.value > 0,
    );
  }, [panels, sliceView, taxonomy, buckets]);
  const sliceTotal = slices.reduce((a, x) => a + x.value, 0);
  // 발주사별로 유형 분포가 다른지 보려면 전환이 필요하다(추이 차트와 같은 방식)
  const hasAnySlice = useMemo(() => panels.some((p) => collectPanelDefects(normalizeBoxKeys(p)).length > 0), [panels]);

  // ── 최근 등록 (전 서식 통합, 최신 8건)
  const recent = useMemo(
    () =>
      [...records]
        .sort((a, b) => String(dateOf(b)).localeCompare(String(dateOf(a))))
        .slice(0, 8)
        .map((r) => ({
          id: r.id,
          kind: FORM_FIELDS[r.formKey]?.title || r.formKey,
          title: r.itemName || r.trainingName || r.itemTarget || r.applicantName || r.supplierName || r.recordNo,
          sub: [r.recordNo, r.inspector || r.trainer || r.evaluator, dateOf(r)].filter(Boolean).join(' · '),
          verdict: verdictOf(r),
        })),
    [records],
  );

  // ── 교정 임박·초과 자산
  const calDue = useMemo(
    () =>
      assets
        .map((a) => ({ ...a, st: assetStatusOf(a.nextDate) }))
        .filter((a) => a.st.key !== 'normal')
        .sort((a, b) => (a.st.days ?? 0) - (b.st.days ?? 0))
        .slice(0, 5),
    [assets],
  );

  // ── 미종결 부적합 — 판정이 부적합인데 종결일·처리상태가 비었거나 종결이 아닌 것
  const ncrOpen = useMemo(
    () =>
      records
        .filter((r) => verdictOf(r) === '부적합' && r.handlingStatus !== '종결' && !r.closedDate)
        .map((r) => ({
          id: r.id,
          no: r.recordNo,
          title: r.defectSymptom || r.itemName || FORM_FIELDS[r.formKey]?.title || '',
          days: dateOf(r) ? Math.max(0, Math.floor((now - new Date(dateOf(r))) / 86400000)) : null,
        }))
        .sort((a, b) => (b.days ?? 0) - (a.days ?? 0))
        .slice(0, 5),
    [records, now],
  );

  return (
    <>
      <div className="q-grid-2 q-section">
        <div className="card q-chart-card">
          <div className="q-section-head">
            <h3>{{ month: '월별', week: '주별', day: '일별' }[trendPeriod]} 불량률 추이</h3>
            {hasTrend && (
              <div className="q-chart-legend">
                {seriesWithTarget.map((s2) => (
                  <span key={s2.key}>
                    <i style={{ background: s2.color }} />
                    {s2.name}
                  </span>
                ))}
              </div>
            )}
          </div>
          {hasTrend && (
            <div className="q-trend-switch">
              <ViewSwitch
                options={[
                  { value: 'all', label: '전체' },
                  ...COMPANIES.map((c) => ({ value: c, label: c })),
                  { value: 'compare', label: '전체·업체 비교' },
                ]}
                value={trendView}
                onChange={setTrendView}
                ariaLabel="불량률 추이 보기"
              />
            </div>
          )}
          {hasTrend ? (
            <AreaChart labels={buckets.map((b) => b.label)} series={seriesWithTarget} unit="%" />
          ) : (
            <EmptyBox text="출하검사·부적합 실적이 쌓이면 추이가 표시됩니다." />
          )}
        </div>

        <div className="card q-chart-card">
          <div className="q-section-head">
            <h3>
              불량 분포 <small className="q-period-note">{anchorBucket(trendPeriod, anchor).label}</small>
            </h3>
          </div>
          {hasAnySlice && (
            <div className="q-trend-switch">
              <ViewSwitch
                options={[{ value: 'all', label: '전체' }, ...COMPANIES.map((c) => ({ value: c, label: c }))]}
                value={sliceView}
                onChange={setSliceView}
                ariaLabel="불량 유형 분포 보기"
              />
            </div>
          )}
          {sliceTotal > 0 ? (
            <Donut
              slices={slices}
              total={sliceTotal}
              onPick={(sl) =>
                navigate(
                  `/quality/defects?type=${encodeURIComponent(
                    sl.label === '유형 미지정' ? NO_TYPE : sl.group ? `grp:${sl.group}` : sl.label,
                  )}${sliceView !== 'all' ? `&co=${encodeURIComponent(sliceView)}` : ''}&per=range&from=${buckets[buckets.length - 1].from}&to=${buckets[buckets.length - 1].to}`,
                )
              }
            />
          ) : (
            <EmptyBox
              text={
                hasAnySlice
                  ? '이 발주사에는 유형이 집계된 불량이 없습니다.'
                  : '생산현황에서 불량 유형을 고르면 분포가 표시됩니다.'
              }
            />
          )}
        </div>
      </div>

      <div className="q-grid-2">
        <div className="card">
          <div className="card-header">
            <h3>최근 등록</h3>
          </div>
          {recent.length ? (
            <ul className="q-recent">
              {recent.map((r) => (
                <li key={r.id}>
                  <span className="q-kind">{r.kind}</span>
                  <div className="q-recent-main">
                    <div className="q-recent-title">{r.title}</div>
                    <div className="q-recent-sub">{r.sub}</div>
                  </div>
                  {r.verdict && VERDICT_LABEL[r.verdict] && (
                    <span className={`badge ${VERDICT_LABEL[r.verdict].cls}`}>{r.verdict}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyBox text="아직 등록된 기록이 없습니다." />
          )}
        </div>

        <div>
          <div className="card q-section">
            <div className="card-header">
              <h3>교정 임박·초과</h3>
            </div>
            {calDue.length ? (
              <ul className="q-alert-list">
                {calDue.map((c) => (
                  <li key={c.id}>
                    <div className="q-alert-main">
                      <div className="q-alert-title">{c.name}</div>
                      <div className="q-alert-sub">
                        {c.assetNo} · {c.nextDate}
                      </div>
                    </div>
                    <span className={`badge ${ASSET_STATUS[c.st.key].cls}`}>
                      {c.st.days < 0 ? `${-c.st.days}일 초과` : `D-${c.st.days}`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyBox text="교정 임박·초과 자산이 없습니다." />
            )}
          </div>

          <div className="card">
            <div className="card-header">
              <h3>미종결 부적합</h3>
            </div>
            {ncrOpen.length ? (
              <ul className="q-alert-list">
                {ncrOpen.map((n) => (
                  <li key={n.id}>
                    <div className="q-alert-main">
                      <div className="q-alert-title">{n.title}</div>
                      <div className="q-alert-sub">{n.no}</div>
                    </div>
                    {n.days != null && <span className="badge badge-danger">{n.days}일 경과</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyBox text="미종결 부적합이 없습니다." />
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function TabBody({ tab, subCounts }) {
  const [sub, setSub] = useState(tab.subTabs[0].key);
  const active = tab.subTabs.find((s) => s.key === sub) ?? tab.subTabs[0];
  return (
    <>
      {/* (2026-09-05 대표님 UI 기준안) 소탭 pill → 공용 ViewSwitch */}
      <div className="q-subtabs">
        <ViewSwitch
          options={tab.subTabs.map((s) => ({
            value: s.key,
            label: s.label,
            count: subCounts[`${tab.key}.${s.key}`] > 0 ? subCounts[`${tab.key}.${s.key}`] : undefined,
          }))}
          value={sub}
          onChange={setSub}
          ariaLabel="소탭"
        />
      </div>

      {tab.key === 'assets' ? (
        <QualityAssetLedger key={active.key} assetType={active.key} docNo={active.docNo} label={active.label} />
      ) : (
        <QualityRecordLedger key={active.key} formKey={`${tab.key}.${active.key}`} docNo={active.docNo} />
      )}
    </>
  );
}

export default function QualityPage() {
  const { userProfile, isAdmin } = useAuth();
  // 보던 탭을 기억한다 — 양식 페이지에 다녀와도 그 탭으로 돌아오게
  const [tabKey, setTabKey] = useState(() => sessionStorage.getItem('qualityTab') || 'overview');
  const [assets, setAssets] = useState([]);
  const [records, setRecords] = useState([]);
  // 경과일 기준 시각 — 마운트 시 1회 고정(렌더마다 바뀌지 않게)
  const [now] = useState(() => Date.now());
  // 기간 — 추이·분포가 같이 쓴다 (월별 최근 6개월 · 주간별 최근 12주)
  const [period, setPeriod] = useState('month');
  // 고른 달·주 — ‹ › 로 넘긴다. 처음엔 오늘이 든 달·주
  const [anchor, setAnchor] = useState(() => new Date());
  const sel = anchorBucket(period, anchor);
  const isNow = sel.key === anchorBucket(period, new Date()).key;
  // 불량 유형 분포는 호기의 불량 항목에서 바로 센다 — 불량 모아보기와 같은 원본·같은 날짜 (2026-10-29)
  const [panels, setPanels] = useState([]);
  useEffect(() => subscribePanels(setPanels), []);

  // 자산·기록이 따로 온다 — 둘 다 와야 KPI·탭 건수가 0 이었다 채워지지 않는다 (2026-10-20)
  const { take, has: hasArrived } = useArrived();
  useEffect(() => subscribeAssets(take('assets', setAssets)), [take]);
  useEffect(() => subscribeAllRecords(take('records', setRecords)), [take]);
  // 생산현황을 거치지 않고 품질보증만 열어도 최신 불량이 부적합 실적에 올라오도록 (관리자 1회)
  const backfilled = useRef(false);
  useEffect(() => {
    if (!isAdmin || backfilled.current) return;
    backfilled.current = true;
    backfillNcrFromPanels().catch((e) => console.error('[quality] 소급 연동 실패:', e));
  }, [isAdmin]);

  // ── KPI — 전부 실데이터. 기록이 없으면 0 이 나온다.
  const kpi = useMemo(() => {
    // 숫자 카드도 위 기간을 따른다 — 월별이면 당월·지난달, 주별이면 이번 주·지난주
    // (2026-10-30 대표님 「품질보증 메인화면 월별 주별로」)
    const months = trendBuckets(period, anchor);
    const oqc = records.filter((r) => tabOf(r.formKey) === 'oqc');

    const rateOf = (m) => {
      const rows = oqc.filter((r) => inBucket(r, m));
      const insp = rows.reduce((a, r) => a + (Number(r.inspectedQty) || 0), 0);
      const def = rows.reduce((a, r) => a + (Number(r.defectQty) || 0), 0);
      return insp ? def / insp : 0;
    };
    const rates = months.map(rateOf);
    const cur = rates[rates.length - 1];
    const prev = rates[rates.length - 2] ?? 0;
    const diff = cur - prev;

    const iqc = records.filter((r) => tabOf(r.formKey) === 'iqc');
    const passRate = iqc.length ? (iqc.filter((r) => verdictOf(r) === '합격').length / iqc.length) * 100 : 0;
    const passSpark = months.map((m) => {
      const rows = iqc.filter((r) => inBucket(r, m));
      return rows.length ? (rows.filter((r) => verdictOf(r) === '합격').length / rows.length) * 100 : 0;
    });

    const openNcr = records.filter(
      (r) => verdictOf(r) === '부적합' && r.handlingStatus !== '종결' && !r.closedDate,
    ).length;
    const dueAssets = assets.filter((a) => assetStatusOf(a.nextDate).key !== 'normal').length;

    return [
      {
        key: 'index',
        label: isNow
          ? { month: '당월 불량지수', week: '금주 불량지수', day: '금일 불량지수' }[period]
          : `${sel.label} 불량지수`,
        value: cur.toFixed(2),
        delta: records.length ? `${diff <= 0 ? '▼' : '▲'} ${Math.abs(diff).toFixed(2)}` : '기록 없음',
        good: diff <= 0,
        spark: rates,
        hero: true,
      },
      {
        key: 'pass',
        label: '수입검사 합격률',
        value: passRate.toFixed(1),
        unit: '%',
        delta: iqc.length ? `${iqc.length}건 기준` : '기록 없음',
        good: true,
        spark: passSpark,
      },
      {
        key: 'open',
        label: '미종결 부적합',
        value: String(openNcr),
        unit: '건',
        delta: openNcr ? '조치 대기' : '없음',
        good: openNcr === 0,
        spark: months.map((m) => records.filter((r) => inBucket(r, m) && verdictOf(r) === '부적합').length),
      },
      {
        key: 'cal',
        label: '교정 임박·초과',
        value: String(dueAssets),
        unit: '건',
        delta: dueAssets ? '확인 필요' : '없음',
        good: dueAssets === 0,
        spark: months.map(() => dueAssets),
      },
    ];
  }, [records, assets, period, anchor, isNow, sel.label]);

  // ── 탭 건수 — 실제 등록 건수
  const tabCounts = useMemo(() => {
    const c = { assets: assets.length };
    records.forEach((r) => {
      const t = tabOf(r.formKey);
      if (t) c[t] = (c[t] || 0) + 1;
    });
    return c;
  }, [records, assets]);

  // 소탭 건수 — 기록은 formKey 그대로, 자산은 assets.<종류> 로 키를 맞춘다
  const subCounts = useMemo(() => {
    const c = {};
    records.forEach((r) => {
      if (r.formKey) c[r.formKey] = (c[r.formKey] || 0) + 1;
    });
    assets.forEach((a) => {
      const k = `assets.${a.assetType}`;
      c[k] = (c[k] || 0) + 1;
    });
    return c;
  }, [records, assets]);

  if (userProfile && !canProduction(userProfile)) return <Navigate to="/dashboard" replace />;
  if (!hasArrived('assets', 'records')) return <div className="q-todo">불러오는 중…</div>;

  const tab = QUALITY_TABS.find((t) => t.key === tabKey) ?? QUALITY_TABS[0];

  return (
    <div>
      {/* (2026-09-05 대표님 UI 기준안) 대탭(밑줄) 은 page-header 위에 배치 */}
      <div className="tab-nav">
        {QUALITY_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`tab-nav-item ${t.key === tabKey ? 'active' : ''}`}
            onClick={() => {
              setTabKey(t.key);
              sessionStorage.setItem('qualityTab', t.key);
            }}
          >
            {t.label}
            {tabCounts[t.key] > 0 && <span className="tab-nav-count">{tabCounts[t.key]}</span>}
          </button>
        ))}
      </div>

      <div className="page-header">
        <h2>품질보증</h2>
        {/* 기간 — 불량률 추이와 불량 유형 분포가 같은 기간을 본다 (2026-10-29 대표님 「월별 주간별 첫페이지 값을 통일」) */}
        {tabKey === 'overview' && (
          <div className="page-actions no-print">
            {/* 고른 달·주 — 앞뒤로 넘긴다. 미래로는 못 간다 */}
            <div className="q-anchor">
              <button type="button" onClick={() => setAnchor((d) => shiftAnchor(period, d, -1))} aria-label="이전">
                <Icon name="chevronLeft" />
              </button>
              <span className="q-anchor-label">{sel.label}</span>
              <button
                type="button"
                onClick={() => setAnchor((d) => shiftAnchor(period, d, 1))}
                disabled={isNow}
                aria-label="다음"
              >
                <Icon name="chevronRight" />
              </button>
            </div>
            <ViewSwitch
              options={[
                { value: 'month', label: '월별' },
                { value: 'week', label: '주별' },
                { value: 'day', label: '일별' },
              ]}
              value={period}
              onChange={(v) => {
                setPeriod(v);
                setAnchor(new Date()); // 단위를 바꾸면 이번 달·주·오늘로
              }}
              ariaLabel="품질 통계 기간"
            />
          </div>
        )}
      </div>

      <div className="admin-stats">
        {kpi.map((k) => (
          <KpiCard key={k.key} item={k} />
        ))}
      </div>

      {tab.key === 'overview' ? (
        <Overview assets={assets} records={records} panels={panels} now={now} period={period} anchor={anchor} />
      ) : (
        <TabBody key={tab.key} tab={tab} subCounts={subCounts} />
      )}
    </div>
  );
}
