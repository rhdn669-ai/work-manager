import { useEffect, useMemo, useState } from 'react';
import Icon from '../common/Icon';
import { useDialog } from '../common/useDialog';
import { subscribePurchaseItems } from '../../services/purchaseService';
import { updatePanel } from '../../services/productionService';
import { patchOut, toggleDiff } from '../../domain/outShort';
import { getToday } from '../../utils/dateUtils';

// 공용 아이디 「출고 부족 자재」 — 출고한 BOX 를 현장에서 실물로 확인하고 종결한다.
//   · 모자라면 「부족 알림 보내기」 — 사무실 생산현황 자재 칸에 「현장 요청」이 뜬다
//   · 품목은 접어 두면 «전부 맞음», 펼치면 줄마다 「다름」(기록은 받았는데 실물이 없음)
//   · 모자란 것도 다름도 없으면 「종결」 — 목록에서 빠지고 자재 칸에 「종결」
// (2026-11-13 대표님 「모자란 수량 일때는 확인 버튼, 전부 입고 됐을때는 종결 버튼」 ·
//  「품목 접기 펼치기로 개별 품목 다름 체크방식 접은상태는 전부체크되는걸로」)
const mmdd = (d) => (d ? String(d).slice(5, 10).replace('-', '.') : '');
// 「YS-TEPS0926467」 → 「467」 — 현장은 호기를 끝 세 자리로 부른다 (WorkerTasks 와 같은 규칙)
const unitNo = (p) => {
  const m = /(\d{3})\s*$/.exec(String(p?.프로젝트 || ''));
  return m ? m[1] : String(p?.프로젝트 || '').slice(-6) || '호기';
};

