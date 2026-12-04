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
