-- 「얹어 저장 + 지우기 + 숫자 더하기 + 목록 넣기」를 서버 한 번에 (2026-10-08 대표님 「어플이 느려졌다」).
--
-- 앱은 터널을 거쳐 서버에 붙어 한 번 오가는 데 0.3초(튀면 1~3초)가 든다. 재고 통 저장 한 번이
-- doc_merge → doc_increment(수량) → doc_increment(당사 몫) → doc_array(기록) 로 3~4번 오갔다.
-- 이 함수는 그 넷을 한 번에 하고, 마지막 모습(data)을 돌려준다 — 앱이 «방금 쓴 값»으로 기억해 두는 데 쓴다.
-- 동작은 기존 함수들과 똑같다:
--   patch  doc_merge 와 같다(없으면 새로 만든다). 빈 {} 면 건너뛴다 — 없는 줄을 빈 채로 만들지 않는다
--   dels   doc_patch 의 지우기와 같다(맨 위 칸)
--   ops    [{k:'inc', f, by}] doc_increment · [{k:'array', f, add, rm}] doc_array 와 같다
\set ON_ERROR_STOP on
CREATE OR REPLACE FUNCTION public.doc_merge_ops(
  p_schema text, p_table text, p_id text,
  p_patch jsonb DEFAULT '{}'::jsonb, p_dels text[] DEFAULT '{}'::text[], p_ops jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v jsonb; k text; o jsonb; cur jsonb; nxt jsonb;
begin
  perform public.doc_check(p_schema, p_table);
  if p_patch is not null and p_patch <> '{}'::jsonb then
    execute format('insert into %I.%I (id, data) values ($1, $2)
                    on conflict (id) do update set data = public.jsonb_deep_merge(%I.%I.data, $2)',
                   p_schema, p_table, p_schema, p_table)
      using p_id, p_patch;
  end if;
  if array_length(p_dels, 1) is not null then
    foreach k in array p_dels loop
      execute format('update %I.%I set data = data - $1 where id = $2', p_schema, p_table) using k, p_id;
    end loop;
  end if;
  for o in select * from jsonb_array_elements(coalesce(p_ops, '[]'::jsonb)) loop
    if o->>'k' = 'inc' then
      execute format('update %I.%I set data = jsonb_set(data, ARRAY[%L],
                        to_jsonb(coalesce((data->>%L)::numeric,0) + $1)) where id = $2',
                     p_schema, p_table, o->>'f', o->>'f') using (o->>'by')::numeric, p_id;
    elsif o->>'k' = 'array' then
      execute format('select data->%L from %I.%I where id = $1', o->>'f', p_schema, p_table) into cur using p_id;
      cur := coalesce(cur, '[]'::jsonb);
      select coalesce(jsonb_agg(x), '[]'::jsonb) into nxt
      from (select distinct x from (select jsonb_array_elements(cur) x
            union select jsonb_array_elements(coalesce(o->'add', '[]'::jsonb)) x) u
            where x not in (select jsonb_array_elements(coalesce(o->'rm', '[]'::jsonb)))) d;
      execute format('update %I.%I set data = jsonb_set(data, ARRAY[%L], $1) where id = $2',
                     p_schema, p_table, o->>'f') using nxt, p_id;
    else
      raise exception '모르는 일: %', o->>'k';
    end if;
  end loop;
  execute format('select data from %I.%I where id = $1', p_schema, p_table) into v using p_id;
  return v;
end $function$;

-- 같은 이름의 «시험» 줄로 확인하고 지운다 (표는 건드리지 않는다)
BEGIN;
SELECT public.doc_merge_ops('wm', 'free_stock', '__probe__', '{"qty": 1, "name": "probe"}'::jsonb, '{}',
  '[{"k":"inc","f":"qty","by":2},{"k":"array","f":"log","add":[{"n":1}],"rm":[]}]'::jsonb) AS probe;
ROLLBACK;
NOTIFY pgrst, 'reload schema';
