-- 프로젝트 점검 데이터 바로잡기 (2026-10-15 대표님 「전부ㄱㄱ」).
-- 정산이 만든 「구매 - 제목」 지출 2건은 같은 발주의 «발주 입고» 자재비와 이중으로 잡혔다
-- (메티스 프로버 10월: EATON 차단기 4,620,000 + 스터드 900,000). 이제 자재비는 발주 입고로만 센다.
-- 영구 삭제가 아니라 휴지통으로 옮기고, 발주에 남은 연결(financeId)을 지운다.
\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE IF NOT EXISTS wm.backup_site_finances_20261015 AS SELECT id, data, created_at, updated_at FROM wm.site_finances WITH NO DATA;
INSERT INTO wm.backup_site_finances_20261015 SELECT id, data, created_at, updated_at FROM wm.site_finances
  WHERE id IN ('0BCdDrw6czzNE6ChtNaR', 'nKikbSc9XxfKBwcDVJcG');

INSERT INTO wm.trash (id, data)
SELECT 'fix20261015-' || f.id,
  jsonb_build_object(
    'type', 'siteFinances', 'collection', 'siteFinances', 'refId', f.id,
    'title', f.data->>'description',
    'summary', '자재비 이중 계상 정리 — 발주 입고 자재비로 이미 잡힘',
    'payload', f.data,
    'deletedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'deletedByName', '점검 정리')
FROM wm.site_finances f WHERE f.id IN ('0BCdDrw6czzNE6ChtNaR', 'nKikbSc9XxfKBwcDVJcG');

DELETE FROM wm.site_finances WHERE id IN ('0BCdDrw6czzNE6ChtNaR', 'nKikbSc9XxfKBwcDVJcG');
UPDATE wm.purchases SET data = data - 'financeId' - 'financeSiteId' WHERE id IN ('L9AfixTpOQCGryTJ3hQk', 'zAGovWm449QOlO7BarPi');

SELECT 'left_purchase_rows' k, count(*) FROM wm.site_finances WHERE data->>'description' LIKE '구매 -%'
UNION ALL SELECT 'in_trash', count(*) FROM wm.trash WHERE id LIKE 'fix20261015-%';
COMMIT;
