-- ============================================================
-- 008_sandaran.sql  —  Fasa 2: sandaran mingguan automatik
--   * jadual fees_backups (JSON snapshot semua jadual fees_*)
--   * pg_cron: Ahad 19:00 UTC (Isnin 03:00 MYT), simpan 8 salinan terakhir
--   * authenticated (yang lulus is_fees_user) boleh BACA saja — untuk
--     butang "Muat turun sandaran" dalam app
-- ============================================================

create table if not exists public.fees_backups (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  bytes integer not null default 0,
  data jsonb not null
);

create index if not exists fees_backups_created_idx on public.fees_backups (created_at desc);

alter table public.fees_backups enable row level security;

revoke all on public.fees_backups from public, anon, authenticated;
grant select on public.fees_backups to authenticated;

drop policy if exists fees_backups_read on public.fees_backups;
create policy fees_backups_read on public.fees_backups
  for select to authenticated
  using (public.is_fees_user());

create or replace function public.fees_backup_snapshot() returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.fees_backups (data)
  values (
    jsonb_build_object(
      'app', 'kos-sekolah',
      'version', 1,
      'created_at', now(),
      'fees_children', coalesce((select jsonb_agg(to_jsonb(c)) from public.fees_children c), '[]'::jsonb),
      'fees_items',    coalesce((select jsonb_agg(to_jsonb(i)) from public.fees_items i), '[]'::jsonb),
      'fees_payments', coalesce((select jsonb_agg(to_jsonb(p)) from public.fees_payments p), '[]'::jsonb),
      'fees_katalog',  coalesce((select jsonb_agg(to_jsonb(k)) from public.fees_katalog k), '[]'::jsonb)
    )
  )
  returning id into v_id;

  update public.fees_backups set bytes = octet_length(data::text) where id = v_id;

  delete from public.fees_backups
   where id not in (
     select id from public.fees_backups order by created_at desc limit 8
   );

  return v_id;
end $$;

revoke all on function public.fees_backup_snapshot() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'fees-backup-weekly') then
    perform cron.unschedule('fees-backup-weekly');
  end if;
  -- Ahad 19:00 UTC = Isnin 03:00 waktu Malaysia
  perform cron.schedule('fees-backup-weekly', '0 19 * * 0', 'select public.fees_backup_snapshot()');
end $$;

-- Buat satu salinan serta-merta sebagai titik mula
select public.fees_backup_snapshot();

notify pgrst, 'reload schema';
