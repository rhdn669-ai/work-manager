import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import Icon from '../../components/common/Icon';
import Select from '../../components/common/Select';
import ViewSwitch from '../../components/common/ViewSwitch';
import FileImage from '../../components/common/FileImage';
import { useAuth } from '../../contexts/useAuth';
import { canProduction } from '../../utils/workspace';
import { useArrived } from '../../utils/useArrived';
import { useDefectTypes } from '../../hooks/useDefectTypes';
import { subscribePanels } from '../../services/productionService';
import { BUPMOK, COMPANIES } from '../../domain/production';
import { normalizeBoxKeys } from '../../domain/boxes';
import { isDefect } from '../../domain/defectRule';
import { NO_TYPE } from '../../domain/defectTypes';
import '../../styles/quality.css';

// 불량 모아보기 — 품질보증 「불량 유형 분포」에서 유형을 누르면 그 유형의 불량을 한데 모아 본다
// (2026-10-29 대표님 「누르면 모아놓은 불량 볼수있는 페이지」).
// 사진이 바로 보이는 카드가 기본이고, 「교육 화면」은 한 건씩 크게 띄워 재발 방지 교육에 쓴다
// (2026-10-29 대표님 「사진을 바로 볼수있게 교육 자료로 화면 띄워서 보기 좋게 … 재발방지 교육」).
// 원본은 생산현황 호기의 검수 1·2차 불량 항목 — 분포 차트가 세는 것과 같은 규칙(defectRule)이다.
const STATES = [
  { value: 'all', label: '전체' },
  { value: 'open', label: '미조치' },
  { value: 'done', label: '조치완료' },
];
const VIEWS = [
  { value: 'card', label: '사진 카드' },
  { value: 'table', label: '표' },
];
const panelName = (p) => [p.프로젝트, p.호기].filter(Boolean).join(' ');
const boxName = (x) => `${x.box}${x.it.하위 ? ` · ${x.it.하위}` : ''}`;
const textOf = (it) => it.내용 || (it.사진 ? '내용 없이 사진으로 등록' : '내용 없음');

