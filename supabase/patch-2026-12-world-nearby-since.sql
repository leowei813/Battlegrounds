-- v17.5.0：其他玩家的據點與隊伍只下載有變動的部分（減少流量）。
-- 在 Supabase 後台的 SQL Editor 貼上整段執行一次即可（只新增一個查詢函式，不影響資料與舊版遊戲）。

-- 回傳範圍內所有玩家的編號（ids，用來知道誰已經不在），以及 p_since（毫秒）之後更新過的玩家完整資料（players）
create or replace function public.jdqs_world_nearby_since(p_lat double precision, p_lon double precision, p_km double precision, p_exclude text, p_since bigint)
returns json language sql security definer set search_path = public as $$
  with base as (
    select * from public.jdqs_world
    where id <> coalesce(p_exclude, '')
      and abs(lat - p_lat) <= least(p_km, 20) / 111.32
      and abs(lon - p_lon) <= least(p_km, 20) / (111.32 * greatest(cos(radians(p_lat)), 0.1))
      and updated_at > (extract(epoch from clock_timestamp()) * 1000)::bigint - 3 * 86400000
    limit 100
  )
  select json_build_object('status', 'ok',
    'ids', (select coalesce(json_agg(b.id), '[]'::json) from base b),
    'players', (select coalesce(json_agg(b.payload || jsonb_build_object('id', b.id, 'updatedAt', b.updated_at)), '[]'::json) from base b where b.updated_at > coalesce(p_since, 0)));
$$;

revoke all on function public.jdqs_world_nearby_since(double precision, double precision, double precision, text, bigint) from public;
grant execute on function public.jdqs_world_nearby_since(double precision, double precision, double precision, text, bigint) to anon, authenticated;
