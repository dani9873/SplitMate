import type { HistoryService } from './history-service';

export type FakeHistoryService = { [K in keyof HistoryService]: jest.Mock };

/** Servicio de historial falso: por omisión no hay nada nuevo. */
export function createFakeHistoryService(
  overrides: Partial<FakeHistoryService> = {},
): FakeHistoryService {
  return {
    fetchNew: jest.fn(async () => ({ entries: [], hasMore: false })),
    ...overrides,
  };
}
