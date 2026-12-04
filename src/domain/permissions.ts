// Permisos del cliente en un grupo (Fase 4c). Solo ocultan y evitan lo que el servidor rechazaría:
// la barrera real son sus funciones (`private.can_edit_movement`, `can_rename_member` y
// `can_unlink_self`).

export interface PermissionContext {
  /** Usuario local; nulo si todavía no hay perfil. */
  readonly localUserId: string | null;
  /** Dueño activo del grupo (o creador de un grupo sin filas de acceso en el teléfono). */
  readonly isOwner: boolean;
  /** Hay otra cuenta con acceso activo además de la local. */
  readonly shared: boolean;
}

function isLocalUser(ctx: PermissionContext, userId: string | null): boolean {
  return userId !== null && userId === ctx.localUserId;
}

/** Editar, eliminar o restaurar un movimiento: quien lo anotó o el dueño. */
export function canEditMovement(ctx: PermissionContext, createdBy: string | null): boolean {
  return ctx.isOwner || isLocalUser(ctx, createdBy);
}

/** Cambiar el nombre de un miembro: el dueño, o la cuenta vinculada a él. */
export function canRenameMember(ctx: PermissionContext, memberUserId: string | null): boolean {
  return ctx.isOwner || isLocalUser(ctx, memberUserId);
}

/** «Soy yo»: en un grupo compartido, quien no es dueño elige una sola vez. */
export function canChangeWhoIAm(ctx: PermissionContext, hasLinkedMember: boolean): boolean {
  return ctx.isOwner || !ctx.shared || !hasLinkedMember;
}
