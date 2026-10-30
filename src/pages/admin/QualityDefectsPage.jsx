import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import Icon from '../../components/common/Icon';
import Select from '../../components/common/Select';
import ViewSwitch from '../../components/common/ViewSwitch';
import FileImage from '../../components/common/FileImage';
import { useAuth } from '../../contexts/useAuth';
import { canProduction } from '../../utils/workspace';
import { useArrived } from '../../utils/useArrived';
import { useDefectTaxonomy } from '../../hooks/useDefectTypes';
import { subscribePanels } from '../../services/productionService';
import { BUPMOK, COMPANIES, subLabel } from '../../domain/production';
import { normalizeBoxKeys } from '../../domain/boxes';
import { isDefect } from '../../domain/defectRule';
import { NO_TYPE, typeKeyOf } from '../../domain/defectTypes';
import { PERIODS, periodWindow, inWindow } from '../../domain/qualityPeriod';
import { shortStamp } from '../../domain/workers';
import '../../styles/quality.css';

// 불량 모아보기 — 품질보증 「불량 유형 분포」에서 유형을 누르면 그 유형의 불량을 한데 모아 본다
// (2026-10-29 대표님 「누르면 모아놓은 불량 볼수있는 페이지」).
// 사진이 바로 보이는 카드가 기본이고, 「교육 화면」은 한 건씩 크게 띄워 재발 방지 교육에 쓴다
// (2026-10-29 대표님 「사진을 바로 볼수있게 교육 자료로 화면 띄워서 보기 좋게 … 재발방지 교육」).
// 원본은 생산현황 호기의 검수 1·2차 불량 항목 — 분포 차트가 세는 것과 같은 규칙(defectRule)이다.
const VIEWS = [
  { value: 'card', label: '사진 카드' },
  { value: 'table', label: '표' },
];
const panelName = (p) => [p.프로젝트, p.호기].filter(Boolean).join(' ');
const boxName = (x) => `${x.box}${x.it.하위 ? ` · ${subLabel(x.box, x.it.하위)}` : ''}`;
const textOf = (it) => it.내용 || (it.사진 ? '내용 없이 사진으로 등록' : '내용 없음');

// 사진 칸 — 없으면 무엇이 없는지 글로
function Shot({ src, label, tone, big = false }) {
  if (big) {
    // 교육 화면 — 사진 아래에 평범한 글 한 줄. 사진 위에 색 딱지를 얹지 않는다
    return (
      <figure className={`qles-shot is-${tone}`}>
        <div className="qles-shot-frame">
          {src ? (
            <FileImage src={src} alt={label} fallback={<span className="qles-shot-empty">불러오는 중…</span>} />
          ) : (
            <span className="qles-shot-empty">{tone === 'fix' ? '조치 사진이 없습니다' : '사진이 없습니다'}</span>
          )}
        </div>
        <figcaption>{label}</figcaption>
      </figure>
    );
  }
  return (
    <figure className={`qdef-shot is-${tone}`}>
      <figcaption>{label}</figcaption>
      {src ? (
        <FileImage
          src={src}
          alt={label}
          loading="lazy"
          fallback={<div className="qdef-shot-empty">불러오는 중…</div>}
        />
      ) : (
        <div className="qdef-shot-empty">{tone === 'fix' ? '조치 사진 없음' : '사진 없음'}</div>
      )}
    </figure>
  );
}

