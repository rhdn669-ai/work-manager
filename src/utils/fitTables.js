// 긴 표를 다루는 두 가지 (2026-09-04 대표님)
//
// ① 높이 — 상자를 «화면 남는 만큼»으로 잘라 가로 스크롤바가 표 맨 아래가 아니라 늘 손 닿는 곳에
//    (「가로 스크롤이 밑에 있어서 화면 제일 아래로 내려야」). 머리줄은 상자 안에서 고정(CSS).
// ② 폭 — 원래 배치(폭 100%·열 %)에서 글자가 잘리는 표만 «실제 글자 폭»만큼 펼쳐 가로 스크롤.
//    브라우저의 max-content 는 입력칸을 내용과 무관하게 ≈180px 로 잡아 표를 부풀렸고(BOM 2,888px),
//    화면이 넓어도 그 폭에 고정돼 「우측이 비었는데 스크롤」이 생겼다. 잘리지 않는 표는 원래 배치 그대로
//    (「여기도 비율이 이상하네」 — 구매처 표가 넓은 화면에서 비고 칸으로 몰리던 것).
// 생산현황 표(.mx-wrap)는 자기 스크립트가 있어 건드리지 않는다.
const MIN_H = 320;
// 상자가 아무리 좁아도 이만큼 줄은 보인다 — 태블릿(800dp 세로)에서 발주 품목이 5줄만 보여 답답했다
// (2026-10-02 대표님 「품목 5개밖에 안보이는데 8개 보이게」). 모자라는 만큼은 화면이 넘어간다
const MIN_ROWS = 8;
const BOTTOM_GAP = 16;
const CELL_SLACK = 6; // 칸마다 여유(px) — 글자 폭에 딱 맞추면 마지막 글자가 붙는다
// 표본 줄 수 — 3,000칸짜리 표를 전부 재면 한 번에 1초가 걸려 화면이 굳었다(2026-09-05 실측).
// 앞쪽 줄만 재도 열 폭은 거의 같다(코드·도번·규격은 길이가 고르다).
const SAMPLE_ROWS = 24;

function sampleRows(table) {
  const head = [...table.querySelectorAll('thead tr')];
  const body = table.tBodies[0] ? [...table.tBodies[0].rows].slice(0, SAMPLE_ROWS) : [];
  return head.concat(body);
}

const ctx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;

