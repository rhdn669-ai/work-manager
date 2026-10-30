import { Fragment } from 'react';
import Icon from '../common/Icon';
import { STAGE_TONE, stageLabel } from '../../domain/production';
import '../../styles/production.css';

// BOX 단계가 어떤 순서로 흐르는지 — 생산현황·불량 화면 위쪽에 둔다 (2026-10-20 대표님
// 「자재중-자재완료 등 흐름을 상단에 표기」). 불량은 흐름 중 아무 때나 끼므로 따로 떼어 둔다.
const FLOW = ['대기', '자재중', '자재완료', '자재출고', '검수', '검수완료', '성적완료', '출고', '출하'];

export default function StageFlow({ className = '' }) {
  return (
    <div className={`stage-flow ${className}`} aria-label="BOX 단계 순서">
      {FLOW.map((s, i) => (
        <Fragment key={s}>
          {i > 0 && <Icon name="chevronRight" className="stage-flow-sep" />}
          <span className={`mx-tag mx-stage-tag is-${STAGE_TONE[s]}`}>{stageLabel({ key: s })}</span>
        </Fragment>
      ))}
      <span className="stage-flow-bad">
        <span className="mx-tag mx-stage-tag is-bad">불량</span>
        발생시
      </span>
    </div>
  );
}
