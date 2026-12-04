# Fase 4c — Revisión de seguridad

## Revisión del diseño (2026-12-03)

### Alcance y método

`diseno.md` y `plan.md` de la 4c, antes de escribir código. Se revisaron contra el código real del
servidor, porque la revisión del diseño no sirve si el diseño se apoya en supuestos falsos:

- `change_log` y su trigger (`20261016090000_sync_push.sql`);
- la guardia `stamp_sync_row` (`20261014093549_sincronizacion_base.sql`);
- los privilegios de columna de `authenticated` (`20261013143100_privilegios_authenticated.sql`);
- `check_member_link`;
- las versiones vigentes de `sync_apply_*` y `sync_push` (`20261018110000_cupos.sql`);
- el borrado de cuenta (`20261018090000_acceso_membresia.sql`).

Del cliente: el contrato de red (`src/db/sync/wire.ts`) y el camino de los rechazos
(`src/db/sync/outbox.ts`).

Preguntas: quién puede cambiar un movimiento o un miembro por cada vía (RPC, REST directo, GraphQL,
triggers), qué pasa con una app sin actualizar, qué queda en el historial y quién lo puede alterar.

**Resultado: sin hallazgos críticos ni altos en el diseño.** Dos medios y un bajo ya se corrigieron
dentro del diseño (P1, P2 y P3). Tres riesgos quedan aceptados con su contrapeso. Hay cuatro
observaciones fuera de alcance.

### Corregidos en el diseño

| Id  | Sev.  | Hallazgo                                                                                                                                                  | Corrección                                                                                                                                                                                                                             |
| --- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | Media | La regla del punto 3 (cada cuenta renombra a su miembro) se podía saltar: vincularse como «soy yo» a una persona sin cuenta, renombrarla y desvincularse. | Una cuenta que no es dueña no puede desvincularse por `sync_push` (`can_unlink_self`). El tercer paso falla, y quien lo intenta queda vinculado a esa persona y en el historial. Decisión del usuario del 2026-12-03. Prueba en `017`. |
| P2  | Media | Un motivo de rechazo nuevo en `sync_push` rompería la respuesta entera en la app de la 4b (`z.enum` estricto): toda su sincronización quedaría en error.  | `sync_push_v2` para el motivo nuevo. La v1 aplica las mismas reglas y responde `failed / forbidden`, que la app vieja ya entiende. La barrera no depende de la versión de la app.                                                      |
| P3  | Baja  | La segunda barrera en la tabla solo miraba `UPDATE`. Insertar un pagador o una parte nuevos en un gasto ajeno también lo edita.                           | `before insert or update` en `expense_payers` y `expense_splits`, que además rechaza mover una línea a otro gasto.                                                                                                                     |

### Comprobado en el código (sin cambios necesarios)

- **REST y GraphQL directos:** `authenticated` tiene `INSERT` y `UPDATE` de columna en las tablas de
  grupo, pero `stamp_sync_row` rechaza toda escritura sin la marca de `sync_push`. Desde la revisión
  4a (S2), esa marca dura solo lo que dura la llamada. Las reglas nuevas en `sync_apply_*` cubren
  todas las vías de escritura de la API. El trigger `check_movement_edit` cubre un error futuro dentro
  de esas funciones.
- **Identidad:** el creador sale de `auth.uid()` (el JWT que verifica PostgREST), nunca del cliente.
  `sync_keys` rechaza una clave `created_by` en `data`, `stamp_movement_creator` pisa cualquier valor
  y `created_by` no está entre las columnas que `authenticated` puede actualizar. Un JWT alterado no
  llega a Postgres (401 en PostgREST). Se suma a `check:data-api`.
- **Ex miembros:** sin acceso activo, RLS les oculta la fila y `can_edit_movement` exige
  `can_access_group`. Un creador expulsado no edita lo suyo hasta volver con un enlace nuevo, y
  `remove_access` revoca los vigentes (I1 de la 4b).
