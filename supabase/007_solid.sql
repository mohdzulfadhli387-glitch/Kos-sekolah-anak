-- ============================================================
-- 007_solid.sql  —  Fasa 0/1: asas "solid" Kos Sekolah
--   * tong sampah 30 hari (deleted_at) untuk anak, item, bayaran
--   * halang item pendua (unique index, rekod aktif sahaja)
--   * kunci baris item + semak tarikh bayaran (tak boleh masa hadapan)
--   * view v_fees_ringkasan abaikan rekod dalam tong sampah
--   * pg_cron buang rekod tong sampah yang lebih 30 hari
-- Semua perubahan berbentuk tambahan (additive) — boleh rollback.
-- ============================================================

alter table public.fees_children add column if not exists deleted_at timestamptz;
alter table public.fees_items    add column if not exists deleted_at timestamptz;
alter table public.fees_payments add column if not exists deleted_at timestamptz;

create index if not exists fees_children_active_idx on public.fees_children (id) where deleted_at is null;
create index if not exists fees_items_active_idx    on public.fees_items (child_id, tahun) where deleted_at is null;
create index if not exists fees_payments_active_idx on public.fees_payments (item_id) where deleted_at is null;

-- Satu item = satu anak + tahun + sesi + nama (ruang kosong & huruf besar/kecil diabaikan).
-- Hanya untuk rekod aktif — rekod dalam tong sampah tidak menghalang.
create unique index if not exists fees_items_uniq_active
  on public.fees_items (child_id, tahun, sesi, lower(btrim(nama)))
  where deleted_at is null;

-- View ringkasan: abaikan anak/item/bayaran yang sudah dipadam (deleted_at)
create or replace view public.v_fees_ringkasan with (security_invoker = true) as
with t as (
  select i.child_id, i.sesi, i.jenis, i.tahun,
         (i.harga * i.kuantiti) as jumlah,
         coalesce((
           select sum(p.jumlah)
             from public.fees_payments p
            where p.item_id = i.id and p.deleted_at is null
         ), 0) as dibayar
    from public.fees_items i
    join public.fees_children c on c.id = i.child_id and c.deleted_at is null
   where i.deleted_at is null
)
select child_id,
       tahun,
       sum(case when sesi = any (array['pagi'::text, 'kongsi'::text]) then jumlah else 0::numeric end) as jumlah_pagi,
       sum(case when sesi = any (array['agama'::text, 'kongsi'::text]) then jumlah else 0::numeric end) as jumlah_agama,
       sum(case when sesi = any (array['menengah'::text, 'kongsi'::text]) then jumlah else 0::numeric end) as jumlah_menengah,
       sum(jumlah) as jumlah_keseluruhan,
       sum(case when jenis = 'yuran'::text then jumlah else 0::numeric end) as jumlah_yuran,
       sum(case when jenis = 'barang'::text then jumlah else 0::numeric end) as jumlah_barang,
       sum(dibayar) as jumlah_dibayar,
       (sum(jumlah) - sum(dibayar)) as baki,
       sum(case when sesi = any (array['pagi'::text, 'kongsi'::text]) then (jumlah - dibayar) else 0::numeric end) as baki_pagi,
       sum(case when sesi = any (array['agama'::text, 'kongsi'::text]) then (jumlah - dibayar) else 0::numeric end) as baki_agama,
       sum(case when sesi = any (array['menengah'::text, 'kongsi'::text]) then (jumlah - dibayar) else 0::numeric end) as baki_menengah
  from t
 group by child_id, tahun;

-- Trigger bayaran: kunci baris item (elak dua orang rekod serentak melebihi jumlah),
-- tolak tarikh masa hadapan, tolak bayaran pada item yang sudah dipadam.
create or replace function public.fees_payments_had() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_jumlah numeric;
  v_padam timestamptz;
  v_lain numeric;
begin
  if new.tarikh > (now() at time zone 'Asia/Kuala_Lumpur')::date then
    raise exception 'Tarikh bayaran tidak boleh pada masa hadapan.' using errcode = '23514';
  end if;

  select i.harga * i.kuantiti, i.deleted_at
    into v_jumlah, v_padam
    from public.fees_items i
   where i.id = new.item_id
     for update;

  if not found then
    return new;
  end if;

  if v_padam is not null and (tg_op = 'INSERT' or new.deleted_at is null) then
    raise exception 'Item ini sudah dipadam.' using errcode = '23514';
  end if;

  select coalesce(sum(p.jumlah), 0)
    into v_lain
    from public.fees_payments p
   where p.item_id = new.item_id
     and p.deleted_at is null
     and (tg_op = 'INSERT' or p.id <> new.id);

  if v_lain + new.jumlah > v_jumlah + 0.01 then
    raise exception 'Jumlah bayaran RM % melebihi baki item RM %.',
      to_char(new.jumlah, 'FM999999990.00'),
      to_char(greatest(v_jumlah - v_lain, 0), 'FM999999990.00')
      using errcode = '23514';
  end if;

  return new;
end $$;

-- Buang kekal rekod tong sampah yang sudah lebih 30 hari
create or replace function public.fees_purge_trash() returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer := 0;
  c integer;
begin
  delete from public.fees_payments
   where deleted_at is not null and deleted_at < now() - interval '30 days';
  get diagnostics c = row_count; n := n + c;

  delete from public.fees_items
   where deleted_at is not null and deleted_at < now() - interval '30 days';
  get diagnostics c = row_count; n := n + c;

  delete from public.fees_children
   where deleted_at is not null and deleted_at < now() - interval '30 days';
  get diagnostics c = row_count; n := n + c;

  return n;
end $$;

revoke all on function public.fees_purge_trash() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'fees-purge-trash') then
    perform cron.unschedule('fees-purge-trash');
  end if;
  -- Ahad 19:30 UTC = Isnin 03:30 waktu Malaysia
  perform cron.schedule('fees-purge-trash', '30 19 * * 0', 'select public.fees_purge_trash()');
end $$;

notify pgrst, 'reload schema';
