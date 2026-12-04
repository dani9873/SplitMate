-- =============================================================================================
-- Fase 4c: el historial nombra pagadores y partes solo cuando cambian
-- =============================================================================================
--
-- La app crea líneas con ids nuevos en cada edición de un gasto y `sync_apply_expense` las compara
-- con su id, así que `change_log.fields` marca `payers` y `splits` aunque nada del reparto haya
-- cambiado. Conservar los ids no sirve: la descarga incremental solo manda las filas que cambiaron y
-- la app borra las que no llegan. Se corrige al leer: `group_history` compara el contenido de las
-- líneas activas de la entrada y de la anterior. El historial guardado no se toca, así que también
-- corrige las ediciones ya hechas.

-- Las líneas activas de un snapshot, sin ids y en un orden fijo. p_shape dice qué se compara:
-- 'members' (quiénes), 'weights' (quiénes y el valor ingresado) o 'all' (también los montos).
create function private.history_lines(p_snapshot jsonb, p_table text, p_shape text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(x.line order by x.line::text), '[]'::jsonb)
  from (
    select case p_shape
      when 'members' then jsonb_build_array(e.v -> 'row' -> 'member_id')
      when 'weights' then jsonb_build_array(e.v -> 'row' -> 'member_id', e.v -> 'row' -> 'input_value')
      else jsonb_build_array(
        e.v -> 'row' -> 'member_id', e.v -> 'row' -> 'amount',
        e.v -> 'row' -> 'group_amount', e.v -> 'row' -> 'input_value'
      )
    end as line
    from jsonb_array_elements(p_snapshot) as e (v)
    where e.v ->> 'table' = p_table and e.v -> 'row' ->> 'deleted_at' is null
  ) x;
$$;

-- Los campos de una edición, sin `payers` ni `splits` si no cambiaron de verdad:
-- - con el mismo total, se compara todo el contenido de las líneas;
-- - si el total cambió, los montos de las líneas cambian solos. Entonces `payers` solo se nombra si
--   cambia quién paga (o, con varios pagadores, sus montos) y `splits` si cambia quiénes participan
--   (por partes o porcentajes, también sus valores; por montos exactos, siempre).
-- Sin una entrada anterior con la que comparar, quedan como están. La fila del gasto es la primera
-- del snapshot (private.sync_entity_rows).
create function private.history_fields(p_prev jsonb, p_cur jsonb, p_fields text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  with s as (
    select
      (p_prev -> 0 -> 'row' -> 'amount') is distinct from (p_cur -> 0 -> 'row' -> 'amount')
        or (p_prev -> 0 -> 'row' -> 'group_amount')
          is distinct from (p_cur -> 0 -> 'row' -> 'group_amount') as total,
      p_cur -> 0 -> 'row' ->> 'split_method' as method
  ), shape as (
    select
      case
        when not s.total then 'all'
        when jsonb_array_length(private.history_lines(p_prev, 'expense_payers', 'members')) = 1
          and jsonb_array_length(private.history_lines(p_cur, 'expense_payers', 'members')) = 1
          then 'members'
        else 'all'
      end as payers,
      case
        when not s.total then 'all'
        when s.method = 'equal' then 'members'
        when s.method in ('percentage', 'shares') then 'weights'
        else 'all'
      end as splits
    from s
  )
  select coalesce(array_agg(u.f order by u.n), '{}'::text[])
  from shape, unnest(p_fields) with ordinality as u (f, n)
  where p_prev is null
    or case u.f
      when 'payers' then private.history_lines(p_prev, 'expense_payers', shape.payers)
        <> private.history_lines(p_cur, 'expense_payers', shape.payers)
      when 'splits' then private.history_lines(p_prev, 'expense_splits', shape.splits)
        <> private.history_lines(p_cur, 'expense_splits', shape.splits)
      else true
    end;
$$;

revoke all on function private.history_lines(jsonb, text, text)
  from public, anon, authenticated, service_role;
revoke all on function private.history_fields(jsonb, jsonb, text[])
  from public, anon, authenticated, service_role;
-- group_history corre como authenticated y las llama (fuera de la Data API).
grant execute on function private.history_lines(jsonb, text, text) to authenticated;
grant execute on function private.history_fields(jsonb, jsonb, text[]) to authenticated;

-- Igual que en la migración de permisos salvo `fields`. Reemplazarla conserva sus privilegios.
create or replace function public.group_history(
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
      -- En un gasto editado, `payers` y `splits` solo si cambió su contenido.
      'fields', to_jsonb(case
        when l.entity = 'expense' and l.action = 'update' then private.history_fields(
          (
            select p.snapshot from public.change_log p
            where p.group_id = l.group_id and p.entity_id = l.entity_id and p.id < l.id
            order by p.id desc
            limit 1
          ),
          l.snapshot,
          l.fields
        )
        else l.fields
      end),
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
