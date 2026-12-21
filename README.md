# 🏫 Pengurus Sekolah

App web peribadi untuk rekod **yuran & barang persekolahan anak** — sekolah **pagi** dan **sekolah agama**, dalam satu tempat.

- Mobile-first (buka link dalam telefon, boleh "Add to Home Screen").
- Bahasa Melayu sepenuhnya.
- Data disimpan di Supabase (projek `qrftnqmxclkhqossmtxs`), jadual berawalan `fees_`.
- Hanya pengguna dalam senarai `fees_users` (dan sudah login) boleh baca/tulis data.

## Apa yang boleh dibuat

| Ciri | Keterangan |
|---|---|
| Anak | Nama, darjah + sekolah **pagi**, darjah + sekolah **agama** |
| Item yuran | Nama, harga, kuantiti, tarikh perlu bayar (pilihan), tahun |
| Item barang | Baju, seluar, stokin, beg, kasut — harga × kuantiti |
| Install app (PWA) | `manifest.json` + `sw.js` (service worker). Di Android Chrome: menu ⋮ → **Install app / Add to Home screen**. Di iPhone Safari: Kongsi → **Add to Home Screen**. App buka tanpa bar alamat; fail app disimpan dalam telefon (boleh buka masa offline untuk skrin asas, data perlu internet). |
| PDF | Butang **🧾 PDF — Kongsi / Simpan** (skrin utama & Ringkasan) — jana laporan PDF A4: ringkasan, item ikut anak & sesi, senarai bayaran. Di telefon, menu kongsi terbuka (boleh hantar terus ke WhatsApp); kalau tak disokong, fail dimuat turun. Guna pustaka `lib/jspdf.umd.min.js` (v2.5.1, disimpan dalam repo — jalan tanpa internet). |
| Eksport | Butang **⬇️ Eksport CSV** (skrin utama & Ringkasan) — muat turun fail CSV: Bahagian 1 item & yuran, Bahagian 2 bayaran/pembelian. Simpan sebagai salinan/backup (boleh buka dalam Excel/Google Sheets). |
| Tahun | Pemilih **tahun** di penjuru atas: tahun semasa hingga 9 tahun ke depan (2026 … 2035), campur tahun yang ada rekod. Rekod setiap tahun berasingan. |
| Sesi | Tiga sesi: **🏫 Sekolah Kebangsaan**, **🕌 Sekolah Agama**, **🎓 Sekolah Menengah** + **🔁 Kongsi** (dipakai semua sesi, cth: kasut sekolah) |
| Tanda siap | Tekan bulatan pada baris item → rekod bayaran penuh (boleh ubah jumlah untuk bayar separa / ansuran) |
| Baki & kredit | Status: Belum / Sebahagian / Dah bayar. Bayar lebih → status siap (lebihan dipaparkan) |
| Ringkasan | Jumlah setahun per anak, per sesi (pagi / agama), pecahan yuran vs barang, jumlah semua anak |
| Tahun | Pilih tahun di penjuru kanan atas — setiap item ada tahun sendiri |
| 📋 Senarai Harga | Senarai harga anggaran (baju, seluar, stokin, kasut, songkok, samping, buku). Tekan untuk ubah harga/kuantiti, tambah atau padam |
| Tambah pakej | Dalam skrin anak, tekan **📋 Tambah pakej** → semua item dalam Senarai Harga untuk tab itu masuk sekali gus (item "sudah ada" tak ditanda) |

### Peraturan kiraan "Kongsi" (penting)

Item **🔁 Kongsi** (contoh: kasut sekolah):
- Dipaparkan dalam **semua** tab (Kebangsaan, Agama, Menengah).
- Masuk dalam jumlah setiap sesi itu.
- Dalam **Jumlah keseluruhan** ia dikira **sekali sahaja**.

Kuantiti mesti **nombor bulat** (1, 2, 3 …) — bilangan barang, bukan berat.

Contoh: Buku RM100 (pagi) + Yuran agama RM60 (agama) + Kasut RM50 (kongsi)
→ Pagi = RM150, Agama = RM110, **Jumlah = RM210** (bukan RM260).

## Fail

```
index.html      — satu halaman (skrin login / utama / anak / ringkasan + bottom sheet)
app.js          — semua logik (render, simpan, kira)
style.css       — gaya mobile-first
config.js       — URL + anon key Supabase
lib/supabase.js — supabase-js v2 (vendored, tak perlu internet CDN)
manifest.json + icon-192.png / icon-512.png — untuk Add to Home Screen
supabase/001_fees.sql — skema database (idempotent, selamat dijalankan semula)
supabase/002_katalog.sql — jadual fees_katalog + 7 item harga anggaran awal
supabase/003_sekolah_menengah.sql — sesi Sekolah Menengah + kuantiti mesti nombor bulat
supabase/005_kunci_kebenaran.sql — ketatkan kebenaran (buang TRUNCATE dll; anon tiada akses; fees_users baca sahaja)
supabase/004_katalog_lengkap.sql — Senarai Harga lengkap sama untuk setiap sesi (Baju, Seluar, Stokin, Buku + Kongsi: Kasut, Songkok)
supabase/006_kunci_tambahan.sql — audit: view baca sahaja, had tahun/nama, trigger bayaran tak boleh lebih daripada harga item
```

## Database (Supabase)

Fail: `supabase/001_fees.sql` — sudah dijalankan pada projek `qrftnqmxclkhqossmtxs`.

