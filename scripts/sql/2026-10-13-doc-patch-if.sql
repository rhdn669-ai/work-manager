-- «그사이 아무도 안 고쳤을 때만» 겉 칸을 바꾼다 — 불량 저장의 동시 수정 사고 막기
-- (2026-10-13 대표님 「조치하고 추가제안까지 ㄱㄱ」 · 불량 흐름 점검 3·4번).
-- 판넬 불량은 「검수」 칸 전체를 읽고-고쳐-통째로 쓴다. 두 사람이 거의 같이 저장하면 나중 사람이
-- 먼저 사람의 변경(조치 사진·확인)을 지웠다. 읽을 때의 updated_at 을 함께 보내, 그사이 바뀌었으면
-- 아무것도 안 하고 null 을 돌려준다 — 앱이 새 값을 다시 읽어 다시 고친다.
\set ON_ERROR_STOP on
CREATE OR REPLACE FUNCTION public.doc_patch_if(
  p_schema text, p_table text, p_id text, p_patch jsonb, p_expect timestamptz)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v jsonb;
begin
  perform public.doc_check(p_schema, p_table);
  execute format('update %I.%I set data = data || $1 where id = $2 and updated_at = $3 returning data',
                 p_schema, p_table)
    into v using p_patch, p_id, p_expect;
  return v;
end $function$;

BEGIN;
SELECT public.doc_patch_if('wm', 'production_panels', '__none__', '{}'::jsonb, now()) IS NULL AS probe_null;
ROLLBACK;
NOTIFY pgrst, 'reload schema';
