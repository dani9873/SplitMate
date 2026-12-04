import type { HistoryEntry } from '@/db/sync';

/** Ids fijos de miembros para las pruebas del historial. */
export const ANA = '01990000-0000-7000-8000-00000000000a';
export const BETO = '01990000-0000-7000-8000-00000000000b';
export const CARLOS = '01990000-0000-7000-8000-00000000000c';
export const THING = '01990000-0000-7000-8000-0000000000e1';

const base = {
  entityId: THING,
  action: 'update' as const,
  fields: [] as string[],
  changedAt: Date.UTC(2026, 11, 3, 15, 0, 0),
  actorMemberId: ANA as string | null,
  changes: null,
};

type Overrides = Partial<Omit<HistoryEntry, 'entity' | 'label'>> & { id?: number };

export const expenseEntry = (
  overrides: Overrides = {},
  label: Partial<{
    title: string;
    kind: 'expense' | 'income';
    amount: number;
    currency: string;
  }> = {},
): HistoryEntry =>
  ({
    ...base,
    id: 1,
    ...overrides,
    entity: 'expense',
    label: { title: 'Cena', kind: 'expense', amount: 4500, currency: 'USD', ...label },
  }) as HistoryEntry;

export const transferEntry = (overrides: Overrides = {}): HistoryEntry =>
  ({
    ...base,
    id: 1,
    ...overrides,
    entity: 'transfer',
    label: { amount: 500, currency: 'USD', from_member_id: BETO, to_member_id: ANA },
  }) as HistoryEntry;

export const memberEntry = (overrides: Overrides = {}, name = 'Carlos'): HistoryEntry =>
  ({
    ...base,
    id: 1,
    entityId: CARLOS,
    ...overrides,
    entity: 'member',
    label: { display_name: name },
  }) as HistoryEntry;

export const accessEntry = (
  overrides: Overrides = {},
  memberId: string | null = BETO,
): HistoryEntry =>
  ({
    ...base,
    id: 1,
    ...overrides,
    entity: 'access',
    label: { member_id: memberId, role: 'member' },
  }) as HistoryEntry;

export const groupEntry = (overrides: Overrides = {}, name = 'Viaje'): HistoryEntry =>
  ({ ...base, id: 1, ...overrides, entity: 'group', label: { name } }) as HistoryEntry;

export const categoryEntry = (overrides: Overrides = {}, name = 'Peajes'): HistoryEntry =>
  ({ ...base, id: 1, ...overrides, entity: 'category', label: { name } }) as HistoryEntry;
