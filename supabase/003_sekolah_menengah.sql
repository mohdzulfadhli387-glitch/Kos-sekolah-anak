-- 003_sekolah_menengah.sql
-- Tambah sesi "menengah" (Sekolah Menengah) sebagai sesi ketiga.
-- Nilai dalam database kekal: 'pagi' = Sekolah Kebangsaan, 'agama' = Sekolah Agama,
-- 'menengah' = Sekolah Menengah, 'kongsi' = dipakai semua sesi (dikira sekali).

alter table public.fees_children add column if not exists darjah_menengah text;
alter table public.fees_children add column if not exists sekolah_menengah text;

alter table public.fees_items drop constraint if exists fees_items_sesi_check;
alter table public.fees_items add constraint fees_items_sesi_check
  check (sesi in ('pagi','agama','menengah','kongsi'));

alter table public.fees_katalog drop constraint if exists fees_katalog_sesi_check;
alter table public.fees_katalog add constraint fees_katalog_sesi_check
  check (sesi in ('pagi','agama','menengah','kongsi'));

-- kuantiti mesti nombor bulat (1, 2, 3 ...) — buang nilai pecahan kalau ada
update public.fees_items   set kuantiti = greatest(1, trunc(kuantiti)) where kuantiti <> trunc(kuantiti);
update public.fees_katalog set kuantiti = greatest(1, trunc(kuantiti)) where kuantiti <> trunc(kuantiti);

alter table public.fees_items drop constraint if exists fees_items_kuantiti_check;
alter table public.fees_items add constraint fees_items_kuantiti_check
  check (kuantiti > 0 and kuantiti = trunc(kuantiti));

alter table public.fees_katalog drop constraint if exists fees_katalog_kuantiti_check;
alter table public.fees_katalog add constraint fees_katalog_kuantiti_check
  check (kuantiti > 0 and kuantiti = trunc(kuantiti));

-- View ringkasan: tambah jumlah_menengah / baki_menengah
drop view if exists public.v_fees_ringkasan;
create view public.v_fees_ringkasan
with (security_invoker = true) as
with t as (
  select i.child_id, i.sesi, i.jenis, i.tahun, (i.harga * i.kuantiti) as jumlah,
         coalesce((select sum(p.jumlah) from public.fees_payments p where p.item_id = i.id), 0) as dibayar
  from public.fees_items i
)
select
  t.child_id, t.tahun,
  sum(case when t.sesi in ('pagi','kongsi')     then t.jumlah else 0 end) as jumlah_pagi,
  sum(case when t.sesi in ('agama','kongsi')    then t.jumlah else 0 end) as jumlah_agama,
  sum(case when t.sesi in ('menengah','kongsi') then t.jumlah else 0 end) as jumlah_menengah,
  sum(t.jumlah)                                                            as jumlah_keseluruhan,
  sum(case when t.jenis = 'yuran'  then t.jumlah else 0 end)              as jumlah_yuran,
  sum(case when t.jenis = 'barang' then t.jumlah else 0 end)              as jumlah_barang,
  sum(t.dibayar)                                                           as jumlah_dibayar,
  sum(t.jumlah) - sum(t.dibayar)                                           as baki,
  sum(case when t.sesi in ('pagi','kongsi')     then t.jumlah - t.dibayar else 0 end) as baki_pagi,
  sum(case when t.sesi in ('agama','kongsi')    then t.jumlah - t.dibayar else 0 end) as baki_agama,
  sum(case when t.sesi in ('menengah','kongsi') then t.jumlah - t.dibayar else 0 end) as baki_menengah
from t
group by t.child_id, t.tahun;

grant select on public.v_fees_ringkasan to authenticated;
revoke all on public.v_fees_ringkasan from anon;

-- Senarai Harga: tambah 3 item anggaran untuk Sekolah Menengah (kalau belum ada)
insert into public.fees_katalog (nama, jenis, sesi, harga, kuantiti, sort_order)
select v.nama, v.jenis, v.sesi, v.harga, v.kuantiti, v.sort_order
from (values
  ('Baju sekolah menengah (putih)', 'barang', 'menengah', 35.00, 2, 8),
  ('Seluar sekolah menengah',       'barang', 'menengah', 35.00, 2, 9),
  ('Buku sekolah menengah',         'yuran',  'menengah', 150.00, 1, 10)
) as v(nama, jenis, sesi, harga, kuantiti, sort_order)
where not exists (select 1 from public.fees_katalog k where k.nama = v.nama);
