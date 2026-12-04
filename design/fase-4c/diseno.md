# Fase 4c — Diseño: permisos sobre movimientos, historial y nombres de miembros

Propuesta del 2026-12-03, pendiente de aprobación. Realtime pasa a la Fase 4d.

El avance se lleva en `progreso.md` y las tareas están en `plan.md`. El modelo de acceso es el de
`design/fase-4b/diseno.md` (`group_access`, `can_access_group`, `is_group_owner`). Aquí solo se
describe lo que cambia.

Dos decisiones las tomó el usuario el 2026-12-03:

1. **Historial visible en la app.** Se descarga `change_log` y cada grupo tiene una pantalla
   «Historial».
2. **«Soy yo» fijo en un grupo compartido.** Solo el dueño cambia su propio «soy yo». Los demás eligen
   al unirse, o una vez si no tienen ninguno.

## Lo que ya existe (y cambia la propuesta)

Antes de diseñar se revisó el código. Tres hallazgos cambian lo que había que construir:

| Hallazgo                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Consecuencia                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `public.change_log` ya es **de solo agregar** (4a). `authenticated` solo tiene `SELECT` (con RLS), y un trigger rechaza `UPDATE`, `DELETE` y `TRUNCATE` incluso para `postgres`. El único `DELETE` que pasa es la cascada al borrar un grupo. Cada envío de `sync_push` escribe una entrada con `actor = auth.uid()`, la acción (`create`, `update`, `delete`, `restore`), los campos que cambiaron y la unidad completa después del cambio (`snapshot`). | El punto 2 ya se cumple en el servidor. Eliminar un movimiento ya es un borrado lógico que deja «X eliminó Y» en el historial. Lo que falta es **verlo**: la app nunca descarga `change_log`. |
| `expenses` y `transfers` **no tienen columna de creador**.                                                                                                                                                                                                                                                                                                                                                                                                | Hay que agregarla. Se rellena desde `change_log`: la entrada `create` de cada movimiento dice qué cuenta lo subió.                                                                            |
| Toda escritura de `authenticated` en las tablas de grupo **pasa por `sync_push`** (guardia `stamp_sync_row`, 4a). Un `PATCH` directo por REST falla con `42501`.                                                                                                                                                                                                                                                                                          | La barrera real puede vivir en las funciones `private.sync_apply_*`. No hace falta repetir cada regla en RLS, aunque se agregan dos triggers como segunda barrera.                            |

Además, la app valida la respuesta de `sync_push` con un `z.enum` estricto de motivos de rechazo. Un
motivo nuevo haría fallar la respuesta entera en una app sin actualizar, y su sincronización quedaría
en error. Por eso el motivo nuevo viaja por una función nueva (sección d).

## Evaluación crítica de la propuesta del usuario

| #   | Propuesta                                                               | Evaluación                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Decisión                                                            |
| --- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 1   | Solo el creador o el dueño editan y eliminan un movimiento              | **Correcta.** Restringir solo «eliminar» deja abierta la edición (monto en 0, quitarse de la división), y restaurar es otra forma de editar. La regla cubre editar, eliminar y restaurar, y los pagadores y las partes van dentro del gasto. Limitaciones a la vista: (a) no impide **crear** un movimiento falso; eso lo cubren el historial (quién lo creó) y el dueño (lo elimina); (b) el dueño puede editar todo, así que también puede abusar, y por eso cada cambio suyo queda en el historial con su nombre; (c) es más rígido que Tricount: si una persona anota los gastos de todos, los demás le piden a ella o al dueño que corrija un error. | Se acepta, con el historial visible como contrapeso (decisión 1).   |
| 2   | Historial de solo agregar; eliminar es un borrado lógico con su entrada | Ya está hecho en el servidor (tabla anterior). Faltan la pantalla y una salida para el derecho de supresión que no rompa el registro.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Pantalla en la app y procedimiento de supresión (sección c).        |
| 3   | Nombres: solo el dueño, y cada cuenta el del miembro vinculado a ella   | **Tiene un atajo.** Con «soy yo» libre, un miembro se vincula a Ana (sin cuenta), le cambia el nombre y se desvincula.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Se cierra fijando «soy yo» en grupos compartidos (decisión 2).      |
| 4   | Movimientos sin creador: solo el dueño                                  | La columna no existe; se rellena desde `change_log`. En el remoto todo movimiento entró por `sync_push` (la Fase 3 no subía movimientos y la guardia existe desde la 4a), así que casi todos tendrán creador. Quedan «sin creador» los que nadie puede reclamar: el creador borró su cuenta, o no hay entrada `create`. La migración cuenta cuántos hay.                                                                                                                                                                                                                                                                                                  | Se acepta. Un creador que borró su cuenta equivale a «sin creador». |

