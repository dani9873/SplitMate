-- group_history nombra `payers` y `splits` solo cuando cambia su contenido (Fase 4c). La app crea
-- líneas con ids nuevos en cada edición, así que comparar por id marcaba el reparto en cambios que no
-- lo tocaban. En viaje: Ana es dueña, Beto es miembro.
begin;
select plan(9);

select tests.crear_mundo();

create function tests.u(p_n integer) returns uuid language sql immutable as $$
  select format('01990000-0000-7000-8000-%s', lpad(p_n::text, 12, '0'))::uuid
$$;

create sequence tests.envio start 9000;
grant usage on sequence tests.envio to authenticated;
create function tests.push2(p_base integer, p_data jsonb) returns jsonb language sql as $$
  select public.sync_push_v2(jsonb_build_array(jsonb_build_object(
    'id', tests.u(nextval('tests.envio')::integer), 'entity', 'expense', 'base', p_base,
    'data', p_data))) -> 0
$$;

-- Un gasto de 100 con ids de línea nuevos en cada envío (p_line), como hace la app. p_ana y p_beto
-- son las partes; p_payer, quién pagó.
create function tests.d_taxi(
  p_title text, p_line integer, p_ana integer default 50, p_beto integer default 50,
  p_payer text default 'viaje_ana', p_deleted boolean default false
) returns jsonb language sql as $$
  select jsonb_build_object('id', tests.u(200), 'group_id', tests.id('viaje'), 'kind', 'expense',
    'title', p_title, 'amount', 100, 'currency', 'USD', 'group_currency', 'USD',
    'group_amount', 100, 'exchange_rate', '1', 'rate_date', null, 'split_method', 'exact',
    'category_id', null, 'occurred_on', '2026-10-12', 'notes', null, 'deleted', p_deleted,
    'payers', case when p_deleted then '[]'::jsonb else jsonb_build_array(jsonb_build_object(
      'id', tests.u(p_line), 'member_id', tests.id(p_payer), 'amount', 100,
      'group_amount', 100)) end,
    'splits', case when p_deleted then '[]'::jsonb else jsonb_build_array(
      jsonb_build_object('id', tests.u(p_line + 1), 'member_id', tests.id('viaje_ana'),
        'amount', p_ana, 'group_amount', p_ana, 'input_value', p_ana),
      jsonb_build_object('id', tests.u(p_line + 2), 'member_id', tests.id('viaje_beto'),
        'amount', p_beto, 'group_amount', p_beto, 'input_value', p_beto)) end)
$$;

create temp table h (j jsonb);
grant all on h to authenticated;
-- Los campos de la entrada número p_i del gasto (0 es la creación), ordenados.
create function tests.campos(p_i integer) returns text[] language sql as $$
  select array(
    select jsonb_array_elements_text(e -> 'fields')
    from (
      select e, row_number() over (order by (e ->> 'id')::bigint) - 1 as n
      from h, jsonb_array_elements(j -> 'entries') e
      where e ->> 'entity_id' = tests.u(200)::text
    ) x
    where x.n = p_i
    order by 1
  )
$$;
grant execute on all functions in schema tests to anon, authenticated;

select tests.autenticar_como(tests.id('ana'));
select tests.push2(null, tests.d_taxi('Taxi', 201));                          -- 0: crear
select tests.push2(1, tests.d_taxi('Taxi largo', 211));                       -- 1: solo el título
select tests.push2(2, tests.d_taxi('Taxi largo', 221, 80, 20));               -- 2: el reparto
select tests.push2(3, tests.d_taxi('Taxi largo', 231, 80, 20, 'viaje_beto')); -- 3: quién pagó
select tests.push2(4, tests.d_taxi('Taxi', 241, 20, 80, 'viaje_beto'));       -- 4: título y reparto
select tests.push2(5, tests.d_taxi('Taxi', 251, 20, 80, 'viaje_beto'));       -- 5: sin cambios
select tests.push2(6, tests.d_taxi('Taxi', 251, 20, 80, 'viaje_beto', true)); -- 6: eliminar
reset role;

select tests.autenticar_como(tests.id('beto'));
insert into h values (public.group_history(tests.id('viaje')));
reset role;

select is(tests.campos(1), array['title'], 'cambiar solo el título no nombra pagadores ni partes');
select is(tests.campos(2), array['splits'], 'cambiar el reparto nombra solo las partes');
select is(tests.campos(3), array['payers'], 'cambiar quién pagó nombra solo los pagadores');
select is(tests.campos(4), array['splits', 'title'],
  'un reparto cambiado junto con el título también se nombra');
select is(tests.campos(5), '{}'::text[], 'guardar sin cambiar nada no nombra ningún campo');
select ok(tests.campos(6) @> array['deleted'], 'una eliminación conserva sus campos');
select ok(tests.campos(0) @> array['payers', 'splits'], 'una creación conserva sus campos');
-- El historial guardado no cambia: solo la respuesta.
select ok(
  (select bool_and(fields @> array['payers', 'splits']) from public.change_log
   where entity_id = tests.u(200) and action = 'update'),
  'change_log sigue como se escribió');
select ok(
  not has_function_privilege('anon', 'private.history_fields(jsonb,jsonb,text[])', 'EXECUTE')
  and not has_function_privilege('service_role', 'private.history_fields(jsonb,jsonb,text[])', 'EXECUTE')
  and has_function_privilege('authenticated', 'private.history_fields(jsonb,jsonb,text[])', 'EXECUTE'),
  'solo authenticated ejecuta la función de apoyo');

select * from finish();
rollback;