export default function OutShortList({ list, ready, worker, onHome }) {
  const { toast, confirm } = useDialog();
  // 품명·규격은 품목 마스터가 최신이다 — BOM 줄에 남은 옛 글자보다 먼저 쓴다
  const [master, setMaster] = useState([]);
  useEffect(() => subscribePurchaseItems(setMaster), []);
  const byId = useMemo(() => Object.fromEntries(master.map((m) => [m.id, m])), [master]);
  const [open, setOpen] = useState({}); // 펼친 BOX — 「호기id|BOX」
  const [busy, setBusy] = useState('');
  const nameOf = (r) => {
    const m = r.itemId ? byId[r.itemId] : null;
    return {
      name: m?.name || r.name || '(이름 없음)',
      sub: [m?.spec || r.spec, m?.drawingNo || r.drawingNo].filter(Boolean).join(' · '),
    };
  };
  const shortKinds = list.reduce((n, u) => n + u.boxes.reduce((a, b) => a + b.shortN, 0), 0);
  const boxN = list.reduce((n, u) => n + u.boxes.length, 0);

  async function save(panel, box, fn, done) {
    const map = patchOut(panel, box, fn);
    if (!map) return;
    const k = `${panel.id}|${box}`;
    setBusy(k);
    try {
      await updatePanel(panel.id, { 자재출고: map });
      if (done) toast(done, 'success', 0);
    } catch (err) {
      console.error(err);
      toast('저장하지 못했습니다. 다시 눌러 주세요.', 'error', 0);
    } finally {
      setBusy('');
    }
  }
  const stamp = () => ({ at: getToday(), by: worker || '' });
  const where = (p, box) => `${unitNo(p)}호기 ${box}`;

  async function close(p, box) {
    const ok = await confirm({
      title: '자재 종결',
      message: `${where(p, box)} 자재를 실물로 모두 확인했나요?\n종결하면 이 목록에서 빠집니다.`,
    });
    if (ok) save(p, box, (cur) => ({ ...cur, 종결: stamp() }), `${where(p, box)} 자재를 종결했습니다`);
  }

  // 수량은 「받음 / 필요」 한 덩어리로 — 세 칸으로 벌려 두면 펼친 줄이 두 줄로 꺾였다 (2026-11-13 대표님 「깔끔하게」)
  const qty = (need, got, short) => (
    <div className={`os-qty${short > 0 ? ' is-short' : ''}`}>
      <span className="os-qty-num">
        <b>{got}</b>
        <span>/ {need}</span>
      </span>
      <span className="os-qty-cap">{short > 0 ? `${short}개 부족` : '받음 / 필요'}</span>
    </div>
  );

  return (
    <div className="os-page">
      <header className="os-head">
        <button type="button" className="btn btn-sm btn-outline" onClick={onHome}>
          <Icon name="chevronLeft" className="btn-ic" />홈
        </button>
        <div className="os-title">
          <h2>출고 부족 자재</h2>
          <p>
            {!ready
              ? '불러오는 중…'
              : boxN > 0
                ? `확인할 BOX ${boxN}개${shortKinds > 0 ? ` · 부족 ${shortKinds}종` : ''}`
                : '확인할 BOX가 없습니다'}
          </p>
        </div>
      </header>

      {ready && boxN === 0 && (
        <div className="wt-clear">
          <Icon name="check" />
          <b>맡은 BOX를 모두 종결했습니다</b>
          <span>내가 맡은 BOX에 자재가 출고되면 여기에 나타납니다.</span>
        </div>
      )}

      <div className="os-list">
        {list.map(({ panel, boxes }) => (
          <section key={panel.id} className="os-unit">
            <div className="os-unit-head">
              <b>{unitNo(panel)}</b>
              <span className="os-unit-word">호기</span>
              <span className="os-unit-proj">{panel.프로젝트}</span>
              {panel.회사 && <span className="os-unit-co">{panel.회사}</span>}
            </div>
            {boxes.map(({ box, out, rows, shortN, diffN, requested }) => {
              const k = `${panel.id}|${box}`;
              const isOpen = !!open[k];
              const shown = isOpen ? rows : rows.filter((x) => x.short > 0 || x.diff);
              const needs = shortN > 0 || diffN > 0;
              return (
                <div key={box} className="os-box">
                  <div className="os-box-head">
                    <span className="os-box-name">{box}</span>
                    <span className="os-box-out">{mmdd(out.at)} 출고</span>
                    {needs ? (
                      <span className="os-box-n">
                        {[shortN > 0 && `${shortN}종 부족`, diffN > 0 && `다름 ${diffN}`].filter(Boolean).join(' · ')}
                      </span>
                    ) : (
                      <span className="os-box-n is-ok">모두 받음</span>
                    )}
                  </div>
                  {/* 펼쳤을 때만 — 실물이 없는 줄에 「다름」. 접어 두면 모자란 줄·다름 줄만 보인다 */}
                  {isOpen && <p className="os-hint">받음으로 적혔는데 실물이 없는 품목만 「다름」을 눌러 주세요.</p>}
                  {shown.length > 0 && (
                    <ul className="os-rows">
                      {shown.map(({ row, need, got, short, diff }) => {
                        const n = nameOf(row);
                        return (
                          <li key={row.id} className={`os-row${diff ? ' is-diff' : ''}`}>
                            <div className="os-row-name">
                              <b>{n.name}</b>
                              {n.sub && <span>{n.sub}</span>}
                              {diff && <em>실물 다름 · 사무실 확인 중</em>}
                            </div>
                            {qty(need, got, short)}
                            {/* 받은 것으로 적힌 줄만 「다름」을 줄 수 있다 — 0 인 줄은 이미 부족으로 잡힌다 */}
                            {isOpen &&
                              (got > 0 ? (
                                <button
                                  type="button"
                                  className={`os-diff${diff ? ' is-on' : ''}`}
                                  aria-pressed={diff}
                                  disabled={busy === k}
                                  onClick={() =>
                                    save(panel, box, (cur) => toggleDiff(cur, row.id, got, worker || '', getToday()))
                                  }
                                >
                                  {diff && <Icon name="check" />}
                                  다름
                                </button>
                              ) : (
                                <span className="os-diff-gap" aria-hidden="true" />
                              ))}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {rows.length > 0 && (
                    <button
                      type="button"
                      className="os-fold"
                      aria-expanded={isOpen}
                      onClick={() => setOpen((o) => ({ ...o, [k]: !o[k] }))}
                    >
                      {isOpen ? '품목 접기' : `전체 품목 ${rows.length}종 보기`}
                      <Icon name={isOpen ? 'chevronUp' : 'chevronDown'} />
                    </button>
                  )}
                  <div className="os-box-foot">
                    {needs ? (
                      requested ? (
                        <span className="os-sent">
                          <Icon name="check" /> 사무실에 부족 알림 보냄 · {mmdd(out.요청?.at)}
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-danger os-act"
                          disabled={busy === k}
                          onClick={() =>
                            save(
                              panel,
                              box,
                              (cur) => ({ ...cur, 요청: stamp() }),
                              `${where(panel, box)} 부족 알림을 사무실에 보냈습니다`,
                            )
                          }
                        >
                          부족 알림 보내기
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        className="btn btn-primary os-act"
                        disabled={busy === k}
                        onClick={() => close(panel, box)}
                      >
                        <Icon name="check" className="btn-ic" />
                        실물 확인 완료 · 종결
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
