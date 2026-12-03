-- Breen Cafe · tells customers when their order is ready (and when a delivery is on its way).
-- Run after 0010. The phone alert is sent straight from the database to Expo's push service when the kitchen
-- changes the order's status, so no extra server or secret key is needed.

-- pg_net lets the database make web requests. On Supabase this normally just works; if the line below fails,
-- switch it on under Database → Extensions and run this file again.
do $$ begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net could not be enabled here. Enable it in Database > Extensions, then run this file again.';
end $$;

/* One row per phone that has allowed notifications. A phone belongs to whoever signed in on it last. */
create table public.push_tokens (
  token text primary key check (token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,}\]$'),
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null default '' check (char_length(platform) <= 20),
  updated_at timestamptz not null default now()
);
create index push_tokens_user_idx on public.push_tokens (user_id);
alter table public.push_tokens enable row level security;            -- no policies: only the functions below touch it
revoke all on public.push_tokens from anon, authenticated;

create function public.register_push_token(p_token text, p_platform text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please sign in again'; end if;
  insert into public.push_tokens (token, user_id, platform) values (p_token, auth.uid(), coalesce(p_platform, ''))
    on conflict (token) do update set user_id = auth.uid(), platform = excluded.platform, updated_at = now();
end $$;

create function public.unregister_push_token(p_token text) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.push_tokens where token = p_token and user_id = auth.uid();
end $$;

revoke all on function public.register_push_token(text, text), public.unregister_push_token(text) from public, anon, authenticated;
grant execute on function public.register_push_token(text, text), public.unregister_push_token(text) to authenticated;

/* When an order a customer placed becomes READY (or OUT FOR DELIVERY), alert every phone that customer is signed in on. */
create function public._notify_order_status() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare v_title text; v_body text; v_msgs jsonb;
begin
  if new.customer_id is null or new.status is not distinct from old.status then return null; end if;

  if new.status = 'ready' then
    v_title := 'Your order is ready 🎉';
    v_body := case when new.order_type = 'delivery'
      then 'Order ' || new.number || ' is ready and will be on its way shortly.'
      else 'Order ' || new.number || ' is ready. Please come and collect it.' end;
  elsif new.status = 'out_for_delivery' then
    v_title := 'Your order is on its way 🛵';
    v_body := 'Order ' || new.number || ' is out for delivery.';
  else
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'to', token, 'title', v_title, 'body', v_body, 'sound', 'default', 'channelId', 'orders', 'priority', 'high',
           'data', jsonb_build_object('orderId', new.id, 'status', new.status))), '[]'::jsonb)
    into v_msgs from public.push_tokens where user_id = new.customer_id;

  if jsonb_array_length(v_msgs) > 0 then
    perform net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb,
      body := v_msgs);
  end if;
  return null;
exception when others then
  return null;     -- a notification problem must never stop the kitchen from moving an order along
end $$;

create trigger notify_order_status after update of status on public.orders
  for each row when (old.status is distinct from new.status)
  execute function public._notify_order_status();
