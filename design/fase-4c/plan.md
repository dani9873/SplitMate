# Fase 4c — Plan: permisos sobre movimientos, historial y nombres

> **Para agentes:** usar `executing-plans` (o `subagent-driven-development`) tarea por tarea. Los
> pasos usan casillas (`- [ ]`). Diseño: `diseno.md`. Avance: `progreso.md`.

**Objetivo:** solo el creador o el dueño editan, eliminan o restauran un movimiento. Solo el dueño, o
la cuenta vinculada, cambian el nombre de un miembro. «Soy yo» queda fijo en grupos compartidos, y la
app muestra el historial de solo agregar que el servidor ya guarda.

**Arquitectura:** la barrera vive en el servidor, en `private.sync_apply_*`, con funciones de permiso
únicas que sirven de interruptor de reversa. La app recibe un motivo nuevo (`not_allowed`) por
`sync_push_v2`, y la v1 se mantiene para la app vieja. El historial baja por una RPC de solo lectura
a una tabla local. La UI oculta lo que no se puede hacer: es comodidad, no seguridad.

**Stack:** Postgres/Supabase (plpgsql, RLS, pgTAP), Expo + expo-sqlite + Drizzle, zod, Jest +
PGlite + RNTL, i18next.

## Restricciones globales

- Toda la comunicación, los commits y los textos en español; los textos de la app en `es` y `en`, con
  paridad (prueba de i18n existente). Cero textos fijos.
- Commit en español al terminar cada tarea, y `progreso.md` al día con «Siguiente paso».
- Antes de cada commit: `npx tsc --noEmit`, `npm run lint`, `npm test -- --watchAll=false`, y
  `supabase test db` en las tareas de servidor (Postgres local de `supabase db start`).
- Toda función nueva de `public` o `private` trae en la misma migración sus `revoke`/`grant`, y
  actualiza `001-estructura` y `006-privilegios`. Nunca un `grant` a `anon`.
- `set search_path = ''` y nombres con esquema en toda función. `SECURITY DEFINER` solo donde el
  diseño lo dice.
- 🔒 marca un paso que termina en `supabase db push`. Antes: migraciones y salida de pgTAP al
  usuario, y su aprobación. Después: `npm run check:data-api`. **Ningún otro paso toca el remoto.**
- Builds solo con EAS y solo cuando el plan lo dice.
- Montos en enteros; zod en cada frontera de red.
- Migración local con `drizzle-kit generate --custom`; el `.sql` es un módulo propio
  (`scripts/sql-module.js`). Nunca `babel-plugin-inline-import`.

## Mapa de archivos

| Archivo                                                                                                                                                               | Responsabilidad                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `supabase/migrations/20261204090000_permisos.sql` (nuevo)                                                                                                             | Push n.º 1: columna y relleno, triggers, permisos, `sync_push_run` con v1 y v2, `group_history`, `redact_member_name` |
| `supabase/migrations/2026120?_retirar_sync_push_v1.sql` (nuevo, al final)                                                                                             | Push n.º 2                                                                                                            |
| `supabase/tests/database/016-permisos.test.sql` (nuevo)                                                                                                               | Ataques sobre movimientos                                                                                             |
| `supabase/tests/database/017-nombres.test.sql` (nuevo)                                                                                                                | Nombres y «soy yo»                                                                                                    |
| `supabase/tests/database/018-historial.test.sql` (nuevo)                                                                                                              | `group_history`, solo agregar, supresión                                                                              |
| `supabase/tests/database/001-…`, `006-…`, `008-…`, `009-…`, `011-…`, `012-…`                                                                                          | Ajustes                                                                                                               |
| `scripts/check-data-api.mjs`                                                                                                                                          | Casos nuevos de la API                                                                                                |
| `src/domain/permissions.ts` (nuevo)                                                                                                                                   | Reglas puras del cliente                                                                                              |
| `src/db/repositories/permissions.ts` (nuevo)                                                                                                                          | Lee el contexto de permisos de un grupo en la base local                                                              |
| `src/db/repositories/history.ts` (nuevo)                                                                                                                              | Tabla local del historial                                                                                             |
| `src/db/schema.ts`, `src/db/migrations/0006_permisos_e_historial.sql`                                                                                                 | Columnas, CHECK, tabla del historial, cursores                                                                        |
| `src/db/sync/wire.ts`, `remote.ts`, `apply.ts`, `outbox.ts`                                                                                                           | Motivo `not_allowed`, `sync_push_v2`, `created_by`                                                                    |
| `src/db/repositories/expenses.ts`, `transfers.ts`, `members.ts`                                                                                                       | `NOT_ALLOWED` local                                                                                                   |
| `src/features/history/` (nuevo)                                                                                                                                       | Servicio de red, pantalla y textos del historial                                                                      |
| `app/(app)/groups/[groupId]/history.tsx` (nuevo)                                                                                                                      | Ruta delgada                                                                                                          |
| `src/features/entries/EntryDetailScreen.tsx`, `src/features/groups/GroupSettingsScreen.tsx`, `src/features/group-detail/GroupDetailScreen.tsx`, `src/features/sync/*` | Acciones ocultas, avisos y entradas                                                                                   |
| `src/features/help/topics.ts`, `src/i18n/locales/{es,en}.json`                                                                                                        | Ayuda y textos                                                                                                        |

---

## Bloque A: servidor

### Tarea 1: columna `created_by`, relleno y trigger del creador

**Archivos:**

- Crear: `supabase/migrations/20261204090000_permisos.sql` (sección 1)
- Crear: `supabase/tests/database/016-permisos.test.sql` (primer bloque)

**Interfaces:**

- Produce: columnas `public.expenses.created_by uuid` y `public.transfers.created_by uuid` (nulas,
  sin FK); trigger `private.stamp_movement_creator()`.

- [ ] **Paso 1: prueba que falla.** En `016-permisos.test.sql`, con las cuentas del `000-setup`
      (A dueña, B miembro):