## Resumen de decisiones

| Tema                    | Decisión                                                                                                                                                                                                                                  | Alternativas descartadas                                                                                                                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Columna de creador      | `created_by uuid` en `expenses` y `transfers`, **sin FK**, como `change_log.actor`. La pone el servidor (`auth.uid()`) al insertar y no cambia nunca                                                                                      | FK a `profiles` con `on delete set null`: borrar una cuenta actualizaría todos sus movimientos (versión y `change_seq` nuevos), con conflictos en los teléfonos de los demás. Un uuid huérfano ya no identifica a nadie |
| Dónde se decide         | Una función, `private.can_edit_movement(group, created_by)`: dueño activo, o `created_by = auth.uid()` con acceso activo. La llaman `sync_apply_expense` y `sync_apply_transfer` antes de escribir                                        | Solo RLS: un `UPDATE` que RLS filtra no escribe nada y no avisa, y `sync_push` lo confundiría con «no existe»                                                                                                           |
| Motivo de rechazo       | `rejected / not_allowed`, con `current` (la unidad como está en el servidor). Lo del usuario queda como borrador                                                                                                                          | `failed / forbidden`: no trae el estado del servidor y la app no puede deshacer el cambio local                                                                                                                         |
| Compatibilidad          | `sync_push_v2` devuelve `not_allowed`. `sync_push` (v1) aplica las mismas reglas y responde `failed / forbidden`, que la app vieja ya entiende. La v1 se retira cuando los dos teléfonos tengan el build nuevo, como `sync_pull` en la 4b | Mandar `not_allowed` a todos: rompe la sincronización de la app vieja                                                                                                                                                   |
| Relleno de `created_by` | Desde la primera entrada `create` de `change_log`, sin tocar `version` ni `change_seq`. Los teléfonos lo reciben con una descarga completa, una sola vez, que pide la migración local                                                     | Subir `change_seq`: cada fila volvería a bajar con la misma versión y se cruzaría con los cambios sin subir                                                                                                             |
| Nombres de miembros     | Cambiar `display_name` de un miembro existente: el dueño, o la cuenta vinculada a ese miembro. Crear un miembro con cualquier nombre sigue abierto a todos                                                                                | Agregar un creador también a los miembros para que pueda corregir: más superficie, y un error de escritura sin conexión se corrige antes de subir (el envío junta los cambios de la unidad)                             |
| «Soy yo»                | En `sync_push`, una cuenta que no es dueña no puede **desvincularse** de su miembro. Vincularse una vez, sin tener ninguno, sigue permitido. Salir del grupo (`leave_group`) sigue desvinculando                                          | «Soy yo» libre y que el historial lo muestre: la protección de los nombres sería solo de palabra                                                                                                                        |
| Historial en la app     | RPC `group_history` (de solo lectura, con tope) que devuelve entradas ya resumidas, con los cambios de los campos que importan. La app las guarda en una tabla local para verlas sin conexión                                             | Bajar `change_log` crudo: trae filas completas (notas, ids de cuentas) y deja a la app el cálculo de las diferencias                                                                                                    |
| Supresión de datos      | Ver sección c: el historial no se edita desde la API. El nombre de una persona se suprime con un procedimiento del operador, auditado                                                                                                     | Borrar las entradas de la persona: rompe el registro de los demás y hace posible borrar el rastro de un abuso                                                                                                           |