// 칸 하나에 «실제로» 필요한 폭 — 글자는 잘려 있어도 원래 폭을 재고, 입력칸은 값의 글자 폭으로
function cellNeed(td) {
  const cs = getComputedStyle(td);
  const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  let need = 0;
  const controls = td.querySelectorAll(
    ':scope > input, :scope > textarea, :scope > select, :scope > button, :scope > .ds-select, :scope > span, :scope > div',
  );
  if (controls.length === 0) {
    // 글자 칸 — canvas 로 잰다. Range.getBoundingClientRect 는 칸마다 레이아웃을 다시 돌려
    // 3,000칸 표에서 1초 넘게 걸렸다 (2026-09-05 대표님 「반응이 느린데」)
    if (ctx) {
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      need = ctx.measureText((td.textContent || '').trim()).width;
    } else {
      need = td.scrollWidth;
    }
  } else {
    let sum = 0;
    controls.forEach((c) => {
      // 드롭다운은 칸 폭을 100% 차지해 scrollWidth 가 «지금 칸 폭»으로 되돌아온다(순환) — 고른 글자 폭으로 잰다
      const sel = c.tagName === 'SELECT' ? c : c.querySelector && c.querySelector('select');
      if (sel) {
        const f = getComputedStyle(sel);
        if (ctx) ctx.font = `${f.fontWeight} ${f.fontSize} ${f.fontFamily}`;
        const txt = sel.selectedOptions[0]?.text || '';
        sum += (ctx ? ctx.measureText(txt).width : 60) + 44; // 화살표·안쪽 여백
        return;
      }
      if (c.tagName === 'TEXTAREA') {
        // 늘어나는 메모칸(MemoInput) — 글자 폭을 재되 적을 자리는 늘 남긴다. 전에는 이 칸을
        // 글자 칸으로 보고 textContent('')를 재서 폭이 0 이 됐다 — 태블릿에서 「메」만 보였다
        // (2026-09-15 대표님 「메모칸이 너무작은데」)
        const f = getComputedStyle(c);
        if (ctx) ctx.font = `${f.fontWeight} ${f.fontSize} ${f.fontFamily}`;
        const longest = String(c.value || '')
          .split(/\r?\n/)
          .reduce((m, line) => Math.max(m, ctx ? ctx.measureText(line).width : 0), 0);
        sum += Math.max(140, Math.min(longest + 16, 320));
      } else if (c.tagName === 'INPUT' && (c.type === 'text' || c.type === 'number')) {
        const f = getComputedStyle(c);
        if (ctx) ctx.font = `${f.fontWeight} ${f.fontSize} ${f.fontFamily}`;
        const w = ctx ? ctx.measureText(String(c.value || c.placeholder || '')).width : c.clientWidth;
        sum += w + parseFloat(f.paddingLeft) + parseFloat(f.paddingRight) + 8;
      } else if (c.tagName === 'SPAN' || c.tagName === 'DIV') {
        const inner = c.querySelector('input[type="text"], input[type="number"]');
        if (inner) {
          const f = getComputedStyle(inner);
          if (ctx) ctx.font = `${f.fontWeight} ${f.fontSize} ${f.fontFamily}`;
          const w = ctx ? ctx.measureText(String(inner.value || inner.placeholder || '')).width : inner.clientWidth;
          sum += w + parseFloat(f.paddingLeft) + parseFloat(f.paddingRight) + 8 + (c.scrollWidth - inner.clientWidth);
        } else if (c.querySelector('button, select, svg')) {
          sum += c.scrollWidth + 6; // 버튼·아이콘이 든 칸만 실측
        } else {
          const f = getComputedStyle(c);
          if (ctx) ctx.font = `${f.fontWeight} ${f.fontSize} ${f.fontFamily}`;
          sum += (ctx ? ctx.measureText((c.textContent || '').trim()).width : c.scrollWidth) + 8;
        }
      } else {
        sum += c.scrollWidth + 6;
      }
    });
    need = sum;
    // 여러 줄로 접히는 칸(상태)은 가장 긴 조각만큼은 있어야 글자가 안 잘린다 (2026-09-15)
    if (td.classList.contains('pmat-state') && ctx) {
      const cs2 = getComputedStyle(td);
      ctx.font = `${cs2.fontWeight} ${cs2.fontSize} ${cs2.fontFamily}`;
      let longest = 0;
      td.querySelectorAll('span').forEach((el) => {
        (el.textContent || '').split('·').forEach((piece) => {
          longest = Math.max(longest, ctx.measureText(piece.trim()).width);
        });
      });
      need = Math.max(need, longest + 10);
    }
  }
  return need + pad + CELL_SLACK;
}

// 열마다 필요한 폭 = 그 열에서 가장 긴 칸 (colspan 칸은 건너뛴다)
function columnNeeds(table) {
  const cols = [];
  for (const tr of sampleRows(table)) {
    let ci = 0;
    for (const cell of tr.children) {
      const span = Number(cell.colSpan) || 1;
      if (span === 1) cols[ci] = Math.max(cols[ci] || 0, cellNeed(cell));
      ci += span;
    }
  }
  return cols.map((w) => Math.ceil(w || 0));
}

// 펼친 표는 열 폭을 «필요한 만큼»으로 직접 준다 — 원래 % 비율로 나누면 BOX·타입 같은 짧은 칸이
// 내용보다 훨씬 넓어져 자리를 먹는다 (2026-09-04 대표님 「태블릿에서 쓸데없이 길어서 공간을 먹는 것들」).
// colgroup 이 있으면 col 에, 없으면 머리줄 th 에. 원래 값은 data 에 두었다가 되돌린다.
function applyColumnWidths(table, needs) {
  const cols = [...table.querySelectorAll(':scope > colgroup > col')];
  const targets = cols.length ? cols : [...(table.tHead?.rows[table.tHead.rows.length - 1]?.cells || [])];
  targets.forEach((el, i) => {
    if (el.dataset.origW === undefined) el.dataset.origW = el.style.width || '';
    if (needs[i] !== undefined) el.style.width = `${needs[i]}px`;
  });
}
function restoreColumnWidths(table) {
  table.querySelectorAll('[data-orig-w]').forEach((el) => {
    el.style.width = el.dataset.origW;
  });
}