- **Historial:** `change_log` sigue sin `UPDATE`, `DELETE` ni `TRUNCATE` para la API, y su trigger
  los rechaza para todos. `group_history` es `security invoker`: lo filtra la RLS de `change_log`.
  Nunca devuelve el id de la cuenta (`actor`), las notas ni el `snapshot` completo.

### Riesgos aceptados

| Id  | Sev. | Riesgo                                                                                                                  | Contrapeso                                                                                                                                                                                                                                                             |
| --- | ---- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Baja | El dueño puede editar o eliminar cualquier movimiento: un dueño malicioso puede abusar.                                 | Cada cambio queda en el historial con su nombre y todos lo ven. La alternativa (nadie modera) deja sin salida un movimiento cuyo creador se fue.                                                                                                                       |
| R2  | Baja | Cualquier miembro puede **crear** un movimiento falso que afecte el saldo de otros.                                     | El creador queda registrado y visible («Lo anotó…» e historial), y el dueño lo elimina. Restringir crear rompería el uso normal.                                                                                                                                       |
| R3  | Baja | Durante la transición, la app de la 4b guarda en el teléfono un cambio sin permiso que nunca sube («no se pudo subir»). | No se pierde nada y los demás no lo ven. Se cierra al actualizar los dos teléfonos y retirar la v1 (push n.º 2). Solo afecta a las cuentas de prueba.                                                                                                                  |
| R4  | Baja | La supresión de nombres es una excepción a «solo agregar».                                                              | Solo la corre `postgres`, con una marca de transacción. Solo cambia `snapshot`, deja una entrada `redact`, no tiene `EXECUTE` para ningún rol de la API, y cada uso se anota en `supresion.md`. pgTAP prueba que, sin la marca o tocando otra columna, sigue fallando. |
| R5  | Info | `private.backfill_movement_creators` desactiva un trigger mientras corre.                                               | Sin `EXECUTE` para nadie y dentro de la transacción de la migración (si falla, los triggers vuelven a estar activos). Es idempotente.                                                                                                                                  |
| R6  | Info | `group_history` muestra a quien se une después los movimientos eliminados y los nombres anteriores.                     | Es información del propio grupo, como la lista de movimientos. Las notas no viajan.                                                                                                                                                                                    |

### Datos personales

El historial guarda nombres de miembros (elegidos dentro del grupo), contenido de los movimientos y
el id de la cuenta que hizo cada cambio. No guarda correos ni datos del perfil. Al borrar una cuenta:

- los grupos que nadie más usa se borran enteros;
- en los compartidos, los ids quedan huérfanos (seudónimos) y el nombre del miembro sigue, porque es
  parte de las cuentas de los demás.

La supresión del nombre se hace a pedido, con el procedimiento auditado (diseño, sección c). No es
asesoría legal: antes de publicar, la política de privacidad debe explicarlo.

### Fuera de alcance, a la vista

| Id  | Sev.  | Observación                                                                                                                                                                                                     | Qué hacer                                                                                                |
| --- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| O1  | Media | Ajustes del grupo (nombre, moneda, color, archivar) y categorías: los cambia cualquier miembro. Archivar deja el grupo de solo lectura para todos.                                                              | Fase posterior: los ajustes y archivar, solo el dueño. Anotado en los pendientes de CLAUDE.md al cerrar. |
| O2  | Baja  | Borrar un miembro sin cuenta: la app exige saldo cero, pero el servidor no lo comprueba. Un cliente modificado podría borrar a alguien con saldo (sus movimientos se quedan y el miembro aparece como borrado). | Revisarlo junto con O1. Si se agrega, que sea con `rejected` y borrador.                                 |
| O3  | Info  | Pendientes que siguen de la 4a: C6, K2, K3 y pg_graphql.                                                                                                                                                        | Sin cambios.                                                                                             |
| O4  | Info  | Si algún día se suma un servicio de reportes de errores, los argumentos de `sync_push_v2` llevan datos de los movimientos.                                                                                      | Excluirlos, como los de las invitaciones (4b).                                                           |

### Para el cierre de la fase

