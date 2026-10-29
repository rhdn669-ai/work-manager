import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import Icon from '../../components/common/Icon';
import Select from '../../components/common/Select';
import ViewSwitch from '../../components/common/ViewSwitch';
import { useAuth } from '../../contexts/useAuth';
import { canProduction } from '../../utils/workspace';
import { useArrived } from '../../utils/useArrived';
import { useFillHeight } from '../../utils/useFillHeight';
import { useDefectTypes } from '../../hooks/useDefectTypes';
import { subscribePanels } from '../../services/productionService';
import { BUPMOK, COMPANIES } from '../../domain/production';
import { normalizeBoxKeys } from '../../domain/boxes';
import { isDefect } from '../../domain/defectRule';
import { NO_TYPE } from '../../domain/defectTypes';
import '../../styles/quality.css';

// 불량 모아보기 — 품질보증 「불량 유형 분포」에서 유형을 누르면 그 유형의 불량을 한데 모아 본다
// (2026-10-29 대표님 「누르면 모아놓은 불량 볼수있는 페이지 만들고 이동 가능하게」).
// 원본은 생산현황 호기의 검수 1·2차 불량 항목 — 분포 차트가 세는 것과 같은 규칙(defectRule)이다.
const STATES = [
  { value: 'all', label: '전체' },
  { value: 'open', label: '미조치' },
  { value: 'done', label: '조치완료' },
];

export default function QualityDefectsPage() {
  const { userProfile, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [sp, setSp] = useSearchParams();
  const scrollRef = useFillHeight();
  const { take, has } = useArrived();
  const defectTypes = useDefectTypes();
  const [panels, setPanels] = useState([]);
  const [q, setQ] = useState('');
  useEffect(() => subscribePanels(take('panels', setPanels)), [take]);

  const type = sp.get('type') || '';
  const co = COMPANIES.includes(sp.get('co')) ? sp.get('co') : 'all';
  const state = STATES.some((s) => s.value === sp.get('st')) ? sp.get('st') : 'all';
  const patch = (o) => {
    const next = new URLSearchParams(sp);
    Object.entries(o).forEach(([k, v]) => (v && v !== 'all' ? next.set(k, v) : next.delete(k)));
    setSp(next, { replace: true });
  };

  // 유형 이름 → 지금 목록에 있는 이름인가. 목록에 없는 이름(옛 이름)은 미지정으로 센다 — 분포 차트와 같다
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
  const openN = list.filter((x) => !x.it.완료).length;

  return (
    <div className="page qdef-page">
      <div className="page-header">
        <button type="button" className="btn btn-sm btn-outline" onClick={() => navigate('/quality')}>
          <Icon name="chevronLeft" className="btn-ic" />
          품질보증
        </button>
        <h2>불량 모아보기</h2>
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
        <span className="qdef-count">
          <b>{list.length}건</b>
          {openN > 0 && <em>미조치 {openN}</em>}
        </span>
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
      ) : (
        <div className="table-scroll-x" ref={scrollRef}>
          <table className="table qdef-table">
            <colgroup>
              {/* 9칸 — 1340px 탭에서 내용 칸이 넉넉하게 (발주사는 호기 위, 작업·검수는 한 칸 두 줄) */}
              {['48px', '88px', '150px', '110px', '104px', null, '96px', '80px', '68px'].map((w, i) => (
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
              {list.map(({ key, p, n, box, it }, i) => {
                const photos = (it.사진 ? 1 : 0) + (it.조치사진 ? 1 : 0);
                return (
                  <tr key={key}>
                    <td className="col-no">{i + 1}</td>
                    <td className="qdef-date">{it.일자 || ''}</td>
                    <td className="u-wrap">
                      <span className="qdef-co">{p.회사 || ''}</span>
                      {[p.프로젝트, p.호기].filter(Boolean).join(' ')}
                    </td>
                    <td className="u-wrap">
                      {box}
                      {it.하위 ? ` · ${it.하위}` : ''}
                      {n === 2 ? <span className="qdef-round">2차</span> : null}
                    </td>
                    <td className="u-wrap">{it.유형 || <span className="qdef-none">미지정</span>}</td>
                    <td className="u-wrap">
                      {it.내용 || (it.사진 ? '(사진 불량)' : '')}
                      {photos > 0 && <span className="qdef-photo">사진 {photos}</span>}
                    </td>
                    <td className="u-wrap qdef-people">
                      <span>{it.작업자 || '—'}</span>
                      <span>{it.검수자 || ''}</span>
                    </td>
                    <td>
                      <span className={`qdef-state ${it.완료 ? 'is-done' : 'is-open'}`}>
                        {it.완료 ? '조치완료' : '미조치'}
                      </span>
                    </td>
                    <td className="col-action">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() =>
                          navigate(
                            `/production/defects?panel=${p.id}&box=${encodeURIComponent(box)}${
                              it.하위 ? `&sub=${encodeURIComponent(it.하위)}` : ''
                            }`,
                          )
                        }
                        title="품질검수에서 이 불량 열기"
                      >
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
    </div>
  );
}
