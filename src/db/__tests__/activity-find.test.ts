import { createTestGroup, createTestRepositories } from '../test-utils';

async function setup() {
  const ctx = await createTestRepositories();
  const { group, ids } = createTestGroup(ctx);
  const [ana, beto, carla] = ids as [string, string, string];
  const add = () =>
    ctx.repos.expenses.add({
      groupId: group.id,
      title: 'Cena',
      amount: 3000,
      currency: 'USD',
      payers: [{ memberId: ana, amount: 3000 }],
      split: { method: 'equal', participants: [ana, beto, carla] },
      occurredOn: '2026-10-09',
    });
  return { ...ctx, group, ids, ana, beto, carla, add };
}

describe('repos.activity.find: un movimiento, también si está eliminado', () => {
  it('uno activo, con quién lo anotó', async () => {
    const s = await setup();
    const expense = s.add();

    expect(s.repos.activity.find(s.group.id, expense.id)).toMatchObject({
      deleted: false,
      item: { id: expense.id, title: 'Cena', version: 1 },
      ownership: { groupId: s.group.id, createdBy: s.repos.profile.get()!.id, serverVersion: null },
    });
  });

  it('uno eliminado conserva las líneas que tenía al borrarse, no las de antes', async () => {
    const s = await setup();
    const expense = s.add();
    // Una edición saca a Carla; después se elimina.
    s.repos.expenses.update(expense.id, 1, {
      groupId: s.group.id,
      title: 'Cena',
      amount: 3000,
      currency: 'USD',
      payers: [{ memberId: s.ana, amount: 3000 }],
      split: { method: 'equal', participants: [s.ana, s.beto] },
      occurredOn: '2026-10-09',
    });
    s.repos.expenses.remove(expense.id, 2);

    const found = s.repos.activity.find(s.group.id, expense.id);

    expect(found?.deleted).toBe(true);
    expect(found?.item).toMatchObject({ id: expense.id, version: 3 });
    expect(found?.item.kind !== 'transfer' && found?.item.splits.map((p) => p.memberId)).toEqual([
      s.ana,
      s.beto,
    ]);
    // El historial de movimientos sigue sin mostrarlo.
    expect(s.repos.activity.list({ groupId: s.group.id })).toEqual([]);
  });

  it('una transferencia eliminada', async () => {
    const s = await setup();
    const transfer = s.repos.transfers.add({
      groupId: s.group.id,
      fromMemberId: s.beto,
      toMemberId: s.ana,
      amount: 500,
      currency: 'USD',
      occurredOn: '2026-10-09',
    });
    s.repos.transfers.remove(transfer.id, 1);

    expect(s.repos.activity.find(s.group.id, transfer.id)).toMatchObject({
      deleted: true,
      item: { kind: 'transfer', version: 2, from: { name: 'Beto' }, to: { name: 'Ana' } },
    });
  });

  it('nada si no existe o es de otro grupo', async () => {
    const s = await setup();
    const expense = s.add();
    const other = createTestGroup(s, { names: ['Ana', 'Zoe'] });

    expect(s.repos.activity.find(s.group.id, 'no-existe')).toBeNull();
    expect(s.repos.activity.find(other.group.id, expense.id)).toBeNull();
  });
});