En el cierre se repite la revisión con `detect_changes` y la skill `security-code-review` sobre el
código real (tareas 7 y 15 del plan). Se confirma que el `current_user` dentro de
`redact_member_name` es el esperado en el remoto (tarea 6) y que pgTAP cubre cada caso de ataque de
`016` a `018`.

## Push n.º 1: servidor (2026-12-03)

### Alcance y método

`detect_changes` contra `main`: 17 archivos. De ellos, el código del servidor es solo
`supabase/migrations/20261204090000_permisos.sql`; además cambian `scripts/check-data-api.mjs` y las
pruebas pgTAP (000, 001, 002, 006, 011, 012, 016, 017 y 018). No hay dependencias nuevas
(`package.json` sin cambios) ni secretos en el diff. Revisión manual con la skill
`security-code-review` (A01, A04, A05, A09), trazando cada vía de escritura (`sync_push`,
`sync_push_v2`, REST directo, triggers, RPC `SECURITY DEFINER`). Evidencia: `npm run test:db:local`,
842 pruebas en verde.

**Resultado: sin hallazgos críticos, altos ni medios.** Dos bajos (B1 y B2), uno a verificar en el
remoto (V1) y una diferencia con el plan (D1).

### Comprobado

| Qué                             | Cómo se cumple                                                                                                                                                                                                                                                                       | Prueba                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| Un miembro no cambia lo ajeno   | `can_edit_movement` en `sync_apply_expense` y `sync_apply_transfer`, antes de comparar la versión: editar, eliminar, restaurar, pagadores y partes dan `not_allowed` (v2) o `forbidden` (v1), sin escribir la fila ni el historial                                                   | `016`, sección 3        |
| El dueño modera                 | Edita y elimina lo de otros; el historial guarda su `actor`                                                                                                                                                                                                                          | `016`                   |
| Ex miembro y creadora que salió | Sin acceso, RLS oculta la fila y la respuesta es `not_found` (D1); al volver con un enlace recupera el permiso                                                                                                                                                                       | `016`                   |
| Identidad                       | `created_by` lo pone `stamp_movement_creator` con `auth.uid()`; en los datos da `invalid/created_by`; `authenticated` no tiene `UPDATE` de esa columna; un `sub` ajeno al grupo no ve ni edita nada; sin `sub` no hay sesión; un JWT con la firma alterada da 401 (`check:data-api`) | `016`, secciones 1 y 5  |
| Segunda barrera                 | `check_movement_edit` frena una escritura con la marca de `sync_push` puesta que se salte `sync_apply_*` (también al insertar líneas en un gasto ajeno)                                                                                                                              | `016`, sección 4; `002` |
| Nombres y «soy yo»              | `can_rename_member` y `can_unlink_self`; el atajo vincular-renombrar-desvincular se corta                                                                                                                                                                                            | `017`                   |
| Historial                       | `group_history` es `SECURITY INVOKER` (RLS de `change_log`), con tope de 200 y sin `actor`, `snapshot` ni notas                                                                                                                                                                      | `018`                   |
| Supresión                       | `redact_member_name` sin `EXECUTE` para `anon`, `authenticated` ni `service_role`; el trigger de solo agregar acepta solo ese `UPDATE` (postgres, marca, solo `snapshot`)                                                                                                            | `018`                   |
| Privilegios                     | Cada función nueva con `revoke all` y `grant execute` exacto; `006` lo comprueba con `set_eq`                                                                                                                                                                                        | `001`, `006`            |
| Borrar la cuenta                | Los movimientos de la cuenta borrada conservan su `created_by` (huérfano) sin cambiar versión ni `change_seq`                                                                                                                                                                        | `011`                   |

### Hallazgos