| Jadual | Isi |
|---|---|
| `fees_children` | Anak: `nama`, `darjah_pagi`, `sekolah_pagi`, `darjah_agama`, `sekolah_agama` |
| `fees_items` | Item: `child_id`, `nama`, `jenis` (`yuran`/`barang`), `sesi` (`pagi`/`agama`/`kongsi`), `harga`, `kuantiti`, `tahun`, `tarikh_perlu`, `nota` |
| `fees_payments` | Bayaran: `item_id`, `jumlah`, `tarikh`, `oleh`, `kaedah`, `nota` |
| `fees_users` | Allowlist: `user_id` → `auth.users.id` |

View: `v_fees_ringkasan` (per anak per tahun) — `jumlah_pagi`, `jumlah_agama`,
`jumlah_keseluruhan`, `jumlah_yuran`, `jumlah_barang`, `jumlah_dibayar`, `baki`,
`baki_pagi`, `baki_agama`.

RLS: semua jadual `fees_*` ada Row Level Security. Polisi `is_fees_user()`
(security definer) hanya benarkan pengguna yang tersenarai dalam `fees_users`.
Anon (tanpa login) disekat sepenuhnya — diuji: `permission denied`.

## Nak tambah akaun kedua (suami/isteri)

1. Cipta akaun di Supabase → Authentication → Users → **Add user** (email + kata laluan, tick "Auto confirm").
2. Salin UUID pengguna itu.
3. Jalankan dalam SQL editor:

```sql
insert into public.fees_users (user_id, label) values ('<UUID-dia>', 'isteri');
```

Kalau tak mahu akaun berasingan, boleh guna satu akaun yang sama berdua.

## Nota teknikal

- Kiraan di app dibuat dalam `app.js` (`childSummary`, `grandSummary`), dengan view SQL
  `v_fees_ringkasan` sebagai rujukan/validasi. Kedua-duanya beri angka sama.
- Padam anak / item / bayaran → dipindah ke **Sampah** (`deleted_at`), boleh dipulihkan dalam 30 hari.
  Selepas 30 hari, `pg_cron` (`fees-purge-trash`, Isnin 03:30 MYT) buang kekal.
- Padam kekal dari skrin Sampah perlu taip `PADAM`.
- Item pendua dihalang oleh unique index `fees_items_uniq_active` (anak + tahun + sesi + nama, rekod aktif sahaja).
- Trigger `fees_payments_had` kunci baris item (`for update`) dan tolak tarikh bayaran masa hadapan.
- Tekan bulatan ✓ pada item yang sudah siap → tanya untuk **buang semua bayaran** item itu (masuk Sampah).
- Sandaran automatik: `fees_backups` (JSON semua jadual) setiap Isnin 03:00 MYT, simpan 8 salinan terakhir.
  Butang **⬇️ Sandaran** di skrin utama muat turun JSON penuh (termasuk Sampah).
- **♻️ Pulihkan sandaran**: pilih fail `.json` sandaran, semak bilangan rekod, taip `PULIH`.
  RPC `fees_restore(jsonb)` (`supabase/009_restore.sql`) gantikan semua jadual `fees_*` dalam satu transaksi
  (semua-atau-tiada), simpan salinan keadaan semasa ke `fees_backups` dulu, dan sahkan rujukan/duplikat/bayaran lebih.
- **Lupa kata laluan**: pautan di skrin log masuk hantar e-mel set semula (Supabase Auth).
  Kalau pautan dibuka dalam app (TWA) dan skrin reset tak keluar, guna aliran **tampal pautan**:
  tekan lama butang “Reset password” dalam e-mel → Copy link → tampal dalam app → Teruskan.
  Redirect URL mesti ada dalam Supabase → Authentication → URL Configuration:
  `https://mohdzulfadhli387-glitch.github.io/Kos-sekolah-anak/`.
- **Log aktiviti** (`fees_audit`): trigger merekod tambah/ubah/padam/pulih/padam kekal untuk
  anak, item, bayaran & katalog (masa, akaun, ringkasan). Baca sahaja untuk pengguna; simpan 12 bulan
  (cron `fees-audit-prune` awal bulan 03:00 MYT). Butang **📜 Log aktiviti** di skrin utama.
- Migrasi baharu: `supabase/007_solid.sql` (Fasa 0/1), `supabase/008_sandaran.sql` (Fasa 2), `supabase/009_restore.sql` (butang pulihkan), `supabase/010_audit.sql` (log aktiviti).
- `index.html` ada CSP meta (hanya benarkan script/style sendiri + sambungan ke Supabase).

## APK Android
- Fail: `Pengurus-Sekolah-v2.apk` (Trusted Web Activity via Bubblewrap, package `com.mohdzulfadhli.kossekolah`, minSdk 24 / Android 7+).
- Muat turun: https://mohdzulfadhli387-glitch.github.io/Kos-sekolah-anak/Pengurus-Sekolah-v2.apk
- Projek sumber: `/workspace/kos-sekolah-apk` (twa-manifest.json, android.keystore).
- Untuk buka tanpa bar alamat, perlu `https://mohdzulfadhli387-glitch.github.io/.well-known/assetlinks.json` (fail `assetlinks.json` di folder ini) dalam repo `mohdzulfadhli387-glitch.github.io`.
- Bina semula: `cd /workspace/kos-sekolah-apk && BUBBLEWRAP_KEYSTORE_PASSWORD=$(cat keystore-password.txt) BUBBLEWRAP_KEY_PASSWORD=$(cat keystore-password.txt) bubblewrap build --skipPwaValidation`
