-- 001_fees.sql — App "Kos Sekolah" (kos persekolahan anak: pagi + agama)
-- Bayang: projek Supabase qrftnqmxclkhqossmtxs (sama macam Pure Serenity)
-- Selamat dijalankan berulang kali (idempotent). Tidak menyentuh jadual lain.

-- ─────────────────────────────────────────────
-- 1. Anak
-- ─────────────────────────────────────────────
create table if not exists public.fees_children (
  id uuid primary key default gen_random_uuid(),
  nama text not null,
  darjah_pagi text,
  darjah_agama text,
  sekolah_pagi text,
  sekolah_agama text,
  sort_order int not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────
-- 2. Item (yuran atau barang)
--    sesi: 'pagi' | 'agama' | 'kongsi'
--    'kongsi' = dipakai dua-dua sesi (contoh: kasut sekolah)
-- ─────────────────────────────────────────────
create table if not exists public.fees_items (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references public.fees_children(id) on delete cascade,
  nama text not null,
  jenis text not null default 'yuran' check (jenis in ('yuran','barang')),
  sesi text not null default 'pagi' check (sesi in ('pagi','agama','kongsi')),
  harga numeric(10,2) not null default 0 check (harga >= 0),
  kuantiti numeric(6,2) not null default 1 check (kuantiti > 0),
  tahun int not null default extract(year from now())::int,
  tarikh_perlu date,
  nota text,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────
-- 3. Bayaran / pembelian
-- ─────────────────────────────────────────────
create table if not exists public.fees_payments (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.fees_items(id) on delete cascade,
  jumlah numeric(10,2) not null check (jumlah > 0),
  tarikh date not null default current_date,
  oleh text,
  kaedah text,
  nota text,
  created_at timestamptz not null default now()
);

create index if not exists fees_items_child_idx on public.fees_items(child_id);
create index if not exists fees_payments_item_idx on public.fees_payments(item_id);

-- ─────────────────────────────────────────────
-- 4. Senarai pengguna yang dibenarkan (allowlist)
--    Hanya pemilik = c5e0ecf4-ca60-4d0d-82de-999b8e077cfe
--    Nak tambah isteri/suami: insert user_id akaun dia di sini.
-- ─────────────────────────────────────────────
create table if not exists public.fees_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  label text,
  created_at timestamptz not null default now()
);

insert into public.fees_users (user_id, label)
values ('c5e0ecf4-ca60-4d0d-82de-999b8e077cfe', 'pemilik')
on conflict (user_id) do nothing;

-- ─────────────────────────────────────────────
-- 5. RLS
-- ─────────────────────────────────────────────
alter table public.fees_children enable row level security;
alter table public.fees_items enable row level security;
alter table public.fees_payments enable row level security;
alter table public.fees_users enable row level security;

create or replace function public.is_fees_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.fees_users where user_id = auth.uid());
$$;

grant execute on function public.is_fees_user() to authenticated;
revoke execute on function public.is_fees_user() from anon, public;

drop policy if exists fees_users_self on public.fees_users;
create policy fees_users_self on public.fees_users
  for select to authenticated using (user_id = auth.uid());

drop policy if exists fees_children_all on public.fees_children;
create policy fees_children_all on public.fees_children
  for all to authenticated using (public.is_fees_user()) with check (public.is_fees_user());

drop policy if exists fees_items_all on public.fees_items;
create policy fees_items_all on public.fees_items
  for all to authenticated using (public.is_fees_user()) with check (public.is_fees_user());

drop policy if exists fees_payments_all on public.fees_payments;
create policy fees_payments_all on public.fees_payments
  for all to authenticated using (public.is_fees_user()) with check (public.is_fees_user());

grant select, insert, update, delete on public.fees_children  to authenticated;
grant select, insert, update, delete on public.fees_items     to authenticated;
grant select, insert, update, delete on public.fees_payments  to authenticated;
grant select on public.fees_users to authenticated;
revoke all on public.fees_children from anon;
revoke all on public.fees_items from anon;
revoke all on public.fees_payments from anon;
revoke all on public.fees_users from anon;

-- ─────────────────────────────────────────────
-- 6. Kiraan (view ringkasan)
--    jumlah_pagi  = item sesi 'pagi' + 'kongsi'
--    jumlah_agama = item sesi 'agama' + 'kongsi'
--    jumlah_keseluruhan = semua item (kongsi dikira SEKALI sahaja)
-- ─────────────────────────────────────────────
create or replace view public.v_fees_ringkasan
with (security_invoker = true) as
with t as (
  select i.child_id, i.sesi, i.jenis, i.tahun, (i.harga * i.kuantiti) as jumlah,
         coalesce((select sum(p.jumlah) from public.fees_payments p where p.item_id = i.id), 0) as dibayar
  from public.fees_items i
)
select
  t.child_id, t.tahun,
  sum(case when t.sesi in ('pagi','kongsi')  then t.jumlah  else 0 end) as jumlah_pagi,
  sum(case when t.sesi in ('agama','kongsi') then t.jumlah  else 0 end) as jumlah_agama,
  sum(t.jumlah)                                                          as jumlah_keseluruhan,
  sum(case when t.jenis = 'yuran'  then t.jumlah else 0 end)             as jumlah_yuran,
  sum(case when t.jenis = 'barang' then t.jumlah else 0 end)             as jumlah_barang,
  sum(t.dibayar)                                                          as jumlah_dibayar,
  sum(t.jumlah) - sum(t.dibayar)                                          as baki,
  sum(case when t.sesi in ('pagi','kongsi')  then t.jumlah - t.dibayar else 0 end) as baki_pagi,
  sum(case when t.sesi in ('agama','kongsi') then t.jumlah - t.dibayar else 0 end) as baki_agama
from t
group by t.child_id, t.tahun;

grant select on public.v_fees_ringkasan to authenticated;
revoke all on public.v_fees_ringkasan from anon;
