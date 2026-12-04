-- Fase 4c, push n.º 1 (design/fase-4c/diseno.md): permisos sobre movimientos, nombres de miembros
-- y «soy yo», sync_push_v2, historial para la app y supresión auditada de un nombre.
-- Es aditiva: la app de la 4b sigue sincronizando por sync_push (v1), con las mismas reglas.
-- 016-permisos, 017-nombres y 018-historial lo verifican.

-- =============================================================================================
-- 1. Creador de cada movimiento
-- =============================================================================================

-- Sin FK, como change_log.actor: si la cuenta se borra, el uuid queda huérfano (ya no identifica a
-- nadie) y no hay que actualizar sus movimientos. Nulo = sin creador: solo el dueño lo cambia.
alter table public.expenses add column created_by uuid;
alter table public.transfers add column created_by uuid;

create index expenses_creator_idx on public.expenses (group_id, created_by);
create index transfers_creator_idx on public.transfers (group_id, created_by);

-- La pone siempre el servidor: quien escribe por la API (authenticated, anon) no elige el creador al
-- insertar ni lo cambia después; lo que mande se ignora. postgres, las migraciones y el relleno
-- pasan sin cambios.
create function private.stamp_movement_creator()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.created_by := (select auth.uid());
  else
    new.created_by := old.created_by;
  end if;
  return new;
end;
$$;

create trigger expenses_creator
  before insert or update on public.expenses
  for each row execute function private.stamp_movement_creator();
create trigger transfers_creator
  before insert or update on public.transfers
  for each row execute function private.stamp_movement_creator();

-- Los triggers no necesitan EXECUTE para dispararse.
revoke all on function private.stamp_movement_creator()
  from public, anon, authenticated, service_role;

-- Relleno: el creador es el actor de la primera entrada create del historial (todo movimiento del
-- remoto entró por sync_push, que la escribe). Solo toca los que no tienen creador y sí tienen esa
-- entrada, así que es idempotente. Devuelve cuántos rellenó.
--
-- Desactiva el trigger de columnas mientras corre: así no cambian version, updated_at ni
-- change_seq. Los teléfonos reciben el dato con una descarga completa (migración local 0006); subir
-- change_seq los haría bajar cada fila con la misma versión, cruzada con lo que tengan sin subir.
create function private.backfill_movement_creators()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
  v_rows integer;
begin
  alter table public.expenses disable trigger expenses_sync_stamp;
  alter table public.transfers disable trigger transfers_sync_stamp;

  update public.expenses e
  set created_by = (
    select l.actor
    from public.change_log l
    where l.entity = 'expense' and l.entity_id = e.id and l.action = 'create'
    order by l.id
    limit 1
  )
  where e.created_by is null
    and exists (
      select 1 from public.change_log l
      where l.entity = 'expense' and l.entity_id = e.id and l.action = 'create'
    );
  get diagnostics v_rows = row_count;
  v_count := v_count + v_rows;

  update public.transfers t
  set created_by = (
    select l.actor
    from public.change_log l
    where l.entity = 'transfer' and l.entity_id = t.id and l.action = 'create'
    order by l.id
    limit 1
  )
  where t.created_by is null
    and exists (
      select 1 from public.change_log l
      where l.entity = 'transfer' and l.entity_id = t.id and l.action = 'create'
    );
  get diagnostics v_rows = row_count;
  v_count := v_count + v_rows;

  alter table public.expenses enable trigger expenses_sync_stamp;
  alter table public.transfers enable trigger transfers_sync_stamp;
  return v_count;
end;
$$;

-- Movimientos que siguen sin creador (borrados incluidos): solo los cambia el dueño.
create function private.movements_without_creator()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select ((select count(*) from public.expenses where created_by is null)
        + (select count(*) from public.transfers where created_by is null))::integer;
$$;

-- Solo para la migración, las pruebas y el operador.
revoke all on function private.backfill_movement_creators()
  from public, anon, authenticated, service_role;
revoke all on function private.movements_without_creator()
  from public, anon, authenticated, service_role;

do $$
declare
  v_filled integer;
begin
  v_filled := private.backfill_movement_creators();
  raise notice 'Fase 4c: % movimientos con creador desde el historial; % quedan sin creador.',
    v_filled, private.movements_without_creator();
end;
$$;

-- =============================================================================================
-- 2. Permiso sobre movimientos y sync_push_v2
-- =============================================================================================

