import { Fragment } from 'react';
import ProjectName from '../../components/common/ProjectName';
import Icon from '../../components/common/Icon';
import { variantLabelOf } from '../../domain/panelBom';
import {
  materialBoxesOf,
  fieldBoxesOf,
  boxMatStage,
  noMatCheck,
  SHEET_GROUPS,
  SHEET_GROUP_HINT,
  sheetOut,
  SHEET_WITH_BOX,
} from '../../domain/production';

// 생산현황 「자재」 탭 — 호기 × BOX 자재 단계 (2026-10-30 대표님 「생산현황 안에서 자재 현황 탭」).
// 생산현황 표와 같은 꼴로, 칸에는 단계 하나 — 자재중이면 모자란 줄 수(빨간 숫자), 자재완료·자재출고는 그날.
// 메티스 현장(LOCAL·MP·ROBOT)은 생산현황 표에서 빼고 여기서만 본다. 칸을 누르면 그 호기·BOX 자재 체크로.
const MAT_FLOW = ['대기', '자재중', '자재완료', '자재출고']; // 「출하」는 뺐다 (2026-10-30 대표님 「출하 삭제」)
const TONE = { 대기: 'wait', 자재중: 'mat', 자재완료: 'mat', 자재출고: 'done', 종결: 'done' };

