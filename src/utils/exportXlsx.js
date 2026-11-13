// 표를 엑셀(.xlsx)로 내려받는다 — 재고 화면 「엑셀」 단추 (2026-11-13 대표님 「사급재고 프로젝트재고 엑셀로 내보내기」).
// 화면에 보이는 표 그대로: 머리줄은 굵게·고정, 숫자는 숫자 칸(엑셀에서 더하기가 된다),
// BOX 같은 구분줄은 회색 바탕 굵은 글씨로.
// 엑셀 부품은 누를 때만 불러온다 — 앱 첫 화면을 무겁게 하지 않는다.

/**
 * @param fileName   '메티스 사급재고 2026-11-13' — .xlsx 는 붙여 준다
 * @param columns    [{ header, width?, num? }]  width 는 엑셀 글자 수 기준
 * @param rows       값 배열들. 구분줄은 { group: '판넬 BOX · 12품목' }
 */
export async function exportXlsx(fileName, columns, rows, { sheet = '시트1' } = {}) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const head = columns.map((c) => ({
    value: c.header,
    fontWeight: 'bold',
    backgroundColor: '#E8EDF5',
    align: c.num ? 'right' : 'left',
  }));
  const body = rows.map((r) =>
    r && !Array.isArray(r) && r.group != null
      ? [
          { value: String(r.group), fontWeight: 'bold', backgroundColor: '#F2F4F7' },
          ...columns.slice(1).map(() => ({ value: '', backgroundColor: '#F2F4F7' })),
        ]
      : columns.map((c, i) => cell(r[i], c)),
  );
  await writeXlsxFile([head, ...body], {
    sheet: safeSheetName(sheet),
    columns: columns.map((c) => ({ width: c.width || (c.num ? 10 : 18) })),
    stickyRowsCount: 1,
  }).toFile(`${safeFileName(fileName)}.xlsx`);
}

function cell(v, c) {
  if (v == null || v === '') return null;
  if (c.num && typeof v === 'number' && Number.isFinite(v)) return { value: v, type: Number, format: '#,##0' };
  return { value: String(v), type: String, wrap: !!c.wrap };
}

// 시트 이름은 31자, : \ / ? * [ ] 를 못 쓴다
const safeSheetName = (s) =>
  String(s || '시트1')
    .replace(/[:\\/?*[\]]/g, ' ')
    .slice(0, 31) || '시트1';
const safeFileName = (s) =>
  String(s || '내보내기')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .trim() || '내보내기';