| Id  | Sev. | Hallazgo                                                                                                                                                                                                                                                                                                                                                                                                                    | Estado                                                                                                                                                                                                             |
| --- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| B1  | Baja | `change_log` sigue legible por REST para los miembros del grupo (privilegio `SELECT` y RLS de la 4a): ahí están `actor` y los `snapshot` completos (notas, `user_id`, y ahora `created_by`). `group_history` no los devuelve, pero un cliente modificado puede leer la tabla. No es nuevo ni da acceso a otros grupos: los ids de cuenta ya se ven en `group_access` y las notas en `expenses`. La app no lee `change_log`. | **A decidir.** Cerrarlo pide pasar `group_history` a `SECURITY DEFINER` con `can_access_group` explícito y revocar el `SELECT` de `change_log`. Propuesta: hacerlo en el push n.º 2, junto con el retiro de la v1. |
| B2  | Baja | `history_member` busca, por cada entrada sin vínculo actual, la última entrada del miembro en `change_log` (filtro sobre `jsonb`). Con 200 entradas y un historial grande puede ser lento.                                                                                                                                                                                                                                  | Aceptado por ahora (cupos de la 4b). Si se nota, resolver el actor una vez por cuenta dentro de `group_history`.                                                                                                   |

### A verificar

| Id  | Qué                                                                                                                                                                                       | Cómo                                                                          |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| V1  | Que dentro de `redact_member_name` (`SECURITY DEFINER`) `current_user` sea `postgres` en el remoto, como en local. Si fuera otro rol, la supresión fallaría (no se abriría ningún hueco). | Antes del primer uso real, en una rama de pruebas o con `begin; … rollback;`. |

### Diferencia con el plan

- **D1:** el plan esperaba `forbidden` para un ex miembro; el servidor responde `not_found`, porque
  RLS le oculta la fila. Es más estricto (no revela que la fila existe) y no escribe nada.

## Revisión final (tarea 15, 2026-12-04)

### Alcance y método

Diff completo del PR #9 contra `main` (97 archivos), con ojos nuevos y la skill
`security-code-review`. Se leyeron las dos migraciones del servidor (`20261204090000_permisos.sql` y
`20261204100000_historial_lineas.sql`) y, para buscar caminos que no pasen por la regla, todas las
funciones que escriben en `expenses`, `transfers`, sus líneas, `group_members` y `change_log`
(`grep` sobre `supabase/migrations`): solo las `sync_apply_*` vigentes escriben movimientos, y
`accept_invitation`, `release_access` (por `leave_group` y `remove_access`) y `redact_member_name`
tocan miembros o historial. Del cliente: migración 0006, `apply.ts`, `pull.ts`, `outbox.ts`
(`applyRejected`), `remote.ts`, los repositorios con permisos, el historial local y las pantallas
que ocultan acciones. Sin dependencias nuevas (`package.json` sin cambios), sin `logger` ni
`console` nuevos y sin secretos en el diff.

Evidencia, antes del commit: `npx tsc --noEmit` sin errores, `npm run lint` limpio, Jest 144 suites
y 1801 pruebas en verde, `npm run test:db:local` 860 pruebas pgTAP en verde.

**Resultado: sin hallazgos críticos, altos ni medios, y nada que corregir en el código.** Dos bajos de
diseño (F1 y F2) quedan para decidir y hay dos observaciones informativas. B1, B2 y V1 siguen
como estaban.

### Comprobado