```sql
select has_column('public', 'expenses', 'created_by', 'expenses tiene created_by');
select has_column('public', 'transfers', 'created_by', 'transfers tiene created_by');
-- B sube un gasto y queda como creadora aunque mande otro valor por otra vía.
select tests.authenticate_as('b');
select results_eq(
  $$ select (public.sync_push(tests.expense_mutation('g1', 'e-b1'))->0->>'status') $$,
  $$ values ('applied') $$, 'B crea un gasto');
select results_eq(
  $$ select created_by from public.expenses where id = tests.id('e-b1') $$,
  $$ values (tests.uid('b')) $$, 'el creador es quien lo subió');
```

Si los ayudantes `tests.expense_mutation` y `tests.id` no existen con esos nombres en
`000-setup.test.sql`, usar los que ya usa `008-sync-push.test.sql` (leerlo antes de escribir).

- [ ] **Paso 2:** `supabase test db` → FALLA (no existe la columna).
- [ ] **Paso 3: implementación mínima.**

```sql
alter table public.expenses add column created_by uuid;
alter table public.transfers add column created_by uuid;
create index expenses_creator_idx on public.expenses (group_id, created_by);
create index transfers_creator_idx on public.transfers (group_id, created_by);

-- La pone el servidor: quien escribe por la API nunca elige el creador ni lo cambia.
create function private.stamp_movement_creator()
returns trigger language plpgsql set search_path = '' as $$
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
create trigger expenses_creator before insert or update on public.expenses
  for each row execute function private.stamp_movement_creator();
create trigger transfers_creator before insert or update on public.transfers
  for each row execute function private.stamp_movement_creator();
revoke all on function private.stamp_movement_creator() from public, anon, authenticated, service_role;
```

- [ ] **Paso 4: relleno (prueba primero).** En `016`, insertar como `postgres` un gasto y su entrada
      `create` en `change_log` con `actor = A`, con `created_by` nulo, y llamar a
      `private.backfill_movement_creators()`. Comprobar: `created_by = A`; `version`, `updated_at` y
      `change_seq` sin cambios; una segunda llamada devuelve 0; un gasto sin entrada `create` queda nulo.
- [ ] **Paso 5: implementar el relleno.**

```sql
-- Devuelve cuántos movimientos rellenó. Desactiva el trigger de columnas para no cambiar
-- version, updated_at ni change_seq: la app baja el dato con una descarga completa (migración 0006).
create function private.backfill_movement_creators()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer := 0; v_n integer;
begin
  alter table public.expenses disable trigger expenses_stamp;
  alter table public.transfers disable trigger transfers_stamp;
  update public.expenses e set created_by = (
    select l.actor from public.change_log l
    where l.entity = 'expense' and l.entity_id = e.id and l.action = 'create'
    order by l.id limit 1)
  where e.created_by is null;
  get diagnostics v_n = row_count; v_count := v_count + v_n;
  update public.transfers t set created_by = (
    select l.actor from public.change_log l
    where l.entity = 'transfer' and l.entity_id = t.id and l.action = 'create'
    order by l.id limit 1)
  where t.created_by is null;
  get diagnostics v_n = row_count; v_count := v_count + v_n;
  alter table public.expenses enable trigger expenses_stamp;
  alter table public.transfers enable trigger transfers_stamp;
  return v_count;
end;
$$;
revoke all on function private.backfill_movement_creators() from public, anon, authenticated, service_role;

do $$
declare v_missing integer;
begin
  perform private.backfill_movement_creators();
  select (select count(*) from public.expenses where created_by is null)
       + (select count(*) from public.transfers where created_by is null) into v_missing;
  raise notice 'Movimientos sin creador después del relleno: %', v_missing;
end;
$$;
```

Antes de escribirlo, confirmar los nombres reales de los triggers de `stamp_sync_row` en
`20261014093549_sincronizacion_base.sql` (`expenses_stamp` es un supuesto). El `update` cuenta
también las filas que quedan nulas: el aviso mide las nulas aparte.

- [ ] **Paso 6:** `supabase test db` → PASA. tsc, lint y Jest.
- [ ] **Paso 7: commit** `feat(servidor): creador de cada movimiento y relleno desde el historial`.

### Tarea 2: permiso sobre movimientos y `sync_push_v2`

**Archivos:**

- Modificar: `20261204090000_permisos.sql` (sección 2)
- Modificar: `016-permisos.test.sql`

**Interfaces:**

- Consume: `created_by` (tarea 1), `private.is_group_owner`, `private.can_access_group` (4b).
- Produce: `private.can_edit_movement(p_group_id uuid, p_created_by uuid) returns boolean`; código
  `SMNAL`; `private.sync_push_run(p_mutations jsonb, p_protocol integer) returns jsonb`;
  `public.sync_push(jsonb)` (protocolo 1) y `public.sync_push_v2(jsonb)` (protocolo 2). Con 2, `SMNAL` →
  `{"status":"rejected","reason":"not_allowed","current":[…]}`; con 1 → `{"status":"failed","reason":"forbidden"}`.

- [ ] **Paso 1: pruebas que fallan** (una por línea de la sección f del diseño, «016»). Ejemplo:

```sql
-- B intenta poner en 0 un gasto de A.
select tests.authenticate_as('b');
select is(
  public.sync_push_v2(tests.expense_edit('e-a1', amount => 1, base => 1))->0->>'reason',
  'not_allowed', 'B no edita un gasto de A (v2)');
select is(
  public.sync_push(tests.expense_edit('e-a1', amount => 1, base => 1))->0->>'reason',
  'forbidden', 'B no edita un gasto de A (v1)');
select is((select amount from public.expenses where id = tests.id('e-a1')), 4500::bigint,
  'el gasto de A no cambió');
select is((select count(*) from public.change_log where entity_id = tests.id('e-a1')), 1::bigint,
  'el historial solo tiene la creación');
```