## a) Servidor

### Columna y relleno (migración `…_permisos.sql`)

1. `alter table public.expenses add column created_by uuid;` y lo mismo en `transfers`. Índices
   `(group_id, created_by)`.
2. **Relleno**, en la misma transacción, con el trigger `stamp_sync_row` de esas dos tablas
   desactivado (`alter table … disable trigger …` y de nuevo `enable` al final), para no cambiar
   `version`, `updated_at` ni `change_seq`:

   ```sql
   update public.expenses e
   set created_by = (
     select l.actor from public.change_log l
     where l.entity = 'expense' and l.entity_id = e.id and l.action = 'create'
     order by l.id limit 1
   )
   where e.created_by is null;
   ```

   Igual para `transfers`. Es idempotente (solo toca nulos). La migración avisa con `raise notice`
   cuántos movimientos quedaron sin creador.

3. **Trigger `private.stamp_movement_creator`** (`before insert or update`, en las dos tablas): al
   insertar pone `new.created_by := auth.uid()` si escribe `authenticated` (ignora lo que venga). Al
   actualizar, `new.created_by := old.created_by`. `postgres` y las migraciones pasan sin cambios.
4. **Privilegios:** `created_by` no entra en los `grant update (…)` de columna de `authenticated`. Se
   revisa el `grant insert` de tabla: la guardia ya impide insertar fuera de `sync_push`, y el trigger
   del punto 3 pisa el valor.

### Permiso sobre movimientos

```sql
create function private.can_edit_movement(p_group_id uuid, p_created_by uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_access_group(p_group_id)
     and (private.is_group_owner(p_group_id)
          or (p_created_by is not null and p_created_by = (select auth.uid())));
$$;
```

- `sync_apply_expense` y `sync_apply_transfer`, en la rama de una fila que ya existe, después de
  `v_old = v_new` (un envío que no cambia nada se sigue aceptando) y **antes** de comparar la versión
  base: si `not private.can_edit_movement(v_row.group_id, v_row.created_by)`, lanzan `SMNAL`
  (`not_allowed`). Así un envío sin permiso nunca se confunde con un conflicto, y no se escribe ni la
  fila ni el historial.
- Cubre editar, eliminar (`deleted: true`), restaurar y los pagadores y las partes (van en la misma
  unidad).
- Crear sigue abierto a toda cuenta con acceso; el creador queda registrado por el trigger.
- **Segunda barrera:** trigger `private.check_movement_edit` que repite la regla cuando escribe
  `authenticated`: `before update` en `expenses` y `transfers`, y `before insert or update` en
  `expense_payers` y `expense_splits` (sumar una línea a un gasto ajeno también es editarlo). Las
  partes y los pagadores miran el `created_by` de su gasto. Protege de un error futuro en
  `sync_apply_*`.

### Nombres y «soy yo» (`sync_apply_member`)

En la rama de un miembro existente, antes de comparar la versión base:

- **Nombre:** si `display_name` cambia, se pide `is_group_owner(g)` o que el miembro quede vinculado a
  quien llama (`v_user = auth.uid()`) con un vínculo permitido (punto siguiente). Si no, `SMNAL`.
- **Desvincularse:** si `v_row.user_id = auth.uid()` y el envío deja `user_id` nulo, se pide
  `is_group_owner(g)`. Si no, `SMNAL`. Vincularse sin tener otro miembro ya lo limita el índice único
  `group_members_user_unique` y la regla `check_member_link` de la 4a.
- Borrar un miembro no cambia (sigue la regla `member_linked` de la 4b).

