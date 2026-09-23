-- 판금(made)은 재고 통을 거치지 않고 호기 자재 체크에서 바로 적는다.
-- 2026-09-23 대표님 「판금만 재고통에 없이 입고수량 바로 채워넣게」 「지금부터 넣는 판금만 호기체크에서 바로 입고가능하게」
--
-- 지금까지  메티스 설정에 stockLedger.made = true 가 켜져 있어 판금 줄도 「통 실값」 규칙을 탔다.
--   그래서 호기에서 수량을 늘리면 통에 있는 만큼까지만 적히고, 모자라면
--   「재고에 N개 부족 — 재고 화면에서 입고한 뒤」로 막혔다 (PanelMaterialsPage 698~704).
--   그런데 메티스 판금 품목 66개 중 통 문서는 0개 — 판금 통은 한 번도 채워진 적이 없어
--   판금은 언제나 0 에서 막혀 있었다.
--
-- 바꾸는 것  메티스 stockLedger.made : true → false  (한 칸)
-- 그대로 두는 것  stockLedger.paid(도급) · 사급(free 는 늘 통 실값, 설정과 무관) · 통 값 전부
-- 되돌리기  같은 자리를 true 로 되돌리면 끝 — 판금 통 값이 0 이라 잃는 것이 없다
-- 안전  백업 → 변경 → 대조(made=false · paid=true 유지 · 통 무변동) → COMMIT
BEGIN;

DROP TABLE IF EXISTS wm.settings_backup_madeledger_20260923;
CREATE TABLE wm.settings_backup_madeledger_20260923 AS SELECT * FROM wm.settings;

-- 빗장 — 지금 켜져 있는 상태라야 끈다
DO $$
DECLARE v text;
BEGIN
  SELECT data->'메티스'->'stockLedger'->>'made' INTO v FROM wm.settings WHERE id='paidSets';
  IF v IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '멈춤 — 메티스 판금 통 규칙이 이미 %입니다 (예상 true)', COALESCE(v,'없음'); END IF;
END $$;

UPDATE wm.settings
SET data = jsonb_set(data, '{메티스,stockLedger,made}', 'false'::jsonb, true)
         || jsonb_build_object('updatedAt', now()::text)
WHERE id='paidSets';

-- 대조 ① 판금은 꺼지고 도급은 켜진 채여야 한다
DO $$
DECLARE m text; p text;
BEGIN
  SELECT data->'메티스'->'stockLedger'->>'made', data->'메티스'->'stockLedger'->>'paid'
    INTO m, p FROM wm.settings WHERE id='paidSets';
  IF m <> 'false' THEN RAISE EXCEPTION '대조 실패 — 판금이 % 입니다', m; END IF;
  IF p <> 'true'  THEN RAISE EXCEPTION '대조 실패 — 도급이 % 로 바뀌었습니다 (true 여야 함)', p; END IF;
  RAISE NOTICE '판금 % · 도급 %', m, p;
END $$;

-- 대조 ② 통(paid_stock·free_stock)은 한 줄도 안 바뀐다
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM wm.paid_stock;
  RAISE NOTICE '도급·판금 통 %줄 (건드리지 않음)', n;
END $$;

-- 대조 ③ 다른 설정 문서는 그대로
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM wm.settings s JOIN wm.settings_backup_madeledger_20260923 k ON k.id=s.id
   WHERE s.id <> 'paidSets' AND s.data::text <> k.data::text;
  IF n > 0 THEN RAISE EXCEPTION '대조 실패 — 다른 설정 %줄이 바뀌었습니다', n; END IF;
END $$;

\echo '== 바꾼 뒤 =='
SELECT jsonb_pretty(data) FROM wm.settings WHERE id='paidSets';

COMMIT;
