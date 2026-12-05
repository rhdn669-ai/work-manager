// 표를 엑셀(.xlsx)로 내려받는다 — 재고 화면 「엑셀」 단추 (2026-11-13 대표님 「사급재고 프로젝트재고 엑셀로 내보내기」).
// 화면에 보이는 표 그대로: 머리줄은 굵게·고정, 숫자는 숫자 칸(엑셀에서 더하기가 된다),
// BOX 같은 구분줄은 회색 바탕 굵은 글씨로.
// 엑셀 부품은 누를 때만 불러온다 — 앱 첫 화면을 무겁게 하지 않는다.

/**
 * @param fileName   '메티스 사급재고 2026-11-13' — .xlsx 는 붙여 준다
 * @param columns    [{ header, width?, num?, wrap?, group?, sub?, edge? }]  width 는 엑셀 글자 수 기준
 *                   group: 두 줄 머리 — 같은 group 이 이어진 칸들은 윗줄 한 칸으로 합치고 아랫줄에 header
 *                   edge: 왼쪽에 진한 세로선 (묶음 경계)
 * @param rows       값 배열들. 구분줄은 { group: '판넬 BOX · 12품목' }. 칸 값을 { v, alert } 로 주면 빨강 강조
 * @param opts       { sheet, grid(얇은 칸선), stickyCols(왼쪽 고정 칸 수) }
 */
export async function exportXlsx(fileName, columns, rows, { sheet = '시트1', grid = false, stickyCols = 0 } = {}) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const line = grid ? { borderColor: '#D5DBE5', borderStyle: 'thin' } : {};
  const edge = (c) => (c.edge ? { leftBorderColor: '#8A97AD', leftBorderStyle: 'medium' } : {});
  const headStyle = (c, extra = {}) => ({
    fontWeight: 'bold',
    backgroundColor: '#E8EDF5',
    align: grid ? 'center' : c.num ? 'right' : 'left',
    alignVertical: 'center',
    ...line,
    ...edge(c),
    ...extra,
  });
  const twoRow = columns.some((c) => c.group);
  let head;
  if (!twoRow) head = [columns.map((c) => ({ value: c.header, ...headStyle(c) }))];
  else {
    // 윗줄 — 묶음 이름(합친 칸) 또는 두 줄을 합친 머리. 아랫줄 — 묶음 안 칸 이름
    const top = [];
    const bottom = [];
    columns.forEach((c, i) => {
      if (!c.group) {
        top.push({ value: c.header, rowSpan: 2, ...headStyle(c) });
        bottom.push(null);
        return;
      }
      const first = i === 0 || columns[i - 1].group !== c.group;
      if (first) {
        let span = 1;
        while (columns[i + span]?.group === c.group) span += 1;
        top.push({ value: c.group, columnSpan: span, ...headStyle(c) });
      } else top.push(null);
      bottom.push({ value: c.header, ...headStyle(c, { backgroundColor: '#F2F5FA', fontWeight: undefined }) });
    });
    head = [top, bottom];
  }
  const body = rows.map((r) =>
    r && !Array.isArray(r) && r.group != null
      ? // 구분줄 — 이름 한 칸 + (cells 를 주면) 나머지 칸에 합계 같은 값
        [
          { value: String(r.group), fontWeight: 'bold', backgroundColor: '#F2F4F7', ...line },
          ...columns.slice(1).map((c, i) => {
            const v = r.cells?.[i];
            const base = { backgroundColor: '#F2F4F7', fontWeight: 'bold', ...line, ...edge(c) };
            if (c.num && typeof v === 'number') return { value: v, type: Number, format: numFormat(v), ...base };
            return { value: v == null ? '' : String(v), ...base };
          }),
        ]
      : columns.map((c, i) => cell(r[i], c, { ...line, ...edge(c) })),
  );
  await writeXlsxFile([...head, ...body], {
    sheet: safeSheetName(sheet),
    columns: columns.map((c) => ({ width: c.width || (c.num ? 10 : 18) })),
    stickyRowsCount: head.length,
    ...(stickyCols ? { stickyColumnsCount: stickyCols } : {}),
  }).toFile(`${safeFileName(fileName)}.xlsx`);
}

function cell(raw, c, style = {}) {
  const alert = raw && typeof raw === 'object' && 'v' in raw ? raw.alert : false;
  const v = raw && typeof raw === 'object' && 'v' in raw ? raw.v : raw;
  const mark = alert ? { textColor: '#C62828', backgroundColor: '#FDECEC', fontWeight: 'bold' } : {};
  // 칸선이 있는 표는 빈 칸도 선을 그린다
  if (v == null || v === '') return Object.keys(style).length || alert ? { value: '', ...style, ...mark } : null;
  if (c.num && typeof v === 'number' && Number.isFinite(v))
    return { value: v, type: Number, format: numFormat(v), ...style, ...mark };
  return { value: String(v), type: String, wrap: !!c.wrap, ...style, ...mark };
}

// 정수는 1,234 · 소수는 소수점까지 (16.5 가 17 로 보이던 것 — 엑셀 점검 G)
const numFormat = (v) => (Number.isInteger(v) ? '#,##0' : '#,##0.##');

// 시트 이름은 31자, : \ / ? * [ ] 를 못 쓴다
const safeSheetName = (s) =>
  String(s || '시트1')
    .replace(/[:\\/?*[\]]/g, ' ')
    .slice(0, 31) || '시트1';
const safeFileName = (s) =>
  String(s || '내보내기')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .trim() || '내보내기';