function anyCut(table) {
  for (const tr of sampleRows(table)) {
    for (const c of tr.children) {
      if (c.scrollWidth > c.clientWidth + 1) return true;
      const i = c.querySelector('input[type="text"]');
      if (i && i.scrollWidth > i.clientWidth + 1) return true;
    }
  }
  return false;
}

function fitWidth(el, table) {
  const box = el.clientWidth;
  // 같은 상자 폭·같은 열 수면 지난번 결과 그대로 — 검색으로 줄 수가 바뀌어도 다시 재지 않는다
  // (글자마다 다시 재서 검색 입력이 몇 초씩 걸렸다, 2026-09-05 실측)
  const sig = `${box}|${table.rows[0]?.cells.length || 0}`;
  if (table.dataset.fitSig === sig) return;
  table.dataset.fitSig = sig;
  // 1) 원래 배치로 돌려 잘리는지 본다 — 안 잘리면 그대로(폭 100%·열 % 유지)
  el.classList.remove('is-wide');
  restoreColumnWidths(table);
  table.style.width = '';
  if (!anyCut(table)) return;
  // 2) 잘리면 열마다 «실제 글자 폭»을 주고 그 합만큼 펼친다 — 화면보다 좁으면 화면 폭(스크롤 없음)
  el.classList.add('is-wide');
  const needs = columnNeeds(table);
  applyColumnWidths(table, needs);
  const need = needs.reduce((a, b) => a + b, 0);
  table.style.width = `${Math.max(box, need)}px`;
}

/** 태블릿(터치 기기)에서 상자 높이(avail)에 8줄이 안 들어가면 표를 촘촘하게(is-dense) 바꾼다.
 *  한 번 촘촘해진 표는 보통 줄로도 넉넉히 들어갈 때(1.3배)만 되돌린다 — 재면서 왔다 갔다 하지 않게.
 *  호기체크 상자(useFillHeight)와 일반 표 상자(아래 fitTables)가 함께 쓴다 (2026-10-05 대표님 「이전 칸 사이즈 잔상」) */
export function applyDenseIfNeeded(table, avail, minRows = MIN_ROWS) {
  if (!table || !table.tBodies?.[0] || table.tBodies[0].rows.length === 0) return;
  if (!window.matchMedia('(pointer: coarse)').matches) {
    table.classList.remove('is-dense');
    return;
  }
  const need = () => {
    const headH = table.tHead ? table.tHead.offsetHeight : 0;
    const rowH = Math.max(32, ...[...table.tBodies[0].rows].slice(0, 12).map((r) => r.offsetHeight || 0));
    return headH + rowH * minRows + 4;
  };
  if (!table.classList.contains('is-dense')) {
    if (need() > avail) table.classList.add('is-dense');
  } else if (need() * 1.3 <= avail) table.classList.remove('is-dense');
}

