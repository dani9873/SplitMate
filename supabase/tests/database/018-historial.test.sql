-- Historial para la app y supresión de un nombre (Fase 4c, design/fase-4c/diseno.md, secciones a
-- y c): group_history devuelve entradas resumidas de change_log, sin el id de la cuenta, las notas ni
-- el snapshot; change_log sigue siendo de solo agregar; redact_member_name es la única excepción, solo
-- para el operador. En viaje: Ana es dueña, Beto es miembro; Caro no está.
begin;
select plan(40);

select tests.crear_mundo();

create function tests.u(p_n integer) returns uuid language sql immutable as $$
  select format('01990000-0000-7000-8000-%s', lpad(p_n::text, 12, '0'))::uuid
$$;

create sequence tests.envio start 7000;
grant usage on sequence tests.envio to authenticated;
create function tests.push2(p_entity text, p_base integer, p_data jsonb) returns jsonb
language sql as $$
  select public.sync_push_v2(jsonb_build_array(jsonb_build_object(
    'id', tests.u(nextval('tests.envio')::integer), 'entity', p_entity, 'base', p_base,
    'data', p_data))) -> 0
$$;

-- Gasto Hotel de Ana: un pagador y una parte (Ana) por el monto, con ids de línea propios.
create function tests.d_hotel(p_amount integer, p_line integer, p_deleted boolean default false)
returns jsonb language sql as $$
  select jsonb_build_object('id', tests.u(100), 'group_id', tests.id('viaje'), 'kind', 'expense',
    'title', 'Hotel', 'amount', p_amount, 'currency', 'USD', 'group_currency', 'USD',
    'group_amount', p_amount, 'exchange_rate', '1', 'rate_date', null, 'split_method', 'equal',
    'category_id', null, 'occurred_on', '2026-10-12', 'notes', 'Habitación 12', 'deleted', p_deleted,
    'payers', case when p_deleted then '[]'::jsonb else jsonb_build_array(jsonb_build_object(
      'id', tests.u(p_line), 'member_id', tests.id('viaje_ana'), 'amount', p_amount,
      'group_amount', p_amount)) end,
    'splits', case when p_deleted then '[]'::jsonb else jsonb_build_array(jsonb_build_object(
      'id', tests.u(p_line + 1), 'member_id', tests.id('viaje_ana'), 'amount', p_amount,
      'group_amount', p_amount, 'input_value', null)) end)
$$;

create function tests.d_ana(p_name text) returns jsonb language sql as $$
  select jsonb_build_object('id', tests.id('viaje_ana'), 'group_id', tests.id('viaje'),
    'display_name', p_name, 'user_id', tests.id('ana'), 'role', 'owner', 'deleted', false)
$$;

create temp table h (k text primary key, j jsonb);
grant all on h to authenticated;
create function tests.e(p_k text, p_i integer) returns jsonb language sql as $$
  select j -> 'entries' -> p_i from h where k = p_k
$$;
grant execute on all functions in schema tests to anon, authenticated;

-- Ana: renombra su miembro dos veces (el historial guarda su vínculo; la primera entrada de un
-- miembro no tiene anterior con qué comparar), crea el Hotel, lo edita y lo elimina.
select tests.autenticar_como(tests.id('ana'));
select tests.push2('member', 1, tests.d_ana('Ana M.'));
select tests.push2('member', 2, tests.d_ana('Ana'));
select tests.push2('expense', null, tests.d_hotel(4500, 101));
select tests.push2('expense', 1, tests.d_hotel(100, 103));
select tests.push2('expense', 2, tests.d_hotel(100, 103, true));
reset role;

-- Beto lo lee ----------------------------------------------------------------------------------

select tests.autenticar_como(tests.id('beto'));
insert into h values
  ('todo', public.group_history(tests.id('viaje'))),
  ('uno', public.group_history(tests.id('viaje'), 0, 1));
insert into h values
  ('despues', public.group_history(tests.id('viaje'), (select (j -> 'entries' -> 0 ->> 'id')::bigint from h where k = 'todo')));
reset role;

select is((select jsonb_array_length(j -> 'entries') from h where k = 'todo'), 5,
  'B ve las cinco entradas del grupo');
select is((select (j ->> 'has_more')::boolean from h where k = 'todo'), false, 'y no hay más');
select is(
  (select string_agg(e ->> 'entity' || ':' || (e ->> 'action'), ',' order by (e ->> 'id')::bigint)
   from h, jsonb_array_elements(j -> 'entries') e where k = 'todo'),
  'member:update,member:update,expense:create,expense:update,expense:delete', 'en orden, con entidad y acción');