Con estas dos reglas, el atajo «vincularse a Ana, renombrarla y desvincularse» se corta en el tercer
paso, y quien lo intente queda vinculado a Ana para siempre (y en el historial).

### `sync_push_v2`

- El cuerpo actual de `sync_push` pasa a `private.sync_push_run(p_mutations jsonb, p_protocol int)`.
  `public.sync_push` llama con `1` y `public.sync_push_v2` con `2`. Las dos quedan `security invoker`.
- `SMNAL` se traduce a `{ status: 'rejected', reason: 'not_allowed', current }` con el protocolo 2, y
  a `{ status: 'failed', reason: 'forbidden' }` con el 1.
- Privilegios: `revoke all … from public, anon, authenticated, service_role`; `grant execute` de
  `sync_push_v2` solo a `authenticated`. `sync_push_run` sin `EXECUTE` para nadie (la llaman las dos
  públicas, que corren como `authenticated`: necesita `EXECUTE` para ese rol, pero no queda expuesta
  porque vive en `private`, fuera de la Data API). Actualiza `001-estructura` y `006-privilegios`.
- **Retiro de la v1:** una migración aparte, cuando los dos teléfonos tengan el build de la 4c (como
  el push n.º 3 de la 4b).

### `group_history` (historial para la app)

`public.group_history(p_group_id uuid, p_after bigint default 0, p_limit int default 200) → jsonb`,
`security invoker`, `stable`. RLS de `change_log` (`can_access_group`) decide qué se ve.

- `p_limit` de 1 a 200 (`22023` si se pasa). Devuelve las entradas con `id > p_after`, en orden, y
  `has_more`.
- Cada entrada: `id`, `entity`, `entity_id`, `action`, `fields`, `changed_at`, `actor_member_id` y
  `label`, más `changes` en las ediciones.
  - **`actor_member_id`:** el miembro del grupo vinculado a la cuenta que hizo el cambio. Es el
    vínculo actual o, si ya no existe (salió, la expulsaron o borró su cuenta), el último que muestra
    el historial de ese miembro. Nulo si no hay ninguno. **Nunca se devuelve el id de la cuenta.**
  - **`label`:** lo que se necesita para nombrar la cosa: título, tipo, monto y moneda de un gasto;
    monto, moneda y miembros de una transferencia; nombre de un miembro, una categoría o el grupo.
  - **`changes`:** para una edición, valor anterior y nuevo de una lista cerrada de campos: `title`,
    `amount`, `currency`, `occurred_on`, `kind`, `from_member_id`, `to_member_id`, `display_name`,
    `name` y `archived`. El anterior sale de la entrada previa de la misma entidad (`lag` sobre
    `change_log`). `notes`, `payers` y `splits` se nombran en `fields`, sin su contenido.
  - **`payers` y `splits` solo si cambiaron** (migración `…_historial_lineas.sql`, 2026-12-03). La app
    crea líneas con ids nuevos en cada edición y `change_log.fields` los marcaba siempre. Al leer,
    `group_history` compara el contenido de las líneas activas con el de la entrada anterior; el
    historial guardado no cambia. Se descartó conservar los ids en la app: la descarga incremental
    solo manda las filas que cambiaron y la app borra las que no llegan.
  - Si además cambió el total, los montos de las líneas cambian solos: `payers` se nombra solo si
    cambia quién paga (con varios pagadores, también sus montos) y `splits` si cambia quiénes
    participan (por partes o porcentajes, también sus valores; por montos exactos, siempre).
- Sin `EXECUTE` para `anon`. Textos acotados a sus límites (120, 80, 40). La respuesta cabe en 200
  entradas.

### Historial y supresión

- **`change_log` no cambia de reglas para la API:** sin `UPDATE`, `DELETE` ni `TRUNCATE` para
  `anon`, `authenticated` y `service_role`, y el trigger los rechaza para todos.