| #   | Pregunta                                                     | Resultado                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | ¿Algún camino edita, elimina o restaura un movimiento ajeno? | No. v1 y v2 comparten `sync_push_run`, y `sync_apply_expense` y `sync_apply_transfer` llaman a `can_edit_movement` en toda fila existente con cambios, antes de la versión base (eliminar y restaurar son el campo `deleted`). REST y GraphQL directos los frena `stamp_sync_row` (sin la marca de `sync_push`, que un cliente no puede poner), y `check_movement_edit` repite la regla en la tabla y en las líneas. Ninguna RPC `SECURITY DEFINER` escribe movimientos. Borrar el grupo entero ya era solo del dueño (`sync_apply_group`). |
| 1   | ¿Alguien escribe `created_by`?                               | No. `stamp_movement_creator` lo pisa al insertar y lo conserva al actualizar para `authenticated` y `anon`; `sync_keys` rechaza la clave; no está en los `UPDATE` de columna de `authenticated`. El dueño sale de `group_access`, que solo cambian funciones `SECURITY DEFINER`: crear un miembro con `role = 'owner'` no da el rol.                                                                                                                                                                                                        |
| 1   | ¿Alguien toca `change_log`?                                  | No por la API: sin `UPDATE`, `DELETE` ni `TRUNCATE`, y `reject_change_log_edit` solo deja pasar un `UPDATE` de `postgres` con la marca de supresión que cambie solo `snapshot`.                                                                                                                                                                                                                                                                                                                                                             |
| 2   | ¿`group_history` devuelve ids de cuenta o notas?             | No. Devuelve `actor_member_id` (un miembro), `label` y `changes` de listas cerradas sin `notes`, `user_id` ni `snapshot`; `fields` son solo nombres. `entity_id` de una entrada `access` es el id de la fila de acceso, no el de la cuenta.                                                                                                                                                                                                                                                                                                 |
| 2   | ¿La migración de líneas filtra datos de otros grupos?        | No. `history_lines` y `history_fields` son puras (`immutable`) y solo reciben snapshots que `group_history` ya leyó; cada subconsulta filtra por `group_id = l.group_id` y corre con la RLS de quien llama (`security invoker`). Sin `EXECUTE` para `anon`.                                                                                                                                                                                                                                                                                 |
| 3   | ¿Se cambia «soy yo» en un grupo compartido?                  | Por `sync_push`, no: desvincularse pide ser dueño (`can_unlink_self`), vincularse con otro miembro ya vinculado choca con `group_members_user_unique` y `check_member_link` impide tocar el vínculo de otra cuenta. `accept_invitation` no revincula a quien ya tiene acceso (vuelve antes). Salir y volver a unirse sí lo cambia: es el camino previsto, y deja abierto F2.                                                                                                                                                                |
| 4   | ¿`not_allowed` pierde datos?                                 | No. `applyRejected` lee la unidad local antes de reemplazarla por la del servidor y la guarda como borrador; si falta la fila del servidor, lanza y la transacción se deshace (el envío sigue en la cola). Lo prueba `permisos.int`.                                                                                                                                                                                                                                                                                                        |
| 4   | ¿La 0006 conserva lo pendiente?                              | Sí. No toca `sync_outbox`; copia `sync_conflicts` con todas sus columnas; `fillCreator` solo escribe `created_by`. Lo prueba `descarga-completa.int`.                                                                                                                                                                                                                                                                                                                                                                                       |
| 4   | ¿Los cursores en 0 ocultan el acceso perdido?                | No. Las filas de `sync_cursors` se conservan (solo se ponen en 0), así que el servidor sigue informando `lost`. `descarga-completa.int` prueba que el grupo pasa a solo lectura.                                                                                                                                                                                                                                                                                                                                                            |
| 5   | ¿La supresión es accesible por la Data API?                  | No. Vive en `private` (fuera de la Data API), sin `EXECUTE` para `anon`, `authenticated` ni `service_role` (`006`, `018` y `check:data-api`).                                                                                                                                                                                                                                                                                                                                                                                               |
| 5   | ¿Queda el nombre en el historial local?                      | No, una vez que baja la entrada `redact`: `redactStored` reescribe la etiqueta y quita `display_name` de `changes` en las entradas anteriores de ese miembro. Antes de bajarla, ver I1.                                                                                                                                                                                                                                                                                                                                                     |
| 6   | ¿Lo oculto en la UI está bloqueado en el servidor?           | Sí. Editar, eliminar y restaurar (`can_edit_movement`), renombrar (`can_rename_member`) y cambiar «soy yo» (`can_unlink_self`). Los repositorios repiten la regla (`NOT_ALLOWED`) solo para no guardar lo que el servidor rechazaría. `fake-history` y `test-entries` solo los importan las pruebas.                                                                                                                                                                                                                                        |
| 7   | ¿Dependencias o registros nuevos?                            | Ninguno. `HistoryError` tiene mensaje fijo, sin ids ni respuesta del servidor. `check-data-api.mjs` no imprime el token.                                                                                                                                                                                                                                                                                                                                                                                                                    |