-- Quién cambia un movimiento (editar, eliminar, restaurar, pagadores y partes): una cuenta con
-- acceso activo que sea la dueña del grupo o la creadora del movimiento. Sin creador (nulo, o una
-- cuenta borrada), solo la dueña. Es el interruptor de reversa: redefinirla como
-- can_access_group(p_group_id) devuelve el comportamiento de la 4b.
create function private.can_edit_movement(p_group_id uuid, p_created_by uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.can_access_group(p_group_id)
    and (
      private.is_group_owner(p_group_id)
      or (p_created_by is not null and p_created_by = (select auth.uid()))
    );
$$;

revoke all on function private.can_edit_movement(uuid, uuid)
  from public, anon, authenticated, service_role;
-- sync_apply_* corre con el rol de quien llama.
grant execute on function private.can_edit_movement(uuid, uuid) to authenticated;

-- Versiones vigentes (20261018110000_cupos.sql) con la regla de arriba. Lo demás no cambia.
create or replace function private.sync_apply_expense(p_data jsonb, p_base integer, p_mutation uuid)
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  c_max constant bigint := 99999999999999;
  v_id uuid;
  v_group uuid;
  v_amount bigint;
  v_group_amount bigint;
  v_currency text;
  v_group_currency text;
  v_deleted boolean;
  v_payers jsonb;
  v_splits jsonb;
  v_new jsonb;
  v_old jsonb;
  v_row public.expenses;
  v_version integer;
begin
  perform private.sync_keys(p_data, array[
    'id', 'group_id', 'kind', 'title', 'amount', 'currency', 'group_currency', 'group_amount',
    'exchange_rate', 'rate_date', 'split_method', 'category_id', 'occurred_on', 'notes', 'deleted',
    'payers', 'splits'
  ]);
  v_id := private.sync_uuid(p_data, 'id');
  v_group := private.sync_uuid(p_data, 'group_id');
  v_amount := private.sync_int(p_data, 'amount', 1, c_max);
  v_currency := private.sync_currency(p_data, 'currency');
  v_group_currency := private.sync_currency(p_data, 'group_currency');
  v_group_amount := private.sync_int(p_data, 'group_amount', 0, c_max);
  v_deleted := private.sync_bool(p_data, 'deleted');
  v_new := jsonb_build_object(
    'group_id', v_group,
    'kind', private.sync_enum(p_data, 'kind', array['expense', 'income']),
    'title', private.sync_text(p_data, 'title', 1, 120),
    'amount', v_amount,
    'currency', v_currency,
    'group_currency', v_group_currency,
    'group_amount', v_group_amount,
    'exchange_rate', private.sync_rate(p_data, 'exchange_rate'),
    'rate_date', private.sync_date(p_data, 'rate_date', true),
    'split_method', private.sync_enum(
      p_data, 'split_method', array['equal', 'exact', 'percentage', 'shares']
    ),
    'category_id', private.sync_uuid(p_data, 'category_id', true),
    'occurred_on', private.sync_date(p_data, 'occurred_on'),
    'notes', private.sync_text(p_data, 'notes', 1, 1000, true),
    'deleted', v_deleted
  );
  v_payers := private.sync_lines(p_data, 'payers', false, v_deleted);
  v_splits := private.sync_lines(p_data, 'splits', true, v_deleted);

  -- En la moneda del grupo no hay conversión.
  if v_currency = v_group_currency then
    if (v_new ->> 'exchange_rate')::numeric <> 1 then
      perform private.sync_fail('exchange_rate');
    end if;
    if v_group_amount <> v_amount then
      perform private.sync_fail('group_amount');
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_payers) l
      where (l ->> 'group_amount')::bigint <> (l ->> 'amount')::bigint
    ) then
      perform private.sync_fail('payers');
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_splits) l
      where (l ->> 'group_amount')::bigint <> (l ->> 'amount')::bigint
    ) then
      perform private.sync_fail('splits');
    end if;
  end if;
  -- Los pagadores y las partes suman el gasto, en la moneda original y en la del grupo.
  if not v_deleted then
    if (select sum((l ->> 'amount')::bigint) from jsonb_array_elements(v_payers) l) <> v_amount
      or (select sum((l ->> 'group_amount')::bigint) from jsonb_array_elements(v_payers) l)
        <> v_group_amount
    then
      perform private.sync_fail('payers');
    end if;
    if (select sum((l ->> 'amount')::bigint) from jsonb_array_elements(v_splits) l) <> v_amount
      or (select sum((l ->> 'group_amount')::bigint) from jsonb_array_elements(v_splits) l)
        <> v_group_amount
    then
      perform private.sync_fail('splits');
    end if;
  end if;
  v_new := v_new || jsonb_build_object('payers', v_payers, 'splits', v_splits);

  select * into v_row from public.expenses where id = v_id for update;
  if not found then
    if p_base is not null then
      raise exception using errcode = 'SMNFD', message = 'base';
    end if;
    perform private.sync_check_quota('movements', v_group);
    insert into public.expenses
      (id, group_id, kind, title, amount, currency, group_currency, group_amount, exchange_rate,
        rate_date, split_method, category_id, occurred_on, notes, deleted_at)
    values (
      v_id, v_group, v_new ->> 'kind', v_new ->> 'title', v_amount, v_currency, v_group_currency,
      v_group_amount, v_new ->> 'exchange_rate', (v_new ->> 'rate_date')::date,
      v_new ->> 'split_method', (v_new ->> 'category_id')::uuid, (v_new ->> 'occurred_on')::date,
      v_new ->> 'notes', case when v_deleted then now() end
    )
    returning version into v_version;
  else
    if v_group is distinct from v_row.group_id then
      perform private.sync_fail('group_id');
    end if;
    v_old := jsonb_build_object(
      'group_id', v_row.group_id, 'kind', v_row.kind, 'title', v_row.title,
      'amount', v_row.amount, 'currency', v_row.currency, 'group_currency', v_row.group_currency,
      'group_amount', v_row.group_amount, 'exchange_rate', v_row.exchange_rate,
      'rate_date', v_row.rate_date, 'split_method', v_row.split_method,
      'category_id', v_row.category_id, 'occurred_on', v_row.occurred_on, 'notes', v_row.notes,
      'deleted', v_row.deleted_at is not null,
      'payers', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', p.id, 'member_id', p.member_id, 'amount', p.amount, 'group_amount', p.group_amount
          ) order by p.id::text
        )
        from public.expense_payers p where p.expense_id = v_id and p.deleted_at is null
      ), '[]'::jsonb),
      'splits', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', s.id, 'member_id', s.member_id, 'amount', s.amount,
            'group_amount', s.group_amount, 'input_value', s.input_value
          ) order by s.id::text
        )
        from public.expense_splits s where s.expense_id = v_id and s.deleted_at is null
      ), '[]'::jsonb)
    );
    if v_old = v_new then
      return v_row.version;
    end if;
    -- Fase 4c: solo el creador o el dueño cambian el gasto (también eliminar, restaurar y sus
    -- pagadores y partes). Antes de comparar la base: sin permiso nunca es un conflicto.
    if not private.can_edit_movement(v_row.group_id, v_row.created_by) then
      raise exception using errcode = 'SMNAL', message = 'not_allowed';
    end if;
    if p_base is distinct from v_row.version then
      raise exception using errcode = 'SMCFL', message = 'conflict';
    end if;

    -- Se toca el gasto aunque solo cambien sus partes: su versión cubre todo.
    update public.expenses
    set kind = v_new ->> 'kind',
        title = v_new ->> 'title',
        amount = v_amount,
        currency = v_currency,
        group_currency = v_group_currency,
        group_amount = v_group_amount,
        exchange_rate = v_new ->> 'exchange_rate',
        rate_date = (v_new ->> 'rate_date')::date,
        split_method = v_new ->> 'split_method',
        category_id = (v_new ->> 'category_id')::uuid,
        occurred_on = (v_new ->> 'occurred_on')::date,
        notes = v_new ->> 'notes',
        deleted_at = case when v_deleted then now() end
    where id = v_id
    returning version into v_version;
  end if;

  -- Una parte que ya existe solo cambia deleted_at: si es de otro gasto o viene con otro contenido,
  -- es un error. Corre también con un gasto nuevo (revisión de seguridad, S1).
  if exists (
    select 1
    from jsonb_array_elements(v_payers) l
    join public.expense_payers p on p.id = (l ->> 'id')::uuid
    where p.expense_id <> v_id
      or p.member_id <> (l ->> 'member_id')::uuid
      or p.amount <> (l ->> 'amount')::bigint
      or p.group_amount <> (l ->> 'group_amount')::bigint
  ) then
    perform private.sync_fail('payers');
  end if;
  if exists (
    select 1
    from jsonb_array_elements(v_splits) l
    join public.expense_splits s on s.id = (l ->> 'id')::uuid
    where s.expense_id <> v_id
      or s.member_id <> (l ->> 'member_id')::uuid
      or s.amount <> (l ->> 'amount')::bigint
      or s.group_amount <> (l ->> 'group_amount')::bigint
      or s.input_value is distinct from (l ->> 'input_value')::bigint
  ) then
    perform private.sync_fail('splits');
  end if;

  -- Primero se liberan los miembros de las partes que ya no vienen, después se reactivan y se
  -- crean las que vienen: el índice único (gasto, miembro) solo cuenta las activas.
  update public.expense_payers p
  set deleted_at = now()
  where p.expense_id = v_id
    and p.deleted_at is null
    and not exists (
      select 1 from jsonb_array_elements(v_payers) l where (l ->> 'id')::uuid = p.id
    );
  update public.expense_payers p
  set deleted_at = null
  from jsonb_array_elements(v_payers) l
  where p.id = (l ->> 'id')::uuid and p.expense_id = v_id and p.deleted_at is not null;
  insert into public.expense_payers (id, group_id, expense_id, member_id, amount, group_amount)
  select (l ->> 'id')::uuid, v_group, v_id, (l ->> 'member_id')::uuid, (l ->> 'amount')::bigint,
    (l ->> 'group_amount')::bigint
  from jsonb_array_elements(v_payers) l
  where not exists (select 1 from public.expense_payers p where p.id = (l ->> 'id')::uuid);

  update public.expense_splits s
  set deleted_at = now()
  where s.expense_id = v_id
    and s.deleted_at is null
    and not exists (
      select 1 from jsonb_array_elements(v_splits) l where (l ->> 'id')::uuid = s.id
    );
  update public.expense_splits s
  set deleted_at = null
  from jsonb_array_elements(v_splits) l
  where s.id = (l ->> 'id')::uuid and s.expense_id = v_id and s.deleted_at is not null;
  insert into public.expense_splits
    (id, group_id, expense_id, member_id, amount, group_amount, input_value)
  select (l ->> 'id')::uuid, v_group, v_id, (l ->> 'member_id')::uuid, (l ->> 'amount')::bigint,
    (l ->> 'group_amount')::bigint, (l ->> 'input_value')::bigint
  from jsonb_array_elements(v_splits) l
  where not exists (select 1 from public.expense_splits s where s.id = (l ->> 'id')::uuid);

  perform private.sync_finish(v_group, 'expense', v_id, v_old, v_new, v_version, p_mutation);
  return v_version;