- **Única excepción, para el operador:** `private.redact_member_name(p_member_id uuid,
p_replacement text)`. Sin `EXECUTE` para ningún rol de la API: solo se corre a mano, como
  `postgres` (sección c). Cambia el nombre del miembro y, dentro de los `snapshot` de ese miembro,
  solo `display_name`. Después agrega una entrada `redact`. El trigger de solo agregar permite ese
  `UPDATE` únicamente si: lo hace `postgres`, la marca de transacción `splitmate.redacting` está
  puesta, y la fila nueva es igual a la vieja salvo en `snapshot`. `change_log_action` suma
  `'redact'`.

## b) Sincronización

### Ediciones sin conexión que el servidor rechaza

- La app manda por `sync_push_v2`. Un `rejected / not_allowed` entra por el camino de los demás
  rechazos (`applyRejected`): la unidad vuelve a como está en el servidor y lo del usuario queda como
  borrador. **No se pierde nada.**
- Aviso (`SyncNotices`): «No puedes cambiar «Cena»: solo quien lo creó o el dueño del grupo. Tu
  cambio quedó como borrador.». Para un miembro: «Solo el dueño puede cambiar el nombre de Ana.». Para
  «soy yo»: «Solo el dueño puede cambiar quién eres en este grupo.».
- En la revisión de borradores, el motivo `not_allowed` explica lo mismo. No ofrece nada que volvería
  a fallar (ni «Abrir formulario», ni «Borrar ahora», ni «Usar la mía»). Cambio aprobado el
  2026-12-03:
  - un **movimiento editado** ofrece **Descartar** y **Anotar como nuevo**, que abre el formulario de
    un movimiento nuevo con lo escrito. **No guarda solo:** la persona revisa y confirma. El original
    sigue como estaba, y el borrador se quita al guardar el nuevo;
  - un **borrado** o un **cambio de miembro** rechazados muestran lo que se intentó y **Entendido**.
- Antes de que pase, la app ya oculta las acciones sin permiso (sección e), así que el rechazo solo
  aparece si los permisos cambiaron mientras no había conexión (por ejemplo, el creador se fue o el
  dueño cambió).

### App sin actualizar (build de la 4b)

- Sigue llamando a `sync_push` (v1). Las reglas valen igual para ella: la barrera no depende de la
  versión de la app.
- Un cambio sin permiso le llega como `failed / forbidden`. Esa app lo marca como «no se pudo subir»
  y lo conserva en el teléfono; los demás no lo ven. No se pierde, pero tampoco se resuelve hasta
  actualizar. Pasa solo durante la transición, con las cuentas de prueba del usuario.
- La columna `created_by` le llega en las filas y la descarta (`z.object` no es estricto): no le
  afecta. `group_history` no la usa.

### Base local (migración 0006, `--custom` con su SQL dentro)

- `expenses.created_by` y `transfers.created_by` (texto, nulo, sin FK: puede ser una cuenta que ya no
  existe). `apply.ts` los guarda al insertar y al actualizar. Un movimiento creado en este teléfono
  guarda el usuario local.
- `sync_conflicts`: el CHECK de `reason` suma `not_allowed`. SQLite no cambia un CHECK: se reconstruye
  la tabla (copiar, borrar, renombrar), como en migraciones anteriores.
- `history_entries`: las entradas descargadas (sin sincronizar hacia arriba), con índice
  `(group_id, id)`, más el último `id` por grupo.
- **Descarga completa una vez:** la migración pone los cursores en 0, borra la ronda en curso y las
  páginas guardadas (`sync_pull_pages`) para que el siguiente ciclo baje todo. No borra las filas de
  `sync_cursors`: el servidor informa `lost` solo de los cursores que recibe, y un grupo del que se
  expulsó a la cuenta justo antes dejaría de pasar a solo lectura (2026-12-03).
- **`created_by` se guarda aparte de las versiones:** el relleno no subió versiones, así que la app lo
  escribe aunque la unidad no haya cambiado. El servidor nunca lo cambia, por eso también se escribe
  en una fila con cambios sin subir, sin tocar ningún otro campo ni su `version` (2026-12-03).