### Hallazgos

| Id  | Sev.          | Hallazgo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Estado                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Baja (diseño) | **La moderación del dueño no es definitiva.** `can_edit_movement` deja a la creadora cambiar lo suyo siempre, así que puede restaurar el gasto falso que el dueño eliminó, o volver a poner el monto que el dueño corrigió, sin límite. R2 contaba con que «el dueño lo elimina». Hoy el único remedio que se sostiene es expulsarla (`remove_access`), y entonces deja de tener acceso. Cada vuelta queda en el historial con su nombre. Confirmado en el código; ninguna prueba lo cubre.                                                                                                                                                                                                                                                                                                                                                           | **A decidir.** (a) Aceptarlo con la expulsión como remedio y decirlo en la ayuda `movementPermissions`. (b) Que solo el dueño restaure lo que eliminó el dueño: hay que saber quién eliminó (la última entrada `delete` de `change_log` o una columna `deleted_by`) y pide migración y pruebas. Propuesta: (a) ahora y (b) junto con O1.                                                       |
| F2  | Baja (diseño) | **Salir y volver a unirse reabre el atajo de P1.** B se une eligiendo a Ana (sin cuenta), la renombra (puede: está vinculada a ella), sale con `leave_group` (que la desvincula) y vuelve a unirse eligiendo otro miembro. `leave_group` solo revoca los enlaces que creó B, así que basta un enlace del dueño que siga vigente y con usos. Rastro: el historial guarda el cambio, pero `history_member` nombra al actor por su vínculo **actual** o, si no tiene, el último. Mientras B está fuera, se lee «Ana pasó a llamarse X»; cuando vuelve, «Beto cambió el nombre de Ana a X». Además, `history_entries` guarda `actor_member_id` tal como se bajó, así que el teléfono que bajó la entrada en ese intervalo la sigue atribuyendo a Ana. La raíz es el modelo de identidad (al unirse, cualquiera elige un miembro libre, como en Tricount). | **A decidir.** (a) Aceptarlo: requiere un enlace vigente y queda en el historial. (b) Que quien no es dueño solo renombre un miembro que creó su cuenta (entrada `create` con su actor, incluido el que crea al unirse). (c) Sumar `actor_member_id` fijo en el servidor (el vínculo en el momento del cambio) para que la atribución no cambie. Propuesta: (a) ahora; (b) y (c) junto con O1. |
| I1  | Info          | La supresión llega al historial del teléfono cuando se baja la entrada `redact`, y eso pasa al abrir la pantalla «Historial» (no en cada sincronización). Hasta entonces, las entradas ya guardadas conservan el nombre anterior. Los miembros, en cambio, llegan con la sincronización normal (`redact_member_name` sube `change_seq`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Aceptado. Si hiciera falta, pedir `group_history` también al sincronizar.                                                                                                                                                                                                                                                                                                                      |
| I2  | Info          | `service_role` pasa por fuera de `stamp_movement_creator` y `check_movement_edit`, igual que por fuera de las guardias de la 4a. No está en la app y en el remoto no tiene privilegios de tabla (pendiente de CLAUDE.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Sin cambios.                                                                                                                                                                                                                                                                                                                                                                                   |

### Lo que sigue abierto de antes

- **B1** (`change_log` legible por REST para los miembros del grupo): sin cambios. Propuesta: cerrarlo
  en el push n.º 2, junto con el retiro de `sync_push` v1.
- **B2** (rendimiento de `history_member`): aceptado. F2 (c) lo resolvería de paso.
- **V1** (`current_user` dentro de `redact_member_name` en el remoto): por verificar antes del primer
  uso real.
- **O1 a O4**: sin cambios. F1 y F2 se suman a O1 para la fase de permisos de ajustes del grupo.

### No revisado

- El remoto: el estado real de los privilegios lo dice `check:data-api` después de cada push, que
  no se corrió en esta tarea (no se toca el remoto).
- El build nativo y la prueba en los dos teléfonos.
