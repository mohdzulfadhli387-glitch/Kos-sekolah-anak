-- 002_katalog.sql — Senarai Harga (katalog) untuk app Kos Sekolah
-- Harga di sini ANGGARAN pasaran — boleh ubah dalam app (📋 Senarai Harga).

create table if not exists public.fees_katalog (
  id uuid primary key default gen_random_uuid(),
  nama text not null,
  jenis text not null default 'barang' check (jenis in ('yuran','barang')),
  sesi text not null default 'pagi' check (sesi in ('pagi','agama','kongsi')),
  harga numeric(10,2) not null default 0 check (harga >= 0),
  kuantiti numeric(6,2) not null default 1 check (kuantiti > 0),
  sort_order int not null default 0,
  aktif boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.fees_katalog enable row level security;

drop policy if exists fees_katalog_all on public.fees_katalog;
create policy fees_katalog_all on public.fees_katalog
  for all to authenticated using (public.is_fees_user()) with check (public.is_fees_user());

grant select, insert, update, delete on public.fees_katalog to authenticated;
revoke all on public.fees_katalog from anon;

-- Anggaran awal (boleh ubah/ padam dalam app)
insert into public.fees_katalog (nama, jenis, sesi, harga, kuantiti, sort_order)
select v.nama, v.jenis, v.sesi, v.harga, v.kuantiti, v.sort_order
from (values
  ('Baju sekolah (putih)',  'barang', 'pagi',   30.00, 2, 1),
  ('Seluar / kain sekolah', 'barang', 'pagi',   30.00, 2, 2),
  ('Stokin',                'barang', 'pagi',    6.00, 3, 3),
  ('Kasut sekolah',         'barang', 'kongsi', 45.00, 1, 4),
  ('Songkok',               'barang', 'kongsi', 20.00, 1, 5),
  ('Samping / sampin',      'barang', 'agama',  25.00, 1, 6),
  ('Buku sekolah',          'yuran',  'pagi',  100.00, 1, 7)
) as v(nama, jenis, sesi, harga, kuantiti, sort_order)
where not exists (select 1 from public.fees_katalog k where k.nama = v.nama);
