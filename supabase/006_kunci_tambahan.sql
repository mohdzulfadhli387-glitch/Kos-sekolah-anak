-- 006_kunci_tambahan.sql
-- Audit: ketatkan lagi kebenaran & integriti data Kos Sekolah.
--   1. View v_fees_ringkasan: buang hak tulis (INSERT/UPDATE/DELETE/TRUNCATE/...) dari authenticated.
--      (Datang dari default privileges Supabase, bukan dari GRANT kita.)
--   2. is_fees_user(): search_path = '' + nama penuh (lebih kukuh).
--   3. Had munasabah: tahun 2000..2100, nama 1..200 aksara.
--   4. Trigger: jumlah bayaran seorang item TIDAK boleh melebihi harga x kuantiti item.
-- Selamat dijalankan berulang kali (idempotent).

-- ── 1. View: baca sahaja ─────────────────────────────────────
revoke insert, update, delete, truncate, references, trigger
  on public.v_fees_ringkasan from authenticated, anon;
grant select on public.v_fees_ringkasan to authenticated;

-- ── 2. is_fees_user: search_path kosong ──────────────────────
create or replace function public.is_fees_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.fees_users where user_id = auth.uid());
$$;
revoke execute on function public.is_fees_user() from anon, public;
grant execute on function public.is_fees_user() to authenticated;

-- ── 3. Had tahun & panjang nama ──────────────────────────────
alter table public.fees_items drop constraint if exists fees_items_tahun_check;
alter table public.fees_items add constraint fees_items_tahun_check
  check (tahun between 2000 and 2100);

alter table public.fees_items drop constraint if exists fees_items_nama_check;
alter table public.fees_items add constraint fees_items_nama_check
  check (char_length(btrim(nama)) between 1 and 200);

alter table public.fees_katalog drop constraint if exists fees_katalog_nama_check;
alter table public.fees_katalog add constraint fees_katalog_nama_check
  check (char_length(btrim(nama)) between 1 and 200);

alter table public.fees_children drop constraint if exists fees_children_nama_check;
alter table public.fees_children add constraint fees_children_nama_check
  check (char_length(btrim(nama)) between 1 and 120);

alter table public.fees_payments drop constraint if exists fees_payments_teks_check;
alter table public.fees_payments add constraint fees_payments_teks_check
  check (char_length(coalesce(oleh, '')) <= 80
     and char_length(coalesce(kaedah, '')) <= 80
     and char_length(coalesce(nota, '')) <= 500);

-- ── 4. Bayaran tak boleh lebih daripada harga item ──────────
create or replace function public.fees_payments_had() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_jumlah numeric;
  v_lain numeric;
begin
  select i.harga * i.kuantiti into v_jumlah
    from public.fees_items i where i.id = new.item_id;
  if v_jumlah is null then
    return new;
  end if;
  select coalesce(sum(p.jumlah), 0) into v_lain
    from public.fees_payments p
   where p.item_id = new.item_id
     and (tg_op = 'INSERT' or p.id <> new.id);
  if v_lain + new.jumlah > v_jumlah + 0.01 then
    raise exception 'Jumlah bayaran RM % melebihi baki item RM %.',
      to_char(new.jumlah, 'FM999999990.00'), to_char(greatest(v_jumlah - v_lain, 0), 'FM999999990.00')
      using errcode = '23514';
  end if;
  return new;
end $$;

drop trigger if exists fees_payments_had_trg on public.fees_payments;
create trigger fees_payments_had_trg
  before insert or update of jumlah, item_id on public.fees_payments
  for each row execute function public.fees_payments_had();

revoke all on function public.fees_payments_had() from anon, authenticated;

-- Nota: default privileges Supabase still give anon/authenticated ALL on tables
-- created later. Every new fees_* table MUST run:
--   alter table public.fees_x enable row level security;
--   revoke all on public.fees_x from anon;
--   grant select, insert, update, delete on public.fees_x to authenticated;