end;
$$;

create or replace function private.sync_apply_transfer(p_data jsonb, p_base integer, p_mutation uuid)
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  c_max constant bigint := 99999999999999;
  v_id uuid;
  v_group uuid;
  v_from uuid;
  v_to uuid;
  v_amount bigint;
  v_currency text;
  v_group_currency text;
  v_group_amount bigint;
  v_deleted boolean;
  v_new jsonb;
  v_old jsonb;
  v_row public.transfers;
  v_version integer;
begin
  perform private.sync_keys(p_data, array[
    'id', 'group_id', 'from_member_id', 'to_member_id', 'amount', 'currency', 'group_currency',
    'group_amount', 'exchange_rate', 'rate_date', 'occurred_on', 'deleted'
  ]);
  v_id := private.sync_uuid(p_data, 'id');
  v_group := private.sync_uuid(p_data, 'group_id');
  v_from := private.sync_uuid(p_data, 'from_member_id');
  v_to := private.sync_uuid(p_data, 'to_member_id');
  v_amount := private.sync_int(p_data, 'amount', 1, c_max);
  v_currency := private.sync_currency(p_data, 'currency');
  v_group_currency := private.sync_currency(p_data, 'group_currency');
  v_group_amount := private.sync_int(p_data, 'group_amount', 0, c_max);
  v_deleted := private.sync_bool(p_data, 'deleted');
  v_new := jsonb_build_object(
    'group_id', v_group,
    'from_member_id', v_from,
    'to_member_id', v_to,
    'amount', v_amount,
    'currency', v_currency,
    'group_currency', v_group_currency,
    'group_amount', v_group_amount,
    'exchange_rate', private.sync_rate(p_data, 'exchange_rate'),
    'rate_date', private.sync_date(p_data, 'rate_date', true),
    'occurred_on', private.sync_date(p_data, 'occurred_on'),
    'deleted', v_deleted
  );
  if v_from = v_to then
    perform private.sync_fail('to_member_id');
  end if;
  if v_currency = v_group_currency then
    if (v_new ->> 'exchange_rate')::numeric <> 1 then
      perform private.sync_fail('exchange_rate');
    end if;
    if v_group_amount <> v_amount then
      perform private.sync_fail('group_amount');
    end if;
  end if;

  select * into v_row from public.transfers where id = v_id for update;
  if not found then
    if p_base is not null then
      raise exception using errcode = 'SMNFD', message = 'base';
    end if;
    perform private.sync_check_quota('movements', v_group);
    insert into public.transfers
      (id, group_id, from_member_id, to_member_id, amount, currency, group_currency, group_amount,
        exchange_rate, rate_date, occurred_on, deleted_at)
    values (
      v_id, v_group, v_from, v_to, v_amount, v_currency, v_group_currency, v_group_amount,
      v_new ->> 'exchange_rate', (v_new ->> 'rate_date')::date, (v_new ->> 'occurred_on')::date,
      case when v_deleted then now() end
    )
    returning version into v_version;
    perform private.sync_finish(v_group, 'transfer', v_id, null, v_new, v_version, p_mutation);
    return v_version;
  end if;

  if v_group is distinct from v_row.group_id then
    perform private.sync_fail('group_id');
  end if;
  v_old := jsonb_build_object(
    'group_id', v_row.group_id, 'from_member_id', v_row.from_member_id,
    'to_member_id', v_row.to_member_id, 'amount', v_row.amount, 'currency', v_row.currency,
    'group_currency', v_row.group_currency, 'group_amount', v_row.group_amount,
    'exchange_rate', v_row.exchange_rate, 'rate_date', v_row.rate_date,
    'occurred_on', v_row.occurred_on, 'deleted', v_row.deleted_at is not null
  );
  if v_old = v_new then
    return v_row.version;
  end if;
  -- Fase 4c: solo el creador o el dueño cambian la transferencia.
  if not private.can_edit_movement(v_row.group_id, v_row.created_by) then
    raise exception using errcode = 'SMNAL', message = 'not_allowed';
  end if;
  if p_base is distinct from v_row.version then
    raise exception using errcode = 'SMCFL', message = 'conflict';
  end if;

  update public.transfers
  set from_member_id = v_from,
      to_member_id = v_to,
      amount = v_amount,
      currency = v_currency,
      group_currency = v_group_currency,
      group_amount = v_group_amount,
      exchange_rate = v_new ->> 'exchange_rate',
      rate_date = (v_new ->> 'rate_date')::date,
      occurred_on = (v_new ->> 'occurred_on')::date,
      deleted_at = case when v_deleted then now() end
  where id = v_id
  returning version into v_version;
  perform private.sync_finish(v_group, 'transfer', v_id, v_old, v_new, v_version, p_mutation);
  return v_version;
