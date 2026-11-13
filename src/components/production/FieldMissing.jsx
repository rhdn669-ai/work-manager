import { useEffect, useMemo, useState } from 'react';
import Icon from '../common/Icon';
import { subscribePurchaseItems } from '../../services/purchaseService';
import { fieldMissing } from '../../domain/outShort';

// 사무실 자재 화면 맨 위 — 현장 작업자가 「미입고」로 표시한 품목 (기록은 받았는데 실물이 없음).
// 줄을 누르면 그 호기·BOX 자재 체크로 간다. 사무실이 그 품목 수량을 고치면 저절로 빠진다
// (2026-11-13 대표님 「부족 알림은 어디로 전달 확인이 가능함?」 → 「자재 화면 맨 위 목록 + 자재 칸」)
const mmdd = (d) => (d ? String(d).slice(5, 10).replace('-', '.') : '');
const unitNo = (p) => {
  const m = /(\d{3})\s*$/.exec(String(p?.프로젝트 || ''));
  return m ? m[1] : String(p?.프로젝트 || '').slice(-6) || '호기';
};

export default function FieldMissing({ list, onOpen }) {
  const items = useMemo(() => fieldMissing(list), [list]);
  const [open, setOpen] = useState(false);
  const [master, setMaster] = useState([]);
  const need = items.length > 0;
  useEffect(() => (need ? subscribePurchaseItems(setMaster) : undefined), [need]);
  const byId = useMemo(() => Object.fromEntries(master.map((m) => [m.id, m])), [master]);
  if (!need) return null;
  return (
    <section className="fm-bar">
      <button type="button" className="fm-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Icon name="alert" />
        <span>
          현장 미입고 <b>{items.length}</b>건
        </span>
        <em>기록은 받았는데 현장에 실물이 없다고 표시한 품목</em>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} />
      </button>
      {open && (
        <ul className="fm-rows">
          {items.map(({ panel, box, row, got, need: n, by, at }) => {
            const m = row.itemId ? byId[row.itemId] : null;
            return (
              <li key={`${panel.id}|${box}|${row.id}`}>
                <button type="button" className="fm-row" onClick={() => onOpen(panel, box)}>
                  <span className="fm-where">
                    <b>{unitNo(panel)}호기</b> {box}
                  </span>
                  <span className="fm-item">
                    <b>{m?.name || row.name || '(이름 없음)'}</b>
                    <span>{[m?.spec || row.spec, m?.drawingNo || row.drawingNo].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="fm-qty">
                    받음 {got} / 필요 {n}
                  </span>
                  <span className="fm-who">
                    {by} · {mmdd(at)}
                  </span>
                  <Icon name="chevronRight" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
