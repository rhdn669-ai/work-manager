-- 발주서 「재고 사용」으로 통에서 빠진 채 남은 양을 되돌린다 (2026-10-05 대표님 「수량 되돌리기 ㄱㄱ」).
-- v169.5 부터 발주서는 통을 안 깎고 예약만 하므로, 그 전에 깎인 몫(장부 「발주 사용」 − 「발주 되돌림」)을
-- 통에 더하고 장부에 back 줄을 남긴다. 같은 품목에 이 줄이 이미 있으면 건너뛴다(두 번 돌려도 중복 없음).
\set ON_ERROR_STOP on
BEGIN;

-- ① 백업
CREATE TABLE IF NOT EXISTS wm.backup_paid_stock_20261005 (LIKE wm.paid_stock INCLUDING ALL);
INSERT INTO wm.backup_paid_stock_20261005 SELECT * FROM wm.paid_stock WHERE id LIKE '메티스__%'
  ON CONFLICT DO NOTHING;

-- ② 빗장
LOCK TABLE wm.paid_stock IN SHARE ROW EXCLUSIVE MODE;

-- ③ 되돌림
WITH ledger AS (
  SELECT s.id,
    SUM(CASE WHEN l->>'kind'='out'  AND l->>'note' LIKE '발주 사용%' THEN (l->>'n')::numeric ELSE 0 END)
    - SUM(CASE WHEN l->>'kind'='back' AND l->>'note' LIKE '발주%'     THEN (l->>'n')::numeric ELSE 0 END) AS net,
    BOOL_OR(l->>'note' LIKE '%예약 전환으로 되돌림%') AS done
  FROM wm.paid_stock s, jsonb_array_elements(COALESCE(s.data->'log','[]'::jsonb)) l
  WHERE s.id LIKE '메티스__%'
  GROUP BY s.id
)
UPDATE wm.paid_stock s
SET data = jsonb_set(
  jsonb_set(s.data, '{qty}', to_jsonb(COALESCE((s.data->>'qty')::numeric, 0) + l.net)),
  '{log}',
  COALESCE(s.data->'log', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
    'n', l.net,
    'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'by', 'IOPN',
    'kind', 'back',
    'note', '발주 재고 사용 → 예약 전환으로 되돌림 (2026-10-05)'
  ))
)
FROM ledger l
WHERE s.id = l.id AND l.net > 0 AND NOT l.done;

-- ④ 대조 — 품목별 통 현재(되돌린 뒤)와 백업값
SELECT m.data->>'name' AS 품명, m.data->>'spec' AS 규격,
  (b.data->>'qty')::numeric AS 전, (s.data->>'qty')::numeric AS 후,
  (s.data->>'qty')::numeric - (b.data->>'qty')::numeric AS 더함
FROM wm.paid_stock s
JOIN wm.backup_paid_stock_20261005 b ON b.id = s.id
JOIN wm.purchase_items m ON m.id = substring(s.id FROM '__(.*)$')
WHERE (s.data->>'qty')::numeric <> (b.data->>'qty')::numeric
ORDER BY 1, 2;

COMMIT;
