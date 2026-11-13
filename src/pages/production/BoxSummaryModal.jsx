import { useNavigate } from 'react-router-dom';
import Modal from '../../components/common/Modal';
import Icon from '../../components/common/Icon';
import {
  boxMat,
  boxMatDate,
  boxStage,
  matOut,
  noMatOut,
  isLiteBox,
  shipPhotoCount,
  shipCertKeys,
  needsShipCert,
  boxNoDefectChecked,
  boxStageDates,
  stageLabel,
  stageTone,
  boxOut,
  boxShipBlock,
  shipTargetsOf,
  STAGE_TONE,
} from '../../domain/production';
import { isDefect } from '../../domain/defectRule';
import { fmtShort, getToday } from '../../utils/dateUtils';
import { updatePanel } from '../../services/productionService';
import { useDialog } from '../../components/common/useDialog';

// BOX 요약 창 — 생산현황에서 BOX 단계 칸을 누르면 (2026-10-20 생산 메뉴 분리 · 명세 4-3).
// 자재 날짜 · 자재 출고 · 불량 건수 · 출고사진을 한눈에 보고, 고칠 일은 자재·불량 메뉴로 넘긴다.
const MAT_ROWS = [
  ['판금', '판금'],
  ['자재 사급', '자재_사급'],
  ['자재 도급', '자재_도급'],
];

