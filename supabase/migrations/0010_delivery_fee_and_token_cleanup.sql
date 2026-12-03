-- Breen Cafe · a delivery fee customers cannot change, and automatic clean-up of old push tokens. Run after 0009.

/* 1. FLAT DELIVERY FEE.
   Until now the app let a customer type their own delivery fee, so it could be set to zero by editing the request.
   From now on a customer's delivery order always gets the fee saved in Settings (Delivery fee), and pickup orders get none.
   Staff ringing up an order can still enter their own fee. The fee starts at 0 (free delivery): SET IT in Settings. */
insert into public.settings (key, value) values ('delivery_fee', '0') on conflict (key) do nothing;

create function public._orders_flat_delivery_fee() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_fee bigint;
begin
  if public.my_role() = 'client' then
    v_fee := case when new.order_type = 'delivery'
      then coalesce(nullif(regexp_replace(coalesce((select value from public.settings where key = 'delivery_fee'), '0'), '[^0-9]', '', 'g'), '')::bigint, 0)
      else 0 end;
    new.total := new.total - coalesce(new.delivery_fee, 0) + v_fee;
    new.delivery_fee := v_fee;
  end if;
  return new;
end $$;
create trigger orders_flat_delivery_fee before insert on public.orders
  for each row execute function public._orders_flat_delivery_fee();

/* 2. OLD PUSH TOKENS.
   A phone that uninstalled the app never tells us, so its token would be messaged forever. Every phone that opens the app
   refreshes its token (updated_at), so tokens not refreshed for 90 days belong to dead installs and are removed here.
   It runs whenever any phone registers, so no scheduled job is needed. */
create or replace function public.register_push_token(p_token text, p_platform text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please sign in again'; end if;
  insert into public.push_tokens (token, user_id, platform) values (p_token, auth.uid(), coalesce(p_platform, ''))
    on conflict (token) do update set user_id = auth.uid(), platform = excluded.platform, updated_at = now();
  delete from public.push_tokens where updated_at < now() - interval '90 days';
end $$;
