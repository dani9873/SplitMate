import type { TFunction } from 'i18next';

import type { HistoryChanges, HistoryEntry } from '@/db/sync';
import { currencyCode, money as toMoney, type Money } from '@/domain';

/**
 * La frase de una entrada del historial. Pura: los miembros se nombran por su fila actual (`members`,
 * id → nombre); lo que cambió, por lo que la entrada guardó.
 */

type Of<E extends HistoryEntry['entity']> = Extract<HistoryEntry, { entity: E }>;

interface Context {
  readonly actor: string;
  readonly name: (memberId: string | null | undefined) => string;
  readonly t: TFunction;
  readonly money: (value: Money) => string;
}

const amountText = (context: Context, amount: number, currency: string) =>
  context.money(toMoney(amount, currencyCode(currency)));

/** El monto anterior y el nuevo, cada uno con su moneda; nulo si no cambiaron. */
function amountChange(
  context: Context,
  changes: HistoryChanges | null,
  label: { amount: number; currency: string },
): { from: string; to: string } | null {
  const amount = changes?.amount;
  const currency = changes?.currency;
  if (!amount && !currency) {
    return null;
  }
  return {
    from: amountText(context, amount?.[0] ?? label.amount, currency?.[0] ?? label.currency),
    to: amountText(context, amount?.[1] ?? label.amount, currency?.[1] ?? label.currency),
  };
}

function describeExpense(entry: Of<'expense'>, context: Context): string {
  const { t, actor } = context;
  const { title, kind } = entry.label;
  if (entry.action === 'create') {
    return t(kind === 'income' ? 'history.entry.incomeCreate' : 'history.entry.expenseCreate', {
      actor,
      title,
      amount: amountText(context, entry.label.amount, entry.label.currency),
    });
  }
  if (entry.action === 'delete') {
    return t('history.entry.delete', { actor, title });
  }
  if (entry.action === 'restore') {
    return t('history.entry.restore', { actor, title });
  }

  const fields = new Set(entry.fields);
  const changes = entry.changes;
  const amount = amountChange(context, changes, entry.label);
  const aspects = [
    amount ? ('amount' as const) : null,
    changes?.title ? ('title' as const) : null,
    changes?.kind ? ('kind' as const) : null,
    changes?.occurred_on || fields.has('occurred_on') ? ('date' as const) : null,
    fields.has('category_id') ? ('category' as const) : null,
    fields.has('notes') ? ('notes' as const) : null,
    fields.has('payers') ? ('payers' as const) : null,
    fields.has('splits') || fields.has('split_method') ? ('splits' as const) : null,
    !amount && (fields.has('exchange_rate') || fields.has('rate_date')) ? ('rate' as const) : null,
  ].filter((aspect) => aspect !== null);

  const [only] = aspects;
  if (!only) {
    return t(fields.size === 0 ? 'history.entry.unchanged' : 'history.entry.changed', {
      actor,
      title,
    });
  }
  const before = changes?.title?.[0] ?? title;
  const values = (aspect: (typeof aspects)[number]) => ({
    from: aspect === 'title' ? before : (amount?.from ?? ''),
    to: amount?.to ?? '',
  });
  if (aspects.length === 1) {
    return t(`history.entry.only.${only}`, { actor, title, ...values(only) });
  }
  const list = aspects.map((aspect) => t(`history.aspect.${aspect}`, values(aspect))).join(', ');
  return t('history.entry.many', { actor, title, list });
}

function describeTransfer(entry: Of<'transfer'>, context: Context): string {
  const { t, actor, name } = context;
  const values = {
    actor,
    from: name(entry.label.from_member_id),
    to: name(entry.label.to_member_id),
    amount: amountText(context, entry.label.amount, entry.label.currency),
  };
  if (entry.action === 'create') {
    return t('history.entry.transferCreate', values);
  }
  if (entry.action === 'delete') {
    return t('history.entry.transferDelete', values);
  }
  if (entry.action === 'restore') {
    return t('history.entry.transferRestore', values);
  }
  const changes = entry.changes;
  const amount = amountChange(context, changes, entry.label);
  const list = [
    amount ? t('history.aspect.amount', amount) : null,
    changes?.from_member_id || changes?.to_member_id ? t('history.aspect.people') : null,
    changes?.occurred_on || entry.fields.includes('occurred_on') ? t('history.aspect.date') : null,
  ].filter((item) => item !== null);
  return t(list.length > 0 ? 'history.entry.transferChanged' : 'history.entry.transferTouched', {
    ...values,
    list: list.join(', '),
  });
}

