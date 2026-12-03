-- Breen Cafe · tells staff phones when a CUSTOMER places a new order. Run after 0008 (it uses the same push tokens).
-- Who is alerted: active owners (every branch), and active managers, cashiers and kitchen staff working at the branch the order is for.
-- Orders rung up at the counter by staff do not alert anyone (staff already know about them).

create function public._notify_new_customer_order() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare v_title text; v_body text; v_msgs jsonb; v_type text;
begin
  if new.customer_id is null then return null; end if;                     -- not a customer order

  v_type := case new.order_type when 'delivery' then 'Delivery' when 'dine_in' then 'Dine-in' else 'Pickup' end;
  v_title := 'New order ' || new.number;
  v_body := coalesce(nullif(btrim(new.customer_name), ''), 'A customer') || ' · ' || v_type || ' · UGX ' || to_char(new.total, 'FM999,999,999,999');

  select coalesce(jsonb_agg(jsonb_build_object(
           'to', t.token, 'title', v_title, 'body', v_body, 'sound', 'default', 'channelId', 'new-orders', 'priority', 'high',
           'data', jsonb_build_object('orderId', new.id, 'kind', 'new_order'))), '[]'::jsonb)
    into v_msgs
    from public.push_tokens t
    join public.profiles p on p.id = t.user_id
    where p.active and p.role in ('owner', 'manager', 'cashier', 'kitchen')
      and (p.role = 'owner' or p.location_id = new.location_id);

  if jsonb_array_length(v_msgs) > 0 then
    -- the request is queued with the order: if the order is rolled back (for example an item sold out), no alert is sent
    perform net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb,
      body := v_msgs);
  end if;
  return null;
exception when others then
  return null;     -- an alert problem must never stop a customer from placing an order
end $$;

create trigger notify_new_customer_order after insert on public.orders
  for each row execute function public._notify_new_customer_order();
