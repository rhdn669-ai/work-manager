-- 이미 있는 불량 항목에 고유 번호(id)를 단다 (2026-09-28 잔상 검토 D1·D2).
-- 코드(v164.4)부터 새 불량은 번호를 달고 나온다. 옛 불량도 번호로 찾히게 한 번에 채운다.
-- 바꾸는 것  검수.차1/차2.공정비고.<BOX>.항목[] 중 id 가 없는 것에 id 만 추가(다른 칸은 그대로)
-- 안전  백업 → 빗장(대상 수 확인) → 채움 → 대조(번호 없는 항목 0 · 항목 수 그대로) → COMMIT
BEGIN;

DROP TABLE IF EXISTS wm.pp_backup_defectid_20260928;
CREATE TABLE wm.pp_backup_defectid_20260928 AS SELECT * FROM wm.production_panels;

CREATE TEMP TABLE before AS
SELECT count(*) FILTER (WHERE NOT (it ? 'id')) AS noid, count(*) AS total
FROM wm.production_panels p,
     LATERAL jsonb_each(COALESCE(p.data->'검수','{}'::jsonb)) r,
     LATERAL jsonb_each(CASE WHEN r.key IN ('차1','차2') AND jsonb_typeof(r.value->'공정비고')='object' THEN r.value->'공정비고' ELSE '{}'::jsonb END) b,
     LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(b.value->'항목')='array' THEN b.value->'항목' ELSE '[]'::jsonb END) it;

DO $$ DECLARE n int; t int; BEGIN
  SELECT noid, total INTO n, t FROM before;
  RAISE NOTICE '불량 항목 % 개 중 번호 없는 것 % 개', t, n;
  IF n > 50 THEN RAISE EXCEPTION '멈춤 — 번호 없는 항목이 % 개(예상 50 이하)', n; END IF;
END $$;

-- 판넬마다 검수 문서를 다시 짠다 — 번호 없는 항목에만 id 를 붙인다
UPDATE wm.production_panels p
SET data = jsonb_set(p.data, '{검수}', (
  SELECT jsonb_object_agg(r.key,
    CASE WHEN r.key IN ('차1','차2') AND jsonb_typeof(r.value->'공정비고')='object' THEN
      r.value || jsonb_build_object('공정비고', (
        SELECT jsonb_object_agg(b.key,
          CASE WHEN jsonb_typeof(b.value->'항목')='array' THEN
            b.value || jsonb_build_object('항목', (
              SELECT COALESCE(jsonb_agg(
                CASE WHEN it ? 'id' THEN it
                     ELSE it || jsonb_build_object('id', 'd' || substr(md5(p.id || r.key || b.key || ord::text || random()::text), 1, 12)) END
                ORDER BY ord), '[]'::jsonb)
              FROM jsonb_array_elements(b.value->'항목') WITH ORDINALITY AS e(it, ord)))
          ELSE b.value END)
        FROM jsonb_each(r.value->'공정비고') b))
    ELSE r.value END)
  FROM jsonb_each(p.data->'검수') r))
WHERE p.data ? '검수' AND jsonb_typeof(p.data->'검수')='object'
  AND EXISTS (
    SELECT 1 FROM jsonb_each(p.data->'검수') r,
      LATERAL jsonb_each(CASE WHEN r.key IN ('차1','차2') AND jsonb_typeof(r.value->'공정비고')='object' THEN r.value->'공정비고' ELSE '{}'::jsonb END) b,
      LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(b.value->'항목')='array' THEN b.value->'항목' ELSE '[]'::jsonb END) it
    WHERE NOT (it ? 'id'));

DO $$ DECLARE n int; t int; t0 int; BEGIN
  SELECT count(*) FILTER (WHERE NOT (it ? 'id')), count(*) INTO n, t
  FROM wm.production_panels p,
       LATERAL jsonb_each(COALESCE(p.data->'검수','{}'::jsonb)) r,
       LATERAL jsonb_each(CASE WHEN r.key IN ('차1','차2') AND jsonb_typeof(r.value->'공정비고')='object' THEN r.value->'공정비고' ELSE '{}'::jsonb END) b,
       LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(b.value->'항목')='array' THEN b.value->'항목' ELSE '[]'::jsonb END) it;
  SELECT total INTO t0 FROM before;
  IF n > 0 THEN RAISE EXCEPTION '대조 실패 — 번호 없는 항목 % 개 남음', n; END IF;
  IF t <> t0 THEN RAISE EXCEPTION '대조 실패 — 항목 수 % → %', t0, t; END IF;
  RAISE NOTICE '대조 통과 — 항목 % 개 모두 번호 있음', t;
END $$;

COMMIT;