- Al quitar un grupo del teléfono se borra también su historial local.

## c) Borrado de cuenta y supresión de datos personales

**Qué hay en el historial:** `actor` (id de la cuenta, sin FK), los `snapshot` (filas del grupo:
nombres de miembros, títulos, notas, montos, y el `user_id` de los miembros vinculados) y la hora.
No hay correos ni datos del perfil.

**Al borrar la cuenta (sin cambios de comportamiento):**

1. Los grupos que nadie más usa se borran enteros, con su historial (cascada ya permitida, 4a/4b).
2. En los grupos compartidos, el perfil desaparece. `actor`, `created_by` y los `user_id` de los
   `snapshot` quedan como un uuid que ya no apunta a nadie (seudónimo): no hay forma de llegar al
   correo de la persona.
3. Sus movimientos quedan **sin creador efectivo**: nadie tiene ese uuid, así que solo los edita el
   dueño (punto 4).
4. Su miembro sigue en el grupo, sin cuenta y con su nombre, porque los gastos y saldos de los demás
   dependen de él. El historial lo sigue nombrando así.

**Por qué se conserva:** el registro protege a los demás miembros (quién cambió qué en una cuenta
compartida). Borrar las entradas de una persona permitiría borrar el rastro de un abuso, que es justo
lo que el punto 2 quiere evitar.

**Si la persona pide suprimir su nombre:** el operador corre `private.redact_member_name` con un
reemplazo neutro («Persona eliminada» / «Deleted person»). Cambia el nombre en el miembro y en los
`snapshot` de ese miembro, y deja una entrada `redact` en el historial. La app muestra el nombre
nuevo en todas partes, porque nombra a los miembros por su fila actual. Los títulos y notas libres no
se tocan de forma automática. Si contienen el nombre, el dueño los edita.

**Pasos del operador** (no se corre en esta fase): `supabase db query --linked` con
`begin; select private.redact_member_name('<id>', 'Persona eliminada'); commit;`. Se anota en
`design/fase-4c/supresion.md`: fecha, motivo y el id, nunca el nombre anterior.

> No es asesoría legal. Antes de publicar, la política de privacidad debe decir que el historial de
> un grupo compartido se conserva para los demás miembros y cómo pedir la supresión del nombre.

## d) La app

**Permisos en el cliente** (`src/domain/permissions.ts`, funciones puras con TDD): `canEditMovement`,
`canRenameMember` y `canChangeWhoIAm`. Reciben el usuario local, si es dueño y el `created_by`. Un
grupo sin filas de acceso en el teléfono (recién creado sin conexión) cuenta como propio si
`groups.created_by` es el usuario local. Un movimiento con `created_by` nulo que todavía no se subió
es del usuario local.

Los repositorios (`expenses`, `transfers`, `members`) lanzan `NOT_ALLOWED` con la misma regla, así el
cambio ni siquiera se guarda sin conexión. Es comodidad: el servidor decide.

**Pantallas:**

- **Detalle de un movimiento:** «Lo anotó Ana» (o «Lo anotaste tú»). Sin permiso, **Editar** y
  **Eliminar** no se muestran. En su lugar, una línea dice «Solo Ana o el dueño del grupo pueden
  cambiarlo», con un «?» (tema `movementPermissions`). Un movimiento eliminado se abre de solo lectura
  desde el historial, con **Restaurar** si hay permiso.
- **Ajustes del grupo, miembros:** el lápiz de renombrar solo aparece en los miembros permitidos.
- **Quién eres:** en un grupo compartido, si no eres dueño y ya elegiste, la sección dice «Elegiste a
  Ana al unirte. Para cambiarlo, sal del grupo y vuelve a unirte con un enlace nuevo.», con un «?»
  (tema `whoAmILocked`).
