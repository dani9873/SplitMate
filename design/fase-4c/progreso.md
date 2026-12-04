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
- [ ] Tarea 7: privilegios, revisión y push n.º 1 🔒
- [ ] Tarea 8: reglas de permiso en el dominio
- [ ] Tarea 9: contrato de red
- [ ] Tarea 10: base local (migración 0006)
- [ ] Tarea 11: motor ante `not_allowed`
- [ ] Tarea 12: `NOT_ALLOWED` en los repositorios
- [ ] Tarea 13: acciones en pantalla y ayuda
- [ ] Tarea 14: historial en la app
- [ ] Tarea 15: verificación, revisión, build y retiro de la v1 🔒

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

**Siguiente paso:** tarea 7 (privilegios, casos de ataque, revisión y dry-run del push n.º 1).
