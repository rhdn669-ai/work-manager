-- 디에이치 BOM 랜선 15줄의 자리(order)를 메티스 짝 줄과 같게 맞춘다.
-- 2026-09-28 대표님 「랜선 길이별 bom에는 순서 맞췄는데 호기체크에는 안되네」
--
-- 왜 어긋났나  메티스에서 줄마다 품목을 바꿔 적어 길이순으로 맞췄는데, 짝(디에이치) 줄은
--   «같은 품목»으로 찾아져 품목만 따라가고 자리는 안 따라갔다. 그래서 디에이치 랜선 9줄이
--   맨 뒤(276~281)에 남았다. 코드는 v163.5 에서 고친다(orderForTwin — 고칠 때 자리도 맞춤).
-- 짝 찾기  품목×BOX×타입이 같은 줄끼리, 같은 품목이 여럿이면 지금 순서로 1·2번째를 맞댄다(twinOf 와 같은 규칙)
-- 바꾸는 것  디에이치에서 메티스 짝과 자리가 다른 줄의 order (예상 15줄 — 전부 준비작업 랜선)
-- 안전  백업 → 빗장(15줄·전부 LAN) → 맞춤 → 대조(두 BOM 자리 차이 0) → COMMIT
BEGIN;

DROP TABLE IF EXISTS wm.bom_backup_dhlanorder_20260928;
CREATE TABLE wm.bom_backup_dhlanorder_20260928 AS SELECT * FROM wm.bom WHERE data->>'siteId'='DD6L7iqAgW9ENBmKUOEI';

CREATE TEMP TABLE pairs AS
WITH k AS (
  SELECT id, data->>'siteId' AS s, (data->>'order')::numeric AS ord, data->>'name' AS nm,
         COALESCE(data->>'itemId','')||'|'||COALESCE(data->>'box','')||'|'||COALESCE(data->>'variantKeys','[]') AS base
  FROM wm.bom WHERE data->>'siteId' IN ('jlctOy26LwZWsYxsxwrA','DD6L7iqAgW9ENBmKUOEI')),
n AS (SELECT *, row_number() OVER (PARTITION BY s, base ORDER BY ord, id) AS rn FROM k)
SELECT d.id AS did, d.nm, d.ord AS was, m.ord AS want
FROM n m JOIN n d ON m.base=d.base AND m.rn=d.rn
WHERE m.s='jlctOy26LwZWsYxsxwrA' AND d.s='DD6L7iqAgW9ENBmKUOEI' AND m.ord<>d.ord;

DO $$
DECLARE n int; nl int;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE nm ILIKE 'LAN') INTO n, nl FROM pairs;
  IF n <> 15 OR nl <> 15 THEN RAISE EXCEPTION '멈춤 — 맞출 줄 % (그중 LAN %) · 예상 15·15', n, nl; END IF;
END $$;

UPDATE wm.bom b
SET data = b.data || jsonb_build_object('order', p.want, 'updatedAt', now()::text)
FROM pairs p WHERE b.id = p.did;

-- 대조 — 두 BOM 의 짝 줄 자리가 모두 같아야 한다
DO $$
DECLARE n int;
BEGIN
  WITH k AS (
    SELECT id, data->>'siteId' AS s, (data->>'order')::numeric AS ord,
           COALESCE(data->>'itemId','')||'|'||COALESCE(data->>'box','')||'|'||COALESCE(data->>'variantKeys','[]') AS base
    FROM wm.bom WHERE data->>'siteId' IN ('jlctOy26LwZWsYxsxwrA','DD6L7iqAgW9ENBmKUOEI')),
  x AS (SELECT *, row_number() OVER (PARTITION BY s, base ORDER BY ord, id) AS rn FROM k)
  SELECT count(*) INTO n FROM x m JOIN x d ON m.base=d.base AND m.rn=d.rn
   WHERE m.s='jlctOy26LwZWsYxsxwrA' AND d.s='DD6L7iqAgW9ENBmKUOEI' AND m.ord<>d.ord;
  IF n > 0 THEN RAISE EXCEPTION '대조 실패 — 자리 다른 짝 %줄', n; END IF;
  RAISE NOTICE '대조 통과 — 두 BOM 자리 같음';
END $$;

\echo '== 디에이치 랜선 — 맞춘 뒤 =='
SELECT data->>'order' AS ord, replace(data->>'spec','STD LAN-COMMUNICATION_','') AS len
FROM wm.bom WHERE data->>'siteId'='DD6L7iqAgW9ENBmKUOEI' AND data->>'name' ILIKE 'LAN' ORDER BY (data->>'order')::numeric;

COMMIT;
