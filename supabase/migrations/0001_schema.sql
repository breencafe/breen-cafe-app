-- Breen Cafe · schema, security (RLS) and realtime.  Amounts are whole UGX (bigint).
-- Run in the Supabase SQL editor (or `supabase db push`). Then run 0002_functions.sql, then seed.sql.

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  email text not null default '',
  role text not null default 'cashier' check (role in ('owner','manager','cashier','waiter','kitchen')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.settings (key text primary key, value text not null);

create table public.menu_items (
  id bigint generated always as identity primary key,
  name text not null,
  category text not null,
  price bigint not null check (price >= 0),
  cost bigint not null default 0 check (cost >= 0),
  emoji text not null default '☕',
  description text not null default '',
  available boolean not null default true,
  track_stock boolean not null default false,
  stock integer not null default 0 check (stock >= 0),
  created_at timestamptz not null default now()
);

create table public.orders (
  id bigint generated always as identity primary key,
  number text not null unique,
  order_type text not null check (order_type in ('dine_in','takeaway','delivery')),
  table_number text not null default '',
  customer_name text not null default '',
  customer_phone text not null default '',
  delivery_address text not null default '',
  delivery_fee bigint not null default 0,
  status text not null default 'pending'
    check (status in ('pending','preparing','ready','out_for_delivery','completed','cancelled')),
  note text not null default '',
  subtotal bigint not null,
  discount_type text check (discount_type in ('percent','amount')),
  discount_value bigint not null default 0,
  discount_amount bigint not null default 0,
  discount_reason text not null default '',
  total bigint not null,
  created_by uuid not null constraint orders_created_by_fkey references public.profiles(id),
  waiter_id uuid constraint orders_waiter_id_fkey references public.profiles(id),
  ready_ack integer not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ready_at timestamptz,
  completed_at timestamptz
);
create index orders_created_idx on public.orders (created_at);
create index orders_status_idx on public.orders (status);

create table public.order_items (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders(id) on delete cascade,
  menu_item_id bigint references public.menu_items(id),
  name text not null,
  quantity integer not null,
  unit_price bigint not null,
  unit_cost bigint not null default 0,
  note text not null default '',
  refunded_qty integer not null default 0
);
create index order_items_order_idx on public.order_items (order_id);

create table public.payments (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders(id) on delete cascade,
  method text not null,
  amount bigint not null check (amount > 0),
  reference text not null default '',
  created_by uuid not null constraint payments_created_by_fkey references public.profiles(id),
  created_at timestamptz not null default now()
);
create index payments_order_idx on public.payments (order_id);

create table public.refunds (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders(id) on delete cascade,
  amount bigint not null check (amount > 0),
  method text not null,
  reason text not null,
  items jsonb not null default '[]',
  created_by uuid not null constraint refunds_created_by_fkey references public.profiles(id),
  created_at timestamptz not null default now()
);
create index refunds_order_idx on public.refunds (order_id);

create table public.suppliers (
  id bigint generated always as identity primary key,
  name text not null,
  phone text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now()
);
create table public.inventory (
  id bigint generated always as identity primary key,
  name text not null,
  unit text not null default 'pcs',
  current numeric not null default 0,
  min_quantity numeric not null default 0,
  cost_per_unit bigint not null default 0,
  supplier_id bigint references public.suppliers(id),
  updated_at timestamptz not null default now()
);
create table public.purchases (
  id bigint generated always as identity primary key,
  supplier_id bigint references public.suppliers(id),
  total bigint not null default 0,
  paid bigint not null default 0,
  note text not null default '',
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create table public.purchase_items (
  id bigint generated always as identity primary key,
  purchase_id bigint not null references public.purchases(id) on delete cascade,
  inventory_id bigint not null references public.inventory(id),
  name text not null,
  quantity numeric not null,
  unit_cost bigint not null
);
create table public.purchase_payments (
  id bigint generated always as identity primary key,
  purchase_id bigint not null references public.purchases(id) on delete cascade,
  amount bigint not null,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

/* ---------- profile created automatically for every new auth user ---------- */
-- The very first user becomes the owner; everyone after starts as a cashier (the owner changes roles in the app).
-- Turn OFF "Allow new users to sign up" in Authentication settings: staff are created by the owner only.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name, email, role)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'name', ''), split_part(coalesce(new.email, 'staff'), '@', 1)),
    coalesce(new.email, ''),
    case when exists (select 1 from public.profiles) then 'cashier' else 'owner' end
  );
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

/* ---------- role helpers ---------- */
create function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active
$$;

create function public.require_role(variadic roles text[]) returns text
language plpgsql stable security definer set search_path = public as $$
declare r text := public.my_role();
begin
  if r is null then raise exception 'Please sign in again'; end if;
  if not (r = any(roles)) then raise exception 'You do not have permission to do that'; end if;
  return r;
end $$;

/* ---------- row level security ----------
   Staff can READ operational data. Every change to orders, payments, refunds and purchases goes through the
   functions in 0002_functions.sql, which check the role and keep the numbers consistent. */
alter table public.profiles enable row level security;
alter table public.settings enable row level security;
alter table public.menu_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;
alter table public.refunds enable row level security;
alter table public.suppliers enable row level security;
alter table public.inventory enable row level security;
alter table public.purchases enable row level security;
alter table public.purchase_items enable row level security;
alter table public.purchase_payments enable row level security;

create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.my_role() is not null);
create policy profiles_owner_update on public.profiles for update to authenticated
  using (public.my_role() = 'owner') with check (public.my_role() = 'owner');

create policy settings_read on public.settings for select to authenticated using (public.my_role() is not null);
create policy settings_write on public.settings for all to authenticated
  using (public.my_role() in ('owner','manager')) with check (public.my_role() in ('owner','manager'));

-- menu costs are private: only managers read the table directly; everyone else uses get_menu()
create policy menu_manage on public.menu_items for all to authenticated
  using (public.my_role() in ('owner','manager')) with check (public.my_role() in ('owner','manager'));

create policy orders_read on public.orders for select to authenticated using (public.my_role() is not null);
create policy order_items_read on public.order_items for select to authenticated using (public.my_role() is not null);
create policy payments_read on public.payments for select to authenticated using (public.my_role() is not null);
create policy refunds_read on public.refunds for select to authenticated using (public.my_role() is not null);

create policy suppliers_manage on public.suppliers for all to authenticated
  using (public.my_role() in ('owner','manager')) with check (public.my_role() in ('owner','manager'));
create policy inventory_read on public.inventory for select to authenticated
  using (public.my_role() in ('owner','manager','kitchen'));
create policy inventory_write on public.inventory for all to authenticated
  using (public.my_role() in ('owner','manager')) with check (public.my_role() in ('owner','manager'));
create policy purchases_read on public.purchases for select to authenticated using (public.my_role() in ('owner','manager'));
create policy purchase_items_read on public.purchase_items for select to authenticated using (public.my_role() in ('owner','manager'));
create policy purchase_payments_read on public.purchase_payments for select to authenticated using (public.my_role() in ('owner','manager'));

/* ---------- realtime: the kitchen screen and waiter alerts listen to these ---------- */
alter publication supabase_realtime add table public.orders, public.payments;

insert into public.settings (key, value) values
  ('cafe_name', 'Breen Cafe'), ('cafe_tagline', 'Worship Harvest Ministries'),
  ('cafe_address', ''), ('cafe_phone', ''), ('receipt_footer', 'Thank you for visiting Breen Cafe!');