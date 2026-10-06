-- 자재 이력을 「빼기」만 남기고 비운다 (2026-10-06 대표님 「자재 이력에 내용 비우고 빼기 기록만 남기고싶어」).
-- 지우는 것: 채움(구매·수리 입고·상대 없는 가져옴) · 사유(미입고·제외·가져감·가져옴·차용) 전부.
-- 남기는 것: 빼기(out) 전부 + 상대 호기가 있는 「가져옴」(in) — 줄 「취소」가 이걸로 빌려 온 호기에
-- 수량을 돌려주므로 지우면 취소가 고장난다. 자재 이력 탭에는 안 보인다.
\set ON_ERROR_STOP on
BEGIN;
-- 백업 — panel_id 는 생성 열이라 LIKE 로 못 넣는다. 필요한 열만
CREATE TABLE IF NOT EXISTS wm.backup_panel_materials_20261006 AS
  SELECT id, data, created_at, updated_at FROM wm.panel_materials WITH NO DATA;
INSERT INTO wm.backup_panel_materials_20261006 SELECT id, data, created_at, updated_at FROM wm.panel_materials
  WHERE NOT EXISTS (SELECT 1 FROM wm.backup_panel_materials_20261006 b WHERE b.id = wm.panel_materials.id);
LOCK TABLE wm.panel_materials IN SHARE ROW EXCLUSIVE MODE;

WITH fixed AS (
  SELECT p.id, jsonb_object_agg(it.key,
    CASE WHEN jsonb_typeof(it.value->'log') = 'array' THEN
      jsonb_set(it.value, '{log}', COALESCE((
        SELECT jsonb_agg(l ORDER BY ord) FROM jsonb_array_elements(it.value->'log') WITH ORDINALITY AS e(l, ord)
        WHERE l->>'kind' = 'out'
           OR (l->>'kind' = 'in' AND l->>'why' IN ('가져옴', '차용') AND COALESCE(l->>'mate', '') <> '')
      ), '[]'::jsonb))
    ELSE it.value END) AS items
  FROM wm.panel_materials p, jsonb_each(p.data->'items') it
  WHERE jsonb_typeof(p.data->'items') = 'object'
  GROUP BY p.id
)
UPDATE wm.panel_materials p SET data = jsonb_set(p.data, '{items}', f.items)
FROM fixed f WHERE p.id = f.id AND p.data->'items' IS DISTINCT FROM f.items;

SELECT l->>'kind' k, l->>'why' w, count(*)
FROM wm.panel_materials p, jsonb_each(COALESCE(p.data->'items','{}'::jsonb)) it, jsonb_array_elements(COALESCE(it.value->'log','[]'::jsonb)) l
GROUP BY 1,2 ORDER BY 1,2;
COMMIT;
