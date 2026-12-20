-- 004_katalog_lengkap.sql
-- Setiap sesi (Kebangsaan / Agama / Menengah) ada senarai harga LENGKAP yang sama:
-- Baju, Seluar, Stokin, Buku  (+ Kasut & Songkok = kongsi semua sesi)
-- Harga ialah ANGGARAN — boleh ubah dalam app (📋 Senarai Harga).

-- 1. Nama item Kebangsaan ikut format yang sama macam Menengah
update public.fees_katalog set nama = 'Baju sekolah kebangsaan (putih)' where nama = 'Baju sekolah (putih)';
update public.fees_katalog set nama = 'Seluar / kain sekolah kebangsaan' where nama = 'Seluar / kain sekolah';
update public.fees_katalog set nama = 'Stokin (kebangsaan)'              where nama = 'Stokin';
update public.fees_katalog set nama = 'Buku sekolah kebangsaan'          where nama = 'Buku sekolah';

-- 2. Item Sekolah Agama yang belum ada
insert into public.fees_katalog (nama, jenis, sesi, harga, kuantiti, sort_order)
select v.nama, v.jenis, v.sesi, v.harga, v.kuantiti, v.sort_order
from (values
  ('Baju sekolah agama',          'barang', 'agama', 45.00, 1, 5),
  ('Seluar / kain sekolah agama', 'barang', 'agama', 30.00, 1, 6),
  ('Stokin (agama)',              'barang', 'agama',  6.00, 3, 7),
  ('Buku sekolah agama',          'yuran',  'agama', 50.00, 1, 8)
) as v(nama, jenis, sesi, harga, kuantiti, sort_order)
where not exists (select 1 from public.fees_katalog k where k.nama = v.nama);

-- 3. Stokin untuk Sekolah Menengah
insert into public.fees_katalog (nama, jenis, sesi, harga, kuantiti, sort_order)
select 'Stokin (menengah)', 'barang', 'menengah', 6.00, 3, 12
where not exists (select 1 from public.fees_katalog k where k.nama = 'Stokin (menengah)');

-- 4. Susun semula urutan supaya berkumpul ikut sesi
update public.fees_katalog k set sort_order = v.o
from (values
  ('Baju sekolah kebangsaan (putih)', 1), ('Seluar / kain sekolah kebangsaan', 2),
  ('Stokin (kebangsaan)', 3),             ('Buku sekolah kebangsaan', 4),
  ('Baju sekolah agama', 5),              ('Seluar / kain sekolah agama', 6),
  ('Stokin (agama)', 7),                  ('Buku sekolah agama', 8),
  ('Samping / sampin', 9),
  ('Baju sekolah menengah (putih)', 10),  ('Seluar sekolah menengah', 11),
  ('Stokin (menengah)', 12),              ('Buku sekolah menengah', 13),
  ('Kasut sekolah', 14),                  ('Songkok', 15)
) as v(nama, o)
where k.nama = v.nama;