function describeMember(entry: Of<'member'>, context: Context): string {
  const { t, actor, name } = context;
  if (entry.action === 'redact') {
    return t('history.entry.redact');
  }
  const self = entry.actorMemberId === entry.entityId;
  // El nombre de entonces: es lo que se agregó o se quitó.
  const then = entry.label.display_name;
  if (entry.action === 'create') {
    return t(self ? 'history.entry.memberSelfCreate' : 'history.entry.memberCreate', {
      actor,
      name: then,
    });
  }
  if (entry.action === 'delete') {
    return t('history.entry.memberDelete', { actor, name: then });
  }
  if (entry.action === 'restore') {
    return t('history.entry.memberRestore', { actor, name: then });
  }
  const renamed = entry.changes?.display_name;
  if (renamed) {
    // Quien se renombra a sí mismo no se nombra dos veces.
    return t(self ? 'history.entry.renameSelf' : 'history.entry.rename', {
      actor,
      from: renamed[0] ?? '',
      to: renamed[1] ?? '',
    });
  }
  if (entry.fields.includes('user_id')) {
    return t(self ? 'history.entry.linkSelf' : 'history.entry.link', {
      actor,
      name: name(entry.entityId),
    });
  }
  return t('history.entry.memberChanged', { actor, name: then });
}

function describeAccess(entry: Of<'access'>, context: Context): string {
  const { t, actor, name } = context;
  const who = name(entry.label.member_id);
  if (entry.action === 'create') {
    return t('history.entry.joined', { name: who });
  }
  if (entry.action === 'restore') {
    return t('history.entry.rejoined', { name: who });
  }
  if (entry.action === 'delete') {
    const left = entry.actorMemberId === entry.label.member_id;
    return t(left ? 'history.entry.left' : 'history.entry.removedAccess', { actor, name: who });
  }
  return t(
    entry.label.role === 'owner' ? 'history.entry.newOwner' : 'history.entry.accessChanged',
    {
      actor,
      name: who,
    },
  );
}

function describeGroup(entry: Of<'group'>, context: Context): string {
  const { t, actor } = context;
  const values = { actor, name: entry.label.name };
  if (entry.action === 'create') {
    return t('history.entry.groupCreate', values);
  }
  if (entry.action === 'delete') {
    return t('history.entry.groupDelete', values);
  }
  if (entry.action === 'restore') {
    return t('history.entry.groupRestore', values);
  }
  const changes = entry.changes;
  if (changes?.name) {
    return t('history.entry.groupRename', {
      actor,
      from: changes.name[0] ?? '',
      to: changes.name[1] ?? '',
    });
  }
  if (changes?.archived) {
    return t(changes.archived[1] ? 'history.entry.archive' : 'history.entry.unarchive', values);
  }
  if (changes?.currency) {
    return t('history.entry.groupCurrency', { actor, to: changes.currency[1] ?? '' });
  }
  return t('history.entry.groupChanged', values);
}

function describeCategory(entry: Of<'category'>, context: Context): string {
  const { t, actor } = context;
  const values = { actor, name: entry.label.name ?? '' };
  switch (entry.action) {
    case 'create':
      return t('history.entry.categoryCreate', values);
    case 'delete':
      return t('history.entry.categoryDelete', values);
    case 'restore':
      return t('history.entry.categoryRestore', values);
    default:
      return t('history.entry.categoryChanged', values);
  }
}

export function describeEntry(
  entry: HistoryEntry,
  members: ReadonlyMap<string, string>,
  t: TFunction,
  money: (value: Money) => string,
): string {
  const name = (memberId: string | null | undefined) =>
    (memberId ? members.get(memberId) : undefined) ?? t('history.unknownMember');
  const context: Context = { actor: name(entry.actorMemberId), name, t, money };
  switch (entry.entity) {
    case 'expense':
      return describeExpense(entry, context);
    case 'transfer':
      return describeTransfer(entry, context);
    case 'member':
      return describeMember(entry, context);
    case 'access':
      return describeAccess(entry, context);
    case 'group':
      return describeGroup(entry, context);
    case 'category':
      return describeCategory(entry, context);
  }
}
