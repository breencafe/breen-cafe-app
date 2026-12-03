-- Concurrency Test Setup: Verify advisory lock & order_idempotency uniqueness under multi-session load
-- For true multi-session concurrency (2, 10, 50 simultaneous sessions), run via:
--   for i in $(seq 1 50); do psql "$DATABASE_URL" -v ref="'$SHARED_UUID'" -f supabase/tests/security/concurrent_orders.sql & done; wait
\if :{?ref}
\else
\set ref '11111111-1111-4111-8111-111111111111'
\endif

do $$
declare
  v_uid uuid;
  v_item_id bigint;
  v_id bigint;
begin
  select id into v_uid from public.profiles where role in ('owner', 'cashier') and active limit 1;
  select id into v_item_id from public.menu_items where available limit 1;
  if v_uid is null or v_item_id is null then
    raise notice 'SKIP concurrent_orders.sql: no seeded data';
    return;
  end if;

  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  v_id := public.create_order_idem(
    jsonb_build_object('order_type', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('menu_item_id', v_item_id, 'quantity', 1))),
    :'ref'::uuid
  );
  raise notice 'Session returned order_id=% for ref=%', v_id, :'ref';
end $$;