- **Historial** (ruta `app/(app)/groups/[groupId]/history.tsx`, botón en la cabecera del grupo): la
  lista de más nueva a más vieja, agrupada por día. Ejemplos: «Ana anotó «Cena» · 45,00 USD», «Beto
  cambió el monto de «Cena» de 45,00 a 0,00 USD», «Ana eliminó «Taxi»», «El dueño cambió el nombre de
  Carlos a Charly», «Diego se unió al grupo». Al abrirla baja lo nuevo (`group_history` desde el
  último `id`, hasta 10 páginas). Sin conexión muestra lo guardado con un aviso. Tocar una entrada de
  un movimiento abre su detalle. Tiene un «?» (tema `history`): nadie puede borrarlo, ni el dueño.
- **Textos:** todo en `es` y `en`, con la prueba de paridad que ya existe. Los temas de ayuda nuevos
  van al catálogo `HELP_TOPICS`. `help.whoAreYou` (al unirse) suma una frase: después solo se cambia
  saliendo y volviendo a unirse.

## e) Despliegue y reversa

**Orden:**

1. 🔒 **Push n.º 1** (`…_permisos.sql`): columna y relleno, triggers, `can_edit_movement`, reglas de
   miembros, `sync_push_run` con v1 y v2, `group_history` y `redact_member_name`. Es aditiva: la app
   de la 4b sigue funcionando y desde ese momento ya no puede editar lo ajeno (con
   `failed / forbidden`). Antes: pgTAP en verde y aprobación. Después: `check:data-api`.
   - 🔒 **Push n.º 1b** (`…_historial_lineas.sql`): `group_history` compara las líneas por contenido.
     Lo aplica el usuario antes de probar la app; después, `check:data-api`.
2. Build de desarrollo con EAS para los dos teléfonos. Prueba con dos cuentas.
3. 🔒 **Push n.º 2** (`…_retirar_sync_push_v1.sql`): solo con los dos teléfonos en el build nuevo.

**Reversa:**

- **App:** volver al build anterior. Funciona contra el servidor del push n.º 1 mientras exista la v1.
- **Permisos (interruptor):** toda la regla pasa por `private.can_edit_movement` y por una función
  igual para los nombres, `private.can_rename_member`. Una migración de una línea que las redefina
  como `can_access_group(g)` devuelve el comportamiento de la 4b sin tocar datos ni la app. La
  columna, el historial y `sync_push_v2` se quedan (son inofensivos).
- **«Soy yo»:** su regla vive en `private.can_unlink_self`, con el mismo interruptor.
- **Push n.º 2:** se revierte volviendo a crear `sync_push` desde el repositorio (es un envoltorio de
  `sync_push_run`).
- **Relleno de `created_by`:** no se revierte. Es un dato nuevo que no cambia nada que ya existiera.

## f) Pruebas

**pgTAP** (`supabase/tests/database`):

- **`016-permisos`** (casos de ataque, tres cuentas: A dueña, B miembro, C ajena):
  - B edita, elimina o restaura un gasto de A, o cambia sus pagadores o partes: `not_allowed` con
    v2 y `forbidden` con v1. La fila y el historial no cambian;
  - B edita y elimina lo suyo, y A edita y elimina lo de B: se aplica, y el historial guarda el
    `actor` correcto;
  - un envío sin cambios sobre lo ajeno se acepta sin escribir;
  - `not_allowed` gana a un conflicto (base vieja sin permiso);
  - B expulsada edita su propio gasto: `forbidden` (sin acceso). Vuelve con otro enlace: recupera
    el permiso;
  - el dueño sale y otra cuenta pasa a ser dueña: la nueva modera y la vieja ya no tiene acceso;
  - la creadora borra su cuenta: su gasto solo lo edita el dueño;
  - movimiento sin creador (relleno nulo): solo el dueño;
  - `created_by` en `data` da `SMINV`; un `insert` o `update` directo de `created_by` falla (guardia
    o privilegio de columna); el trigger pisa un `created_by` falso;
  - identidad: los claims de una cuenta sin acceso no sirven para nada, y `anon` no ejecuta
    `sync_push_v2` ni `group_history`;
  - segunda barrera: un `UPDATE` como `authenticated` con la marca de `sync_push` puesta, saltándose
    `sync_apply_*`, lo frena `check_movement_edit`.
