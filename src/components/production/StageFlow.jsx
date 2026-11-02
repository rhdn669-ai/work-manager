import { Fragment } from 'react';
import Icon from '../common/Icon';
import { STAGE_TONE, stageLabel, needsShipCert } from '../../domain/production';
import '../../styles/production.css';

// BOX 단계가 어떤 순서로 흐르는지 — 생산현황·불량 화면 위쪽에 둔다 (2026-10-20 대표님
// 「자재중-자재완료 등 흐름을 상단에 표기」). 불량은 흐름 중 아무 때나 끼므로 따로 떼어 둔다.
// 자재중·자재완료는 「자재」 탭에서만 — 현황은 대기 다음 자재출고 (2026-10-30 대표님 「자재 건은 수량으로만」)
const FLOW = ['대기', '자재출고', '검수', '검수완료', '성적완료', '출고'];
// 현장 칸(LOCAL·MP·ROBOT)은 자재출고가 끝 — 초록 (2026-10-30 대표님 「이 순서 현장 전용껏도 표시해야지」)
const FIELD_FLOW = ['대기', '자재중', '자재완료', '자재출고'];

function Steps({ steps, last }) {
  return steps.map((s, i) => (
    <Fragment key={s}>
      {i > 0 && <Icon name="chevronRight" className="stage-flow-sep" />}
      <span className={`mx-tag mx-stage-tag is-${i === steps.length - 1 && last ? last : STAGE_TONE[s]}`}>
        {stageLabel({ key: s })}
      </span>
    </Fragment>
  ));
}

// company — 디에이치는 「성적완료」가 없다 (2026-11-02 대표님 「디에이치는 성적서 출고전 등록 과정 삭제」)
export default function StageFlow({ className = '', field = false, company = '' }) {
  const steps = needsShipCert(company) ? FLOW : FLOW.filter((s) => s !== '성적완료');
  const main = (
    <div className={`stage-flow ${field ? '' : className}`} aria-label="BOX 단계 순서">
      {field && <span className="stage-flow-label">BOX</span>}
      <Steps steps={steps} />
      <span className="stage-flow-bad">
        <span className="mx-tag mx-stage-tag is-bad">불량</span>
        발생시
      </span>
    </div>
  );
  if (!field) return main;
  return (
    <div className={`stage-flows ${className}`}>
      {main}
      <div className="stage-flow" aria-label="현장 단계 순서">
        <span className="stage-flow-label">현장</span>
        <Steps steps={FIELD_FLOW} last="done" />
      </div>
    </div>
  );
}