Casos obligatorios: editar, eliminar, restaurar, cambiar pagadores y cambiar partes de un gasto ajeno
(v1 y v2); una transferencia ajena; lo propio de B se aplica; A edita lo de B y el `actor` es A;
un envío sin cambios sobre lo ajeno se acepta; base vieja sin permiso da `not_allowed` y no
`conflict`; B expulsada (`remove_access`) edita lo suyo → `forbidden`; B vuelve con un enlace
(`create_invitation` + `accept_invitation`) → puede; la dueña borra su cuenta y la nueva dueña
modera; un gasto con `created_by` nulo solo lo edita la dueña; `data` con la clave `created_by`
→ `failed/invalid` con `field = 'created_by'`; `anon` no ejecuta `sync_push_v2` (`42501`).

- [ ] **Paso 2:** `supabase test db` → FALLAN.
- [ ] **Paso 3: implementación.**

```sql
create function private.can_edit_movement(p_group_id uuid, p_created_by uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_access_group(p_group_id)
     and (private.is_group_owner(p_group_id)
          or (p_created_by is not null and p_created_by = (select auth.uid())));
$$;
revoke all on function private.can_edit_movement(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function private.can_edit_movement(uuid, uuid) to authenticated;
```

En `create or replace function private.sync_apply_expense` (copiar el cuerpo vigente de
`20261018110000_cupos.sql`) y en `sync_apply_transfer`, justo después de
`if v_old = v_new then return v_row.version; end if;`:

```sql
  if not private.can_edit_movement(v_row.group_id, v_row.created_by) then
    raise exception using errcode = 'SMNAL', message = 'not_allowed';
  end if;
```

`private.sync_push_run`: el cuerpo vigente de `public.sync_push` (`20261018110000_cupos.sql`) con
un parámetro `p_protocol` y una rama nueva en el bloque `exception`:

```sql
      when sqlstate 'SMNAL' then
        if p_protocol >= 2 then
          v_result := jsonb_build_object(
            'id', v_mutation, 'status', 'rejected', 'reason', 'not_allowed',
            'current', private.sync_entity_rows(v_entity, v_entity_id));
        else
          v_result := jsonb_build_object('id', v_mutation, 'status', 'failed', 'reason', 'forbidden');
        end if;
```

```sql
create or replace function public.sync_push(p_mutations jsonb)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select private.sync_push_run(p_mutations, 1);
$$;
create function public.sync_push_v2(p_mutations jsonb)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select private.sync_push_run(p_mutations, 2);
$$;
revoke all on function private.sync_push_run(jsonb, integer) from public, anon, authenticated, service_role;
grant execute on function private.sync_push_run(jsonb, integer) to authenticated;
revoke all on function public.sync_push_v2(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.sync_push_v2(jsonb) to authenticated;
```

La marca `splitmate.sync_push` se pone y se quita dentro de `sync_push_run`, igual que hoy.

- [ ] **Paso 4:** `supabase test db` → PASAN, incluidas `008` y `010`–`015` sin cambios de
      comportamiento (ajustar en `008` los casos donde un miembro editaba lo ajeno: ahora esperan
      `forbidden`).
- [ ] **Paso 5: commit** `feat(servidor): solo el creador o el dueño cambian un movimiento`.

### Tarea 3: segunda barrera en la tabla

**Archivos:** `20261204090000_permisos.sql` (sección 3), `016-permisos.test.sql`.

**Interfaces:** produce `private.check_movement_edit()` (trigger `before update` en `expenses` y
`transfers`; `before insert or update` en `expense_payers` y `expense_splits`, porque sumar una línea
a un gasto ajeno también es editarlo).

- [ ] **Paso 1: prueba que falla.** Como `authenticated` (B), con
      `select set_config('splitmate.sync_push', 'on', true)` puesto a mano para imitar un error futuro de
      `sync_apply_*`: `update public.expenses set amount = 1 where id = <gasto de A>` → `throws_ok` con
      `42501`; lo mismo al actualizar una parte del gasto y al insertar un pagador nuevo en él.
- [ ] **Paso 2:** FALLA (el update pasa).
- [ ] **Paso 3:**

```sql
create function private.check_movement_edit()
returns trigger language plpgsql set search_path = '' as $$
declare v_creator uuid;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_table_name in ('expense_payers', 'expense_splits') then
    -- Al insertar no hay old: la línea nueva dice a qué gasto pertenece.
    select e.created_by into v_creator from public.expenses e where e.id = new.expense_id;
    if tg_op = 'UPDATE' and old.expense_id is distinct from new.expense_id then
      raise exception 'Una línea no cambia de gasto' using errcode = 'insufficient_privilege';
    end if;
  else
    v_creator := old.created_by;
  end if;
  if not private.can_edit_movement(new.group_id, v_creator) then
    raise exception 'Solo quien lo creó o el dueño lo cambian'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
```

Cuatro `create trigger … execute function private.check_movement_edit()` (`before update` en
`expenses` y `transfers`, `before insert or update` en las líneas) y su `revoke all`. El orden con
`stamp_movement_creator` no importa (este no modifica `new`). Ojo: el `group_id` de una fila no
cambia (`sync_apply_*` ya lo rechaza), así que `new.group_id` es el del gasto.

- [ ] **Paso 4:** PASA, y el resto de `016` sigue verde (con `sync_apply_*` el error ya es `SMNAL`
      antes de llegar al trigger).
- [ ] **Paso 5: commit** `feat(servidor): segunda barrera de permisos en las tablas de movimientos`.

### Tarea 4: nombres de miembros y «soy yo»

**Archivos:** `20261204090000_permisos.sql` (sección 4), crear `017-nombres.test.sql`.

**Interfaces:**

- Produce: `private.can_rename_member(p_group_id uuid, p_old_user uuid, p_new_user uuid) returns
boolean` y `private.can_unlink_self(p_group_id uuid) returns boolean` (las dos `security definer`,
  `stable`, `execute` solo para `authenticated`).