- **`017-nombres`**: B renombra a Ana (sin cuenta): `not_allowed`; B renombra a su propio miembro:
  aplicado; A renombra a cualquiera: aplicado; B se desvincula: `not_allowed`; B, sin miembro, se
  vincula una vez y se renombra en el mismo envío: aplicado; A se cambia de «soy yo»: aplicado; el
  atajo completo (vincular, renombrar, desvincular) se corta en el tercer paso.
- **`018-historial`**: `group_history` solo para cuentas con acceso; páginas y `has_more`; topes de
  `p_limit`; `actor_member_id` después de salir o borrar la cuenta; `changes` con valor anterior y
  nuevo; nunca devuelve `actor`, `notes` ni `snapshot`. `change_log` sigue rechazando `UPDATE`,
  `DELETE` y `TRUNCATE` (como `authenticated`, `service_role` y `postgres`). `redact_member_name`
  sin `EXECUTE` para los roles de la API; cambia solo `display_name` de ese miembro y agrega `redact`;
  sin la marca, el trigger lo rechaza.
- **Relleno:** idempotente; toma la primera entrada `create`; no cambia `version` ni `change_seq`.
- **Se ajustan:** `001-estructura`, `006-privilegios`, `008-sync-push` (cuenta dueña donde haga
  falta), `009-historial`, `011-borrar-cuenta` y `012-acceso`.
- **`check:data-api`:** `anon` sin `sync_push_v2` ni `group_history` (`42501`); `authenticated` llama
  a `group_history` de un grupo ajeno y recibe una lista vacía; un JWT con la firma alterada da 401.

**Jest:**

- `permissions` (dominio, TDD): cada regla y cada caso borde.
- `wire`: `not_allowed` y el esquema de `group_history` con sus topes.
- Motor contra PGlite con A y B en dos teléfonos: B edita sin conexión un gasto de A, sincroniza y
  recibe `not_allowed`; el gasto vuelve al de A y el borrador guarda lo de B. Lo mismo al eliminar,
  restaurar y renombrar. La v1 responde `forbidden`. La descarga completa después de la migración 0006
  trae `created_by`.
- Migración 0006: columnas, CHECK nuevo, cursores en 0, borradores y cambios sin subir conservados.
- Descarga completa: `created_by` llega a lo ya descargado sin pisar lo que está sin subir, y quien
  fue expulsado justo antes ve su grupo en solo lectura.
- Repositorios: `NOT_ALLOWED` en editar, eliminar, restaurar, renombrar y «soy yo».
- Pantallas con RNTL: acciones ocultas sin permiso, «Lo anotó…», el aviso y la revisión de un
  borrador `not_allowed`, el historial (vacío, sin conexión, una página, cada tipo de entrada) y los
  «?» nuevos.

**En el teléfono, al cierre:** el S24 con A (dueña) y el Poco con B. B no ve **Editar** en un gasto
de A, y A edita uno de B. B edita sin conexión un gasto suyo mientras A, la dueña, lo elimina; al
reconectar, B ve el aviso y su borrador. El historial en los dos. B intenta cambiar «soy yo». Modo
oscuro y TalkBack.

## Fuera de alcance

- Realtime (Fase 4d).
- Permisos sobre ajustes del grupo (nombre, moneda, archivar) y categorías: hoy los cambia cualquier
  miembro. Queda anotado en la revisión de seguridad.
- Transferir el rol de dueño a mano.
- Suprimir nombres dentro de títulos y notas libres.
- Purgar `change_log` (crece con el grupo y se borra con él).
