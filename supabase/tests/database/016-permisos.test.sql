-- Permisos sobre movimientos (Fase 4c, design/fase-4c/diseno.md, secciones a y f): el creador lo
-- pone el servidor, el relleno sale de change_log y solo el creador o el dueño cambian un
-- movimiento. En el mundo de prueba, Ana es dueña de viaje y Beto es miembro con cuenta.
begin;
select plan(61);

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

-- 3. Solo el creador o el dueño cambian un movimiento -----------------------------------------
-- Estado en este punto: gasto_viaje lo anotó Ana (dueña); u200 (gasto) y u210, u220
-- (transferencias) los anotó Beto (miembro). Caro no está en viaje.

-- Los datos de un envío salen de la fila actual (como postgres, sin RLS), con cambios encima.
create function tests.d_gasto(p_id uuid, p_over jsonb default '{}') returns jsonb
language sql security definer as $$
  select jsonb_build_object('id', e.id, 'group_id', e.group_id, 'kind', e.kind, 'title', e.title,
    'amount', e.amount, 'currency', e.currency, 'group_currency', e.group_currency,
    'group_amount', e.group_amount, 'exchange_rate', e.exchange_rate, 'rate_date', e.rate_date,
    'split_method', e.split_method, 'category_id', e.category_id, 'occurred_on', e.occurred_on,
    'notes', e.notes, 'deleted', e.deleted_at is not null,
    'payers', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'member_id', p.member_id,
        'amount', p.amount, 'group_amount', p.group_amount) order by p.id::text)
      from public.expense_payers p where p.expense_id = e.id and p.deleted_at is null), '[]'),
    'splits', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'member_id', s.member_id,
        'amount', s.amount, 'group_amount', s.group_amount, 'input_value', s.input_value)
        order by s.id::text)
      from public.expense_splits s where s.expense_id = e.id and s.deleted_at is null), '[]')
  ) || p_over
  from public.expenses e where e.id = p_id
$$;

create function tests.d_transf(p_id uuid, p_over jsonb default '{}') returns jsonb
language sql security definer as $$
  select jsonb_build_object('id', t.id, 'group_id', t.group_id,
    'from_member_id', t.from_member_id, 'to_member_id', t.to_member_id, 'amount', t.amount,
    'currency', t.currency, 'group_currency', t.group_currency, 'group_amount', t.group_amount,
    'exchange_rate', t.exchange_rate, 'rate_date', t.rate_date, 'occurred_on', t.occurred_on,
    'deleted', t.deleted_at is not null) || p_over
  from public.transfers t where t.id = p_id
$$;

create function tests.ver(p_id uuid) returns integer language sql security definer as $$
  select coalesce(
    (select version from public.expenses where id = p_id),
    (select version from public.transfers where id = p_id))
$$;

create function tests.historial(p_id uuid) returns integer language sql security definer as $$
  select count(*)::integer from public.change_log where entity_id = p_id
$$;

-- Cada envío con un id nuevo. Devuelven el primer resultado.
create sequence tests.envio start 3000;
grant usage on sequence tests.envio to authenticated;
create function tests.push2(p_entity text, p_base integer, p_data jsonb) returns jsonb
language sql as $$
  select public.sync_push_v2(jsonb_build_array(
    tests.mut(nextval('tests.envio')::integer, p_entity, p_base, p_data))) -> 0
$$;
create function tests.push1(p_entity text, p_base integer, p_data jsonb) returns jsonb
language sql as $$
  select public.sync_push(jsonb_build_array(
    tests.mut(nextval('tests.envio')::integer, p_entity, p_base, p_data))) -> 0
$$;
grant execute on all functions in schema tests to anon, authenticated;

create temp table r (k text primary key, j jsonb);
grant all on r to authenticated;

-- Ana anota una transferencia propia para que Beto la intente cambiar.
select tests.autenticar_como(tests.id('ana'));
select is(tests.push2('transfer', null, tests.d_transf_nueva(230, jsonb_build_object(
  'from_member_id', tests.id('viaje_ana'), 'to_member_id', tests.id('viaje_beto')))) ->> 'status',
  'applied', 'Ana anota una transferencia');
reset role;

-- Beto contra lo de Ana.
create temp table hist_antes as
  select tests.historial(tests.id('gasto_viaje')) as n, tests.ver(tests.id('gasto_viaje')) as v;