- [ ] **Paso 1: pruebas que fallan** (sección f, «017»): B renombra a Ana sin cuenta → `not_allowed`;
      B renombra al suyo → aplicado; A renombra a cualquiera → aplicado; B pone `user_id` nulo en el suyo
      → `not_allowed`; B sin miembro se vincula a Ana y la renombra en un envío → aplicado; A se cambia de
      «soy yo» → aplicado; atajo completo de C (vincular, renombrar, desvincular) → el tercer envío da
      `not_allowed`; con v1 todos los `not_allowed` son `forbidden`.
- [ ] **Paso 2:** FALLAN.
- [ ] **Paso 3:**

```sql
-- Nombre de un miembro: el dueño, o la cuenta que queda vinculada a él (un vínculo permitido lo
-- revisan check_member_link y can_unlink_self).
create function private.can_rename_member(p_group_id uuid, p_old_user uuid, p_new_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_group_owner(p_group_id)
      or (p_new_user is not null and p_new_user = (select auth.uid())
          and (p_old_user is null or p_old_user = p_new_user));
$$;

-- En un grupo compartido, solo el dueño se desvincula por sync_push. Salir del grupo usa leave_group.
create function private.can_unlink_self(p_group_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_group_owner(p_group_id);
$$;
```

En `create or replace function private.sync_apply_member` (copiar el cuerpo vigente de
`20261018110000_cupos.sql`), en la rama de un miembro existente, después de
`if v_old = v_new then …` y antes de la regla `SMLNK`:

```sql
  if v_new ->> 'display_name' is distinct from v_row.display_name
    and not private.can_rename_member(v_row.group_id, v_row.user_id, v_user) then
    raise exception using errcode = 'SMNAL', message = 'not_allowed';
  end if;
  if v_row.user_id = (select auth.uid()) and v_user is null
    and not private.can_unlink_self(v_row.group_id) then
    raise exception using errcode = 'SMNAL', message = 'not_allowed';
  end if;
```

- [ ] **Paso 4:** PASAN; `012-acceso` y `013-invitaciones` sin cambios (`leave_group` y
      `accept_invitation` son `SECURITY DEFINER` y no pasan por `sync_apply_member`).
- [ ] **Paso 5: commit** `feat(servidor): nombres de miembros y «soy yo» con permisos`.

### Tarea 5: `group_history`

**Archivos:** `20261204090000_permisos.sql` (sección 5), crear `018-historial.test.sql`.

**Interfaces:**

- Produce: `public.group_history(p_group_id uuid, p_after bigint default 0, p_limit integer default
200) returns jsonb` →
  `{ "entries": [Entry], "has_more": boolean }`, con
  `Entry = { id: bigint, entity: text, entity_id: uuid, action: text, fields: text[], changed_at:
timestamptz, actor_member_id: uuid|null, label: object, changes: object|null }`.
  `label` por entidad: `expense {title, kind, amount, currency}`, `transfer {amount, currency,
from_member_id, to_member_id}`, `member {display_name}`, `category {name}`, `group {name}`,
  `access {member_id|null}`. `changes`: `{ "<campo>": [anterior, nuevo] }` solo con los campos
  `title, amount, currency, occurred_on, kind, from_member_id, to_member_id, display_name, name,
archived`.

- [ ] **Paso 1: pruebas que fallan:** A crea un gasto, lo edita (monto 4500 → 0) y lo elimina; B
      pide el historial → tres entradas en orden; la segunda trae `changes.amount = [4500, 0]`;
      `actor_member_id` es el miembro de A; con `p_after` = id de la primera, dos entradas; `p_limit = 1`
      → `has_more = true`; `p_limit` 0 o 201 → `22023`; C (ajena) → `entries` vacío; tras `leave_group`
      de A, `actor_member_id` sigue siendo su miembro (sale de la última entrada del miembro con su
      `user_id`); ninguna entrada tiene las claves `actor`, `snapshot` ni `notes`
      (`jsonb_object_keys`); `anon` → `42501`.
- [ ] **Paso 2:** FALLAN.
- [ ] **Paso 3:** función `security invoker`, `stable`. Esquema de la consulta:

```sql
with page as (
  select l.* from public.change_log l
  where l.group_id = p_group_id and l.id > p_after
  order by l.id limit p_limit + 1
), root as (  -- la fila principal de cada snapshot (orden 1 de sync_entity_rows)
  select p.*, p.snapshot -> 0 -> 'row' as r,
         lag(p.snapshot -> 0 -> 'row') over (partition by p.entity_id order by p.id) as prev
  from page p
)
…
```

`prev` se calcula sobre **todo** el historial de la entidad, no solo la página: usar una subconsulta
`lateral` que busque la entrada anterior de la misma `entity_id` (`order by id desc limit 1`) en
vez de `lag` limitado a la página. El actor se resuelve con
`coalesce(miembro activo con user_id = actor, último snapshot de miembro con user_id = actor en ese
  grupo)`. Revocar todo y dar `execute` solo a `authenticated`. Validar `p_limit` con
`raise exception … using errcode = '22023'`.

- [ ] **Paso 4:** PASAN.
- [ ] **Paso 5: commit** `feat(servidor): historial del grupo para la app`.

### Tarea 6: supresión del nombre (operador)

**Archivos:** `20261204090000_permisos.sql` (sección 6), `018-historial.test.sql`.

**Interfaces:** produce `private.redact_member_name(p_member_id uuid, p_replacement text) returns
void` (sin `EXECUTE` para ningún rol de la API) y `change_log_action` con `'redact'`.

- [ ] **Paso 1: pruebas que fallan:** como `postgres`, `redact_member_name(<Ana>, 'Persona
eliminada')` cambia `group_members.display_name` y el `display_name` de cada `snapshot` del
      miembro, no toca los demás campos ni otras entradas, y agrega una entrada `redact`;
      `authenticated` y `service_role` no la ejecutan (`42501`); un `update public.change_log` como
      `postgres` **sin** la marca sigue fallando; con la marca pero cambiando `actor`, también.
