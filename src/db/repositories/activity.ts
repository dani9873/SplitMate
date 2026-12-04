import { and, asc, eq, isNull } from 'drizzle-orm';

import { money, type Money } from '@/domain';

import { expensePayers, expenses, expenseSplits, groupMembers, groups, transfers } from '../schema';
import { listExpensesWithParts, type Expense, type ExpenseWithParts } from './expenses';
import type { MovementOwnership } from './permissions';
import type { Group, Member } from './queries';
import { listTransfers, type TransferRow } from './transfers';
import type { RepositoryContext } from './types';

/** Miembro mencionado en un movimiento, con su nombre actual aunque ya no esté. */
export interface ActivityParty {
  readonly memberId: string;
  readonly name: string;
  /** Verdadero si el miembro ya no está en el grupo. */
  readonly removed: boolean;
}

/** Pagador, receptor o participante con su monto en la moneda del grupo. */
export interface ActivityShare extends ActivityParty {
  readonly amount: Money;
}

interface ActivityBase {
  readonly id: string;
  readonly version: number;
  readonly groupId: string;
  readonly groupName: string;
  readonly groupCurrency: string;
  readonly occurredOn: string;
  /** Monto en la moneda en que se registró. */
  readonly amount: Money;
  /** Monto en la moneda del grupo. Nunca se suma con el de otro grupo. */
  readonly groupAmount: Money;
  readonly exchangeRate: string;
}

export interface ActivityEntry extends ActivityBase {
  readonly kind: 'expense' | 'income';
  readonly title: string;
  readonly categoryId: string | null;
  readonly splitMethod: 'equal' | 'exact' | 'percentage' | 'shares';
  /** Pagadores en un gasto; receptores en un ingreso. */
  readonly payers: readonly ActivityShare[];
  readonly splits: readonly ActivityShare[];
}

export interface ActivityTransfer extends ActivityBase {
  readonly kind: 'transfer';
  readonly from: ActivityParty;
  readonly to: ActivityParty;
}

export type ActivityItem = ActivityEntry | ActivityTransfer;

/** Un movimiento suelto, también si está eliminado, con lo que hace falta para los permisos. */
export interface FoundActivity {
  readonly item: ActivityItem;
  readonly deleted: boolean;
  readonly ownership: MovementOwnership;
}

/** Orden del historial: por día, y dentro del día, lo registrado después primero. */
const newestFirst = (a: ActivityItem, b: ActivityItem) =>
  a.occurredOn !== b.occurredOn
    ? a.occurredOn < b.occurredOn
      ? 1
      : -1
    : a.id < b.id
      ? 1
      : a.id > b.id
        ? -1
        : 0;