select tests.autenticar_como(tests.id('beto'));
insert into r values
  ('editar_v2', tests.push2('expense', 1, tests.d_gasto(tests.id('gasto_viaje'), '{"title": "Cena gratis", "notes": "monto en cero"}'))),
  ('editar_v1', tests.push1('expense', 1, tests.d_gasto(tests.id('gasto_viaje'), '{"title": "Nada"}'))),
  ('eliminar', tests.push2('expense', 1, tests.d_gasto(tests.id('gasto_viaje'),
    '{"deleted": true, "payers": [], "splits": []}'))),
  ('pagadores', tests.push2('expense', 1, tests.d_gasto(tests.id('gasto_viaje'), jsonb_build_object(
    'payers', jsonb_build_array(jsonb_build_object('id', tests.u(240),
      'member_id', tests.id('viaje_beto'), 'amount', 3000, 'group_amount', 3000)))))),
  ('partes', tests.push2('expense', 1, tests.d_gasto(tests.id('gasto_viaje'), jsonb_build_object(
    'splits', jsonb_build_array(jsonb_build_object('id', tests.u(241),
      'member_id', tests.id('viaje_ana'), 'amount', 3000, 'group_amount', 3000,
      'input_value', null)))))),
  ('base_vieja', tests.push2('expense', 99, tests.d_gasto(tests.id('gasto_viaje'), '{"title": "Vieja"}'))),
  ('sin_cambios', tests.push2('expense', 1, tests.d_gasto(tests.id('gasto_viaje')))),
  ('transf_ajena', tests.push2('transfer', 1, tests.d_transf(tests.u(230), '{"amount": 1, "group_amount": 1}'))),
  ('transf_ajena_v1', tests.push1('transfer', 1, tests.d_transf(tests.u(230), '{"deleted": true}')));
reset role;

select is(j ->> 'status', 'rejected', 'B no edita un gasto de A (v2: rechazado)') from r where k = 'editar_v2';
select is(j ->> 'reason', 'not_allowed', 'el motivo es not_allowed') from r where k = 'editar_v2';
select ok(jsonb_array_length(j -> 'current') > 0, 'el rechazo trae el gasto como está en el servidor')
  from r where k = 'editar_v2';
select is(j ->> 'status' || '/' || (j ->> 'reason'), 'failed/forbidden',
  'con sync_push (v1), la app vieja recibe failed/forbidden') from r where k = 'editar_v1';
select is(j ->> 'reason', 'not_allowed', 'B no elimina un gasto de A') from r where k = 'eliminar';
select is(j ->> 'reason', 'not_allowed', 'B no cambia los pagadores de un gasto de A') from r where k = 'pagadores';
select is(j ->> 'reason', 'not_allowed', 'B no cambia las partes de un gasto de A') from r where k = 'partes';
select is(j ->> 'reason', 'not_allowed', 'sin permiso gana a un conflicto de versión') from r where k = 'base_vieja';
select is(j ->> 'status', 'applied', 'un envío que no cambia nada se acepta') from r where k = 'sin_cambios';
select is(j ->> 'reason', 'not_allowed', 'B no edita una transferencia de A') from r where k = 'transf_ajena';
select is(j ->> 'reason', 'forbidden', 'ni la elimina con la v1') from r where k = 'transf_ajena_v1';

select is((select amount from public.expenses where id = tests.id('gasto_viaje')), 3000::bigint,
  'el gasto de A no cambió');
select is((select deleted_at from public.expenses where id = tests.id('gasto_viaje')), null,
  'ni quedó eliminado');
select is(
  (select count(*)::integer from public.expense_payers
   where expense_id = tests.id('gasto_viaje') and deleted_at is null and member_id = tests.id('viaje_ana')),
  1, 'su pagador sigue siendo Ana');
select is(tests.ver(tests.id('gasto_viaje')), (select v from hist_antes), 'su versión no cambió');
select is(tests.historial(tests.id('gasto_viaje')), (select n from hist_antes),
  'y el historial no ganó entradas');
select is((select amount from public.transfers where id = tests.u(230)), 700::bigint,
  'la transferencia de A no cambió');

-- Lo propio de Beto, y Ana (dueña) sobre lo de Beto.
select tests.autenticar_como(tests.id('beto'));
select is(tests.push2('expense', tests.ver(tests.u(200)),
  tests.d_gasto(tests.u(200), '{"title": "Taxi al hotel"}')) ->> 'status',
  'applied', 'B edita su propio gasto');
select is(tests.push2('transfer', tests.ver(tests.u(210)),
  tests.d_transf(tests.u(210), '{"deleted": true}')) ->> 'status',
  'applied', 'B elimina su propia transferencia');
select is(tests.push2('transfer', tests.ver(tests.u(210)),
  tests.d_transf(tests.u(210), '{"deleted": false}')) ->> 'status',
  'applied', 'y la restaura');
reset role;

