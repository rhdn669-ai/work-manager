import { useEffect, useMemo, useState } from 'react';
import Icon from '../common/Icon';
import { subscribePurchaseItems } from '../../services/purchaseService';

// 공용 아이디 「출고 부족 자재」 — 자재는 출고했는데 아직 모자란 품목만, 휴대폰 한 손 크기로 본다.
// 보기만 한다(체크·수정 없음). 출고 전(작업 중) 호기만 나온다
// (2026-11-13 대표님 「출고 한 자재 부족한 호기가 있을때 작업자가 0000으로 로그인해서 한눈에」).
const mmdd = (d) => (d ? String(d).slice(5, 10).replace('-', '.') : '');
// 「YS-TEPS0926467」 → 「467」 — 현장은 호기를 끝 세 자리로 부른다 (WorkerTasks 와 같은 규칙)
const unitNo = (p) => {
  const m = /(\d{3})\s*$/.exec(String(p?.프로젝트 || ''));
  return m ? m[1] : String(p?.프로젝트 || '').slice(-6) || '호기';
};

export default function OutShortList({ list, ready, onHome }) {
  // 품명·규격은 품목 마스터가 최신이다 — BOM 줄에 남은 옛 글자보다 먼저 쓴다
  const [master, setMaster] = useState([]);
  useEffect(() => subscribePurchaseItems(setMaster), []);
  const byId = useMemo(() => Object.fromEntries(master.map((m) => [m.id, m])), [master]);
  const nameOf = (r) => {
    const m = r.itemId ? byId[r.itemId] : null;
    return {
      name: m?.name || r.name || '(이름 없음)',
      sub: [m?.spec || r.spec, m?.drawingNo || r.drawingNo].filter(Boolean).join(' · '),
    };
  };
  const kinds = list.reduce((n, u) => n + u.boxes.reduce((a, b) => a + b.rows.length, 0), 0);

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
              : list.length > 0
                ? `호기 ${list.length}대 · 품목 ${kinds}종이 모자랍니다`
                : '모자란 자재가 없습니다'}
          </p>
        </div>
      </header>

      {ready && list.length === 0 && (
        <div className="wt-clear">
          <Icon name="check" />
          <b>맡은 BOX의 출고 자재가 모두 들어와 있습니다</b>
          <span>내가 맡은 BOX에 출고했는데 모자란 품목이 생기면 여기에 나타납니다.</span>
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
            {boxes.map(({ box, out, rows }) => (
              <div key={box} className="os-box">
                <div className="os-box-head">
                  <span className="os-box-name">{box}</span>
                  <span className="os-box-out">{mmdd(out.at)} 출고</span>
                  <span className="os-box-n">{rows.length}종 부족</span>
                </div>
                <ul className="os-rows">
                  {rows.map(({ row, need, got, short }) => {
                    const n = nameOf(row);
                    return (
                      <li key={row.id} className="os-row">
                        <div className="os-row-name">
                          <b>{n.name}</b>
                          {n.sub && <span>{n.sub}</span>}
                        </div>
                        <dl className="os-row-qty">
                          <div>
                            <dt>필요</dt>
                            <dd>{need}</dd>
                          </div>
                          <div>
                            <dt>받음</dt>
                            <dd>{got}</dd>
                          </div>
                          <div className="is-short">
                            <dt>부족</dt>
                            <dd>{short}</dd>
                          </div>
                        </dl>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