// 사진 칸 — 없으면 무엇이 없는지 글로
function Shot({ src, label, tone, big = false }) {
  return (
    <figure className={`qdef-shot is-${tone}${big ? ' is-big' : ''}`}>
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

// 교육 화면 — 한 건씩 크게. ← → 로 넘기고 Esc 로 닫는다. 첫 장은 요약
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
      return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    };
    return { box: top((x) => x.box), worker: top((x) => x.it.작업자) };
  }, [list]);

  const x = at >= 0 ? list[at] : null;
  return (
    <div className="qles" role="dialog" aria-modal="true" aria-label="재발 방지 교육">
      <header className="qles-head">
        <span className="qles-kicker">재발 방지 교육</span>
        <strong className="qles-title">{title}</strong>
        <span className="qles-count">{at < 0 ? `총 ${total}건` : `${at + 1} / ${total}`}</span>
        <button type="button" className="qles-close" onClick={onClose} aria-label="교육 화면 닫기">
          <Icon name="close" />
        </button>
      </header>

      <main className="qles-body">
        {x ? (
          <>
            <div className="qles-shots">
              <Shot src={x.it.사진} label="불량" tone="bad" big />
              <Shot src={x.it.조치사진} label="조치 후" tone="fix" big />
            </div>
            <aside className="qles-note">
              <span className={`qdef-chip${x.it.유형 ? '' : ' is-none'}`}>{x.it.유형 || '유형 미지정'}</span>
              <p className="qles-text">{textOf(x.it)}</p>
              <dl className="qles-meta">
                <dt>호기</dt>
                <dd>
                  {panelName(x.p)} <small>{x.p.회사}</small>
                </dd>
                <dt>위치</dt>
                <dd>
                  {boxName(x)}
                  {x.n === 2 ? ' · 2차 검수' : ''}
                </dd>
                <dt>일자</dt>
                <dd>{x.it.일자 || '—'}</dd>
                <dt>작업</dt>
                <dd>{x.it.작업자 || '—'}</dd>
                <dt>검수</dt>
                <dd>{x.it.검수자 || '—'}</dd>
              </dl>
              <span className={`qdef-state ${x.it.완료 ? 'is-done' : 'is-open'}`}>
                {x.it.완료 ? '조치완료' : '미조치'}
              </span>
            </aside>
          </>
        ) : (
          <div className="qles-intro">
            <p className="qles-intro-big">
              <b>{title}</b> 불량 <b>{total}건</b>
            </p>
            <div className="qles-intro-cols">
              <section>
                <h4>많이 난 곳</h4>
                <ol>
                  {summary.box.map(([k, n]) => (
                    <li key={k}>
                      <span>{k}</span>
                      <b>{n}건</b>
                    </li>
                  ))}
                </ol>
              </section>
              <section>
                <h4>작업자</h4>
                <ol>
                  {summary.worker.map(([k, n]) => (
                    <li key={k}>
                      <span>{k}</span>
                      <b>{n}건</b>
                    </li>
                  ))}
                </ol>
              </section>
            </div>
            <p className="qles-hint">→ 키나 오른쪽 단추로 한 건씩 넘깁니다 · Esc 로 닫기</p>
          </div>
        )}
      </main>

      <footer className="qles-foot">
        <button type="button" className="qles-nav" onClick={() => go(-1)} disabled={at <= -1}>
          <Icon name="chevronLeft" />
          이전
        </button>
        <div className="qles-dots" aria-hidden="true">
          <span style={{ width: `${total ? ((at + 1) / total) * 100 : 0}%` }} />
        </div>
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
  const defectTypes = useDefectTypes();
  const [panels, setPanels] = useState([]);
  const [q, setQ] = useState('');
  const [lesson, setLesson] = useState(null); // 교육 화면 시작 위치 (-1 = 요약)
  useEffect(() => subscribePanels(take('panels', setPanels)), [take]);

  const type = sp.get('type') || '';
  const co = COMPANIES.includes(sp.get('co')) ? sp.get('co') : 'all';
  const state = STATES.some((s) => s.value === sp.get('st')) ? sp.get('st') : 'all';
  const view = VIEWS.some((v) => v.value === sp.get('v')) ? sp.get('v') : 'card';
  const patch = (o) => {
    const next = new URLSearchParams(sp);
    Object.entries(o).forEach(([k, v]) => (v && v !== 'all' && v !== 'card' ? next.set(k, v) : next.delete(k)));
    setSp(next, { replace: true });
  };

  // 유형 이름이 지금 목록에 있나 — 목록에 없는 이름(옛 이름)은 미지정으로 센다. 분포 차트와 같다
  const known = useMemo(() => new Set(defectTypes.map((t) => t.label)), [defectTypes]);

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
    return out.sort((a, b) => String(b.it.일자 || '').localeCompare(String(a.it.일자 || '')));
  }, [panels]);

  const list = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return all.filter(({ p, it }) => {
      if (co !== 'all' && p.회사 !== co) return false;
      if (state === 'open' && it.완료) return false;
      if (state === 'done' && !it.완료) return false;
      if (type === NO_TYPE ? known.has(it.유형) : type && it.유형 !== type) return false;
      if (!kw) return true;
      return [p.프로젝트, p.호기, it.내용, it.작업자, it.검수자, it.하위]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(kw));
    });
  }, [all, co, state, type, known, q]);

  if (!canProduction(userProfile) && !isAdmin) return <Navigate to="/dashboard" replace />;

  const typeOptions = [
    { value: '', label: '유형 전체' },
    ...defectTypes.map((t) => ({ value: t.label, label: t.label })),
    { value: NO_TYPE, label: '유형 미지정' },
  ];
  const typeName = type === NO_TYPE ? '유형 미지정' : type || '전체 유형';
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
            {typeName}
            {co !== 'all' ? ` · ${co}` : ''} · <b>{list.length}건</b>
            {openN > 0 && <em> · 미조치 {openN}</em>}
          </span>
        </div>
        <button
          type="button"
          className="btn btn-primary qdef-lesson-btn"
          onClick={() => setLesson(-1)}
          disabled={list.length === 0}
        >
          <Icon name="image" className="btn-ic" />
          교육 화면으로 보기
        </button>
      </div>

      <div className="qdef-filters">
        <Select
          value={type}
          onChange={(v) => patch({ type: v })}
          options={typeOptions}
          className="qdef-type"
          ariaLabel="불량 유형"
        />
        <ViewSwitch
          options={[{ value: 'all', label: '전체' }, ...COMPANIES.map((c) => ({ value: c, label: c }))]}
          value={co}
          onChange={(v) => patch({ co: v })}
          ariaLabel="발주사"
        />
        <ViewSwitch options={STATES} value={state} onChange={(v) => patch({ st: v })} ariaLabel="조치 상태" />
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
                  <span className={`qdef-chip${x.it.유형 ? '' : ' is-none'}`}>{x.it.유형 || '유형 미지정'}</span>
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
                    {x.it.일자 || ''} · 작업 {x.it.작업자 || '—'} · 검수 {x.it.검수자 || '—'}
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
                    <td className="qdef-date">{x.it.일자 || ''}</td>
                    <td className="u-wrap">
                      <span className="qdef-co">{x.p.회사 || ''}</span>
                      {panelName(x.p)}
                    </td>
                    <td className="u-wrap">
                      {boxName(x)}
                      {x.n === 2 ? <span className="qdef-round">2차</span> : null}
                    </td>
                    <td className="u-wrap">{x.it.유형 || <span className="qdef-none">미지정</span>}</td>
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
          title={`${typeName}${co !== 'all' ? ` · ${co}` : ''}`}
          start={lesson}
          onClose={() => setLesson(null)}
        />
      )}
    </div>
  );
}
