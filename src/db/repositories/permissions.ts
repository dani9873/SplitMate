import { and, eq, isNull } from 'drizzle-orm';

import { canEditMovement, type PermissionContext } from '@/domain';

import { groupAccess, groups } from '../schema';
import { ruleViolation } from './errors';
import { readLocalUser } from './profile';
import type { AppDatabase } from './types';

/**
 * Qué puede cambiar la cuenta de este teléfono en un grupo (Fase 4c). Solo evita guardar lo que el
 * servidor rechazaría: la barrera real es el servidor.
 */
export function readPermissionContext(db: AppDatabase, groupId: string): PermissionContext {
  const localUserId = readLocalUser(db)?.id ?? null;
  const access = db
    .select({
      userId: groupAccess.userId,
      role: groupAccess.role,
      deletedAt: groupAccess.deletedAt,
    })
    .from(groupAccess)
    .where(eq(groupAccess.groupId, groupId))
    .all();
  const active = access.filter((row) => row.deletedAt === null);
  // Un grupo recién creado, sin filas de acceso todavía, es de quien lo creó. Sin perfil local no hay
  // cuenta ni nada sincronizado: no hay a quién restringir.
  const isOwner =
    access.length > 0
      ? active.some((row) => row.userId === localUserId && row.role === 'owner')
      : localUserId === null ||
        db
          .select({ id: groups.id })
          .from(groups)
          .where(
            and(
              eq(groups.id, groupId),
              eq(groups.createdBy, localUserId),
              isNull(groups.deletedAt),
            ),
          )
          .get() !== undefined;
  return { localUserId, isOwner, shared: active.some((row) => row.userId !== localUserId) };
}

/** Lo que hace falta de un gasto o una transferencia para saber quién la puede cambiar. */
export interface MovementOwnership {
  readonly groupId: string;
  readonly createdBy: string | null;
  /** Nulo si nunca llegó al servidor. */
  readonly serverVersion: number | null;
}

/**
 * Quién cuenta como creador: el que dice la fila. Sin él, un movimiento que todavía no se subió solo
 * puede ser de esta cuenta.
 */
export function effectiveCreator(
  movement: MovementOwnership,
  localUserId: string | null,
): string | null {
  return movement.createdBy ?? (movement.serverVersion === null ? localUserId : null);
}

export function canEditMovementRow(db: AppDatabase, movement: MovementOwnership): boolean {
  const context = readPermissionContext(db, movement.groupId);
  return canEditMovement(context, effectiveCreator(movement, context.localUserId));
}

/** Lanza `NOT_ALLOWED` si esta cuenta no puede editar, eliminar ni restaurar el movimiento. */
export function requireMovementPermission(db: AppDatabase, movement: MovementOwnership): void {
  if (!canEditMovementRow(db, movement)) {
    throw ruleViolation('NOT_ALLOWED', 'Solo quien lo anotó o el dueño del grupo pueden cambiarlo');
  }
}
