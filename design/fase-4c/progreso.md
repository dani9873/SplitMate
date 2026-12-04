# Fase 4c: progreso

Rama `fase-4c-permisos`. Diseño en `diseno.md` y tareas en `plan.md`.

- [x] Diseño, plan y revisión de seguridad del diseño (2026-12-03)
- [x] Aprobación del usuario (2026-12-03: tareas 1 a 7, servidor)
- [x] Tarea 1: columna `created_by`, relleno y trigger del creador
- [x] Tarea 2: permiso sobre movimientos y `sync_push_v2`
- [x] Tarea 3: segunda barrera en la tabla
- [x] Tarea 4: nombres de miembros y «soy yo»
- [x] Tarea 5: `group_history`
- [x] Tarea 6: supresión del nombre (operador)
- [x] Tarea 7: privilegios, revisión y dry-run del push n.º 1 (el `db push` lo aplica el usuario) 🔒
- [x] Tarea 8: reglas de permiso en el dominio
- [x] Tarea 9: contrato de red
- [x] Tarea 10: base local (migración 0006)
- [x] Tarea 11: motor ante `not_allowed`
- [x] Tarea 12: `NOT_ALLOWED` en los repositorios
- [x] Tarea 13: acciones en pantalla y ayuda
- [x] Tarea 7b: pagadores y partes del historial por contenido (migración sin aplicar) 🔒
- [x] Tarea 14: historial en la app
- [ ] Tarea 15: verificación, revisión, build y retiro de la v1 🔒
  - [x] Revisión de seguridad final (2026-12-04, `revision-seguridad.md`, «Revisión final»): sin
        hallazgos críticos, altos ni medios; F1 y F2 (bajos, de diseño) quedan para decidir
  - [ ] Pushes del servidor (n.º 1 si falta y n.º 1b) y `check:data-api` (los aplica el usuario)
  - [ ] Build de EAS y prueba en los dos teléfonos
  - [ ] Push n.º 2: retiro de `sync_push` v1 (y B1, si se aprueba)

## Diferencias con el plan

- Los triggers del relleno se llaman `expenses_sync_stamp` y `transfers_sync_stamp` (el plan suponía
  `expenses_stamp`).
- Los ayudantes de pgTAP son `tests.autenticar_como`, `tests.mut`, etc. (el plan usaba nombres en
  inglés). `crear_mundo` ahora fija el creador de cada movimiento (Cena y Café: Ana; Luz: Caro;
  transferencia de viaje: Beto).
- Un ex miembro (o la creadora que salió) recibe `failed/not_found`, no `forbidden`: RLS le oculta
  la fila y `sync_apply_*` responde «no existe». No escribe nada y no revela que la fila existe.
- Un gasto eliminado se envía con `payers` y `splits` vacíos (regla de la 4a); restaurar vuelve a
  mandar las líneas.
- `002-ajeno-y-miembro` probaba que un miembro editaba y borraba un gasto ajeno (comportamiento de
  la 4b). Ahora prueba lo contrario y que sí edita lo que anotó él.
- `012-acceso` probaba que un miembro desvinculaba su propio «soy yo» (4b). Con la decisión del
  2026-12-03 ahora recibe `forbidden` (v1) y su miembro, que sigue vinculado, no se borra.
- `group_history` usa tres funciones de apoyo en `private` (`history_member`, `history_changes`,
  `history_label`), con `EXECUTE` solo para `authenticated`. La primera entrada de una entidad no
  trae `changes` (no hay anterior con qué comparar). Las entradas `access` llevan en `label` el
  miembro de la cuenta afectada y su rol.
- `compartir.int` (motor contra PGlite con las migraciones del servidor) tenía tres pruebas en las
  que B editaba un gasto de A. Ahora B edita un gasto que anotó él (y A, dueña, lo modera). Lo
  detectó el CI: en las tareas 2 a 6 no se corrió Jest antes del commit, solo pgTAP, typecheck y
  lint. Desde aquí se corre todo.

## Dry-run del push n.º 1 (2026-12-03)

`npx supabase@2.120.0 db push --dry-run`: solo `20261204090000_permisos.sql` por aplicar. El dry-run no
ejecuta SQL; el conteo salió de una consulta de solo lectura (`db query --linked`, un `SELECT`) con
la misma regla del relleno: 9 gastos y 5 transferencias, los 14 con entrada `create` en
`change_log`; **0 quedan sin creador** y ninguno es de una cuenta borrada. El aviso de la migración
debería decir «14 movimientos con creador desde el historial; 0 quedan sin creador».

## Desajustes del plan con el código (2026-12-03, antes de las tareas 10 y 11)

1. **La descarga completa no traería `created_by`.** `applyUnit` (`src/db/sync/pull.ts`) deja igual
   toda unidad cuya versión del servidor no subió, y el relleno del servidor no sube versiones. Con el
   plan tal cual, los movimientos ya descargados quedarían sin creador y un miembro no podría cambiar
   los suyos. Propuesta: escribir `created_by` aparte de las versiones (el servidor nunca lo cambia),
   también en filas con cambios sin subir, sin tocar `version`.
2. **Borrar `sync_cursors` pierde el aviso de acceso perdido.** El servidor calcula `lost` a partir de
   los cursores que recibe: un grupo del que se expulsó a la cuenta justo antes de actualizar nunca
   quedaría de solo lectura. Propuesta: dejar las filas con `cursor = 0` y la ronda en curso borrada.
3. **La revisión de borradores no muestra «solo Descartar».** Hoy un `not_allowed` ofrecería «Abrir
   formulario», «Borrar ahora» o «Usar la mía», que volverían a fallar. Además, la tarjeta de un
   movimiento solo muestra el título: con solo «Descartar», lo escrito no se ve.

Aprobado el 2026-12-03: las propuestas 1 y 2, y «Descartar» + «Anotar como nuevo» (abre el formulario
precargado y no guarda solo). También: un movimiento sin creador que no se ha subido es del usuario
local, el aviso de «soy yo» lleva su texto y quitar un grupo del teléfono borra su historial. La 0006
se generó con `drizzle-kit generate` y se editó a mano, como la 0005. La prueba de la 0005 ahora
migra solo hasta la 0005.

Desajuste antes de la 14 (2026-12-03): `change_log.fields` marca `payers` y `splits` en cada edición,
porque la app crea líneas nuevas y el servidor las compara por id. Conservar los ids en la app se
probó y se deshizo: la descarga incremental solo manda lo que cambió y el otro teléfono perdía las
líneas conservadas. Elegido por el usuario: arreglo en `group_history` (migración
`20261204100000_historial_lineas.sql`, **pendiente de `db push`**; 860 pgTAP en verde en local). Si
además cambió el total, nombra pagadores o reparto solo cuando cambian las personas o sus partes.

Diferencias de la 14 con el plan: `fetchNew` devuelve `{ entries, hasMore }` (la pantalla ofrece
«Cargar más»); una entrada `redact` borra también el nombre anterior de lo ya guardado en el teléfono;
quien se renombra a sí mismo se lee «Carlos pasó a llamarse Charly» y, si lo hace otra persona, «Ana
cambió el nombre de Carlos a Charly».

**Siguiente paso:** el usuario decide F1 y F2 de la revisión final (propuesta: aceptarlos ahora y
revisarlos con O1), aplica los pushes del servidor (`npx supabase@2.120.0 db push`) y corre
`npm run check:data-api`, pide el build de EAS y prueba en los dos teléfonos. Después, el push n.º 2
(retiro de `sync_push` v1). Sin merge del PR #9 hasta entonces.
