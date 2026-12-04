import { z } from 'zod';

import {
  historyPageSchema,
  MAX_HISTORY_PAGE,
  SyncTransportError,
  type HistoryEntry,
  type HistoryPage,
  type RpcCall,
} from '@/db/sync';

/**
 * Baja lo nuevo del historial de un grupo con `group_history`.
 *
 * - `OFFLINE`: sin conexión o sin respuesta a tiempo.
 * - `SERVER`: cualquier otro fallo, también una respuesta que no cumple el contrato.
 */
export type HistoryErrorCode = 'OFFLINE' | 'SERVER';

/** El mensaje es fijo: nunca lleva lo que contestó el servidor ni los ids. */
export class HistoryError extends Error {
  constructor(readonly code: HistoryErrorCode) {
    super(`No se pudo bajar el historial (${code})`);
    this.name = 'HistoryError';
  }
}

/** Páginas por llamada: hasta 2000 entradas de una vez. */
export const MAX_HISTORY_PAGES = 10;

export interface HistoryService {
  /** Las entradas posteriores a `after`. `hasMore` si quedaron más por pedir. */
  fetchNew(groupId: string, after: number): Promise<HistoryPage>;
}

const uuid = z.guid();

function translate(error: unknown): HistoryError {
  const offline =
    error instanceof SyncTransportError && (error.kind === 'offline' || error.kind === 'timeout');
  return new HistoryError(offline ? 'OFFLINE' : 'SERVER');
}

export function createHistoryService(rpc: RpcCall): HistoryService {
  async function fetchPage(groupId: string, after: number): Promise<HistoryPage> {
    let body: unknown;
    try {
      body = await rpc('group_history', {
        p_group_id: groupId,
        p_after: after,
        p_limit: MAX_HISTORY_PAGE,
      });
    } catch (error) {
      throw translate(error);
    }
    const parsed = historyPageSchema.safeParse(body);
    if (!parsed.success) {
      throw new HistoryError('SERVER');
    }
    return parsed.data;
  }

  return {
    async fetchNew(groupId, after) {
      if (!uuid.safeParse(groupId).success) {
        throw new HistoryError('SERVER');
      }
      const entries: HistoryEntry[] = [];
      let last = after;
      for (let page = 0; page < MAX_HISTORY_PAGES; page += 1) {
        const { entries: found, hasMore } = await fetchPage(groupId, last);
        for (const entry of found) {
          // Los ids siempre avanzan: así una respuesta rara no deja pidiendo lo mismo.
          if (entry.id <= last) {
            throw new HistoryError('SERVER');
          }
          last = entry.id;
          entries.push(entry);
        }
        if (!hasMore) {
          return { entries, hasMore: false };
        }
        if (found.length === 0) {
          throw new HistoryError('SERVER');
        }
      }
      return { entries, hasMore: true };
    },
  };
}