select tests.autenticar_como(tests.id('ana'));
select is(tests.push2('expense', tests.ver(tests.u(200)),
  tests.d_gasto(tests.u(200), '{"title": "Taxi (corregido)"}')) ->> 'status',
  'applied', 'A, dueña, edita un gasto de B');
select is(tests.push2('transfer', tests.ver(tests.u(220)),
  tests.d_transf(tests.u(220), '{"deleted": true}')) ->> 'status',
  'applied', 'A, dueña, elimina una transferencia de B');
select is(tests.push2('expense', tests.ver(tests.id('gasto_viaje')),
  tests.d_gasto(tests.id('gasto_viaje'), '{"deleted": true, "payers": [], "splits": []}')) ->> 'status',
  'applied', 'A elimina su gasto');
reset role;
select is(
  (select actor from public.change_log where entity_id = tests.u(200) order by id desc limit 1),
  tests.id('ana'), 'el historial guarda a la dueña como autora de la edición');
select is((select created_by from public.expenses where id = tests.u(200)), tests.id('beto'),
  'y el gasto sigue siendo de B');

-- Restaurar es editar.
select tests.autenticar_como(tests.id('beto'));
select is(tests.push2('expense', tests.ver(tests.id('gasto_viaje')),
  tests.d_gasto(tests.id('gasto_viaje'), jsonb_build_object('deleted', false,
    'payers', jsonb_build_array(jsonb_build_object('id', tests.id('pago_viaje'),
      'member_id', tests.id('viaje_ana'), 'amount', 3000, 'group_amount', 3000)),
    'splits', jsonb_build_array(
      jsonb_build_object('id', tests.id('parte_viaje_ana'), 'member_id', tests.id('viaje_ana'),
        'amount', 1500, 'group_amount', 1500, 'input_value', null),
      jsonb_build_object('id', tests.id('parte_viaje_beto'), 'member_id', tests.id('viaje_beto'),
        'amount', 1500, 'group_amount', 1500, 'input_value', null))))) ->> 'reason',
  'not_allowed', 'B no restaura un gasto de A');
reset role;

-- Sin creador: solo el dueño.
update public.transfers set created_by = null where id = tests.id('transf_viaje');
select tests.autenticar_como(tests.id('beto'));
select is(tests.push2('transfer', tests.ver(tests.id('transf_viaje')),
  tests.d_transf(tests.id('transf_viaje'), '{"amount": 1400, "group_amount": 1400}')) ->> 'reason',
  'not_allowed', 'un movimiento sin creador no lo edita un miembro');
reset role;
select tests.autenticar_como(tests.id('ana'));
select is(tests.push2('transfer', tests.ver(tests.id('transf_viaje')),
  tests.d_transf(tests.id('transf_viaje'), '{"amount": 1400, "group_amount": 1400}')) ->> 'status',
  'applied', 'pero sí la dueña');
reset role;

-- El cliente no puede mandar el creador.
select tests.autenticar_como(tests.id('beto'));
insert into r values ('con_creador', tests.push2('expense', tests.ver(tests.u(200)),
  tests.d_gasto(tests.u(200), jsonb_build_object('created_by', tests.id('ana')))));
reset role;
select is(j ->> 'status' || '/' || (j ->> 'reason') || '/' || (j ->> 'field'),
  'failed/invalid/created_by', 'un created_by en los datos se rechaza como campo inválido')
  from r where k = 'con_creador';

-- anon no tiene sync_push_v2.
select tests.autenticar_como_anon();
select throws_ok($$ select public.sync_push_v2('[]'::jsonb) $$, '42501', null,
  'anon no ejecuta sync_push_v2');
reset role;

-- 4. Segunda barrera en la tabla --------------------------------------------------------------
-- Si un error futuro en sync_apply_* dejara pasar una escritura, el trigger check_movement_edit la
-- frena. Se imita escribiendo como authenticated con la marca de sync_push puesta a mano.
select tests.autenticar_como(tests.id('beto'));
select throws_ok(
  $$ update public.transfers set amount = 1, group_amount = 1 where id = tests.u(230) $$,
  '42501', null, 'la tabla frena a B editando una transferencia de A');
select throws_ok(
  $$ update public.expenses set title = 'Otro' where id = tests.id('gasto_viaje') $$,
  '42501', null, 'la tabla frena a B editando un gasto de A');
select throws_ok(
  $$ update public.expense_splits set deleted_at = null where id = tests.id('parte_viaje_ana') $$,
  '42501', null, 'la tabla frena a B restaurando una parte de un gasto de A');
