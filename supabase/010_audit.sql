-- 010_audit.sql
-- Log aktiviti: rekod siapa (akaun) ubah apa dan bila.
-- Hanya rujukan (read-only) untuk pengguna; ditulis oleh trigger security definer.

create table if not exists public.fees_audit (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid,
  actor_email text,
  tbl text not null,
  op text not null,
  row_id uuid,
  ringkas text
);

create index if not exists fees_audit_at_idx on public.fees_audit (at desc);
create index if not exists fees_audit_row_idx on public.fees_audit (tbl, row_id);

alter table public.fees_audit enable row level security;

drop policy if exists fees_audit_sel on public.fees_audit;
create policy fees_audit_sel on public.fees_audit
  for select to authenticated using (public.is_fees_user());

revoke all on public.fees_audit from public, anon, authenticated;
grant select on public.fees_audit to authenticated;

create or replace function public.fees_audit_log() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_op text;
  v_id uuid;
  v_ringkas text;
  v_item uuid;
  v_nama text;
begin
  v_old := case when TG_OP = 'INSERT' then null else to_jsonb(OLD) end;
  v_new := case when TG_OP = 'DELETE' then null else to_jsonb(NEW) end;

  if TG_OP = 'INSERT' then
    v_op := 'tambah';
  elsif TG_OP = 'DELETE' then
    v_op := 'padam kekal';
  elsif (v_old ->> 'deleted_at') is null and (v_new ->> 'deleted_at') is not null then
    v_op := 'padam';
  elsif (v_old ->> 'deleted_at') is not null and (v_new ->> 'deleted_at') is null then
    v_op := 'pulih';
  else
    v_op := 'ubah';
  end if;

  v_id := coalesce((v_new ->> 'id')::uuid, (v_old ->> 'id')::uuid);

  if TG_TABLE_NAME = 'fees_children' then
    v_ringkas := 'Anak: ' || coalesce(v_new ->> 'nama', v_old ->> 'nama');
  elsif TG_TABLE_NAME = 'fees_items' then
    v_ringkas := 'Item: ' || coalesce(v_new ->> 'nama', v_old ->> 'nama')
                 || ' (' || coalesce(v_new ->> 'tahun', v_old ->> 'tahun') || ')';
  elsif TG_TABLE_NAME = 'fees_payments' then
    v_ringkas := 'Bayaran RM' || coalesce(v_new ->> 'jumlah', v_old ->> 'jumlah')
                 || ' (' || coalesce(v_new ->> 'tarikh', v_old ->> 'tarikh') || ')';
    v_item := coalesce((v_new ->> 'item_id')::uuid, (v_old ->> 'item_id')::uuid);
    select i.nama into v_nama from public.fees_items i where i.id = v_item;
    if v_nama is not null then
      v_ringkas := v_ringkas || ' · ' || v_nama;
    end if;
  elsif TG_TABLE_NAME = 'fees_katalog' then
    v_ringkas := 'Katalog: ' || coalesce(v_new ->> 'nama', v_old ->> 'nama');
  else
    v_ringkas := TG_TABLE_NAME;
  end if;

  insert into public.fees_audit (actor, actor_email, tbl, op, row_id, ringkas)
  values (
    auth.uid(),
    nullif(coalesce(auth.jwt() ->> 'email', ''), ''),
    TG_TABLE_NAME,
    v_op,
    v_id,
    v_ringkas
  );

  return coalesce(NEW, OLD);
end;
$$;

revoke all on function public.fees_audit_log() from public, anon, authenticated;

drop trigger if exists fees_audit_children on public.fees_children;
create trigger fees_audit_children
  after insert or update or delete on public.fees_children
  for each row execute function public.fees_audit_log();

drop trigger if exists fees_audit_items on public.fees_items;
create trigger fees_audit_items
  after insert or update or delete on public.fees_items
  for each row execute function public.fees_audit_log();

drop trigger if exists fees_audit_payments on public.fees_payments;
create trigger fees_audit_payments
  after insert or update or delete on public.fees_payments
  for each row execute function public.fees_audit_log();

drop trigger if exists fees_audit_katalog on public.fees_katalog;
create trigger fees_audit_katalog
  after insert or update or delete on public.fees_katalog
  for each row execute function public.fees_audit_log();

-- Simpan log 12 bulan sahaja; buang yang lama setiap awal bulan (03:00 MYT)
create extension if not exists pg_cron with schema extensions;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'fees-audit-prune') then
    perform cron.unschedule('fees-audit-prune');
  end if;
  perform cron.schedule('fees-audit-prune', '0 19 1 * *',
    'delete from public.fees_audit where at < now() - interval ''365 days''');
end $$;

notify pgrst, 'reload schema';
