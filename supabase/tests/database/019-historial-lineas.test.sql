-- group_history nombra `payers` y `splits` solo cuando cambia su contenido (Fase 4c). La app crea
-- líneas con ids nuevos en cada edición, así que comparar por id marcaba el reparto en cambios que no
-- lo tocaban. En viaje: Ana es dueña, Beto es miembro.
begin;
select plan(18);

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

-- Otro gasto (id 300) con el método, el total, quién pagó y las partes que se pidan. p_partes es una
-- lista de [miembro, monto, valor ingresado]; p_pagos, de [miembro, monto].
create function tests.d_cine(
  p_line integer, p_amount integer, p_method text, p_partes jsonb,
  p_pagos jsonb default null
) returns jsonb language sql as $$
  select jsonb_build_object('id', tests.u(300), 'group_id', tests.id('viaje'), 'kind', 'expense',
    'title', 'Cine', 'amount', p_amount, 'currency', 'USD', 'group_currency', 'USD',
    'group_amount', p_amount, 'exchange_rate', '1', 'rate_date', null, 'split_method', p_method,
    'category_id', null, 'occurred_on', '2026-10-12', 'notes', null, 'deleted', false,
    'payers', (
      select jsonb_agg(jsonb_build_object('id', tests.u(p_line + x.n::integer),
        'member_id', tests.id(x.v ->> 0), 'amount', (x.v ->> 1)::integer,
        'group_amount', (x.v ->> 1)::integer))
      from jsonb_array_elements(coalesce(p_pagos,
        jsonb_build_array(jsonb_build_array('viaje_ana', p_amount)))) with ordinality as x (v, n)
    ),
    'splits', (
      select jsonb_agg(jsonb_build_object('id', tests.u(p_line + 10 + x.n::integer),
        'member_id', tests.id(x.v ->> 0), 'amount', (x.v ->> 1)::integer,
        'group_amount', (x.v ->> 1)::integer, 'input_value', (x.v ->> 2)::integer))
      from jsonb_array_elements(p_partes) with ordinality as x (v, n)
    ))
$$;

create temp table h (j jsonb);
grant all on h to authenticated;
-- Los campos de la entrada número p_i del gasto (0 es la creación), ordenados.
create function tests.campos(p_i integer, p_id integer default 200) returns text[]
language sql as $$
  select array(
    select jsonb_array_elements_text(e -> 'fields')
    from (
      select e, row_number() over (order by (e ->> 'id')::bigint) - 1 as n
      from h, jsonb_array_elements(j -> 'entries') e
      where e ->> 'entity_id' = tests.u(p_id)::text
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

-- El gasto Cine: qué se nombra cuando además cambia el total.
select tests.push2(null, tests.d_cine(1400, 100, 'equal',
  '[["viaje_ana", 50, null], ["viaje_beto", 50, null]]'));                    -- 0: crear
select tests.push2(1, tests.d_cine(1430, 200, 'equal',
  '[["viaje_ana", 100, null], ["viaje_beto", 100, null]]'));                  -- 1: solo el total
select tests.push2(2, tests.d_cine(1460, 300, 'equal', '[["viaje_ana", 300, null]]'));
                                                                             -- 2: total y personas
select tests.push2(3, tests.d_cine(1490, 310, 'equal', '[["viaje_ana", 310, null]]',
  '[["viaje_beto", 310]]'));                                                 -- 3: total y pagador
select tests.push2(4, tests.d_cine(1520, 300, 'shares',
  '[["viaje_ana", 150, 1], ["viaje_beto", 150, 1]]', '[["viaje_beto", 300]]'));
                                                                             -- 4: método y personas
select tests.push2(5, tests.d_cine(1550, 400, 'shares',
  '[["viaje_ana", 200, 1], ["viaje_beto", 200, 1]]', '[["viaje_beto", 400]]'));
                                                                             -- 5: total, mismas partes
select tests.push2(6, tests.d_cine(1580, 500, 'shares',
  '[["viaje_ana", 450, 9], ["viaje_beto", 50, 1]]', '[["viaje_beto", 500]]'));
                                                                             -- 6: total y las partes
select tests.push2(7, tests.d_cine(1610, 600, 'exact',
  '[["viaje_ana", 500, 500], ["viaje_beto", 100, 100]]', '[["viaje_beto", 600]]'));
select tests.push2(8, tests.d_cine(1640, 700, 'exact',
  '[["viaje_ana", 600, 600], ["viaje_beto", 100, 100]]', '[["viaje_beto", 700]]'));
                                                                             -- 8: montos exactos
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

select is(
  (select count(*)::integer from public.change_log where entity_id = tests.u(300)), 9,
  'los nueve envíos del Cine se aplicaron');
select ok(not (tests.campos(1, 300) && array['payers', 'splits']),
  'cambiar solo el total, con las mismas personas, no nombra el reparto');
select ok(tests.campos(2, 300) @> array['amount', 'splits'] and not tests.campos(2, 300) @> array['payers'],
  'sacar a alguien se nombra aunque cambie el total');
select ok(tests.campos(3, 300) @> array['amount', 'payers'] and not tests.campos(3, 300) @> array['splits'],
  'cambiar quién pagó se nombra aunque cambie el total');
select ok(tests.campos(4, 300) @> array['split_method', 'splits'], 'cambiar el método nombra el reparto');
select ok(not (tests.campos(5, 300) && array['payers', 'splits']),
  'por partes: mismas partes con otro total no nombra el reparto');
select ok(tests.campos(6, 300) @> array['splits'], 'por partes: cambiar las partes sí');
select ok(tests.campos(8, 300) @> array['splits'], 'por montos exactos, un total nuevo nombra el reparto');
select ok(
  not has_function_privilege('anon', 'private.history_lines(jsonb,text,text)', 'EXECUTE')
  and has_function_privilege('authenticated', 'private.history_lines(jsonb,text,text)', 'EXECUTE'),
  'history_lines: solo authenticated');

select * from finish();
rollback;