select is(tests.e('todo', 3) -> 'changes' -> 'amount', '[4500, 100]'::jsonb,
  'la edición trae el monto anterior y el nuevo');
select is(tests.e('todo', 0) -> 'changes', 'null'::jsonb,
  'la primera entrada de un miembro no tiene anterior con qué comparar');
select is(tests.e('todo', 1) -> 'changes' -> 'display_name', '["Ana M.", "Ana"]'::jsonb,
  'el renombre trae el nombre anterior y el nuevo');
select is(tests.e('todo', 2) -> 'changes', 'null'::jsonb, 'una creación no trae cambios');
select is(
  (select count(*)::integer from h, jsonb_array_elements(j -> 'entries') e
   where k = 'todo' and e ->> 'actor_member_id' = tests.id('viaje_ana')::text),
  5, 'cada entrada nombra a Ana por su miembro');
select is(tests.e('todo', 2) -> 'label',
  jsonb_build_object('title', 'Hotel', 'kind', 'expense', 'amount', 4500, 'currency', 'USD'),
  'el gasto se nombra por título, tipo, monto y moneda');
select is(
  (select array_agg(distinct kk order by kk) from h, jsonb_array_elements(j -> 'entries') e,
     jsonb_object_keys(e) kk where h.k = 'todo'),
  array['action', 'actor_member_id', 'changed_at', 'changes', 'entity', 'entity_id', 'fields', 'id', 'label'],
  'ninguna entrada trae la cuenta (actor), el snapshot ni las notas');
select ok(
  (select bool_and(not (e::text like '%Habitación%')) from h, jsonb_array_elements(j -> 'entries') e
   where k = 'todo'),
  'el texto de las notas no viaja');
select is(tests.e('todo', 4) -> 'fields' @> '["deleted"]', true,
  'la eliminación nombra el campo deleted');

select is((select jsonb_array_length(j -> 'entries') from h where k = 'uno'), 1,
  'con p_limit = 1, una entrada');
select is((select (j ->> 'has_more')::boolean from h where k = 'uno'), true, 'y avisa que hay más');
select is((select jsonb_array_length(j -> 'entries') from h where k = 'despues'), 4,
  'con p_after, solo las siguientes');

select tests.autenticar_como(tests.id('beto'));
select throws_ok($$ select public.group_history(tests.id('viaje'), 0, 0) $$, '22023', null,
  'p_limit 0 se rechaza');
select throws_ok($$ select public.group_history(tests.id('viaje'), 0, 201) $$, '22023', null,
  'p_limit 201 se rechaza');
reset role;

-- Caro (ajena) y anon ------------------------------------------------------------------------

select tests.autenticar_como(tests.id('caro'));
select is(public.group_history(tests.id('viaje')) -> 'entries', '[]'::jsonb,
  'una cuenta sin acceso no ve nada');
reset role;
select tests.autenticar_como_anon();
select throws_ok($$ select public.group_history(tests.id('viaje')) $$, '42501', null,
  'anon no ejecuta group_history');
reset role;

-- Después de que Ana sale ----------------------------------------------------------------------

select tests.autenticar_como(tests.id('ana'));
select public.leave_group(tests.id('viaje'));
reset role;
select tests.autenticar_como(tests.id('beto'));
insert into h values ('salida', public.group_history(tests.id('viaje')));
reset role;

select is(tests.e('salida', 1) ->> 'actor_member_id', tests.id('viaje_ana')::text,
  'después de salir, sus entradas siguen nombrando a Ana por su miembro');
select is(
  (select e -> 'label' from h, jsonb_array_elements(j -> 'entries') e
   where k = 'salida' and e ->> 'entity' = 'access' and e ->> 'action' = 'delete'),
  jsonb_build_object('member_id', tests.id('viaje_ana'), 'role', 'member'),
  'la salida nombra a quien perdió el acceso');
select is(
  (select e -> 'label' from h, jsonb_array_elements(j -> 'entries') e
   where k = 'salida' and e ->> 'entity' = 'access' and e ->> 'action' = 'update'),
  jsonb_build_object('member_id', tests.id('viaje_beto'), 'role', 'owner'),
  'y el traspaso nombra a la nueva dueña');