// 교육 화면 — 사내 교육 자료처럼 차분하게: 흰 바탕, 사례 제목, 사진 두 장, 맨 아래 기록 한 줄.
// (2026-10-29 대표님 「ai 밤티 안나게」 — 어두운 바탕·색 딱지를 걷어냈다)
// ← → 로 넘기고 Esc 로 닫는다. 첫 장은 요약
function Lesson({ list, title, start, onClose }) {
  const [at, setAt] = useState(start); // -1 = 요약 장
  const total = list.length;
  const go = useCallback((d) => setAt((v) => Math.min(total - 1, Math.max(-1, v + d))), [total]);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') go(1);
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(-1);
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [go, onClose]);

  // 요약 — 어디서(BOX)·누구 손에서 많이 났나. 교육 첫머리에 「이게 반복된다」를 보여 준다
  const summary = useMemo(() => {
    const top = (fn) => {
      const m = new Map();
      list.forEach((x) => {
        const k = fn(x);
        if (k) m.set(k, (m.get(k) || 0) + 1);
      });
      return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    };
    const open = list.filter((x) => !x.it.완료).length;
    const dates = list
      .map((x) => x.it.일자)
      .filter(Boolean)
      .sort();
    return {
      box: top((x) => x.box),
      worker: top((x) => x.it.작업자),
      open,
      from: dates[0] || '',
      to: dates[dates.length - 1] || '',
    };
  }, [list]);

  const x = at >= 0 ? list[at] : null;
  return (
    <div className="qles" role="dialog" aria-modal="true" aria-label="재발 방지 교육">
      <header className="qles-head">
        <img src="/icnp-emblem.png" alt="" className="qles-logo" />
        <span className="qles-doc">재발 방지 교육</span>
        <span className="qles-slash" aria-hidden="true">
          /
        </span>
        <strong className="qles-topic">{title}</strong>
        <span className="qles-count">{at < 0 ? `${total}건` : `${at + 1} / ${total}`}</span>
        <button type="button" className="qles-close" onClick={onClose} aria-label="교육 화면 닫기">
          <Icon name="close" />
        </button>
      </header>

      <main className="qles-body">
        {x ? (
          <article className="qles-case">
            <div className="qles-case-head">
              <span className="qles-case-no">사례 {at + 1}</span>
              <h1 className="qles-case-title">{textOf(x.it)}</h1>
              <p className="qles-case-sub">
                {x.it.유형 || '유형 미지정'}
                {x.it.세부 ? ` › ${x.it.세부}` : ''} · {panelName(x.p)} · {boxName(x)}
                {x.n === 2 ? ' · 2차 검수' : ''}
              </p>
            </div>
            <div className="qles-shots">
              <Shot src={x.it.사진} label="불량 상태" tone="bad" big />
              <Shot src={x.it.조치사진} label="조치 후" tone="fix" big />
            </div>
            <dl className="qles-record">
              <div>
                <dt>발주사</dt>
                <dd>{x.p.회사 || '—'}</dd>
              </div>
              <div>
                <dt>등록</dt>
                <dd>{shortStamp(x.it.등록일시 || x.it.일자) || '—'}</dd>
              </div>
              <div>
                <dt>조치</dt>
                <dd>{x.it.조치사진 || x.it.완료 ? shortStamp(x.it.조치일시 || x.it.조치일) || '—' : '—'}</dd>
              </div>
              <div>
                <dt>작업</dt>
                <dd>{x.it.작업자 || '—'}</dd>
              </div>
              <div>
                <dt>검수</dt>
                <dd>{x.it.검수자 || '—'}</dd>
              </div>
              <div>
                <dt>상태</dt>
                <dd className={x.it.완료 ? 'is-done' : 'is-open'}>{x.it.완료 ? '조치완료' : '미조치'}</dd>
              </div>
            </dl>
          </article>
        ) : (
          <article className="qles-intro">
            <h1 className="qles-intro-title">
              {title} 불량 {total}건
            </h1>
            <p className="qles-intro-sub">
              {summary.from && summary.to ? `${summary.from} ~ ${summary.to}` : ''}
              {summary.open > 0 ? ` · 아직 조치 안 된 건 ${summary.open}건` : ' · 모두 조치 완료'}
            </p>
            <div className="qles-intro-cols">
              <section>
                <h2>많이 난 곳</h2>
                <table>
                  <tbody>
                    {summary.box.map(([k, n]) => (
                      <tr key={k}>
                        <td>{k}</td>
                        <td>{n}건</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section>
                <h2>작업자별</h2>
                <table>
                  <tbody>
                    {summary.worker.map(([k, n]) => (
                      <tr key={k}>
                        <td>{k}</td>
                        <td>{n}건</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </div>
          </article>
        )}
      </main>

      <footer className="qles-foot">
        <button type="button" className="qles-nav" onClick={() => go(-1)} disabled={at <= -1}>
          <Icon name="chevronLeft" />
          이전
        </button>
        <div className="qles-progress" aria-hidden="true">
          <span style={{ width: `${total ? ((at + 1) / total) * 100 : 0}%` }} />
        </div>
        <span className="qles-keys">← → 로 넘김 · Esc 닫기</span>
        <button type="button" className="qles-nav" onClick={() => go(1)} disabled={at >= total - 1}>
          다음
          <Icon name="chevronRight" />
        </button>
      </footer>
    </div>
  );
}

export default function QualityDefectsPage() {
  const { userProfile, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const { take, has } = useArrived();
  const { taxonomy } = useDefectTaxonomy();
  const [panels, setPanels] = useState([]);
  const [q, setQ] = useState('');
  const [lesson, setLesson] = useState(null); // 교육 화면 시작 위치 (-1 = 요약)
  useEffect(() => subscribePanels(take('panels', setPanels)), [take]);

  const type = sp.get('type') || '';
  const co = COMPANIES.includes(sp.get('co')) ? sp.get('co') : 'all';
  const view = VIEWS.some((v) => v.value === sp.get('v')) ? sp.get('v') : 'card';
  const worker = sp.get('w') || ''; // 작업자 (2026-10-29 대표님 「작업자 별 필터」)
  // 기간 — 품질보증 첫 화면과 같은 셈. 처음엔 전체 기간 (2026-10-29 대표님 「불량 모아보기도 기간 선택」)
  // 품질보증에서 고른 달·주를 그대로 받는다 — per=range&from=…&to=… (2026-10-30)
  const rFrom = sp.get('from') || '';
  const rTo = sp.get('to') || '';
  const hasRange = /^\d{4}-\d\d-\d\d$/.test(rFrom) && /^\d{4}-\d\d-\d\d$/.test(rTo);
  const periodOptions = hasRange
    ? [{ value: 'range', label: `${rFrom.slice(5).replace('-', '.')} ~ ${rTo.slice(5).replace('-', '.')}` }, ...PERIODS]
    : PERIODS;
  const per = periodOptions.some((x) => x.value === sp.get('per')) ? sp.get('per') : 'all';
  const win = per === 'range' ? { from: rFrom, to: rTo } : periodWindow(per);
  const patch = (o) => {
    const next = new URLSearchParams(sp);
    Object.entries(o).forEach(([k, v]) => (v && v !== 'all' && v !== 'card' ? next.set(k, v) : next.delete(k)));
    setSp(next, { replace: true });
  };
  // 유형 이름이 지금 목록에 있나 — 목록에 없는 이름(옛 이름)은 미지정으로 센다. 분포 차트와 같다

  const all = useMemo(() => {
    const out = [];
    for (const raw of panels) {
      const p = normalizeBoxKeys(raw);
      [1, 2].forEach((n) => {
        BUPMOK.forEach((box) => {
          (p.검수?.[`차${n}`]?.공정비고?.[box]?.항목 || []).forEach((it, i) => {
            if (!isDefect(it)) return;
            out.push({ key: `${p.id}-${n}-${box}-${it.id || i}`, p, n, box, it });
          });
        });
      });
    }
    // 등록 시각(없으면 일자) 최신순 — 같은 날 여러 건도 올린 순서대로
    const at = (x) => String(x.it.등록일시 || x.it.일자 || '');
    return out.sort((a, b) => at(b).localeCompare(at(a)));
  }, [panels]);

  const list = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return all.filter(({ p, it }) => {
      if (co !== 'all' && p.회사 !== co) return false;
      if (worker && (it.작업자 || '') !== worker) return false;
      if (!inWindow(it.일자, win)) return false;
      // 유형은 분포 차트와 같은 판정 — 옛 이름(「아이마킹 누락」 등)도 지금 유형으로 모은다
      const k = typeKeyOf(it.유형);
      if (type.startsWith('grp:')) {
        // 대분류 전체 — 그 묶음 안 유형이면 (2026-10-29 「대분류 중분류 소분류」)
        const g = taxonomy.find((x) => x.id === type.slice(4));
        if (!g || !g.types.some((t) => t.key === k)) return false;
      } else if (type === NO_TYPE ? !!k : type && k !== typeKeyOf(type)) return false;
      if (!kw) return true;
      return [p.프로젝트, p.호기, it.내용, it.작업자, it.검수자, it.하위]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(kw));
    });
  }, [all, co, type, q, worker, win, taxonomy]);

  // 작업자 명단 — 불량 기록에 실제로 있는 이름만, 많은 순
  const workerOptions = useMemo(() => {
    const m = new Map();
    all.forEach(({ it }) => it.작업자 && m.set(it.작업자, (m.get(it.작업자) || 0) + 1));
    return [
      { value: '', label: '작업자 전체' },
      ...[...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ value: k, label: `${k} (${n})` })),
    ];
  }, [all]);

  if (!canProduction(userProfile) && !isAdmin) return <Navigate to="/dashboard" replace />;

  // 대분류마다 「대분류 전체」를 먼저, 그 아래 유형 — 고르기 목록이 묶음 순서대로
  const typeOptions = [
    { value: '', label: '유형 전체' },
    ...taxonomy.flatMap((g) => [
      { value: `grp:${g.id}`, label: `${g.label} 전체` },
      ...g.types.filter((t) => !t.hidden).map((t) => ({ value: t.label, label: `  · ${t.label}` })),
    ]),
    { value: NO_TYPE, label: '유형 미지정' },
  ];
  const typeName =
    type === NO_TYPE
      ? '유형 미지정'
      : type.startsWith('grp:')
        ? `${taxonomy.find((g) => g.id === type.slice(4))?.label || ''} 전체`
        : type || '전체 유형';
  const openN = list.filter((x) => !x.it.완료).length;
  const openIn = (x) =>
    navigate(
      `/production/defects?panel=${x.p.id}&box=${encodeURIComponent(x.box)}${
        x.it.하위 ? `&sub=${encodeURIComponent(x.it.하위)}` : ''
      }`,
    );

  return (
    <div className="page qdef-page">
      <div className="qdef-head">
        <button type="button" className="btn btn-sm btn-outline" onClick={() => navigate('/quality')}>
          <Icon name="chevronLeft" className="btn-ic" />
          품질보증
        </button>
        <div className="qdef-title">
          <h2>불량 모아보기</h2>
          <span>
            {periodOptions.find((x) => x.value === per)?.label} · {typeName}
            {co !== 'all' ? ` · ${co}` : ''}
            {worker ? ` · ${worker}` : ''} · <b>{list.length}건</b>
            {openN > 0 && <em> · 미조치 {openN}</em>}
          </span>
        </div>
      </div>

      <div className="qdef-filters">
        <Select
          value={type}
          onChange={(v) => patch({ type: v })}
          options={typeOptions}
          className="qdef-type"
          ariaLabel="불량 유형"
        />
        <Select
          value={worker}
          onChange={(v) => patch({ w: v })}
          options={workerOptions}
          className="qdef-type"
          ariaLabel="작업자"
        />
        <Select
          value={per}
          onChange={(v) => patch({ per: v })}
          options={periodOptions}
          className="qdef-period"
          ariaLabel="기간"
        />
        <ViewSwitch
          options={[{ value: 'all', label: '전체' }, ...COMPANIES.map((c) => ({ value: c, label: c }))]}
          value={co}
          onChange={(v) => patch({ co: v })}
          ariaLabel="발주사"
        />
        <input
          className="qdef-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="호기·내용·작업자로 찾기"
          aria-label="불량 찾기"
        />
        <ViewSwitch options={VIEWS} value={view} onChange={(v) => patch({ v })} ariaLabel="보기 방식" />
      </div>

      {!has('panels') ? (
        <div className="empty-state">
          <p>불러오는 중…</p>
        </div>
      ) : list.length === 0 ? (
        <div className="empty-state">
          <Icon name="check" />
          <p>조건에 맞는 불량이 없습니다</p>
        </div>
      ) : view === 'card' ? (
        <div className="qdef-grid">
          {list.map((x, i) => (
            <article className="qdef-card" key={x.key}>
              <button type="button" className="qdef-card-shots" onClick={() => setLesson(i)} title="크게 보기">
                <Shot src={x.it.사진} label="불량" tone="bad" />
                <Shot src={x.it.조치사진} label="조치 후" tone="fix" />
              </button>
              <div className="qdef-card-body">
                <div className="qdef-card-top">
                  <span className={`qdef-chip${x.it.유형 ? '' : ' is-none'}`}>
                    {x.it.유형 || '유형 미지정'}
                    {x.it.세부 ? ` › ${x.it.세부}` : ''}
                  </span>
                  <span className={`qdef-state ${x.it.완료 ? 'is-done' : 'is-open'}`}>
                    {x.it.완료 ? '조치완료' : '미조치'}
                  </span>
                </div>
                <p className="qdef-card-text">{textOf(x.it)}</p>
                <div className="qdef-card-meta">
                  <span>
                    <b>{panelName(x.p)}</b> · {boxName(x)}
                    {x.n === 2 ? ' · 2차' : ''}
                  </span>
                  <span>
                    등록 {shortStamp(x.it.등록일시 || x.it.일자) || '—'}
                    {x.it.조치사진 || x.it.완료 ? ` · 조치 ${shortStamp(x.it.조치일시 || x.it.조치일) || '—'}` : ''}
                  </span>
                  <span>
                    작업 {x.it.작업자 || '—'} · 검수 {x.it.검수자 || '—'}
                  </span>
                </div>
                <button type="button" className="btn btn-sm btn-outline qdef-open" onClick={() => openIn(x)}>
                  품질검수에서 열기
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="table-scroll-x">
          <table className="table qdef-table">
            <colgroup>
              {/* 9칸 — 1340px 탭에서 내용 칸이 넉넉하게 (발주사는 호기 위, 작업·검수는 한 칸 두 줄) */}
              {['48px', '96px', '150px', '110px', '104px', null, '96px', '80px', '72px'].map((w, i) => (
                <col key={i} style={w ? { width: w } : undefined} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className="col-no">
                  No
                </th>
                <th scope="col">일자</th>
                <th scope="col">호기</th>
                <th scope="col">BOX</th>
                <th scope="col">유형</th>
                <th scope="col">내용</th>
                <th scope="col">작업·검수</th>
                <th scope="col">상태</th>
                <th scope="col" className="col-action">
                  {' '}
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((x, i) => {
                const photos = (x.it.사진 ? 1 : 0) + (x.it.조치사진 ? 1 : 0);
                return (
                  <tr key={x.key}>
                    <td className="col-no">{i + 1}</td>
                    <td className="qdef-date">{shortStamp(x.it.등록일시 || x.it.일자)}</td>
                    <td className="u-wrap">
                      <span className="qdef-co">{x.p.회사 || ''}</span>
                      {panelName(x.p)}
                    </td>
                    <td className="u-wrap">
                      {boxName(x)}
                      {x.n === 2 ? <span className="qdef-round">2차</span> : null}
                    </td>
                    <td className="u-wrap">
                      {x.it.유형 || <span className="qdef-none">미지정</span>}
                      {x.it.세부 ? <span className="qdef-co">{x.it.세부}</span> : null}
                    </td>
                    <td className="u-wrap">
                      {textOf(x.it)}
                      {photos > 0 && (
                        <button type="button" className="qdef-photo" onClick={() => setLesson(i)}>
                          사진 {photos}
                        </button>
                      )}
                    </td>
                    <td className="u-wrap qdef-people">
                      <span>{x.it.작업자 || '—'}</span>
                      <span>{x.it.검수자 || ''}</span>
                    </td>
                    <td>
                      <span className={`qdef-state ${x.it.완료 ? 'is-done' : 'is-open'}`}>
                        {x.it.완료 ? '조치완료' : '미조치'}
                      </span>
                    </td>
                    <td className="col-action">
                      <button type="button" className="btn btn-sm btn-outline" onClick={() => openIn(x)}>
                        열기
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {lesson != null && (
        <Lesson
          list={list}
          title={`${typeName}${co !== 'all' ? ` · ${co}` : ''}${worker ? ` · ${worker}` : ''}`}
          start={lesson}
          onClose={() => setLesson(null)}
        />
      )}
    </div>
  );
}
