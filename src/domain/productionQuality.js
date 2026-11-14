import { BUPMOK } from './production';
import { normalizeBoxKeys } from './boxes';
import { allDefectTypes, countByType, countUnclassified } from './defectTypes';
import { isDefect } from './defectRule';
import { basisField } from './monthlyLoad';

// 생산현황 판넬 → 품질보증 「출하·부적합 > 부적합 실적」 연동 규칙 (2026-07-31 대표님 확정)
//  · 판넬(호기) 1대 = 부적합 1건        · 처리 전(미완료)·후(완료) 불량 모두 대상
//  · 고객사는 판넬의 회사(메티스·디에이치)를 그대로 씀
// 여기서는 "생산에서 나온 사실"만 만든다. 조치·대책·검증이력·판정·문서번호는 품질팀 소유라
// 동기화가 건드리지 않는다(qualityRecordService.syncPanelNcr 참조).

export const NCR_FORM_KEY = 'oqc.ncr';
export const SHIPMENT_FORM_KEY = 'oqc.shipment';

// 판넬의 검수 1·2차 공정비고에 쌓인 불량 항목을 부품·차수와 함께 평탄화
export function collectPanelDefects(panel) {
  const insp = panel?.검수 || {};
  const out = [];
  [1, 2].forEach((n) => {
    // 준비작업 불량도 모은다 (2026-10-30 대표님 「준비작업도 나머지 판넬과 동일한 순서로」 — 검수 추가)
    ['준비작업', ...BUPMOK].forEach((box) => {
      const items = insp[`차${n}`]?.공정비고?.[box]?.항목 || [];
      items.forEach((it) => {
        if (!isDefect(it)) return; // 앱 전체 같은 규칙(domain/defectRule)
        out.push({
          차수: `${n}차`,
          부품: box,
          하위: box === 'MP' ? it.하위 || '' : '', // MP 하위 항목(PLC…) — 대장 내용에 「MP · PLC」 (2026-09-28)
          내용: it.내용 || (it.사진 ? '(사진 불량)' : '(내용 없음)'),
          유형: it.유형 || '',
          세부: it.세부 || '', // 소분류 (2026-10-29)
          완료: !!it.완료,
          일자: it.일자 || '', // 품질보증 분포를 기간으로 거른다 (2026-10-29)
        });
      });
    });
  });
  return out;
}

// 불량 목록 → 대장·양식에서 그대로 읽히는 한 덩어리 텍스트
function describe(defects) {
  return defects
    .map(
      (d) =>
        `[${d.차수} ${d.부품}${d.하위 ? ` · ${d.하위}` : ''}${d.유형 ? ` · ${d.유형}` : ''}${d.세부 ? ` › ${d.세부}` : ''}] ${d.내용}${d.완료 ? ' (조치완료)' : ''}`,
    )
    .join('\n');
}

// 그 판넬에서 불량을 확인한 사람들. 부품마다 다를 수 있어 중복을 빼고 잇는다.
function inspectorsOf(panel) {
  const by = panel?.부품검수자 || {};
  const names = [
    ...new Set(
      Object.values(by)
        .map((v) => String(v || '').trim())
        .filter(Boolean),
    ),
  ];
  return names.join(', ');
}

// 검사 단위 수 — 판넬 한 대에서 들여다보는 실물 BOX 개수.
//
// 예전에는 「작업자 이름이 적힌 부품 칸 수」를 썼다. 그러면 이름을 한 칸에만 적어 둔
// 판넬은 검사수가 1이 되어, 불량 3건이 불량률 300% 로 잡혔다 (2026-08-22 대표님).
// 이름을 어디에 적었느냐에 따라 지표가 6배씩 흔들리면 추이를 볼 수 없다.
// 판넬을 검사하면 실물 BOX 를 다 보는 것이므로 그 수로 고정한다(MP 는 실물이 아니라 뺀다).
// MP 는 불량이 났을 때만 한 단위로 더한다 (2026-09-28 대표님 「Mp에 불량등록이 안됨」 — MP 불량 칸을 열면서).
// 늘 더하면 지난 판넬 불량률이 모두 바뀌고, 안 더하면 MP 불량 하나로 불량률이 100% 를 넘을 수 있다.
function inspectedUnits(defects) {
  const boxes = BUPMOK.filter((b) => b !== 'MP');
  const mp = (defects || []).some((d) => d.부품 === 'MP') ? 1 : 0;
  return boxes.length + mp || 1;
}

// 불량이 난 BOX 수 — 같은 BOX 에서 불량이 여럿 나와도 한 대로 센다.
// 불량률은 「검사한 것 중 몇이 불량이었나」라서, 건수로 세면 100% 를 넘어 버린다.
function defectUnits(defects) {
  return new Set((defects || []).map((d) => d.부품)).size;
}

// 유형 칸은 0으로 시작해야 이전 집계가 남지 않는다(유형을 바꿨을 때 옛 값이 그대로 붙는 것 방지)
// 더한 유형까지 0 으로 시작 (2026-09-28)
const zeroTypes = () => ({ ...Object.fromEntries(allDefectTypes().map((t) => [t.key, 0])), defectUnclassified: 0 });

