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
