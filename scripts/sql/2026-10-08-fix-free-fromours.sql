-- 사급 「입고 → 구매」 창으로 당사 몫을 쓴 줄에 당사 몫(fromOurs)이 안 적혀, 취소하면 고객사 통으로
-- 돌아가던 결함의 지난 기록 바로잡기 (2026-10-08 대표님 「당사껄 사용하고 취소를하면 고객사통으로 들어가버림」).
-- 재고 장부 out(구매 · 호기 · BOX, fromOurs>0) 4건 → 그 호기 줄 3개. 통의 고객사/당사 나눔은 맞아 있어 줄만 고친다.
\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE IF NOT EXISTS wm.backup_panel_materials_20261008 AS
  SELECT id, data, created_at, updated_at FROM wm.panel_materials WITH NO DATA;
INSERT INTO wm.backup_panel_materials_20261008 SELECT id, data, created_at, updated_at FROM wm.panel_materials
  WHERE id IN ('d8GUWoqVjt2igXFb2LZ4__MP', 'fXyCcb6acKvOiATp3mZu__준비작업', 'd8GUWoqVjt2igXFb2LZ4__준비작업');
UPDATE wm.panel_materials SET data = jsonb_set(data, '{items,jN5Tva5PPaVw58X1XWol,fromOurs}', '1') WHERE id = 'd8GUWoqVjt2igXFb2LZ4__MP';
UPDATE wm.panel_materials SET data = jsonb_set(data, '{items,6x8UEUGLED4UuQwMtId1,fromOurs}', '1') WHERE id = 'fXyCcb6acKvOiATp3mZu__준비작업';
UPDATE wm.panel_materials SET data = jsonb_set(data, '{items,LRNLnvCbCKzmCXVcSoM0,fromOurs}', '2') WHERE id = 'd8GUWoqVjt2igXFb2LZ4__준비작업';
SELECT id, it.key, it.value->>'qty' qty, it.value->>'fromStock' fs, it.value->>'fromOurs' fo FROM wm.panel_materials, jsonb_each(data->'items') it
WHERE (id, it.key) IN (('d8GUWoqVjt2igXFb2LZ4__MP','jN5Tva5PPaVw58X1XWol'),('fXyCcb6acKvOiATp3mZu__준비작업','6x8UEUGLED4UuQwMtId1'),('d8GUWoqVjt2igXFb2LZ4__준비작업','LRNLnvCbCKzmCXVcSoM0'));
COMMIT;
