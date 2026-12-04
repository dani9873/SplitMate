-- Nombres de miembros y «soy yo» (Fase 4c, design/fase-4c/diseno.md, sección a): el nombre de un
-- miembro lo cambia el dueño o la cuenta vinculada a él; en un grupo compartido, solo el dueño se
-- desvincula por sync_push. En viaje: Ana es dueña (miembro viaje_ana), Beto es miembro (viaje_beto)
-- y Xime no tiene cuenta. Caro recibe acceso a viaje sin miembro vinculado.
begin;
select plan(19);

select tests.crear_mundo();

insert into public.group_access (group_id, user_id, role)
values (tests.id('viaje'), tests.id('caro'), 'member');

create function tests.u(p_n integer) returns uuid language sql immutable as $$
  select format('01990000-0000-7000-8000-%s', lpad(p_n::text, 12, '0'))::uuid
$$;

-- El miembro como está (como postgres, sin RLS), con cambios encima.
create function tests.d_miembro(p_id uuid, p_over jsonb default '{}') returns jsonb
language sql security definer as $$
  select jsonb_build_object('id', m.id, 'group_id', m.group_id, 'display_name', m.display_name,
    'user_id', m.user_id, 'role', m.role, 'deleted', m.deleted_at is not null) || p_over
  from public.group_members m where m.id = p_id
$$;

create function tests.ver(p_id uuid) returns integer language sql security definer as $$
  select version from public.group_members where id = p_id
$$;

create sequence tests.envio start 5000;
grant usage on sequence tests.envio to authenticated;
create function tests.envio_de(p_entity text, p_base integer, p_data jsonb) returns jsonb
language sql as $$
  select jsonb_build_array(jsonb_build_object('id', tests.u(nextval('tests.envio')::integer),
    'entity', p_entity, 'base', p_base, 'data', p_data))
$$;
-- Un cambio sobre el miembro tal como está ahora; devuelve el primer resultado.
create function tests.cambiar2(p_id uuid, p_over jsonb) returns jsonb language sql as $$
  select public.sync_push_v2(tests.envio_de('member', tests.ver(p_id), tests.d_miembro(p_id, p_over))) -> 0
$$;
create function tests.cambiar1(p_id uuid, p_over jsonb) returns jsonb language sql as $$
  select public.sync_push(tests.envio_de('member', tests.ver(p_id), tests.d_miembro(p_id, p_over))) -> 0
$$;
create function tests.nombre(p_id uuid) returns text language sql security definer as $$
  select display_name from public.group_members where id = p_id
$$;
create function tests.cuenta(p_id uuid) returns uuid language sql security definer as $$
  select user_id from public.group_members where id = p_id
$$;
grant execute on all functions in schema tests to anon, authenticated;

-- Beto (miembro) ------------------------------------------------------------------------------

select tests.autenticar_como(tests.id('beto'));
select is(tests.cambiar2(tests.id('viaje_xime'), '{"display_name": "Ximena"}') ->> 'reason',
  'not_allowed', 'B no renombra a una persona sin cuenta');
select is(tests.cambiar1(tests.id('viaje_xime'), '{"display_name": "Ximena"}') ->> 'reason',
  'forbidden', 'con la v1, la app vieja recibe forbidden');
select is(tests.cambiar2(tests.id('viaje_ana'), '{"display_name": "Anita"}') ->> 'reason',
  'not_allowed', 'B no renombra al miembro de otra cuenta');
select is(tests.cambiar2(tests.id('viaje_beto'), '{"display_name": "Beto G."}') ->> 'status',
  'applied', 'B renombra a su propio miembro');
select is(tests.cambiar2(tests.id('viaje_beto'), '{"user_id": null}') ->> 'reason',
  'not_allowed', 'B no se desvincula de su miembro (cambiar «soy yo» pide salir del grupo)');
select is(tests.cambiar2(tests.id('viaje_beto'), '{}') ->> 'status',
  'applied', 'un envío que no cambia nada se acepta');
select is(
  public.sync_push_v2(tests.envio_de('member', null, jsonb_build_object('id', tests.u(300),
    'group_id', tests.id('viaje'), 'display_name', 'Lola', 'user_id', null, 'role', 'member',
    'deleted', false))) -> 0 ->> 'status',
  'applied', 'B agrega una persona con cualquier nombre');
select is(tests.cambiar2(tests.u(300), '{"display_name": "Lolita"}') ->> 'reason',
  'not_allowed', 'pero después solo el dueño la renombra');
reset role;

select is(tests.nombre(tests.id('viaje_xime')), 'Xime', 'Xime conserva su nombre');
select is(tests.nombre(tests.id('viaje_beto')), 'Beto G.', 'el miembro de B cambió de nombre');
select is(tests.cuenta(tests.id('viaje_beto')), tests.id('beto'), 'y sigue vinculado a B');

-- Caro: el atajo «vincularse, renombrar y desvincularse» se corta en el último paso --------------

select tests.autenticar_como(tests.id('caro'));
select is(
  tests.cambiar2(tests.id('viaje_xime'),
    jsonb_build_object('user_id', tests.id('caro'), 'display_name', 'Caro'))->> 'status',
  'applied', 'una cuenta sin miembro se vincula una vez y se renombra en el mismo envío');
select is(tests.cambiar2(tests.id('viaje_xime'), '{"user_id": null}') ->> 'reason',
  'not_allowed', 'pero ya no se desvincula');
reset role;
select is(tests.cuenta(tests.id('viaje_xime')), tests.id('caro'),
  'y queda vinculada a la persona que eligió');

-- Ana (dueña) ---------------------------------------------------------------------------------

select tests.autenticar_como(tests.id('ana'));
select is(tests.cambiar2(tests.u(300), '{"display_name": "Lolita"}') ->> 'status',
  'applied', 'A renombra a una persona sin cuenta');
select is(tests.cambiar2(tests.id('viaje_beto'), '{"display_name": "Beto"}') ->> 'status',
  'applied', 'A renombra al miembro de otra cuenta');
select is(tests.cambiar2(tests.id('viaje_ana'), '{"user_id": null}') ->> 'status',
  'applied', 'A cambia su «soy yo» (se desvincula)');
select is(tests.cambiar2(tests.id('viaje_ana'), jsonb_build_object('user_id', tests.id('ana')))
  ->> 'status', 'applied', 'y se vuelve a vincular');
reset role;

select is(
  (select count(*)::integer from public.change_log
   where entity = 'member' and entity_id = tests.id('viaje_xime') and actor = tests.id('beto')),
  0, 'los intentos rechazados no dejan entradas en el historial');

select * from finish();
rollback;
