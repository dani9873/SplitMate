import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { historyEntries } from '../schema';
import {
  HISTORY_ACTIONS,
  HISTORY_ENTITIES,
  historyChangesSchema,
  historyLabelSchemas,
  type HistoryEntry,
} from '../sync/wire';
import type { RepositoryContext } from './types';

/**
 * El historial de cada grupo tal como lo dio `group_history`, para verlo sin conexión. Es de solo
 * bajada: aquí no se escribe nada que no venga del servidor.
 */

type Row = typeof historyEntries.$inferSelect;

const entitySchema = z.enum(HISTORY_ENTITIES);
const actionSchema = z.enum(HISTORY_ACTIONS);
const fieldsSchema = z.array(z.string());

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** `undefined` si lo guardado no se puede leer: la fila no rompe la lista. */
function toEntry(row: Row): HistoryEntry | undefined {
  const entity = entitySchema.safeParse(row.entity);
  const action = actionSchema.safeParse(row.action);
  const fields = fieldsSchema.safeParse(parseJson(row.fields));
  if (!entity.success || !action.success || !fields.success) {
    return undefined;
  }
  const label = historyLabelSchemas[entity.data].safeParse(parseJson(row.label));
  const changes =
    row.changes === null ? undefined : historyChangesSchema.safeParse(parseJson(row.changes));
  if (!label.success || changes?.success === false) {
    return undefined;
  }
  return {
    id: row.id,
    entity: entity.data,
    entityId: row.entityId,
    action: action.data,
    fields: fields.data,
    changedAt: row.changedAt,
    actorMemberId: row.actorMemberId,
    label: label.data,
    changes: changes?.data ?? null,
  } as HistoryEntry;
}

export function createHistoryRepository(ctx: RepositoryContext) {
  const { db } = ctx;

  /**
   * Una supresión de nombre también vale para lo ya guardado: el servidor reescribió sus snapshots,
   * pero esas entradas no se vuelven a pedir.
   */
  function redactStored(
    groupId: string,
    redaction: Extract<HistoryEntry, { entity: 'member' }>,
  ): void {
    const stored = db
      .select()
      .from(historyEntries)
      .where(
        and(
          eq(historyEntries.groupId, groupId),
          eq(historyEntries.entity, 'member'),
          eq(historyEntries.entityId, redaction.entityId),
        ),
      )
      .all();
    for (const row of stored) {
      const entry = toEntry(row);
      if (!entry || row.id >= redaction.id) {
        continue;
      }
      const { display_name: _removed, ...changes } = entry.changes ?? {};
      db.update(historyEntries)
        .set({
          label: JSON.stringify(redaction.label),
          changes: entry.changes === null ? null : JSON.stringify(changes),
        })
        .where(and(eq(historyEntries.groupId, groupId), eq(historyEntries.id, row.id)))
        .run();
    }
  }

  return {
    /** El id más alto guardado del grupo; 0 si no hay nada. Desde ahí se pide lo nuevo. */
    lastId(groupId: string): number {
      return (
        db
          .select({ id: sql<number>`coalesce(max(${historyEntries.id}), 0)` })
          .from(historyEntries)
          .where(eq(historyEntries.groupId, groupId))
          .get()?.id ?? 0
      );
    },

    /** Guarda entradas ya validadas. Repetirlas no las duplica. */
    save(groupId: string, entries: readonly HistoryEntry[]): void {
      if (entries.length === 0) {
        return;
      }
      db.transaction(() => {
        for (const entry of [...entries].sort((a, b) => a.id - b.id)) {
          if (entry.entity === 'member' && entry.action === 'redact') {
            redactStored(groupId, entry);
          }
          db.insert(historyEntries)
            .values({
              id: entry.id,
              groupId,
              entity: entry.entity,
              entityId: entry.entityId,
              action: entry.action,
              fields: JSON.stringify(entry.fields),
              changedAt: entry.changedAt,
              actorMemberId: entry.actorMemberId,
              label: JSON.stringify(entry.label),
              changes: entry.changes === null ? null : JSON.stringify(entry.changes),
            })
            .onConflictDoNothing()
            .run();
        }
      });
      ctx.notify(['history_entries'], [groupId]);
    },

    /** De la más nueva a la más vieja. */
    list(groupId: string): HistoryEntry[] {
      return db
        .select()
        .from(historyEntries)
        .where(eq(historyEntries.groupId, groupId))
        .orderBy(desc(historyEntries.id))
        .all()
        .map(toEntry)
        .filter((entry): entry is HistoryEntry => entry !== undefined);
    },
  };
}