// 판넬 → 부적합 실적의 "생산 유래 필드"만. 불량이 없으면 null.
export function panelToNcrFacts(raw) {
  // 옛 BOX 이름(LODER …)으로 남은 불량도 세야 한다 — 품질 통계에서 빠지면 안 된다
  const panel = normalizeBoxKeys(raw);
  const defects = collectPanelDefects(panel);
  if (!defects.length) return null;
  const open = defects.filter((d) => !d.완료).length;
  return {
    customerName: panel.회사 || '',
    itemName: [panel.프로젝트, panel.호기].filter(Boolean).join(' · ') || '(호기 미지정)',
    projectNo: panel.프로젝트 || '',
    equipmentName: panel.자재 || '',
    inspector: inspectorsOf(panel), // 현장에서 불량을 확인한 사람 (2026-08-10 대표님)
    // 판넬 불량은 출하 전 최종 검사에서 잡히는 것이라 발생공정은 「출하검사」다 (2026-08-10 대표님)
    processType: '출하검사',
    // 검사수 = 그 판넬에서 작업자가 배정된 부품 수. 1(판넬 1대)로 두면
    // 불량 3건짜리 판넬이 불량률 300% 로 잡혀 추이가 망가진다.
    inspectedQty: inspectedUnits(defects),
    defectQty: defectUnits(defects), // 불량이 난 BOX 수 — 불량률이 100% 를 넘지 않게
    defectCount: defects.length, // 불량 건수(참고용) — 유형별 집계와 맞는 숫자
    openQty: open,
    defectDetail: describe(defects),
    // 현장에서 고른 불량 유형을 그대로 유형별 건수로 집계
    ...zeroTypes(),
    ...countByType(defects),
    defectUnclassified: countUnclassified(defects), // 유형을 안 고른 건 — 그냥 두면 집계에서 사라진다
  };
}

// 판넬 → 출하검사 실적의 "생산 유래 필드"만. 불량이 없으면 null.
// 발생공정이 출하검사이므로 부적합 실적과 함께 이 대장에도 올라가야 한다.
// 검사자는 «현장에서 불량을 확인한 사람»으로 동기화한다(자동 행은 품질팀이 고칠 수 없다 — v162.4).
// 조치내용·문서번호만 품질팀 소유라 동기화가 건드리지 않는다. (주석 정정 2026-09-28 C7)
export function panelToShipmentFacts(raw) {
  // 옛 BOX 이름(LODER …)도 센다 — 부적합 실적과 숫자가 어긋나지 않게 (2026-09-28 C6)
  const panel = normalizeBoxKeys(raw);
  const defects = collectPanelDefects(panel);
  if (!defects.length) return null;
  return {
    customerName: panel.회사 || '',
    itemName: [panel.프로젝트, panel.호기].filter(Boolean).join(' · ') || '(호기 미지정)',
    projectNo: panel.프로젝트 || '',
    equipmentName: panel.자재 || '',
    inspector: inspectorsOf(panel),
    inspectedQty: inspectedUnits(defects), // 화면에서는 감췄지만 월별 불량률 추이가 쓴다
    defectQty: defectUnits(defects),
    defectCount: defects.length,
    defectDetail: describe(defects), // 현장에서 적은 불량 내용 그대로
    ...zeroTypes(),
    ...countByType(defects),
    defectUnclassified: countUnclassified(defects),
  };
}

/**
 * 출하 불량률(%) — 그 기간에 «나간 호기 전체»를 분모로 센다.
 * 예전 불량지수는 불량이 난 호기만 놓고 나눠, 40대 중 2대만 불량이어도 그 2대 기준 25% 로 나왔다
 * (2026-11-14 대표님 「해당하는 기간에 전체 호기로 해야하는게 맞지않나?」 → 「출하기준 진행」).
 * 기간에 넣는 날짜 — 출하 기준. 생산현황의 출하일(메티스)·I/O CHECK(디에이치) 칸은 실제로 거의 비어 있어
 * (실측 263대 중 2대), 「출고완료」를 누른 날(출고완료일)을 출하일로 쓴다. 출하·I/O CHECK 를 적었으면 그게 먼저.
 * 「강제 종결」로 한꺼번에 닫은 호기는 닫은 날이 출하일이 아니라 뺀다 (10/15 일괄 종결 90대).
 * 호기마다 BOX 6칸(MP 는 불량 났을 때만 +1)을 검사한 것으로, 불량 난 BOX 칸 수를 불량으로 센다.
 * @returns {{ units: number, inspected: number, defective: number, rate: number }} rate 는 % (소수 둘째 자리)
 */
export function shipDateOf(p) {
  const basis = String(p?.[basisField(p?.회사 || '')] || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(basis)) return basis;
  if (p?.강제종결) return '';
  return String(p?.출고완료일 || '').slice(0, 10);
}

export function shipDefectRate(panels, win, company = null) {
  let units = 0;
  let inspected = 0;
  let defective = 0;
  for (const raw of panels || []) {
    const co = raw?.회사 || '';
    if (company && co !== company) continue;
    const d = shipDateOf(raw);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < win.from || d > win.to) continue;
    const defects = collectPanelDefects(normalizeBoxKeys(raw));
    units += 1;
    inspected += inspectedUnits(defects);
    defective += defectUnits(defects);
  }
  return { units, inspected, defective, rate: inspected ? Math.round((defective / inspected) * 10000) / 100 : 0 };
}