select is(
  (select e ->> 'actor_member_id' from h, jsonb_array_elements(j -> 'entries') e
   where k = 'salida' and e ->> 'entity' = 'access' and e ->> 'action' = 'delete'),
  tests.id('viaje_ana')::text, 'la salida la hizo Ana');

-- Supresión del nombre (operador) -------------------------------------------------------------

select has_function('private', 'redact_member_name', array['uuid', 'text'],
  'existe el procedimiento de supresión');
select ok(
  not has_function_privilege('anon', 'private.redact_member_name(uuid,text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.redact_member_name(uuid,text)', 'EXECUTE')
  and not has_function_privilege('service_role', 'private.redact_member_name(uuid,text)', 'EXECUTE'),
  'ni anon, ni authenticated, ni service_role tienen EXECUTE sobre la supresión');
select tests.autenticar_como(tests.id('beto'));
select throws_ok($$ select private.redact_member_name(tests.id('viaje_ana'), 'X') $$, '42501', null,
  'authenticated no la ejecuta');
reset role;
select tests.autenticar_como_anon();
select throws_ok($$ select private.redact_member_name(tests.id('viaje_ana'), 'X') $$, '42501', null,
  'anon no la ejecuta');
reset role;

-- Antes: qué hay en el historial.
create temp table log_antes as
  select id, entity, entity_id, action, fields, version, actor, changed_at, snapshot
  from public.change_log where group_id = tests.id('viaje');

select throws_ok($$ select private.redact_member_name(tests.id('viaje_ana'), '   ') $$, '22023', null,
  'un reemplazo en blanco se rechaza');
select lives_ok($$ select private.redact_member_name(tests.id('viaje_ana'), 'Persona eliminada') $$,
  'el operador (postgres) suprime el nombre de Ana');

select is((select display_name from public.group_members where id = tests.id('viaje_ana')),
  'Persona eliminada', 'el miembro pasa a llamarse con el reemplazo');
select is(
  (select count(*)::integer from public.change_log
   where entity_id = tests.id('viaje_ana') and snapshot::text ~ 'Ana M\.|"Ana"'),
  0, 'ningún snapshot del miembro conserva el nombre anterior');
select is(
  (select count(*)::integer from public.change_log c join log_antes a using (id)
   where (c.entity, c.entity_id, c.action, c.fields, c.version, c.actor, c.changed_at)
     is distinct from (a.entity, a.entity_id, a.action, a.fields, a.version, a.actor, a.changed_at)),
  0, 'en las entradas existentes solo cambió el snapshot');
select is(
  (select count(*)::integer from public.change_log c join log_antes a using (id)
   where c.entity_id <> tests.id('viaje_ana') and c.snapshot is distinct from a.snapshot),
  0, 'las entradas de otras entidades no cambiaron');
select is(
  (select action || '/' || actor::text from public.change_log
   where group_id = tests.id('viaje') and id not in (select id from log_antes)),
  'redact/00000000-0000-0000-0000-000000000000', 'y queda una entrada redact del equipo');

select tests.autenticar_como(tests.id('beto'));
insert into h values ('suprimido', public.group_history(tests.id('viaje')));
reset role;
select is(tests.e('suprimido', 1) -> 'changes', 'null'::jsonb,
  'el historial ya no muestra el cambio del nombre anterior');
select is(
  (select e -> 'label' ->> 'display_name' from h, jsonb_array_elements(j -> 'entries') e
   where k = 'suprimido' and e ->> 'action' = 'redact'),
  'Persona eliminada', 'la entrada redact nombra al miembro con el reemplazo');

-- El historial sigue siendo de solo agregar para todos, también para postgres sin la marca.
select throws_ok($$ update public.change_log set snapshot = '[]' where group_id = tests.id('viaje') $$,
  '42501', null, 'postgres no edita el historial sin la marca de supresión');
select set_config('splitmate.redacting', 'on', true);
select throws_ok($$ update public.change_log set actor = tests.id('beto') where group_id = tests.id('viaje') $$,
  '42501', null, 'ni con la marca puede cambiar otra columna que no sea el snapshot');
select set_config('splitmate.redacting', '', true);
select throws_ok($$ delete from public.change_log where group_id = tests.id('viaje') $$,
  '42501', null, 'postgres no borra entradas');
select throws_ok($$ truncate public.change_log $$, '42501', null, 'ni vacía la tabla');

select * from finish();
rollback;
