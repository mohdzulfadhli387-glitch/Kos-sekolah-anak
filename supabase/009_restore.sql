-- 009_restore.sql
-- Butang "Pulihkan sandaran": satu fungsi atomik yang gantikan semua data
-- fees_* dengan isi fail sandaran (JSON). Semua-atau-tiada (transaction).
-- Keadaan semasa disimpan dulu ke fees_backups sebelum dipulihkan.

create or replace function public.fees_restore(p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_children jsonb;
  v_items    jsonb;
  v_payments jsonb;
  v_katalog  jsonb;
  v_backup   uuid;
  n_children int := 0;
  n_items    int := 0;
  n_payments int := 0;
  n_katalog  int := 0;
begin
  if not public.is_fees_user() then
    raise exception 'Tiada akses.' using errcode = '42501';
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'Fail sandaran tidak sah: bukan objek JSON.';
  end if;

  v_children := coalesce(p_data -> 'fees_children', '[]'::jsonb);
  v_items    := coalesce(p_data -> 'fees_items',    '[]'::jsonb);
  v_payments := coalesce(p_data -> 'fees_payments', '[]'::jsonb);
  v_katalog  := coalesce(p_data -> 'fees_katalog',  '[]'::jsonb);

  if jsonb_typeof(v_children) <> 'array' or jsonb_typeof(v_items) <> 'array'
     or jsonb_typeof(v_payments) <> 'array' or jsonb_typeof(v_katalog) <> 'array' then
    raise exception 'Fail sandaran tidak sah: struktur jadual salah.';
  end if;

  -- semakan asas
  if exists (
    select 1 from jsonb_array_elements(v_children) ch
    where ch ->> 'id' is null or length(btrim(coalesce(ch ->> 'nama', ''))) = 0
  ) then raise exception 'Fail sandaran rosak: rekod anak tidak lengkap.'; end if;

  if exists (
    select 1 from jsonb_array_elements(v_items) it
    where it ->> 'id' is null or it ->> 'child_id' is null
       or length(btrim(coalesce(it ->> 'nama', ''))) = 0
  ) then raise exception 'Fail sandaran rosak: rekod item tidak lengkap.'; end if;

  if exists (
    select 1 from jsonb_array_elements(v_payments) pa
    where pa ->> 'id' is null or pa ->> 'item_id' is null
       or (pa ->> 'jumlah') is null or (pa ->> 'jumlah')::numeric <= 0
  ) then raise exception 'Fail sandaran rosak: rekod bayaran tidak lengkap.'; end if;

  -- rujukan item -> anak
  if exists (
    select 1 from jsonb_array_elements(v_items) it
    where not exists (
      select 1 from jsonb_array_elements(v_children) ch where ch ->> 'id' = it ->> 'child_id'
    )
  ) then raise exception 'Fail sandaran rosak: ada item tanpa anak yang sepadan.'; end if;

  -- rujukan bayaran -> item
  if exists (
    select 1 from jsonb_array_elements(v_payments) pa
    where not exists (
      select 1 from jsonb_array_elements(v_items) it where it ->> 'id' = pa ->> 'item_id'
    )
  ) then raise exception 'Fail sandaran rosak: ada bayaran tanpa item yang sepadan.'; end if;

  -- item aktif pendua (nama sama untuk anak + tahun + sesi)
  if exists (
    select 1
    from jsonb_to_recordset(v_items) as x(
      child_id uuid, tahun int, sesi text, nama text, deleted_at timestamptz
    )
    where x.deleted_at is null
    group by x.child_id, x.tahun, x.sesi, lower(btrim(x.nama))
    having count(*) > 1
  ) then raise exception 'Fail sandaran rosak: ada item pendua.'; end if;

  -- bayaran aktif tidak boleh melebihi harga item
  if exists (
    select 1
    from jsonb_to_recordset(v_items) as it(
      id uuid, harga numeric, kuantiti numeric, deleted_at timestamptz
    )
    where it.deleted_at is null
      and coalesce((
        select sum((pa ->> 'jumlah')::numeric)
        from jsonb_array_elements(v_payments) pa
        where pa ->> 'item_id' = it.id::text and pa ->> 'deleted_at' is null
      ), 0) > coalesce(it.harga, 0) * coalesce(it.kuantiti, 1)
  ) then raise exception 'Fail sandaran rosak: bayaran melebihi harga item.'; end if;

  -- kunci semua jadual supaya tiada perubahan serentak semasa pemulihan
  lock table public.fees_children, public.fees_items,
             public.fees_payments, public.fees_katalog
    in access exclusive mode;

  -- simpan salinan keadaan semasa dulu (boleh rujuk jika tersilap pulih)
  v_backup := public.fees_backup_snapshot();

  -- bypass trigger fees_payments_had (data sandaran sudah disemak di atas)
  alter table public.fees_payments disable trigger user;

  delete from public.fees_payments;
  delete from public.fees_items;
  delete from public.fees_children;
  delete from public.fees_katalog;

  insert into public.fees_children
    (id, nama, darjah_pagi, darjah_agama, sekolah_pagi, sekolah_agama,
     darjah_menengah, sekolah_menengah, sort_order, archived, created_at, deleted_at)
  select coalesce(id, gen_random_uuid()), nama, darjah_pagi, darjah_agama, sekolah_pagi,
         sekolah_agama, darjah_menengah, sekolah_menengah,
         coalesce(sort_order, 0), coalesce(archived, false),
         coalesce(created_at, now()), deleted_at
  from jsonb_to_recordset(v_children) as x(
    id uuid, nama text, darjah_pagi text, darjah_agama text, sekolah_pagi text,
    sekolah_agama text, darjah_menengah text, sekolah_menengah text,
    sort_order int, archived boolean, created_at timestamptz, deleted_at timestamptz
  );
  get diagnostics n_children = row_count;

  insert into public.fees_items
    (id, child_id, nama, jenis, sesi, harga, kuantiti, tahun,
     tarikh_perlu, nota, sort_order, created_at, deleted_at)
  select coalesce(id, gen_random_uuid()), child_id, nama,
         coalesce(jenis, 'yuran'), coalesce(sesi, 'pagi'),
         coalesce(harga, 0), coalesce(kuantiti, 1),
         coalesce(tahun, extract(year from now())::int),
         tarikh_perlu, nota, coalesce(sort_order, 0),
         coalesce(created_at, now()), deleted_at
  from jsonb_to_recordset(v_items) as x(
    id uuid, child_id uuid, nama text, jenis text, sesi text, harga numeric,
    kuantiti numeric, tahun int, tarikh_perlu date, nota text,
    sort_order int, created_at timestamptz, deleted_at timestamptz
  );
  get diagnostics n_items = row_count;

  insert into public.fees_payments
    (id, item_id, jumlah, tarikh, oleh, kaedah, nota, created_at, deleted_at)
  select coalesce(id, gen_random_uuid()), item_id, jumlah,
         coalesce(tarikh, current_date), oleh, kaedah, nota,
         coalesce(created_at, now()), deleted_at
  from jsonb_to_recordset(v_payments) as x(
    id uuid, item_id uuid, jumlah numeric, tarikh date, oleh text,
    kaedah text, nota text, created_at timestamptz, deleted_at timestamptz
  );
  get diagnostics n_payments = row_count;

  insert into public.fees_katalog
    (id, nama, jenis, sesi, harga, kuantiti, sort_order, aktif, created_at)
  select coalesce(id, gen_random_uuid()), nama,
         coalesce(jenis, 'barang'), coalesce(sesi, 'pagi'),
         coalesce(harga, 0), coalesce(kuantiti, 1),
         coalesce(sort_order, 0), coalesce(aktif, true),
         coalesce(created_at, now())
  from jsonb_to_recordset(v_katalog) as x(
    id uuid, nama text, jenis text, sesi text, harga numeric,
    kuantiti numeric, sort_order int, aktif boolean, created_at timestamptz
  );
  get diagnostics n_katalog = row_count;

  alter table public.fees_payments enable trigger user;

  return jsonb_build_object(
    'children', n_children,
    'items', n_items,
    'payments', n_payments,
    'katalog', n_katalog,
    'backup_id', v_backup
  );
exception when others then
  begin
    alter table public.fees_payments enable trigger user;
  exception when others then
    null;
  end;
  raise;
end;
$$;

revoke all on function public.fees_restore(jsonb) from public, anon;
grant execute on function public.fees_restore(jsonb) to authenticated;

notify pgrst, 'reload schema';
