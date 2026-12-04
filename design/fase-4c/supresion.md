# Supresión del nombre de un miembro

Procedimiento del operador para cuando una persona pide que su nombre no siga en un grupo compartido
(`diseno.md`, sección c). El historial no se borra: se reemplaza el nombre en el miembro y en los
`snapshot` de ese miembro, y queda una entrada `redact` a nombre del equipo.

## Cuándo

- La persona lo pide por escrito (correo de soporte), e identifica el grupo y el miembro.
- Si borró su cuenta, sus grupos sin otra cuenta ya se borraron enteros. Solo hace falta en los
  grupos compartidos.

## Pasos

1. Encontrar el id del miembro, con una consulta de solo lectura (`supabase db query --linked`). No
   copiar el nombre a ningún archivo.
2. Correr la supresión como `postgres`, en una transacción:

   ```sql
   begin;
   select private.redact_member_name('<id del miembro>', 'Persona eliminada');
   commit;
   ```

   En inglés, el reemplazo es `Deleted person`. Va de 1 a 80 caracteres.

3. Comprobar que `public.change_log` tiene la entrada `redact` del miembro y que su
   `group_members.display_name` es el reemplazo.
4. Anotar la supresión en la tabla de abajo: fecha, motivo e id. **Nunca el nombre anterior.**

## Qué no hace

- No toca títulos ni notas libres. Si contienen el nombre, el dueño del grupo los edita desde la app.
- No borra entradas del historial ni cambia quién hizo cada cambio.

## Registro

| Fecha | Motivo | Id del miembro |
| ----- | ------ | -------------- |
