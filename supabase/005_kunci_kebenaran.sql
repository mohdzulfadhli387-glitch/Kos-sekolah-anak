-- 005_kunci_kebenaran.sql
-- Ketatkan kebenaran jadual fees_*:
--   * buang TRUNCATE / REFERENCES / TRIGGER (default Supabase) daripada anon & authenticated
--     (TRUNCATE mengatasi RLS — tak perlu untuk app ini)
--   * anon tiada apa-apa akses
--   * authenticated: baca/tambah/ubah/padam untuk data, tapi fees_users = baca sahaja
--     (tambah pengguna baru hanya melalui SQL / service role)

revoke truncate, references, trigger on
  public.fees_children, public.fees_items, public.fees_payments, public.fees_katalog, public.fees_users
  from anon, authenticated;

revoke all on
  public.fees_children, public.fees_items, public.fees_payments, public.fees_katalog, public.fees_users
  from anon;

grant select, insert, update, delete on
  public.fees_children, public.fees_items, public.fees_payments, public.fees_katalog
  to authenticated;

revoke insert, update, delete, truncate, references, trigger on public.fees_users from authenticated;
grant select on public.fees_users to authenticated;

revoke all on public.v_fees_ringkasan from anon;
grant select on public.v_fees_ringkasan to authenticated;