export function fitTables() {
  if (typeof window === 'undefined') return;
  if (window.innerWidth < 769) return; // 폰은 카드형·페이지 스크롤
  document.querySelectorAll('.table-scroll-x').forEach((el) => {
    // 자기 높이 장치가 있는 상자는 건너뛴다 — 생산현황(.mx-wrap)·호기체크(.pmat-scroll, useFillHeight).
    // 둘이 같은 상자를 만지면 호기를 넘길 때 이전 크기가 잠깐 남았다 (2026-10-05 대표님)
    if (el.classList.contains('mx-wrap') || el.classList.contains('pmat-scroll')) return;
    const table = el.querySelector(':scope > table');
    // 열 폭을 스스로 정한 표(.no-fit)는 «폭»만 건너뛴다 — 높이(내부 스크롤)는 다른 표와 같게
    // (2026-09-05 대표님 「사급 도급 리스트 사이즈가 다름」·「스크롤 규칙 이상」)
    const noFit = !!table && table.classList.contains('no-fit');
    if (!table || !table.tBodies[0] || table.tBodies[0].rows.length === 0) return;
    if (!noFit) fitWidth(el, table);
    const top = el.getBoundingClientRect().top;
    const avail = Math.round(window.innerHeight - top - BOTTOM_GAP);
    if (table.offsetHeight <= avail || avail < MIN_H) {
      el.style.maxHeight = '';
      return;
    }
    // 줄 높이는 앞쪽 줄 가운데 «가장 높은 것» — 첫 줄이 BOX 묶음 머리줄(낮음)인 호기체크 표에서
    // 첫 줄 높이로 재니 품목이 5~6줄만 보였다 (2026-10-05 대표님 「호기체크에도 리스트 8개」)
    // 태블릿(터치 기기) — 화면 남는 높이에 8줄이 안 들어가면 줄을 촘촘하게(is-dense) 바꿔 넣는다.
    // 상자만 8줄 높이로 키우면 화면 아래로 잘려 결국 5줄만 보였다 (2026-10-05 대표님 「태블릿에서 8개 보이게」)
    applyDenseIfNeeded(table, avail);
    const headH = table.tHead ? table.tHead.offsetHeight : 0;
    const rowH = Math.max(32, ...[...table.tBodies[0].rows].slice(0, 12).map((r) => r.offsetHeight || 0));
    const minH = Math.max(MIN_H, headH + rowH * MIN_ROWS + 4);
    el.style.maxHeight = `${Math.max(minH, avail)}px`;
  });
}

/** 화면 전환 직후 — 새 화면이 그려진 다음 프레임에 바로 맞춘다. 돌려준 함수로 취소 */
export function fitTablesSoon() {
  if (typeof window === 'undefined') return () => {};
  let id2 = 0;
  const id1 = requestAnimationFrame(() => {
    id2 = requestAnimationFrame(() => fitTables());
  });
  return () => {
    cancelAnimationFrame(id1);
    cancelAnimationFrame(id2);
  };
}

/** 앱 껍데기에서 한 번 부른다 — 창 크기·배너 열림닫힘·화면 전환마다 다시 맞춘다 */
export function installFitTables() {
  if (typeof window === 'undefined') return () => {};
  // body 전체를 지켜보던 ResizeObserver 는 뗐다 — 글자 하나 바뀌어 높이가 달라져도 표 전체를 다시 쟀다.
  // 창 크기 변화(디바운스)와 표 «자체» 크기 변화(줄이 늘거나 줄 때)에만 돈다.
  let timer = 0;
  const run = () => {
    clearTimeout(timer);
    timer = setTimeout(fitTables, 300);
  };
  window.addEventListener('resize', run);
  const fresh = new WeakSet(); // 막 감시를 시작한 표 — 첫 알림은 기다리지 않고 바로 맞춘다
  const ro = new ResizeObserver((entries) => {
    // 우리가 폭을 바꾼 결과로 다시 불리는 것은 fitSig 가 걸러 준다
    if (!entries.length) return;
    if (entries.some((e) => fresh.has(e.target))) {
      entries.forEach((e) => fresh.delete(e.target));
      fitTables();
      return;
    }
    run();
  });
  const watched = new WeakSet();
  const watch = () => {
    document.querySelectorAll('.table-scroll-x > table').forEach((t) => {
      if (watched.has(t)) return;
      watched.add(t);
      fresh.add(t);
      ro.observe(t);
    });
  };
  // 화면 전환·데이터 도착으로 새 표가 생기면 바로 감시 대상에 넣는다 — 1초마다 훑던 것을 바꿨다.
  // 늦게 잡히면 그 사이 표가 원래 크기로 보였다 (2026-10-20 잔상). 한 프레임에 한 번만 훑는다
  let raf = 0;
  const mo = new MutationObserver(() => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      watch();
    });
  });
  mo.observe(document.body, { childList: true, subtree: true });
  watch();
  run();
  return () => {
    window.removeEventListener('resize', run);
    ro.disconnect();
    mo.disconnect();
    cancelAnimationFrame(raf);
    clearTimeout(timer);
  };
}