const yymmdd = (d) => {
  const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1].slice(2)}.${m[2]}.${m[3]}` : '';
};

export function MatFlow() {
  return (
    <div className="stage-flow" aria-label="자재 단계 순서">
      {MAT_FLOW.map((s, i) => (
        <Fragment key={s}>
          {i > 0 && <Icon name="chevronRight" className="stage-flow-sep" />}
          <span className={`mx-tag mx-stage-tag is-${TONE[s]}`}>{s}</span>
        </Fragment>
      ))}
    </div>
  );
}

// ROBOT 은 판금도 자재 출고 때 함께 나간다 — 머리글에 적어 둔다 (2026-11-02 대표님 「로봇 자재 출고 처리시 판금 포함 문구」)
const sheetNote = (b) => (SHEET_WITH_BOX.includes(b) ? <span className="mx-th-note">판금 포함</span> : null);

// 판금 묶음 칸 — 나갔으면 「출고」와 그날, 아니면 받은 만큼 대기·자재중·자재완료 + 모자란 줄 수
function sheetStage(p, g, s) {
  const out = sheetOut(p, g);
  if (out) return { key: '출고', tone: 'done', date: out.at, n: s?.short ?? out.short ?? 0 };
  if (!s) return null;
  if (s.short === 0) return { key: '자재완료', tone: 'mat', n: 0 };
  return { key: s.got > 0 ? '자재중' : '대기', tone: s.got > 0 ? 'mat' : 'wait', n: s.short };
}

export default function MaterialStageMatrix({
  panels,
  company,
  materials = {},
  shortBox = {},
  outFlag = {},
  sheet = {},
  onMaterials,
  onSheet,
}) {
  const boxes = materialBoxesOf(company);
  const field = fieldBoxesOf(company).filter((b) => boxes.includes(b));
  const rest = boxes.filter((b) => !field.includes(b));
  return (
    <div className="mx-wrap card editmode-off">
      <table className="mx-table mx-mat-table">
        <thead>
          <tr className="mx-group-row">
            <th scope="col" className="mx-sticky" colSpan={4}>
              기본
            </th>
            {field.length > 0 && (
              <th scope="col" colSpan={field.length} className="mx-stage-th">
                현장
              </th>
            )}
            {rest.map((b) => (
              <th scope="col" key={b} className="mx-stage-th">
                {b}
              </th>
            ))}
            {/* 판금은 BOX 와 따로 두 묶음으로 내보낸다 — 맨 오른쪽에 (2026-10-30 「로컬, 박스 출하일 표시」 · 2026-11-02 대표님 「판금 을 제일 우측으로」) */}
            <th scope="col" colSpan={SHEET_GROUPS.length} className="mx-stage-th">
              판금
            </th>
          </tr>
          <tr className="mx-sub-row">
            <th scope="col" className="mx-sticky col-no">
              No
            </th>
            <th scope="col" className="mx-sticky mx-c1">
              프로젝트
            </th>
            <th scope="col" className="mx-tight mx-col-dir">
              정역
            </th>
            <th scope="col" className="mx-tight mx-col-mat">
              자재
            </th>
            {field.map((b) => (
              <th scope="col" key={b} className="mx-stage-th mx-box-start">
                {b}
                {sheetNote(b)}
              </th>
            ))}
            {rest.map((b) => (
              <th scope="col" key={b} className="mx-stage-th mx-box-start">
                자재
                {sheetNote(b)}
              </th>
            ))}
            {SHEET_GROUPS.map((g) => (
              <th scope="col" key={g} className="mx-stage-th mx-box-start" title={SHEET_GROUP_HINT[g]}>
                {g}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {panels.length === 0 && (
            <tr>
              <td colSpan={4 + SHEET_GROUPS.length + boxes.length} className="mx-cell mx-mat-empty">
                호기가 없습니다
              </td>
            </tr>
          )}
          {panels.map((p, i) => (
            <tr
              key={p.id}
              className={p.overallStatus === '출고완료' || p.overallStatus === '출고숨김' ? 'mx-shipped' : ''}
            >
              <td className="mx-sticky col-no">
                <span className="no-num">{i + 1}</span>
              </td>
              <td className="mx-sticky mx-c1 mx-proj">
                <div className="mx-proj-wrap">
                  <ProjectName name={p.프로젝트} className="mx-proj-name" />
                </div>
              </td>
              <td className="mx-cell mx-dir">
                {p.정역 ? (
                  <span className={`dir-badge ${p.정역 === '정' ? 'jung' : 'yeok'}`}>{p.정역}</span>
                ) : (
                  <span className="mx-cell-empty">·</span>
                )}
              </td>
              <td className="mx-cell mx-jaje mx-variant">
                {variantLabelOf(p) ? (
                  <span className="mx-variant-badge">{variantLabelOf(p)}</span>
                ) : (
                  <span className="mx-cell-empty">·</span>
                )}
              </td>
              {boxes.map((b) => {
                // 메티스 짝수 ROBOT·MP·LOCAL 은 자재 체크를 안 한다 — 빗금
                if (noMatCheck(p, b))
                  return <td key={b} className="mx-cell mx-box-start mx-matout is-off" title={`이 호기는 ${b} 없음`} />;
                let st = boxMatStage(p, b, materials[p.id]?.[b]);
                // BOM 으로 셌을 때 모자란 줄이 없으면 자재완료 — 판금·사급·도급 세 묶음을 다 기다리면
                // 정방향 LOCAL 처럼 사급·도급 줄이 「역만」인 BOX 가 영영 자재중이었다
                // (2026-10-30 대표님 「정방향 로컬 셀게 없는데 자재중 떠있음」)
                if (st.key === '자재중' && shortBox[p.id] && !shortBox[p.id][b]) st = { key: '자재완료', date: '' };
                // 어느 단계든 모자란 줄 수 — 출고한 BOX 도 (2026-10-30 대표님 「여기도 출고된것 부족 수량 빨간동그라미」)
                const n = shortBox[p.id]?.[b] || 0;
                // 현장 확인 — 작업자가 실물을 보고 종결했으면 「종결」, 부족 알림·실물 다름이 있으면 「현장 요청」
                // (2026-11-13 대표님 「종결 된 호기는 부족자재에 안뜨게」 · 「실물은 없는 문제」)
                const flag = outFlag[p.id]?.[b];
                if (flag === 'closed') st = { ...st, key: '종결' };
                const date = yymmdd(st.date);
                return (
                  <td
                    key={b}
                    className="mx-cell mx-stage mx-box-start"
                    onClick={() => onMaterials(p.id, b)}
                    title={`${b} — ${st.key}${n ? ` · ${n}줄 모자람` : ''}${flag === 'request' ? ' · 현장 요청' : ''}${date ? ` · ${date}` : ''} (눌러서 자재 체크)`}
                  >
                    {/* 현황 탭과 같은 꼴 — 태그는 단계, 그 아래 그날 (2026-10-30 대표님 「생산현황처럼 현 상태 아래 일자」) */}
                    <span className={`mx-tag mx-stage-tag is-${TONE[st.key]}`}>
                      {st.key}
                      {n > 0 && <b className="mx-short-n">{n}</b>}
                    </span>
                    {/* 행 높이(53px)를 지키려고 요청이 있으면 날짜 줄 자리에 적는다 — 날짜는 말풍선(title)에 남는다 */}
                    {flag === 'request' ? (
                      <span className="mx-stage-date mx-field-req">현장 요청</span>
                    ) : (
                      st.date && <span className="mx-stage-date">{String(st.date).slice(5, 10).replace('-', '.')}</span>
                    )}
                  </td>
                );
              })}
              {SHEET_GROUPS.map((g) => {
                const st = sheetStage(p, g, sheet[p.id]?.[g]);
                // 출고 끝난 호기는 세지 않는다(BOM 을 안 읽음) — 빈 칸
                if (!st && !sheet[p.id])
                  return (
                    <td key={g} className="mx-cell mx-box-start">
                      <span className="mx-cell-empty">·</span>
                    </td>
                  );
                // 그 묶음에 판금 줄이 없는 호기 — 빗금
                if (!st)
                  return (
                    <td key={g} className="mx-cell mx-box-start mx-matout is-off" title={`이 호기는 ${g} 판금 없음`} />
                  );
                return (
                  <td
                    key={g}
                    className="mx-cell mx-stage mx-box-start"
                    onClick={() => onSheet?.(p.id)}
                    title={`${SHEET_GROUP_HINT[g]} — ${st.key}${st.n ? ` · ${st.n}줄 모자람` : ''}${st.date ? ` · ${yymmdd(st.date)}` : ''} (눌러서 판금 출고)`}
                  >
                    <span className={`mx-tag mx-stage-tag is-${st.tone}`}>
                      {st.key}
                      {st.n > 0 && <b className="mx-short-n">{st.n}</b>}
                    </span>
                    {st.date && <span className="mx-stage-date">{String(st.date).slice(5, 10).replace('-', '.')}</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