- [ ] **Paso 2:** FALLAN.
- [ ] **Paso 3:** reemplazar `private.reject_change_log_edit()`:

```sql
create or replace function private.reject_change_log_edit()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  -- Única excepción: la supresión de un nombre por el operador (redact_member_name).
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
```

`redact_member_name` (`security definer`, dueño `postgres`): pone la marca con
`set_config('splitmate.redacting', 'on', true)`; actualiza el miembro (pasa por los triggers
normales: versión y `change_seq` nuevos, así llega a los teléfonos); reescribe con `jsonb_set` el
`display_name` de los snapshots `entity = 'member' and entity_id = p_member_id`; inserta la entrada
`redact` (`actor` = `'00000000-0000-0000-0000-000000000000'`, que el historial muestra como «el
equipo de SplitMate»); quita la marca. `alter table public.change_log drop constraint
  change_log_action; add constraint … check (action in ('create','update','delete','restore','redact'))`.
Comprobar si el `current_user` dentro de una función `SECURITY DEFINER` de `postgres` es
`postgres` en el remoto de Supabase (lo es en local). Si no, usar la identidad del dueño de la
función.

- [ ] **Paso 4:** PASAN; `009-historial` sigue verde.
- [ ] **Paso 5:** crear `design/fase-4c/supresion.md` con los pasos del operador (diseño, sección c)
      y la tabla vacía del registro (fecha, motivo, id del miembro).
- [ ] **Paso 6: commit** `feat(servidor): supresión auditada del nombre de un miembro`.

### Tarea 7: privilegios, revisión y push n.º 1 🔒

**Archivos:** `001-estructura.test.sql`, `006-privilegios.test.sql`, `011-borrar-cuenta.test.sql`,
`scripts/check-data-api.mjs`, `design/fase-4c/revision-seguridad.md`.

- [ ] **Paso 1:** `001` y `006`: columnas nuevas, funciones nuevas con su `EXECUTE` exacto
      (`set_eq` sobre `routine_privileges`), triggers presentes. `011`: borrar la cuenta de la creadora
      no cambia `created_by` ni la versión de sus gastos.
- [ ] **Paso 2:** `check-data-api.mjs`: `anon` → `42501` en `sync_push_v2` y `group_history`;
      `prueba1` → `group_history` de un uuid inventado da `entries: []`; un JWT de `prueba1` con la
      firma cambiada → 401.
- [ ] **Paso 3:** `supabase test db` completo en verde. `detect_changes` y la skill
      `security-code-review` sobre la migración: agregar el resultado a `revision-seguridad.md`
      (sección «Push n.º 1»).
- [ ] **Paso 4: commit** `test(servidor): privilegios y API de la Fase 4c`.
- [ ] **Paso 5 🔒:** mostrar la migración y la salida de pgTAP al usuario y esperar su aprobación.
      `supabase db push`. `npm run check:data-api` (contraseña solo en la variable de entorno). Anotar
      en `progreso.md` el número de movimientos sin creador que avisó la migración.

---

### Tarea 7b: el historial nombra pagadores y partes solo si cambian 🔒

**Archivos:** `supabase/migrations/20261204100000_historial_lineas.sql`,
`supabase/tests/database/019-historial-lineas.test.sql`, `006-privilegios.test.sql`.

Agregada el 2026-12-03. La app crea líneas nuevas en cada edición, así que `change_log.fields` marca
`payers` y `splits` siempre. `group_history` se reemplaza para comparar el contenido de las líneas
(`private.history_lines` y `private.history_fields`). El `db push` lo aplica el usuario antes de
probar la app; después, `npm run check:data-api`.

---

## Bloque B: cliente

### Tarea 8: reglas de permiso en el dominio (TDD)

**Archivos:** crear `src/domain/permissions.ts`, `src/domain/__tests__/permissions.test.ts`;
exportar desde `src/domain/index.ts`.

**Interfaces:**

- Produce:

```ts
export interface PermissionContext {
  /** Usuario local; nulo si todavía no hay perfil. */
  readonly localUserId: string | null;
  /** Dueño activo del grupo (o creador de un grupo sin filas de acceso en el teléfono). */
  readonly isOwner: boolean;
  /** Hay otra cuenta con acceso activo además de la local. */
  readonly shared: boolean;
}
export function canEditMovement(ctx: PermissionContext, createdBy: string | null): boolean;
export function canRenameMember(ctx: PermissionContext, memberUserId: string | null): boolean;
export function canChangeWhoIAm(ctx: PermissionContext, hasLinkedMember: boolean): boolean;
```

- [ ] **Paso 1: pruebas que fallan:**

```ts
const me = 'u-me';
const owner: PermissionContext = { localUserId: me, isOwner: true, shared: true };
const member: PermissionContext = { localUserId: me, isOwner: false, shared: true };

describe('canEditMovement', () => {
  it('el creador edita lo suyo', () => expect(canEditMovement(member, me)).toBe(true));
  it('un miembro no edita lo ajeno', () => expect(canEditMovement(member, 'u-ana')).toBe(false));
  it('el dueño edita lo ajeno', () => expect(canEditMovement(owner, 'u-ana')).toBe(true));
  it('sin creador, solo el dueño', () => {
    expect(canEditMovement(member, null)).toBe(false);
    expect(canEditMovement(owner, null)).toBe(true);
  });
  it('sin perfil local, nada ajeno', () =>
    expect(canEditMovement({ ...member, localUserId: null }, 'u-ana')).toBe(false));
});
describe('canRenameMember', () => {
  it('el dueño renombra a cualquiera', () => expect(canRenameMember(owner, null)).toBe(true));
  it('cada uno renombra al suyo', () => expect(canRenameMember(member, me)).toBe(true));
  it('un miembro no renombra a otro', () => {
    expect(canRenameMember(member, null)).toBe(false);
    expect(canRenameMember(member, 'u-ana')).toBe(false);
  });
});
describe('canChangeWhoIAm', () => {
  it('el dueño siempre', () => expect(canChangeWhoIAm(owner, true)).toBe(true));
  it('un miembro elige una vez', () => {
    expect(canChangeWhoIAm(member, false)).toBe(true);
    expect(canChangeWhoIAm(member, true)).toBe(false);
  });
  it('en un grupo no compartido, siempre', () =>
    expect(canChangeWhoIAm({ ...member, shared: false }, true)).toBe(true));
});
```