end;
$$;

-- El cuerpo de sync_push (20261018110000_cupos.sql), con el protocolo como parámetro y el rechazo
-- not_allowed (SMNAL). Vive en private (fuera de la Data API); lo llaman sync_push y sync_push_v2,
-- que corren como authenticated.
create function private.sync_push_run(p_mutations jsonb, p_protocol integer)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  c_uuid constant text :=
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_uid uuid := (select auth.uid());
  v_item jsonb;
  v_results jsonb := '[]'::jsonb;
  v_result jsonb;
  v_mutation uuid;
  v_entity text;
  v_base integer;
  v_data jsonb;
  v_entity_id uuid;
  v_group uuid;
  v_version integer;
  v_field text;
  v_constraint text;
  -- Lo que había antes de la llamada: en la API, nunca 'on'.
  v_mark text := coalesce(current_setting('splitmate.sync_push', true), '');
begin
  if v_uid is null then
    raise exception 'Se necesita una sesión' using errcode = 'insufficient_privilege';
  end if;
  if p_protocol is null or p_protocol not in (1, 2) then
    raise exception 'Protocolo desconocido' using errcode = '22023';
  end if;

  -- El sobre se valida entero antes de escribir: un error aquí es de programación.
  if jsonb_typeof(p_mutations) is distinct from 'array' then
    raise exception 'p_mutations debe ser una lista' using errcode = '22023';
  end if;
  if octet_length(p_mutations::text) > 524288 then
    raise exception 'p_mutations pasa de 512 KiB' using errcode = '54000';
  end if;
  if jsonb_array_length(p_mutations) > 50 then
    raise exception 'Hasta 50 envíos por llamada' using errcode = '22023';
  end if;
  for v_item in select value from jsonb_array_elements(p_mutations) loop
    if jsonb_typeof(v_item) is distinct from 'object'
      or (select count(*) from jsonb_object_keys(v_item)) <> 4
      or not (v_item ?& array['id', 'entity', 'base', 'data'])
      or jsonb_typeof(v_item -> 'id') is distinct from 'string'
      or (v_item ->> 'id') !~ c_uuid
      or jsonb_typeof(v_item -> 'entity') is distinct from 'string'
      or not ((v_item ->> 'entity') = any (array['group', 'member', 'category', 'expense', 'transfer']))
      or not (
        jsonb_typeof(v_item -> 'base') = 'null'
        or (jsonb_typeof(v_item -> 'base') = 'number' and (v_item ->> 'base') ~ '^[1-9][0-9]{0,8}$')
      )
      or jsonb_typeof(v_item -> 'data') is distinct from 'object'
    then
      raise exception 'Envío mal formado' using errcode = '22023';
    end if;
  end loop;

  -- La guardia de escritura (stamp_sync_row) deja pasar solo lo que escribe esta función. La
  -- marca dura hasta el return: otra sentencia de la misma transacción (por ejemplo, otra mutación
  -- de una petición GraphQL) no la hereda.
  perform set_config('splitmate.sync_push', 'on', true);

  for v_item in select value from jsonb_array_elements(p_mutations) loop
    v_mutation := (v_item ->> 'id')::uuid;
    v_entity := v_item ->> 'entity';
    v_base := case when jsonb_typeof(v_item -> 'base') = 'number' then (v_item ->> 'base')::integer end;
    v_data := v_item -> 'data';
    v_entity_id := case when (v_data ->> 'id') ~ c_uuid then lower(v_data ->> 'id')::uuid end;

    -- Un punto de guardado por envío: si falla, se deshace solo ese.
    begin
      perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || v_mutation::text, 0));
      v_version := private.sync_find_mutation(v_mutation);
      if v_version is null then
        v_group := case v_entity
          when 'group' then v_entity_id
          else private.sync_uuid(v_data, 'group_id')
        end;
        perform private.lock_group_changes(v_group);
        v_version := case v_entity
          when 'group' then private.sync_apply_group(v_data, v_base, v_mutation)
          when 'member' then private.sync_apply_member(v_data, v_base, v_mutation)
          when 'category' then private.sync_apply_category(v_data, v_base, v_mutation)
          when 'expense' then private.sync_apply_expense(v_data, v_base, v_mutation)
          else private.sync_apply_transfer(v_data, v_base, v_mutation)
        end;
      end if;
      v_result := jsonb_build_object(
        'id', v_mutation, 'status', 'applied', 'version', v_version,
        'current', private.sync_entity_rows(v_entity, v_entity_id)
      );
    exception
      when sqlstate 'SMINV' then
        get stacked diagnostics v_field = message_text;
        v_result := jsonb_build_object(
          'id', v_mutation, 'status', 'failed', 'reason', 'invalid', 'field', v_field
        );
      when sqlstate 'SMNFD' then
        v_result := jsonb_build_object(
          'id', v_mutation, 'status', 'failed', 'reason', 'not_found'
        );
      when sqlstate 'SMNAL' then
        -- Sin permiso (Fase 4c). La app nueva recibe un rechazo con el estado del servidor, para
        -- dejar lo suyo como borrador; la vieja (v1) no conoce el motivo y recibe forbidden.
        if p_protocol >= 2 then
          v_result := jsonb_build_object(
            'id', v_mutation, 'status', 'rejected', 'reason', 'not_allowed',
            'current', private.sync_entity_rows(v_entity, v_entity_id)
          );
        else
          v_result := jsonb_build_object(
            'id', v_mutation, 'status', 'failed', 'reason', 'forbidden'
          );
        end if;
      when sqlstate 'SMCFL' then
        v_result := jsonb_build_object(
          'id', v_mutation, 'status', 'rejected', 'reason', 'conflict',
          'current', private.sync_entity_rows(v_entity, v_entity_id)
        );
      when sqlstate 'SMCUR' then
        v_result := jsonb_build_object(
          'id', v_mutation, 'status', 'rejected', 'reason', 'currency_locked',
          'current', private.sync_entity_rows(v_entity, v_entity_id)
        );
      when sqlstate 'SMLNK' then
        v_result := jsonb_build_object(
          'id', v_mutation, 'status', 'rejected', 'reason', 'member_linked',
          'current', private.sync_entity_rows(v_entity, v_entity_id)
        );
      when sqlstate 'SMQTA' then
        -- Se alcanzó un cupo (private.sync_check_quota): el mensaje dice cuál.
        get stacked diagnostics v_field = message_text;
        v_result := jsonb_build_object(
          'id', v_mutation, 'status', 'rejected', 'reason', 'quota', 'quota', v_field,
          'current', private.sync_entity_rows(v_entity, v_entity_id)
        );
      when sqlstate 'SMGCC' then
        v_result := jsonb_build_object(
          'id', v_mutation, 'status', 'rejected', 'reason', 'group_currency_changed',
          'current', private.sync_entity_rows(v_entity, v_entity_id)
        );
      when unique_violation then
        -- Otro miembro del grupo ya tiene tu cuenta: "soy yo" se movió en otro lado. Un id que ya
        -- existe en otro grupo no es tuyo.
        get stacked diagnostics v_constraint = constraint_name;
        if v_constraint = 'group_members_user_unique' then
          v_result := jsonb_build_object(
            'id', v_mutation, 'status', 'rejected', 'reason', 'conflict',
            'current', private.sync_entity_rows(v_entity, v_entity_id)
          );
        elsif v_constraint like '%\_pkey' then
          v_result := jsonb_build_object(
            'id', v_mutation, 'status', 'failed', 'reason', 'forbidden'
          );
        else
          v_result := jsonb_build_object('id', v_mutation, 'status', 'failed', 'reason', 'error');
        end if;
      when insufficient_privilege then
        v_result := jsonb_build_object(
          'id', v_mutation, 'status', 'failed', 'reason', 'forbidden'
        );
      when others then
        -- Interbloqueos, serialización, cancelaciones: la llamada entera falla y el cliente la
        -- repite.
        if left(sqlstate, 2) in ('40', '53', '55', '57', '58', 'XX') then
          raise;
        end if;
        v_result := jsonb_build_object(
          'id', v_mutation, 'status', 'failed',
          'reason', case when left(sqlstate, 2) in ('22', '23') then 'invalid' else 'error' end
        );
    end;
    v_results := v_results || jsonb_build_array(v_result);
  end loop;

  perform set_config('splitmate.sync_push', v_mark, true);
  return v_results;
