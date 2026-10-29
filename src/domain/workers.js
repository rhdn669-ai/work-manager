import { isDefect } from './defectRule';

// 작업자 명단과 불량 «조치 흐름» — 화면과 떨어진 규칙만 모은다 (2026-09-28 대표님 인터뷰).
//
// 흐름
//   검수자(개인 계정)  불량을 등록하며 작업자를 고른다            항목.작업자
//   작업자(공용 아이디) 조치 사진을 올리고 「조치 완료」            항목.확인대기 = true
//   검수자             사진을 보고 「확인」 → 완료                  항목.완료 = true
//                      또는 「다시」(사유) → 작업자에게 되돌림       항목.다시 = { 사유, 일자, 확인자 }
//
// 「완료」는 예전과 같은 뜻(다 끝남)으로 둔다 — 박스 상태·부적합 실적 연동이 이 칸을 보므로,
// 작업자가 조치만 한 상태(확인대기)는 아직 완료가 아니다.
// 작업자가 지정되지 않은 옛 불량은 이 흐름을 타지 않는다(대표님 「이미 지난건 생략」).

// ── 불량 한 건의 고유 번호 (2026-09-28 잔상 검토 D1·D2) ──
// 예전에는 「몇 번째 줄」로 가리켰다. 앞 줄을 지우면 뒤가 밀려, 화면에는 지운 불량의 글자가 남고
// 작업자가 올린 조치 사진이 다른 불량에 붙을 수 있었다. 이제 불량마다 번호를 달고 번호로 찾는다.
// 번호가 없는 옛 불량만 순번으로 찾는다.
export function newDefectId() {
  return `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** 목록에서 그 불량의 자리 — 번호가 있으면 번호로, 없으면 순번. 못 찾으면 -1 */
export function defectIndex(items, { id, index } = {}) {
  const list = Array.isArray(items) ? items : [];
  if (id) return list.findIndex((x) => x?.id === id);
  return Number.isInteger(index) && index >= 0 && index < list.length ? index : -1;
}

/** 명단 정리 — 이름 앞뒤 공백, 빈 이름·같은 이름 겹침 제거. 순서는 넣은 순서 */
export function cleanRoster(list) {
  const seen = new Set();
  const out = [];
  for (const w of Array.isArray(list) ? list : []) {
    const name = String(w?.name || '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({ id: w.id || name, name, active: w.active !== false });
  }
  return out;
}

/** 고를 수 있는 사람 — 사용 중인 사람만, 가나다순 */
export function activeWorkers(list) {
  return cleanRoster(list)
    .filter((w) => w.active)
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}

/** 명단에 새 이름 — 이미 있으면(퇴사 포함) 그 사람을 다시 사용 중으로 */
export function addWorker(list, name) {
  const n = String(name || '').trim();
  if (!n) return cleanRoster(list);
  const cur = cleanRoster(list);
  const hit = cur.find((w) => w.name === n);
  if (hit) return cur.map((w) => (w.name === n ? { ...w, active: true } : w));
  return [...cur, { id: `w${Date.now().toString(36)}`, name: n, active: true }];
}

/** 명단에서 뺀다 — 지난 불량에 남은 이름은 그대로(기록은 이름 글자로 남는다). 다시 넣으면 된다
 *  (2026-09-28 대표님 「작업자명단 퇴사처리말고 삭제」) */
export function removeWorker(list, id) {
  return cleanRoster(list).filter((w) => w.id !== id);
}

/** 사용 중 ↔ 퇴사 (옛 방식 — 명단 화면은 이제 삭제를 쓴다) */
export function toggleWorker(list, id) {
  return cleanRoster(list).map((w) => (w.id === id ? { ...w, active: !w.active } : w));
}

// ── 불량 한 건의 조치 단계 ──
// 'none'   작업자 없음(옛 불량) — 이 흐름 밖
// 'todo'   작업자에게 맡겨짐, 아직 조치 전
// 'redo'   검수자가 「다시」로 돌려보냄
// 'wait'   작업자가 조치 완료 — 검수자 확인 대기
// 'done'   끝
export function fixStage(it) {
  if (!it) return 'none';
  if (it.완료) return 'done';
  if (!it.작업자) return 'none';
  if (it.확인대기) return 'wait';
  if (it.다시) return 'redo';
  return 'todo';
}

/** 판넬들에서 불량 한 건씩 꺼낸다 — { panel, round, box, index, item, stage } */
export function defectsOf(panels) {
  const out = [];
  for (const panel of panels || []) {
    const insp = panel?.검수 || {};
    for (const round of [1, 2]) {
      const byBox = insp[`차${round}`]?.공정비고 || {};
      for (const box of Object.keys(byBox)) {
        (byBox[box]?.항목 || []).forEach((item, index) => {
          // 아무것도 안 적힌 줄은 불량이 아니다 — 확인 대기 숫자와 목록이 같은 기준으로 센다 (2026-10-13)
          if (!isDefect(item)) return;
          out.push({ panel, round, box, index, item, stage: fixStage(item) });
        });
      }
    }
  }
  return out;
}

const whenOf = (d) => String(d?.item?.다시?.일자 || d?.item?.일자 || '');

/**
 * 작업자 한 명의 할 일 — 다시 받은 것 먼저, 그다음 맡겨진 것(오래된 것부터), 확인 대기, 끝난 것.
 * 끝난 것은 최근 것부터 (화면에서 접어 둔다).
 */
export function tasksFor(panels, worker) {
  const name = String(worker || '').trim();
  if (!name) return { todo: [], wait: [], done: [] };
  const mine = defectsOf(panels).filter((d) => d.item.작업자 === name && d.stage !== 'none');
  const byOld = (a, b) => whenOf(a).localeCompare(whenOf(b));
  return {
    todo: [
      ...mine.filter((d) => d.stage === 'redo').sort(byOld),
      ...mine.filter((d) => d.stage === 'todo').sort(byOld),
    ],
    wait: mine.filter((d) => d.stage === 'wait').sort(byOld),
    done: mine.filter((d) => d.stage === 'done').sort((a, b) => byOld(b, a)),
  };
}

/** 검수자가 볼 «확인 대기» — 오래 기다린 것부터 */
export function waitingChecks(panels) {
  return defectsOf(panels)
    .filter((d) => d.stage === 'wait')
    .sort((a, b) => String(a.item.조치일 || '').localeCompare(String(b.item.조치일 || '')));
}

// ── 단계를 옮기는 고침 — 항목 객체를 제자리에서 바꾼다(저장 직전의 복사본에 쓴다) ──

/** 작업자: 조치 완료 — 조치 사진이 있어야 한다 */
// 불량 등록·조치 시각 — 로컬 'YYYY-MM-DD HH:mm' (toISOString 은 UTC 라 9시간 어긋난다)
// (2026-10-29 대표님 「등록, 조치 일시 기록되게」)
export function stampNow(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
// 화면용 짧은 시각 — '2026-10-29 14:05' → '10.29 14:05', 날짜만 있으면 '10.29'
export function shortStamp(v) {
  const m = String(v || '').match(/^\d{4}-(\d\d)-(\d\d)(?:[ T](\d\d:\d\d))?/);
  if (!m) return '';
  return `${m[1]}.${m[2]}${m[3] ? ` ${m[3]}` : ''}`;
}

export function markFixed(it, { worker, today }) {
  if (!it?.조치사진) return false;
  it.확인대기 = true;
  it.조치자 = worker || it.조치자 || '';
  it.조치일 = today;
  it.조치일시 = stampNow();
  return true;
}

/** 검수자: 확인 — 끝 */
export function markChecked(it, { checker, today }) {
  it.완료 = true;
  it.확인대기 = false;
  delete it.다시;
  it.확인자 = checker || '';
  it.확인일 = today;
}

/** 검수자: 다시 — 사진을 비우고 사유를 남겨 작업자에게 되돌린다 */
export function markRedo(it, { checker, today, reason }) {
  it.확인대기 = false;
  it.완료 = false;
  it.다시 = { 사유: String(reason || '').trim(), 일자: today, 확인자: checker || '' };
  delete it.조치사진;
  // 앞 조치의 흔적도 비운다 — 남아 있으면 다시 받은 건이 «조치함»으로 읽혔다 (2026-10-13 점검)
  delete it.조치자;
  delete it.조치일시;
  delete it.조치일;
}

// ── 불량현황 탭 — 작업자별 집계 (2026-09-28 생산현황 점검 🔴) ──
// 예전에는 불량을 «BOX 작업자» 몫으로만 셌다. 이제 불량마다 작업자를 붙이므로 그 사람 몫으로 센다.
// 작업자가 없는 옛 불량만 BOX 작업자 몫으로 둔다. 「담당」(불량률의 분모)은 그대로 «맡은 BOX 수».
// 상태는 조치 흐름 네 단계 + 옛 불량의 「미조치」.
export const STAGE_TEXT = { todo: '조치 중', redo: '다시 조치', wait: '확인 대기', done: '완료', none: '미조치' };

export function defectStatsByWorker(panels, boxes) {
  const by = new Map();
  const get = (name) => {
    if (!by.has(name)) by.set(name, { name, 담당: 0, items: [] });
    return by.get(name);
  };
  for (const p of panels || []) {
    const insp = p?.검수 || {};
    const boxWorker = insp.공정작업자 || {};
    for (const b of boxes || []) if (boxWorker[b]) get(boxWorker[b]).담당 += 1;
    for (const round of [1, 2]) {
      const byBox = insp[`차${round}`]?.공정비고 || {};
      for (const b of Object.keys(byBox)) {
        for (const it of byBox[b]?.항목 || []) {
          if (!isDefect(it)) continue; // 빈 줄은 세지 않는다 — 앱 전체 같은 규칙(domain/defectRule)
          const who = it.작업자 || boxWorker[b];
          if (!who) continue;
          const stage = fixStage(it);
          get(who).items.push({
            proj: p.프로젝트,
            box: b === 'MP' && it.하위 ? `MP · ${it.하위}` : b, // MP 하위 항목까지 (2026-09-28 A안)
            round,
            유형: it.유형 || '',
            내용: it.내용 || (it.사진 ? '(사진 불량)' : '(내용 없음)'),
            stage: stage === 'none' ? (it.완료 ? 'done' : 'none') : stage,
          });
        }
      }
    }
  }
  return [...by.values()]
    .map((w) => {
      const total = w.items.length;
      const open = w.items.filter((d) => d.stage !== 'done').length;
      const rate = w.담당 > 0 ? Math.round((total / w.담당) * 100) : null; // 맡은 BOX 가 없으면 불량률 없음
      const byType = Object.entries(
        w.items.reduce((acc, d) => {
          const k = d.유형 || '유형 미지정';
          acc[k] = (acc[k] || 0) + 1;
          return acc;
        }, {}),
      ).sort((a, b) => b[1] - a[1]);
      // 안 끝난 것을 위로
      const items = [...w.items].sort((a, b) => (a.stage === 'done') - (b.stage === 'done'));
      return { ...w, items, total, open, rate, byType };
    })
    .filter((w) => w.담당 > 0 || w.total > 0)
    .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.open - a.open);
}
