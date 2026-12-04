-- Permisos sobre movimientos (Fase 4c, design/fase-4c/diseno.md, secciones a y f): el creador lo
-- pone el servidor, el relleno sale de change_log y solo el creador o el dueño cambian un
-- movimiento. En el mundo de prueba, Ana es dueña de viaje y Beto es miembro con cuenta.
begin;
select plan(15);

select tests.crear_mundo();

create function tests.u(p_n integer) returns uuid language sql immutable as $$
  select format('01990000-0000-7000-8000-%s', lpad(p_n::text, 12, '0'))::uuid
$$;

create function tests.mut(p_n integer, p_entity text, p_base integer, p_data jsonb)
returns jsonb language sql as $$
  select jsonb_build_object('id', tests.u(p_n), 'entity', p_entity, 'base', p_base, 'data', p_data)
$$;

-- Gasto nuevo de 1000 en viaje, pagado por Beto y repartido entre Ana y Beto.
create function tests.d_gasto_nuevo(p_id integer, p_over jsonb default '{}') returns jsonb
language sql as $$
  select jsonb_build_object('id', tests.u(p_id), 'group_id', tests.id('viaje'), 'kind', 'expense',
    'title', 'Taxi', 'amount', 1000, 'currency', 'USD', 'group_currency', 'USD',
    'group_amount', 1000, 'exchange_rate', '1', 'rate_date', null, 'split_method', 'equal',
    'category_id', null, 'occurred_on', '2026-10-12', 'notes', null, 'deleted', false,
    'payers', jsonb_build_array(jsonb_build_object('id', tests.u(p_id + 1),
      'member_id', tests.id('viaje_beto'), 'amount', 1000, 'group_amount', 1000)),
    'splits', jsonb_build_array(
      jsonb_build_object('id', tests.u(p_id + 2), 'member_id', tests.id('viaje_ana'),
        'amount', 500, 'group_amount', 500, 'input_value', null),
      jsonb_build_object('id', tests.u(p_id + 3), 'member_id', tests.id('viaje_beto'),
        'amount', 500, 'group_amount', 500, 'input_value', null)
    )) || p_over
$$;

create function tests.d_transf_nueva(p_id integer, p_over jsonb default '{}') returns jsonb
language sql as $$
  select jsonb_build_object('id', tests.u(p_id), 'group_id', tests.id('viaje'),
    'from_member_id', tests.id('viaje_beto'), 'to_member_id', tests.id('viaje_ana'),
    'amount', 700, 'currency', 'USD', 'group_currency', 'USD', 'group_amount', 700,
    'exchange_rate', '1', 'rate_date', null, 'occurred_on', '2026-10-12', 'deleted', false) || p_over
$$;

grant execute on all functions in schema tests to anon, authenticated;

-- 1. Columna y creador ------------------------------------------------------------------------

select has_column('public', 'expenses', 'created_by', 'expenses tiene created_by');
select has_column('public', 'transfers', 'created_by', 'transfers tiene created_by');

select tests.autenticar_como(tests.id('beto'));
select is(
  public.sync_push(jsonb_build_array(tests.mut(1000, 'expense', null, tests.d_gasto_nuevo(200)))) -> 0 ->> 'status',
  'applied', 'Beto sube un gasto');
select is(
  public.sync_push(jsonb_build_array(tests.mut(1001, 'transfer', null, tests.d_transf_nueva(210)))) -> 0 ->> 'status',
  'applied', 'Beto sube una transferencia');
reset role;

select is((select created_by from public.expenses where id = tests.u(200)), tests.id('beto'),
  'el creador del gasto es la cuenta que lo subió');
select is((select created_by from public.transfers where id = tests.u(210)), tests.id('beto'),
  'el creador de la transferencia es la cuenta que la subió');

-- Aunque la escritura traiga otro creador (un insert con la marca de sync_push), el servidor pone
-- auth.uid().
select tests.autenticar_como(tests.id('beto'));
insert into public.transfers
  (id, group_id, from_member_id, to_member_id, amount, currency, group_currency, group_amount,
    occurred_on, created_by)
values
  (tests.u(220), tests.id('viaje'), tests.id('viaje_beto'), tests.id('viaje_ana'), 100, 'USD',
    'USD', 100, '2026-10-12', tests.id('ana'));
reset role;
select is((select created_by from public.transfers where id = tests.u(220)), tests.id('beto'),
  'un created_by enviado por el cliente al crear se ignora');

-- Editarlo no está entre los privilegios de columna de authenticated.
select tests.autenticar_como(tests.id('beto'));
select throws_ok(
  $$ update public.transfers set created_by = tests.id('ana') where id = tests.u(220) $$,
  '42501', null, 'authenticated no puede escribir created_by');
reset role;

-- 2. Relleno desde change_log -----------------------------------------------------------------

-- Como si fueran datos anteriores a la Fase 4c: sin creador. gasto_viaje tiene su entrada create
-- (Ana); transf_viaje tiene dos (gana la primera, Beto); gasto_oficina no tiene ninguna (el mundo
-- de prueba lo inserta sin pasar por sync_push).
update public.expenses set created_by = null
  where id in (tests.id('gasto_viaje'), tests.id('gasto_oficina'));
update public.transfers set created_by = null where id = tests.id('transf_viaje');
insert into public.change_log
  (group_id, entity, entity_id, action, fields, snapshot, version, actor)
values
  (tests.id('viaje'), 'expense', tests.id('gasto_viaje'), 'create', '{}', '[]', 1, tests.id('ana')),
  (tests.id('viaje'), 'transfer', tests.id('transf_viaje'), 'create', '{}', '[]', 1, tests.id('beto')),
  (tests.id('viaje'), 'transfer', tests.id('transf_viaje'), 'create', '{}', '[]', 1, tests.id('ana'));

create temp table antes as
  select id, version, updated_at, change_seq from public.expenses
  union all
  select id, version, updated_at, change_seq from public.transfers;

select is(private.backfill_movement_creators(), 2,
  'el relleno pone el creador de los dos movimientos que tienen entrada create');
select is((select created_by from public.expenses where id = tests.id('gasto_viaje')),
  tests.id('ana'), 'el creador sale de la entrada create');
select is((select created_by from public.transfers where id = tests.id('transf_viaje')),
  tests.id('beto'), 'con dos entradas create gana la primera');
select is((select created_by from public.expenses where id = tests.id('gasto_oficina')), null::uuid,
  'sin entrada create, el movimiento queda sin creador');
select is(private.movements_without_creator(), 1,
  'el conteo de movimientos sin creador ve el que no tiene entrada create');
select is(
  (select count(*)::integer from antes a
   where not exists (
     select 1 from (
       select id, version, updated_at, change_seq from public.expenses
       union all
       select id, version, updated_at, change_seq from public.transfers) x
     where x.id = a.id and x.version = a.version and x.updated_at = a.updated_at
       and x.change_seq is not distinct from a.change_seq)),
  0, 'el relleno no cambia version, updated_at ni change_seq');
select is(private.backfill_movement_creators(), 0, 'el relleno es idempotente');

select * from finish();
rollback;