select throws_ok(
  $$ insert into public.expense_payers (id, group_id, expense_id, member_id, amount, group_amount)
     values (tests.u(250), tests.id('viaje'), tests.id('gasto_viaje'), tests.id('viaje_beto'), 1, 1) $$,
  '42501', null, 'la tabla frena a B sumando un pagador a un gasto de A');
select lives_ok(
  $$ update public.expenses set notes = 'Del aeropuerto' where id = tests.u(200) $$,
  'la tabla deja a B editar su propio gasto');
reset role;
select tests.autenticar_como(tests.id('ana'));
select lives_ok(
  $$ update public.transfers set occurred_on = '2026-10-13' where id = tests.id('transf_viaje') $$,
  'y a la dueña editar uno sin creador');
reset role;

-- 5. Identidad -------------------------------------------------------------------------------
-- La identidad es el sub del JWT que verifica PostgREST (una firma alterada no llega a Postgres:
-- check:data-api). Aquí: un sub que no es de ninguna cuenta del grupo no edita nada, y sin sub no hay
-- sesión.
select set_config('request.jwt.claims',
  jsonb_build_object('sub', '00000000-0000-4000-a000-0000000000ff', 'role', 'authenticated')::text, true);
set local role authenticated;
select is(tests.push2('expense', tests.ver(tests.u(200)),
  tests.d_gasto(tests.u(200), '{"title": "Suplantado"}')) ->> 'reason',
  'not_found', 'una cuenta ajena al grupo no edita un gasto (ni sabe que existe)');
reset role;
select set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated')::text, true);
set local role authenticated;
select throws_ok($$ select public.sync_push_v2('[]'::jsonb) $$, '42501', null,
  'sin sub en el JWT no hay sesión');
reset role;
select is((select title from public.expenses where id = tests.u(200)), 'Taxi (corregido)',
  'el gasto de B sigue igual');

-- Ex miembro: sin acceso, ni siquiera lo suyo. Al volver con un enlace, recupera el permiso.
select tests.autenticar_como(tests.id('ana'));
select public.remove_access(tests.id('viaje'), tests.id('beto'));
reset role;
create temp table gasto_beto as select tests.d_gasto(tests.u(200), '{"title": "Taxi de vuelta"}') as d,
  tests.ver(tests.u(200)) as v;
grant select on gasto_beto to authenticated;
select tests.autenticar_como(tests.id('beto'));
insert into r values ('expulsado', tests.push2('expense', (select v from gasto_beto), (select d from gasto_beto)));
reset role;
-- Sin acceso, RLS le oculta la fila: el servidor responde que no existe (no revela nada).
select is(j ->> 'status' || '/' || (j ->> 'reason'), 'failed/not_found',
  'B expulsada no edita ni su propio gasto') from r where k = 'expulsado';
select is((select title from public.expenses where id = tests.u(200)), 'Taxi (corregido)',
  'y el gasto no cambió');

insert into private.group_invitations
  (id, group_id, token_hash, created_by, created_at, expires_at, max_uses, use_count)
values (gen_random_uuid(), tests.id('viaje'), sha256(convert_to(rpad('vuelta', 43, 'x'), 'UTF8')),
  tests.id('ana'), now(), now() + interval '1 day', 1, 0);
select tests.autenticar_como(tests.id('beto'));
select is(public.accept_invitation(rpad('vuelta', 43, 'x'), tests.id('viaje_beto')) ->> 'group_id',
  tests.id('viaje')::text, 'B vuelve con un enlace nuevo');
select is(tests.push2('expense', (select v from gasto_beto), (select d from gasto_beto)) ->> 'status',
  'applied', 'y vuelve a poder editar su gasto');
reset role;

-- La dueña sale: el rol pasa a B, que modera; A ya no tiene acceso.
select tests.autenticar_como(tests.id('ana'));
select public.leave_group(tests.id('viaje'));
reset role;
create temp table gasto_ana as select tests.d_transf(tests.u(230), '{"amount": 650, "group_amount": 650}') as d,
  tests.ver(tests.u(230)) as v;
grant select on gasto_ana to authenticated;
select tests.autenticar_como(tests.id('beto'));
select is(tests.push2('transfer', (select v from gasto_ana), (select d from gasto_ana)) ->> 'status',
  'applied', 'la nueva dueña edita lo que anotó la anterior');
reset role;
select tests.autenticar_como(tests.id('ana'));
select is(tests.push2('transfer', tests.ver(tests.u(230)),
  (select d from gasto_ana) || '{"amount": 600, "group_amount": 600}') ->> 'reason',
  'not_found', 'la creadora que ya no es miembro no edita lo suyo');
reset role;

select * from finish();
rollback;