end;
$$;

revoke all on function private.sync_push_run(jsonb, integer)
  from public, anon, authenticated, service_role;
grant execute on function private.sync_push_run(jsonb, integer) to authenticated;

-- La app de la 4b: mismas reglas, y un cambio sin permiso le llega como failed/forbidden.
-- create or replace conserva sus privilegios (006-privilegios). Se retira en el push n.º 2.
create or replace function public.sync_push(p_mutations jsonb)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select private.sync_push_run(p_mutations, 1);
$$;

-- La app de la 4c: el rechazo not_allowed llega con la unidad del servidor.
create function public.sync_push_v2(p_mutations jsonb)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $$
  select private.sync_push_run(p_mutations, 2);
$$;

revoke all on function public.sync_push_v2(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.sync_push_v2(jsonb) to authenticated;

-- =============================================================================================
-- 3. Segunda barrera en la tabla
-- =============================================================================================

-- Repite la regla de can_edit_movement en la tabla, por si un error futuro en sync_apply_* dejara
-- pasar una escritura. Solo mira a quien escribe por la API (authenticated, anon): postgres, las
-- RPC SECURITY DEFINER y las cascadas pasan. Las líneas (pagadores y partes) miran el creador de su
-- gasto, también al insertarlas: sumar una línea a un gasto ajeno es editarlo.
create function private.check_movement_edit()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_creator uuid;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_table_name in ('expense_payers', 'expense_splits') then
    if tg_op = 'UPDATE' and old.expense_id is distinct from new.expense_id then
      raise exception 'Una línea no cambia de gasto' using errcode = 'insufficient_privilege';
    end if;
    select e.created_by into v_creator from public.expenses e where e.id = new.expense_id;
  else
    v_creator := old.created_by;
  end if;
  -- group_id no cambia (sync_apply_* lo rechaza): new.group_id es el del movimiento.
  if not private.can_edit_movement(new.group_id, v_creator) then
    raise exception 'Solo quien lo creó o el dueño del grupo lo cambian'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger expenses_edit_permission
  before update on public.expenses
  for each row execute function private.check_movement_edit();
create trigger transfers_edit_permission
  before update on public.transfers
  for each row execute function private.check_movement_edit();
create trigger expense_payers_edit_permission
  before insert or update on public.expense_payers
  for each row execute function private.check_movement_edit();
create trigger expense_splits_edit_permission
  before insert or update on public.expense_splits
  for each row execute function private.check_movement_edit();

revoke all on function private.check_movement_edit()
  from public, anon, authenticated, service_role;

-- =============================================================================================
-- 4. Nombres de miembros y «soy yo»
-- =============================================================================================

-- Cambiar el nombre de un miembro existente: la dueña del grupo, o la cuenta que queda vinculada a
-- él (ya lo estaba, o se vincula ahora sin tener otro miembro: lo limitan check_member_link y el
-- índice group_members_user_unique). Crear un miembro con cualquier nombre sigue abierto.
create function private.can_rename_member(p_group_id uuid, p_old_user uuid, p_new_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_group_owner(p_group_id)
    or (
      p_new_user is not null
      and p_new_user = (select auth.uid())
      and (p_old_user is null or p_old_user = p_new_user)
    );
$$;

-- Desvincularse de su miembro por sync_push: solo la dueña. Las demás cuentas eligen al unirse; para
-- cambiar, salen del grupo (leave_group) y vuelven con un enlace nuevo.
create function private.can_unlink_self(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_group_owner(p_group_id);
$$;

-- Interruptores de reversa, como can_edit_movement. sync_apply_member corre como authenticated.
revoke all on function private.can_rename_member(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function private.can_unlink_self(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.can_rename_member(uuid, uuid, uuid) to authenticated;
grant execute on function private.can_unlink_self(uuid) to authenticated;

-- Versión vigente (20261018110000_cupos.sql) con las dos reglas. Lo demás no cambia.
create or replace function private.sync_apply_member(p_data jsonb, p_base integer, p_mutation uuid)
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_id uuid;
  v_group uuid;
  v_new jsonb;
  v_old jsonb;
  v_row public.group_members;
  v_user uuid;
  v_deleted boolean;
  v_version integer;
begin
  perform private.sync_keys(
    p_data, array['id', 'group_id', 'display_name', 'user_id', 'role', 'deleted']
  );
  v_id := private.sync_uuid(p_data, 'id');
  v_group := private.sync_uuid(p_data, 'group_id');
  v_user := private.sync_uuid(p_data, 'user_id', true);
  v_new := jsonb_build_object(
    'group_id', v_group,
    'display_name', private.sync_text(p_data, 'display_name', 1, 80),
    'user_id', v_user,
    'role', private.sync_enum(p_data, 'role', array['owner', 'member']),
    'deleted', private.sync_bool(p_data, 'deleted')
  );
  v_deleted := (v_new ->> 'deleted')::boolean;

  select * into v_row from public.group_members where id = v_id for update;
  if not found then
    if p_base is not null then
      raise exception using errcode = 'SMNFD', message = 'base';
    end if;
    perform private.sync_check_quota('members', v_group);
    insert into public.group_members (id, group_id, user_id, display_name, role, deleted_at)
    values (
      v_id, v_group, v_user, v_new ->> 'display_name', v_new ->> 'role',
      case when v_deleted then now() end
    )
    returning version into v_version;
    perform private.sync_finish(v_group, 'member', v_id, null, v_new, v_version, p_mutation);
    return v_version;
  end if;

  if v_group is distinct from v_row.group_id then
    perform private.sync_fail('group_id');
  end if;
  if v_new ->> 'role' is distinct from v_row.role then
    perform private.sync_fail('role');
  end if;
  v_old := jsonb_build_object(
    'group_id', v_row.group_id, 'display_name', v_row.display_name, 'user_id', v_row.user_id,
    'role', v_row.role, 'deleted', v_row.deleted_at is not null
  );
  if v_old = v_new then
    return v_row.version;
  end if;
  -- Fase 4c: el nombre lo cambia el dueño o la cuenta que queda vinculada al miembro, y en un grupo
  -- compartido solo el dueño se desvincula (cambiar «soy yo» pide salir y volver a unirse). Así no
  -- se puede vincular a otra persona, renombrarla y soltarla.
  if v_new ->> 'display_name' is distinct from v_row.display_name
    and not private.can_rename_member(v_row.group_id, v_row.user_id, v_user)
  then
    raise exception using errcode = 'SMNAL', message = 'not_allowed';
  end if;
  if v_row.user_id = (select auth.uid()) and v_user is null
    and not private.can_unlink_self(v_row.group_id)
  then
    raise exception using errcode = 'SMNAL', message = 'not_allowed';
  end if;
  -- El miembro de una cuenta con acceso no se borra: primero se le quita el acceso. Es un rechazo
  -- (con borrador) y no un fallo porque hay una carrera real: alguien borra a Ana sin conexión
  -- mientras Ana se une con su enlace.
  if v_deleted and v_row.deleted_at is null and v_row.user_id is not null and exists (
    select 1
    from public.group_access a
    where a.group_id = v_row.group_id and a.user_id = v_row.user_id and a.deleted_at is null
  ) then
    raise exception using errcode = 'SMLNK', message = 'member_linked';
  end if;
  if p_base is distinct from v_row.version then
    raise exception using errcode = 'SMCFL', message = 'conflict';
  end if;

  update public.group_members
  set display_name = v_new ->> 'display_name',
      user_id = v_user,
      deleted_at = case when v_deleted then now() end
  where id = v_id
  returning version into v_version;
  perform private.sync_finish(v_group, 'member', v_id, v_old, v_new, v_version, p_mutation);
  return v_version;
end;
$$;

-- =============================================================================================
-- 5. Historial del grupo para la app
-- =============================================================================================

-- El miembro de un grupo que corresponde a una cuenta: el vinculado hoy o, si ya no lo está (salió,
-- la expulsaron o borró su cuenta), el último que el historial muestra vinculado a ella. Así la app
-- nombra a cada quien por su miembro y nunca recibe el id de la cuenta. Con los permisos de quien
-- llama (RLS).
create function private.history_member(p_group_id uuid, p_user_id uuid)
returns uuid
language sql
stable
set search_path = ''
as $$
  select case when p_user_id is null then null else coalesce(
    (
      select m.id from public.group_members m
      where m.group_id = p_group_id and m.user_id = p_user_id
      order by (m.deleted_at is null) desc, m.created_at, m.id
      limit 1
    ),
    (
      select l.entity_id from public.change_log l
      where l.group_id = p_group_id
        and l.entity = 'member'
        and l.snapshot -> 0 -> 'row' ->> 'user_id' = p_user_id::text
      order by l.id desc
      limit 1
    )
  ) end;
$$;

-- Valor anterior y nuevo de los campos que la app muestra en una edición. archived sale de
-- archived_at. Nulo si nada de eso cambió (por ejemplo, solo las notas, que no viajan).
create function private.history_changes(p_prev jsonb, p_cur jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  with v as (
    select
      case when p_prev ? 'archived_at'
        then p_prev || jsonb_build_object('archived', p_prev -> 'archived_at' <> 'null'::jsonb)
        else p_prev end as a,
      case when p_cur ? 'archived_at'
        then p_cur || jsonb_build_object('archived', p_cur -> 'archived_at' <> 'null'::jsonb)
        else p_cur end as b
  )
  select jsonb_object_agg(k, jsonb_build_array(v.a -> k, v.b -> k))
  from v, unnest(array[
    'title', 'amount', 'currency', 'occurred_on', 'kind', 'from_member_id', 'to_member_id',
    'display_name', 'name', 'archived'
  ]) k
  where p_prev is not null and p_cur is not null
    and (v.a ? k or v.b ? k)
    and (v.a -> k) is distinct from (v.b -> k);
$$;

-- Lo que hace falta para nombrar la cosa, según la entidad. Nunca notas ni ids de cuentas.
create function private.history_label(p_group_id uuid, p_entity text, p_row jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case p_entity
    when 'expense' then jsonb_build_object('title', p_row -> 'title', 'kind', p_row -> 'kind',
      'amount', p_row -> 'amount', 'currency', p_row -> 'currency')
    when 'transfer' then jsonb_build_object('amount', p_row -> 'amount',
      'currency', p_row -> 'currency', 'from_member_id', p_row -> 'from_member_id',
      'to_member_id', p_row -> 'to_member_id')
    when 'member' then jsonb_build_object('display_name', p_row -> 'display_name')
    when 'category' then jsonb_build_object('name', p_row -> 'name')
    when 'group' then jsonb_build_object('name', p_row -> 'name')
    when 'access' then jsonb_build_object(
      'member_id', private.history_member(p_group_id, (p_row ->> 'user_id')::uuid),
      'role', p_row -> 'role')
    else '{}'::jsonb
  end;
$$;

-- Entradas del historial de un grupo con id mayor que p_after, en orden, hasta p_limit (1 a 200), y
-- has_more. SECURITY INVOKER: la RLS de change_log (can_access_group) decide qué se ve; una cuenta
-- sin acceso recibe una lista vacía.
create function public.group_history(
  p_group_id uuid,
  p_after bigint default 0,
  p_limit integer default 200
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_entries jsonb;
  v_found integer;
begin
  if (select auth.uid()) is null then
    raise exception 'Se necesita una sesión' using errcode = 'insufficient_privilege';
  end if;
  if p_group_id is null or p_after is null or p_after < 0 then
    raise exception 'p_group_id y p_after son obligatorios' using errcode = '22023';
  end if;
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'p_limit va de 1 a 200' using errcode = '22023';
  end if;

  select count(*)::integer into v_found
  from (
    select 1 from public.change_log l
    where l.group_id = p_group_id and l.id > p_after
    order by l.id
    limit p_limit + 1
  ) c;

  select coalesce(jsonb_agg(e.entry order by e.id), '[]'::jsonb) into v_entries
  from (
    select l.id, jsonb_build_object(
      'id', l.id,
      'entity', l.entity,
      'entity_id', l.entity_id,
      'action', l.action,
      'fields', to_jsonb(l.fields),
      'changed_at', l.changed_at,
      'actor_member_id', private.history_member(l.group_id, l.actor),
      'label', private.history_label(l.group_id, l.entity, l.snapshot -> 0 -> 'row'),
      'changes', case when l.action = 'update' then private.history_changes(
        (
          select p.snapshot -> 0 -> 'row' from public.change_log p
          where p.group_id = l.group_id and p.entity_id = l.entity_id and p.id < l.id
          order by p.id desc
          limit 1
        ),
        l.snapshot -> 0 -> 'row'
      ) end
    ) as entry
    from public.change_log l
    where l.group_id = p_group_id and l.id > p_after
    order by l.id
    limit p_limit
  ) e;

  return jsonb_build_object('entries', v_entries, 'has_more', v_found > p_limit);
end;
$$;

revoke all on function private.history_member(uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function private.history_changes(jsonb, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function private.history_label(uuid, text, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.group_history(uuid, bigint, integer)
  from public, anon, authenticated, service_role;
-- group_history corre como authenticated y llama a las tres de apoyo (fuera de la Data API).
grant execute on function private.history_member(uuid, uuid) to authenticated;
grant execute on function private.history_changes(jsonb, jsonb) to authenticated;
grant execute on function private.history_label(uuid, text, jsonb) to authenticated;
grant execute on function public.group_history(uuid, bigint, integer) to authenticated;

-- =============================================================================================
-- 6. Supresión del nombre de un miembro (operador)
-- =============================================================================================

alter table public.change_log drop constraint change_log_action;
alter table public.change_log add constraint change_log_action check (
  action in ('create', 'update', 'delete', 'restore', 'redact')
);

-- El historial sigue siendo de solo agregar para todos. Única excepción: la supresión de un nombre
-- (redact_member_name), que corre como postgres con la marca splitmate.redacting y solo cambia el
-- snapshot. Los roles de la API no tienen UPDATE sobre change_log; esta regla los frena igual, y a
-- postgres sin la marca o tocando otra columna.
create or replace function private.reject_change_log_edit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  if tg_op = 'UPDATE'
    and current_user = 'postgres'
    and coalesce(current_setting('splitmate.redacting', true), '') = 'on'
    and (to_jsonb(new) - 'snapshot') = (to_jsonb(old) - 'snapshot')
  then
    return new;
  end if;
  raise exception 'El historial de cambios es de solo agregar'
    using errcode = 'insufficient_privilege';
end;
$$;

-- Suprime el nombre de un miembro a pedido de la persona (design/fase-4c/diseno.md, sección c;
-- pasos en design/fase-4c/supresion.md). Cambia el nombre del miembro (con versión y change_seq
-- nuevos: llega a los teléfonos) y, en los snapshot de ese miembro, solo display_name. Después deja
-- una entrada redact a nombre del equipo (uuid cero). Sin EXECUTE para ningún rol de la API: la
-- corre el operador como postgres. No toca títulos ni notas libres.
create function private.redact_member_name(p_member_id uuid, p_replacement text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.group_members;
  v_mark text := coalesce(current_setting('splitmate.redacting', true), '');
begin
  if p_replacement is null or char_length(p_replacement) not between 1 and 80
    or p_replacement ~ '^\s*$'
  then
    raise exception 'El reemplazo va de 1 a 80 caracteres' using errcode = '22023';
  end if;
  select * into v_member from public.group_members where id = p_member_id for update;
  if not found then
    raise exception 'No existe el miembro' using errcode = '22023';
  end if;

  perform set_config('splitmate.redacting', 'on', true);

  update public.group_members set display_name = p_replacement where id = p_member_id
  returning * into v_member;

  update public.change_log l
  set snapshot = (
    select jsonb_agg(
      case
        when x.e ->> 'table' = 'group_members' and x.e -> 'row' ->> 'id' = p_member_id::text
          then jsonb_set(x.e, '{row,display_name}', to_jsonb(p_replacement))
        else x.e
      end
      order by x.n
    )
    from jsonb_array_elements(l.snapshot) with ordinality as x (e, n)
  )
  where l.entity = 'member' and l.entity_id = p_member_id;

  insert into public.change_log
    (group_id, entity, entity_id, action, fields, snapshot, version, actor)
  values (
    v_member.group_id, 'member', v_member.id, 'redact', array['display_name'],
    jsonb_build_array(jsonb_build_object('table', 'group_members', 'row', to_jsonb(v_member))),
    v_member.version, '00000000-0000-0000-0000-000000000000'
  );

  perform set_config('splitmate.redacting', v_mark, true);
end;
$$;

revoke all on function private.redact_member_name(uuid, text)
  from public, anon, authenticated, service_role;