- [ ] **Paso 2:** `npx jest src/domain/__tests__/permissions` → FALLA.
- [ ] **Paso 3:**

```ts
export function canEditMovement(ctx: PermissionContext, createdBy: string | null): boolean {
  return ctx.isOwner || (createdBy !== null && createdBy === ctx.localUserId);
}
export function canRenameMember(ctx: PermissionContext, memberUserId: string | null): boolean {
  return ctx.isOwner || (memberUserId !== null && memberUserId === ctx.localUserId);
}
export function canChangeWhoIAm(ctx: PermissionContext, hasLinkedMember: boolean): boolean {
  return ctx.isOwner || !ctx.shared || !hasLinkedMember;
}
```

- [ ] **Paso 4:** PASA. **Paso 5: commit** `feat(dominio): reglas de permiso de la Fase 4c`.

### Tarea 9: contrato de red (`not_allowed`, `sync_push_v2`, historial)

**Archivos:** `src/db/sync/wire.ts`, `src/db/sync/remote.ts`, sus pruebas en
`src/db/sync/__tests__/`.

**Interfaces:**

- Produce: `REJECT_REASONS` con `'not_allowed'`; `createSyncRemote().push` llama a `sync_push_v2`;
  `historyPageSchema` y `type HistoryPage = { entries: HistoryEntry[]; hasMore: boolean }`, con
  `HistoryEntry = { id: number; entity: SyncEntity | 'access'; entityId: string; action: 'create' |
'update' | 'delete' | 'restore' | 'redact'; fields: string[]; changedAt: number; actorMemberId:
string | null; label: HistoryLabel; changes: Record<string, [unknown, unknown]> | null }`.
  `MAX_HISTORY_PAGE = 200`.

- [ ] **Paso 1: pruebas que fallan:** `pushResponseSchema` acepta `rejected/not_allowed` con
      `current`; `remote.push` llama a la RPC `sync_push_v2` (doble de `rpc`); `historyPageSchema` acepta
      una página válida, rechaza más de 200 entradas, un `id` no entero, textos de `label` más largos que
      120/80/40, una clave `actor` o `snapshot` en la entrada (`z.strictObject` para la entrada) y
      `changes` con un campo fuera de la lista.
- [ ] **Paso 2:** FALLAN. **Paso 3:** implementar (el `label` como unión discriminada por `entity`).
- [ ] **Paso 4:** PASAN. **Paso 5: commit** `feat(sync): motivo not_allowed, sync_push_v2 y contrato del historial`.

### Tarea 10: base local (migración 0006) y `created_by` al aplicar

**Archivos:** `src/db/schema.ts`, `src/db/migrations/0006_permisos_e_historial.sql` (con
`npx drizzle-kit generate --custom --name=permisos_e_historial`), `src/db/migrations/migrations.js`,
`src/db/sync/apply.ts`, pruebas en `src/db/__tests__/` y `src/db/sync/__tests__/`.

**Interfaces:**

- Produce: `expenses.createdBy`, `transfers.createdBy` (texto nulo, sin FK); `CONFLICT_REASONS` con
  `'not_allowed'`; tabla `historyEntries` (`id` entero del servidor, `groupId`, `entity`, `entityId`,
  `action`, `fields` JSON, `changedAt`, `actorMemberId`, `label` JSON, `changes` JSON) con clave
  primaria `(group_id, id)`.

- [ ] **Paso 1: pruebas que fallan:** una base en la migración 0005 con un borrador `conflict`,
      cambios sin subir, cursores y páginas guardadas migra a 0006: existen las columnas y la tabla, el
      borrador y lo pendiente siguen, un borrador `not_allowed` ya se puede insertar, los cursores
      quedan en 0 sin ronda en curso y `sync_pull_pages` vacía.
      `apply`: una fila de `expenses` con `created_by` lo guarda al insertar y al actualizar; sin la clave
      (servidor viejo) no lo pisa.
      `pull`: una unidad con la misma versión del servidor recibe `created_by`; una con cambios sin subir
      recibe **solo** `created_by` (ni un campo más ni la `version`). Con el servidor de prueba: expulsada
      justo antes de la descarga completa, el grupo pasa a solo lectura.
      `removeFromPhone` borra el historial local del grupo.
- [ ] **Paso 2:** FALLAN.
- [ ] **Paso 3: SQL de la migración** (en el `.sql` generado, antes de abrir la app):

```sql
ALTER TABLE `expenses` ADD `created_by` text;
--> statement-breakpoint
ALTER TABLE `transfers` ADD `created_by` text;
--> statement-breakpoint
CREATE TABLE `__new_sync_conflicts` ( … mismo esquema, CHECK de reason con 'not_allowed' … );
--> statement-breakpoint
INSERT INTO `__new_sync_conflicts` SELECT * FROM `sync_conflicts`;
--> statement-breakpoint
DROP TABLE `sync_conflicts`;
--> statement-breakpoint
ALTER TABLE `__new_sync_conflicts` RENAME TO `sync_conflicts`;
--> statement-breakpoint
CREATE INDEX `sync_conflicts_group_idx` ON `sync_conflicts` (`group_id`);
--> statement-breakpoint
CREATE TABLE `history_entries` ( … );
--> statement-breakpoint
DELETE FROM `sync_pull_pages`;
--> statement-breakpoint
UPDATE `sync_cursors` SET `cursor` = 0, `round_seq` = NULL, `hw` = NULL, `after_t` = NULL,
  `after_id` = NULL, `staged` = 0;
```

