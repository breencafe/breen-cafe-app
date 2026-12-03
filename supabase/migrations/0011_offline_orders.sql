-- Breen Cafe · saving orders offline. Run after 0009.
-- When the internet drops, the app keeps orders on the phone and sends them later. Every order carries a unique
-- reference, so if a send is repeated (the answer got lost, the app was closed mid-send) the SAME order comes back
-- instead of a second one being created. Payments are part of the order, so they are repeat-safe too.

alter table public.orders add column client_ref uuid;
create unique index orders_client_ref_idx on public.orders (created_by, client_ref) where client_ref is not null;

create function public.create_order_idem(p jsonb, p_client_ref uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if auth.uid() is null then raise exception 'Please sign in again'; end if;
  if p_client_ref is not null then
    select id into v_id from public.orders where created_by = auth.uid() and client_ref = p_client_ref;
    if v_id is not null then return v_id; end if;                      -- already received: hand back the same order
  end if;
  v_id := public.create_order(p);                                      -- all the usual checks, stock and payment rules apply
  if p_client_ref is not null then
    update public.orders set client_ref = p_client_ref where id = v_id;   -- a clash with a parallel send aborts this one, and the retry finds the first
  end if;
  return v_id;
end $$;

revoke all on function public.create_order_idem(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.create_order_idem(jsonb, uuid) to authenticated;