export function createActivityRepository(ctx: RepositoryContext) {
  const { db } = ctx;

  /** Arma las filas que se muestran, nombrando a los miembros como se llaman ahora. */
  function builder() {
    const memberById = new Map<string, Member>(
      db
        .select()
        .from(groupMembers)
        .all()
        .map((member) => [member.id, member]),
    );
    const party = (memberId: string): ActivityParty => {
      const member = memberById.get(memberId);
      return {
        memberId,
        name: member?.displayName ?? '',
        removed: member?.deletedAt != null,
      };
    };
    return {
      expense(group: Group, expense: ExpenseWithParts): ActivityEntry {
        const share = (memberId: string, amount: number): ActivityShare => ({
          ...party(memberId),
          amount: money(amount, group.currency),
        });
        return {
          kind: expense.kind,
          id: expense.id,
          version: expense.version,
          groupId: group.id,
          groupName: group.name,
          groupCurrency: group.currency,
          occurredOn: expense.occurredOn,
          title: expense.title,
          categoryId: expense.categoryId,
          splitMethod: expense.splitMethod,
          amount: money(expense.amount, expense.currency),
          groupAmount: money(expense.groupAmount, group.currency),
          exchangeRate: expense.exchangeRate,
          payers: expense.payers.map((p) => share(p.memberId, p.groupAmount)),
          splits: expense.splits.map((s) => share(s.memberId, s.groupAmount)),
        };
      },
      transfer(group: Group, transfer: TransferRow): ActivityTransfer {
        return {
          kind: 'transfer',
          id: transfer.id,
          version: transfer.version,
          groupId: group.id,
          groupName: group.name,
          groupCurrency: group.currency,
          occurredOn: transfer.occurredOn,
          amount: money(transfer.amount, transfer.currency),
          groupAmount: money(transfer.groupAmount, group.currency),
          exchangeRate: transfer.exchangeRate,
          from: party(transfer.fromMemberId),
          to: party(transfer.toMemberId),
        };
      },
    };
  }

  /** Las líneas que el gasto tiene o, si está eliminado, las que tenía al borrarse. */
  function withParts(expense: Expense): ExpenseWithParts {
    const payers = db
      .select()
      .from(expensePayers)
      .where(
        and(
          eq(expensePayers.expenseId, expense.id),
          expense.deletedAt === null
            ? isNull(expensePayers.deletedAt)
            : eq(expensePayers.deletedAt, expense.deletedAt),
        ),
      )
      .orderBy(asc(expensePayers.id))
      .all();
    const splits = db
      .select()
      .from(expenseSplits)
      .where(
        and(
          eq(expenseSplits.expenseId, expense.id),
          expense.deletedAt === null
            ? isNull(expenseSplits.deletedAt)
            : eq(expenseSplits.deletedAt, expense.deletedAt),
        ),
      )
      .orderBy(asc(expenseSplits.id))
      .all();
    return { ...expense, payers, splits };
  }

  return {
    /**
     * Un gasto, ingreso o transferencia del grupo, esté activo o eliminado; `null` si no existe.
     * Es lo que abre el historial.
     */
    find(groupId: string, entryId: string): FoundActivity | null {
      const group = db
        .select()
        .from(groups)
        .where(and(eq(groups.id, groupId), isNull(groups.deletedAt)))
        .get();
      if (!group) {
        return null;
      }
      const build = builder();
      const found = <T extends MovementOwnership & { deletedAt: number | null }>(
        row: T,
        item: ActivityItem,
      ): FoundActivity => ({
        item,
        deleted: row.deletedAt !== null,
        ownership: {
          groupId: row.groupId,
          createdBy: row.createdBy,
          serverVersion: row.serverVersion,
        },
      });
      const expense = db
        .select()
        .from(expenses)
        .where(and(eq(expenses.id, entryId), eq(expenses.groupId, groupId)))
        .get();
      if (expense) {
        return found(expense, build.expense(group, withParts(expense)));
      }
      const transfer = db
        .select()
        .from(transfers)
        .where(and(eq(transfers.id, entryId), eq(transfers.groupId, groupId)))
        .get();
      return transfer ? found(transfer, build.transfer(group, transfer)) : null;
    },

    /**
     * Gastos, ingresos y transferencias activos de un grupo o, sin `groupId`, de todos los
     * grupos (también los archivados), del más reciente al más antiguo. Cada fila conserva su
     * moneda: el historial nunca suma ni compara montos de grupos distintos.
     */
    list(options: { groupId?: string } = {}): ActivityItem[] {
      const groupRows: Group[] = db.select().from(groups).where(isNull(groups.deletedAt)).all();
      const groupById = new Map(groupRows.map((group) => [group.id, group]));
      const build = builder();

      const items: ActivityItem[] = [];
      for (const expense of listExpensesWithParts(db, options.groupId)) {
        const group = groupById.get(expense.groupId);
        if (!group) {
          continue;
        }
        items.push(build.expense(group, expense));
      }
      for (const transfer of listTransfers(db, options.groupId)) {
        const group = groupById.get(transfer.groupId);
        if (!group) {
          continue;
        }
        items.push(build.transfer(group, transfer));
      }
      return items.sort(newestFirst);
    },
  };
}