No se borran las filas de `sync_cursors`: el servidor informa `lost` solo de los cursores recibidos.
`pull.ts` escribe `created_by` antes de comparar versiones, porque el relleno no las subió.
La migración se genera con `drizzle-kit generate` (no `--custom`) y se edita a mano, como la 0005:
así la foto de drizzle-kit refleja las columnas nuevas.

Copiar el `CREATE TABLE` exacto de `sync_conflicts` desde la 0004/0005 y cambiar solo el CHECK.
En `apply.ts`, sumar `created_by: uuid.nullable().optional()` a `expenseRow` y `transferRow`, y
escribirlo solo si viene (`r.created_by !== undefined`). `expenses.add` y `transfers.add` guardan el
usuario local como `createdBy`.

- [ ] **Paso 4:** PASAN, con toda la suite de `src/db`. **Paso 5: commit**
      `feat(db): migración 0006 con creador, motivo not_allowed e historial local`.

### Tarea 11: motor ante `not_allowed` (PGlite)

**Archivos:** `src/db/sync/outbox.ts` (sin cambios si `applyRejected` ya cubre el caso; confirmarlo
con la prueba), `src/features/sync/SyncNotices.tsx`, `src/features/sync/conflict-review.ts`,
`src/features/sync/ConflictSheet.tsx`, textos; prueba en `src/db/sync/__tests__/permisos.int.test.ts`
(nuevo, con el Postgres de PGlite y la migración de la tarea 1-6 cargada como en `compartir.int`).

**Interfaces:**

- Consume: `REJECT_REASONS` (tarea 9), migración 0006 (tarea 10).
- Produce: claves `sync.notice.notAllowedMovement`, `sync.notice.notAllowedMember`,
  `sync.notice.notAllowedWhoIAm` y sus pares en `sync.review.reason.*` (`es`/`en`), y la acción
  `sync.review.action.addAsNew`; `noticeKey` y `reasonKey` las devuelven para
  `reason === 'not_allowed'` según `entity` (y, en un miembro, si lo que se intentó fue soltarlo).

- [ ] **Paso 1: pruebas que fallan** (dos teléfonos, A dueña y B miembro): B edita sin conexión el
      gasto de A y sincroniza → el gasto local vuelve al de A, hay un borrador `not_allowed` con lo de B y
      un aviso con la clave `notAllowedMovement`. Lo mismo al eliminar (el gasto reaparece; borrador
      `wasDeletion`), al restaurar y al renombrar a Ana (`notAllowedMember`). La v1 (`remote` apuntando a
      `sync_push`) deja el envío como `failed/forbidden` sin perder el cambio local. Tras la migración 0006,
      un ciclo baja `created_by` de todos los movimientos.
- [ ] **Paso 2:** FALLAN. **Paso 3:** implementar las claves y textos. En la revisión, un borrador
      `not_allowed` de un movimiento editado ofrece **Descartar** y **Anotar como nuevo**
      (`entries/new?fromConflict=…`, precargado y sin guardar solo); un borrado o un miembro ofrecen
      **Entendido** (cambio aprobado el 2026-12-03: antes la revisión habría ofrecido acciones que
      vuelven a fallar).
      Textos `es`: «No puedes cambiar «{{label}}»: solo quien lo anotó o el dueño del grupo. Tu cambio
      quedó como borrador.» / «Solo el dueño puede cambiar ese miembro. Tu cambio quedó como borrador.».
      `en`: «You can't change “{{label}}”: only whoever added it or the group owner can. Your change was
      kept as a draft.» / «Only the owner can change that member. Your change was kept as a draft.».
- [ ] **Paso 4:** PASAN. **Paso 5: commit** `feat(sync): aviso y borrador cuando falta permiso`.

### Tarea 12: `NOT_ALLOWED` en los repositorios

**Archivos:** crear `src/db/repositories/permissions.ts`; modificar `expenses.ts`, `transfers.ts`,
`members.ts`, `errors.ts`, `src/features/errors/describe-error.ts`; pruebas en
`src/db/repositories/__tests__/`.

**Interfaces:**

- Produce: `readPermissionContext(db: AppDatabase, groupId: string): PermissionContext` (dueño si la
  fila de `group_access` del usuario local tiene `role = 'owner'` y está activa, o si el grupo no
  tiene filas de acceso y `groups.createdBy` es el usuario local; `shared` si hay otra fila activa);
  código de regla `'NOT_ALLOWED'`; texto `errors.notAllowed`.

- [ ] **Paso 1: pruebas que fallan:** con un grupo de A y B en la base local (filas de
      `group_access` armadas con los ayudantes de `test-utils`), siendo B el usuario local:
      `expenses.update/remove/restore` de un gasto con `createdBy = A` lanzan `NOT_ALLOWED` y no cambian
      nada; con `createdBy = B` funcionan; `transfers` igual; `members.rename` de Ana lanza y el propio
      funciona; `members.setCurrentMember` hacia otro miembro, con B ya vinculado, lanza; siendo A el
      usuario local, todo funciona; un grupo creado sin conexión (sin filas de acceso) es del usuario local.
- [ ] **Paso 2:** FALLAN. **Paso 3:** cada operación llama a `readPermissionContext` y a la regla del
      dominio antes de escribir, y lanza `ruleViolation('NOT_ALLOWED', …)`.
- [ ] **Paso 4:** PASAN (y las pruebas existentes de repositorios, con el usuario local como creador).
      **Paso 5: commit** `feat(db): los repositorios respetan los permisos de la Fase 4c`.

### Tarea 13: acciones en pantalla y ayuda

**Archivos:** `src/features/entries/EntryDetailScreen.tsx`, `src/features/groups/GroupSettingsScreen.tsx`,
`src/features/help/topics.ts`, `src/i18n/locales/{es,en}.json`, pruebas RNTL en
`src/features/entries/__tests__/` y `src/features/groups/__tests__/`.

**Interfaces:**