export default function BoxSummaryModal({
  panel: p,
  box,
  matItems = null,
  canEdit = false,
  checkerName = '',
  onClose,
  onShip,
}) {
  const navigate = useNavigate();
  const { toast, confirm } = useDialog();
  const stage = boxStage(p, box, matItems);
  const mat = boxMat(p, box);
  const dates = boxMatDate(p, box);
  const out = matOut(p, box);
  const lite = isLiteBox(p.회사, box);
  // LOCAL 은 자재뿐 — 불량·출고사진이 없다. 준비작업은 불량은 보고 성적서는 없다 (2026-10-30 대표님)
  const noDefect = lite || box === 'LOCAL';
  const noShip = noDefect || box === 'MP' || box === '준비작업';
  const stageDates = boxStageDates(p, box);
  // BOX 출고 — 성적서 BOX 와 준비작업만. 저장은 뒤에서, 실패할 때만 알린다
  // (2026-10-30 대표님 「여기서 판넬 출고 처리 개별로 할수있게」)
  const canShip = shipTargetsOf(p).includes(box);
  const shipped = boxOut(p, box);
  const block = boxShipBlock(p, box);
  const fail = () => toast('출고 저장 실패. 다시 시도해 주세요', 'error', 0);
  // forced — 검수완료·성적서 없이 끝내는 강제종결. 출고 기록에 표시를 남긴다
  // (2026-11-03 대표님 「출고위에 강제종결버튼 생성」)
  const shipBox = async (forced = false) => {
    if (
      forced &&
      !(await confirm(`${box} 를 강제종결할까요?
${block}
그래도 출고로 처리합니다.`))
    )
      return;
    const next = {
      ...(p.박스출고 || {}),
      [box]: { at: getToday(), by: checkerName, ...(forced ? { 강제종결: true } : {}) },
    };
    updatePanel(p.id, { 박스출고: next }).catch(fail);
    // 마지막 BOX 까지 나갔으면 호기 전체 출고를 묻는다
    if (!p.출고완료 && shipTargetsOf(p).every((b) => next[b])) {
      const ok = await confirm(
        `${p.프로젝트 || '이 호기'} 의 BOX 가 모두 출고되었습니다. 호기를 출고완료로 처리할까요?`,
      );
      if (ok) updatePanel(p.id, { 출고완료: true, 출고완료일: getToday(), 출고완료자: checkerName }).catch(fail);
    }
  };
  const unshipBox = async () => {
    const msg = p.출고완료
      ? `${box} 출고를 취소하면 호기 출고완료도 풀립니다. 취소할까요?`
      : `${box} 출고를 취소할까요?`;
    if (!(await confirm(msg))) return;
    const next = { ...(p.박스출고 || {}) };
    delete next[box];
    updatePanel(p.id, {
      박스출고: next,
      ...(p.출고완료 ? { 출고완료: false, 출고완료일: '', 출고완료자: '' } : {}),
    }).catch(fail);
  };
  const items = [1, 2].flatMap((r) => p.검수?.[`차${r}`]?.공정비고?.[box]?.항목 || []).filter(isDefect);
  const open = items.filter((it) => !it.완료).length;
  const ships = shipPhotoCount(p, box);
  const go = (path) => {
    onClose();
    navigate(path);
  };
  const label = stageLabel(stage);

  return (
    <Modal isOpen onClose={onClose} title={`${p.프로젝트 || '호기'} · ${box}`}>
      <div className="bsum">
        <div className="bsum-stage">
          단계 <span className={`mx-tag mx-stage-tag is-${stageTone(p.회사, box, stage)}`}>{label}</span>
        </div>
        {/* 단계별 일자 — 기록이 없는 단계는 「—」 (2026-10-30 대표님 「안에 단계별 일자 다 보이게」) */}
        <section className="bsum-sec">
          <h4>단계별 일자</h4>
          <dl className="bsum-list">
            {stageDates.map((r) => (
              <div key={r.key}>
                <dt>{stageLabel({ key: r.key })}</dt>
                <dd className={r.date ? 'is-on' : ''}>{r.date ? fmtShort(r.date) : '—'}</dd>
              </div>
            ))}
          </dl>
        </section>
        {/* 이동 단추는 그 칸 제목 옆에 (2026-10-30 대표님 「각 위치 쪽으로」) */}
        <section className="bsum-sec">
          <div className="bsum-head">
            <h4>자재</h4>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => go(`/production/materials?tab=check&panel=${p.id}&box=${encodeURIComponent(box)}`)}
            >
              <Icon name="archive" className="btn-ic" />
              자재체크 이동
            </button>
          </div>
          <dl className="bsum-list">
            {MAT_ROWS.map(([name, k]) => (
              <div key={k}>
                <dt>{name}</dt>
                <dd className={mat[k] ? 'is-on' : ''}>{mat[k] ? fmtShort(dates[k]) || '완료' : '—'}</dd>
              </div>
            ))}
            <div>
              <dt>자재 출고</dt>
              <dd className={out ? (out.short > 0 ? 'is-short' : 'is-on') : ''}>
                {noMatOut(p, box)
                  ? '이 호기는 없음'
                  : out
                    ? `${fmtShort(out.at)}${out.short > 0 ? ` · ${out.short}종 모자람` : ''}`
                    : '—'}
              </dd>
            </div>
          </dl>
        </section>
        {!noDefect && (
          <section className="bsum-sec">
            <div className="bsum-head">
              <h4>불량</h4>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => go(`/production/defects?tab=register&panel=${p.id}&box=${encodeURIComponent(box)}`)}
              >
                <Icon name="alert" className="btn-ic" />
                불량 이동
              </button>
            </div>
            <dl className="bsum-list">
              <div>
                <dt>안 끝난 불량</dt>
                <dd className={open > 0 ? 'is-bad' : ''}>{open}건</dd>
              </div>
              <div>
                <dt>전체 / 확인</dt>
                <dd>
                  {items.length}건 / {items.length - open}건
                </dd>
              </div>
              <div>
                <dt>불량 없음</dt>
                <dd className={boxNoDefectChecked(p.검수, box) ? 'is-on' : ''}>
                  {boxNoDefectChecked(p.검수, box) ? '체크함' : '—'}
                </dd>
              </div>
            </dl>
          </section>
        )}
        {!noShip && (
          <section className="bsum-sec">
            <h4>출고사진</h4>
            <div className="bsum-ship">
              <span>
                {needsShipCert(p.회사) &&
                  `${shipCertKeys(p, box).length ? `성적서 ${shipCertKeys(p, box).length}쪽` : '성적서 없음'} · `}
                사진 {ships}장
              </span>
              <button type="button" className="btn btn-sm btn-outline" onClick={onShip}>
                <Icon name="image" className="btn-ic" />
                보기 · 등록
              </button>
            </div>
          </section>
        )}
        {canShip && (
          <section className="bsum-sec">
            <h4>출고</h4>
            <div className="bsum-ship">
              <span className={shipped ? 'bsum-ship-on' : 'bsum-ship-off'}>
                {shipped
                  ? `${fmtShort(shipped.at)}${shipped.by ? ` · ${shipped.by}` : ''} ${shipped.강제종결 ? '강제종결' : '출고'}`
                  : block || '출고 가능'}
              </span>
            </div>
          </section>
        )}
        {/* 출고가 이 창의 주 동작 — 아래 단추 줄에 가로로 꽉 차게 하나만 (「출고로 명칭 변경하고 가로 길게」) (2026-10-30 대표님 「버튼이 필수적이지 않는 위치나 느낌」) */}
        {canShip && canEdit && (
          <div className="modal-actions bsum-actions">
            {shipped ? (
              <button type="button" className="btn btn-outline btn-full" onClick={unshipBox}>
                출고 취소
              </button>
            ) : (
              <>
                {/* 강제종결 — 출고가 막혔을 때만, 출고 위에 (2026-11-03 대표님) */}
                {!!block && (
                  <button type="button" className="btn btn-outline btn-full" onClick={() => shipBox(true)}>
                    강제종결
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-full"
                  disabled={!!block}
                  onClick={() => shipBox()}
                  title={block}
                >
                  <Icon name="check" className="btn-ic" />
                  출고
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