- Consume: `readPermissionContext` y las reglas (tareas 8 y 12).
- Produce: temas de ayuda `movementPermissions`, `whoAmILocked`; claves `entries.detail.createdBy`
  («Lo anotó {{name}}»), `entries.detail.createdByYou`, `entries.detail.createdByUnknown` («Lo anotó
  alguien que ya no está en el grupo»), `entries.detail.onlyCreator` («Solo {{name}} o el dueño del
  grupo pueden cambiarlo»), `entries.detail.onlyOwner`, `groups.settings.whoAmILocked`, y una frase
  más en `help.whoAreYou`.

- [ ] **Paso 1: pruebas que fallan:** el detalle de un gasto ajeno (usuario local miembro) no tiene
      `edit-entry` ni `delete-entry`, muestra «Lo anotó Ana» y el «?» abre `movementPermissions`; siendo
      dueño, sí están los botones; en ajustes, `rename-member-<id>` solo aparece en los permitidos; la
      sección «Quién eres» bloqueada muestra el texto y su «?»; la frase nueva de `whoAreYou` aparece en
      la pantalla de unirse; paridad `es`/`en`.
- [ ] **Paso 2:** FALLAN. **Paso 3:** implementar. El nombre del creador sale del miembro con
      `userId === createdBy` en ese grupo.
- [ ] **Paso 4:** PASAN. **Paso 5: commit** `feat(ui): acciones según permisos y ayuda nueva`.

### Tarea 14: historial en la app

**Archivos:** crear `src/db/repositories/history.ts`, `src/features/history/history-service.ts`,
`src/features/history/HistoryScreen.tsx`, `src/features/history/describe-entry.ts`,
`src/features/history/index.ts`, `app/(app)/groups/[groupId]/history.tsx`; modificar
`GroupDetailScreen.tsx` (botón `group-history` en la cabecera), `topics.ts` (tema `history`) y los
textos; pruebas en `src/features/history/__tests__/` y `src/db/repositories/__tests__/`.

**Interfaces:**

- Consume: `historyPageSchema` (tarea 9), tabla `historyEntries` (tarea 10).
- Produce: `repos.history.lastId(groupId): number`, `repos.history.save(groupId, entries:
HistoryEntry[]): void` (idempotente por `(group_id, id)`), `repos.history.list(groupId):
HistoryEntry[]` (más nueva primero); `createHistoryService(rpc).fetchNew(groupId, after): Promise<
HistoryEntry[]>` (hasta 10 páginas de 200, validadas con zod); `describeEntry(entry, members, t,
money): string` (pura).

- [ ] **Paso 1: pruebas que fallan:**
  - `describeEntry`: una prueba por tipo, por ejemplo «Ana anotó «Cena» · 45.00 USD», «Beto cambió
    el monto de «Cena» de 45.00 a 0.00 USD», «Ana eliminó «Taxi»», «Ana restauró «Taxi»», «Carlos
    pasó a llamarse Charly», «Diego se unió al grupo», «Beto cambió las notas de «Cena»» (sin
    contenido), actor desconocido («Alguien que ya no está»), `redact` («El equipo de SplitMate
    actualizó un nombre a pedido de la persona»), en `es` y `en`;
  - `history.save` no duplica; `list` ordena;
  - `fetchNew` sigue `has_more` hasta 10 páginas y rechaza una respuesta inválida sin guardar nada;
  - pantalla: vacía, con entradas agrupadas por día, sin conexión (muestra lo guardado y el aviso),
    error al bajar (lo guardado y «Reintentar»); tocar una entrada de un gasto eliminado abre su
    detalle de solo lectura con **Restaurar** solo si `canEditMovement`;
  - el botón de la cabecera navega una sola vez con doble toque (usa `useGuardedRouter`).
- [ ] **Paso 2:** FALLAN. **Paso 3:** implementar. El detalle de un movimiento eliminado: en
      `EntryDetailScreen`, si la fila tiene `deletedAt`, mostrar el aviso «Eliminado» y en lugar de
      **Editar**/**Eliminar** solo **Restaurar** (con permiso), que llama a `restore` de los repositorios.
- [ ] **Paso 4:** PASAN. **Paso 5: commit** `feat(historial): pantalla del historial del grupo`.

---

## Bloque C: cierre

### Tarea 15: verificación, revisión, build y retiro de la v1

- [ ] **Paso 1:** `verification-before-completion`: `npx tsc --noEmit`, `npm run lint`,
      `npm test -- --watchAll=false`, `supabase test db`, `npm run check:bundle`; mostrar la salida.
- [ ] **Paso 2:** `detect_changes` y la skill `security-code-review` sobre el diff completo;
      completar `revision-seguridad.md` (sección «Cliente y cierre»).
- [ ] **Paso 3:** commit `docs(fase-4c): revisión de seguridad del cierre`; PR contra `main`
      (aprobación del usuario antes de abrirlo); CI en verde.
- [ ] **Paso 4:** build de desarrollo con EAS (`eas build --profile development --platform android`)
      cuando el usuario lo pida. Prueba en el S24 (A) y el Poco (B) con la lista del diseño, sección f.
- [ ] **Paso 5 🔒:** con los dos teléfonos en el build nuevo, migración
      `…_retirar_sync_push_v1.sql` (`drop function public.sync_push(jsonb)` sin `cascade`, después de
      comprobar que existe `sync_push_v2`), con `006` y `check:data-api` ajustados. Aprobación,
      `supabase db push`, `check:data-api`.
- [ ] **Paso 6:** CLAUDE.md: estado de la 4c y pendientes. Merge cuando el usuario confirme la prueba
      y el CI esté en verde.

## Tareas del usuario, en paralelo

| Cuándo                         | Qué                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------- |
| Antes del paso 5 de la tarea 7 | Aprobar la migración y dar la contraseña de `prueba1` solo por su variable de entorno       |
| Antes de la tarea 15           | Tener a mano las dos cuentas de prueba en los dos teléfonos                                 |
| Antes de publicar              | Línea en la política de privacidad sobre el historial y la supresión del nombre (diseño, c) |
