/** @jest-environment node */
import { createSyncRemote, type SyncNotice, type SyncRemote } from '@/db/sync';
import { createSupabaseTestServer, type SupabaseTestServer } from '@/test/supabase-pglite';

import { runSyncCycle } from '../cycle';
import { createDevice, type Device } from '../test-utils';

/**
 * Los permisos de la Fase 4c de punta a punta: A es la dueña, B un miembro. B hace sin conexión algo
 * que no puede y el servidor lo rechaza. Nada de lo que escribió se pierde.
 */

let server: SupabaseTestServer;

beforeAll(async () => {
  server = await createSupabaseTestServer();
}, 90_000);

afterAll(async () => {
  await server.close();
});

const values = (device: Device, query: string) => device.sqlite.exec(query)[0]?.values ?? [];

function dinner(groupId: string, ids: readonly string[], title: string, amount = 3000) {
  return {
    groupId,
    title,
    amount,
    currency: 'USD',
    payers: [{ memberId: ids[0] as string, amount }],
    split: { method: 'equal' as const, participants: [ids[0] as string, ids[1] as string] },
    occurredOn: '2026-10-09',
  };
}

/** A (dueña, miembro 0) y B (miembro 1) en un grupo con un gasto y una transferencia de A. */
async function shared() {
  const a = await createDevice(server, await server.createUser('Ana'), { name: 'Ana' });
  const b = await createDevice(server, await server.createUser('Beto'), { name: 'Beto' });
  const { group, memberIds } = a.createGroup({ name: 'Viaje', members: ['Ana', 'Beto', 'Caro'] });
  const expense = a.repos.expenses.add(dinner(group.id, memberIds, 'Cena de A'));
  const transfer = a.repos.transfers.add({
    groupId: group.id,
    fromMemberId: memberIds[1] as string,
    toMemberId: memberIds[0] as string,
    amount: 500,
    currency: 'USD',
    occurredOn: '2026-10-09',
  });
  await a.sync();
  const { token } = (await a.rpc('create_invitation', {
    p_group_id: group.id,
    p_expires_hours: 168,
    p_max_uses: 10,
  })) as { token: string };
  await b.rpc('accept_invitation', { p_token: token, p_member_id: memberIds[1] as string });
  await b.sync();
  await a.sync();
  return { a, b, group, memberIds, expense, transfer };
}

/**
 * Un cambio que este teléfono dejó guardar porque, sin conexión, todavía se creía dueño (los
 * permisos cambiaron mientras tanto). `group_access` es de solo bajada: se deja como estaba.
 */
function asIfOwner(device: Device, change: () => void) {
  const role = (value: string) =>
    device.sqlite.run(`UPDATE group_access SET role = ? WHERE user_id = ?`, [value, device.userId]);
  role('owner');
  try {
    change();
  } finally {
    role('member');
  }
}

const notices = async (device: Device, remote?: SyncRemote) => {
  const result = remote ? await runSyncCycle({ store: device.store, remote }) : await device.sync();
  return { result, notices: result.notices as SyncNotice[] };
};

const serverExpense = async (id: string) =>
  (
    await server.query(
      `select title, amount::int as amount, deleted_at is not null as deleted
       from public.expenses where id = $1`,
      [id],
    )
  )[0];

describe('B cambia sin conexión algo de A: not_allowed', () => {
  it('al editar un gasto: vuelve el de A, lo de B queda en un borrador y hay aviso', async () => {
    const { b, group, memberIds, expense } = await shared();
    asIfOwner(b, () =>
      b.repos.expenses.update(
        expense.id,
        b.repos.expenses.get(expense.id)!.version,
        dinner(group.id, memberIds, 'Cena según B', 100),
      ),
    );

    const { result, notices: seen } = await notices(b);

    expect(result).toMatchObject({ rejected: 1, failed: 0 });
    expect(b.repos.expenses.get(expense.id)).toMatchObject({ title: 'Cena de A', amount: 3000 });
    expect(b.store.listConflicts()).toMatchObject([
      {
        entity: 'expense',
        entityId: expense.id,
        reason: 'not_allowed',
        wasDeletion: false,
        data: { title: 'Cena según B', amount: 100 },
      },
    ]);
    expect(b.store.listConflicts()[0]?.data.splits).toHaveLength(2);
    expect(seen).toMatchObject([{ entity: 'expense', reason: 'not_allowed' }]);
    expect(b.store.counts()).toEqual({ pending: 0, failed: 0, conflicts: 1, lost: 0 });
    expect(await serverExpense(expense.id)).toEqual({
      title: 'Cena de A',
      amount: 3000,
      deleted: false,
    });
  });

  it('al eliminar un gasto: reaparece y el borrador dice que era un borrado', async () => {
    const { b, expense } = await shared();
    asIfOwner(b, () =>
      b.repos.expenses.remove(expense.id, b.repos.expenses.get(expense.id)!.version),
    );

    await b.sync();

    expect(b.repos.expenses.get(expense.id)?.title).toBe('Cena de A');
    expect(b.repos.expenses.get(expense.id)?.payers).toHaveLength(1);
    expect(b.store.listConflicts()).toMatchObject([
      { reason: 'not_allowed', wasDeletion: true, entity: 'expense' },
    ]);
  });

  it('al restaurar un gasto que A eliminó: sigue eliminado y lo de B queda en el borrador', async () => {
    const { a, b, expense } = await shared();
    a.repos.expenses.remove(expense.id, a.repos.expenses.get(expense.id)!.version);
    await a.sync();
    await b.sync();
    const [[version]] = values(b, `SELECT version FROM expenses WHERE id = '${expense.id}'`) as [
      [number],
    ];
    asIfOwner(b, () => b.repos.expenses.restore(expense.id, version));
    expect(b.repos.expenses.get(expense.id)).toBeDefined();

    await b.sync();

    expect(b.repos.expenses.get(expense.id)).toBeUndefined();
    expect(b.store.listConflicts()).toMatchObject([
      { reason: 'not_allowed', wasDeletion: false, data: { title: 'Cena de A' } },
    ]);
    expect(await serverExpense(expense.id)).toMatchObject({ deleted: true });
  });

  it('al eliminar una transferencia: reaparece', async () => {
    const { b, transfer } = await shared();
    asIfOwner(b, () =>
      b.repos.transfers.remove(transfer.id, b.repos.transfers.get(transfer.id)!.version),
    );

    await b.sync();

    expect(b.repos.transfers.get(transfer.id)).toBeDefined();
    expect(b.store.listConflicts()).toMatchObject([
      { entity: 'transfer', reason: 'not_allowed', wasDeletion: true },
    ]);
  });

  it('al renombrar a A: vuelve su nombre', async () => {
    const { b, group, memberIds } = await shared();
    asIfOwner(b, () => {
      const ana = b.repos.members.listByGroup(group.id).find((m) => m.id === memberIds[0])!;
      b.repos.members.rename(ana.id, ana.version, 'Anita');
    });

    const { notices: seen } = await notices(b);

    expect(b.repos.members.listByGroup(group.id).map((m) => m.displayName)).toContain('Ana');
    expect(b.store.listConflicts()).toMatchObject([
      { entity: 'member', reason: 'not_allowed', data: { display_name: 'Anita' } },
    ]);
    expect(seen).toMatchObject([{ entity: 'member', reason: 'not_allowed' }]);
    expect(seen[0]?.whoIAm).toBeUndefined();
  });

  it('al soltar «soy yo»: vuelve a su miembro y el aviso dice que era eso', async () => {
    const { b, group, memberIds } = await shared();
    asIfOwner(b, () => b.repos.members.setCurrentMember(group.id, null));

    const { notices: seen } = await notices(b);

    expect(b.repos.members.listMine().map((m) => m.id)).toEqual([memberIds[1]]);
    expect(seen).toMatchObject([{ entity: 'member', reason: 'not_allowed', whoIAm: true }]);
  });

  it('al cambiarse a otro miembro: no se pierde nada y sigue siendo quien era en el servidor', async () => {
    const { b, group, memberIds } = await shared();
    asIfOwner(b, () => b.repos.members.setCurrentMember(group.id, memberIds[2] as string));

    await b.sync();
    await b.sync();

    expect(
      await server.query(`select id from public.group_members where user_id = $1`, [b.userId]),
    ).toEqual([{ id: memberIds[1] }]);
    // Lo que no entró está a la vista: como borrador o como envío apartado, nunca en silencio.
    const counts = b.store.counts();
    expect(counts.conflicts + counts.failed).toBeGreaterThan(0);
  });

  it('lo propio de B se sigue aplicando', async () => {
    const { a, b, group, memberIds } = await shared();
    const mine = b.repos.expenses.add(dinner(group.id, memberIds, 'Café de B'));
    await b.sync();
    b.repos.expenses.update(
      mine.id,
      b.repos.expenses.get(mine.id)!.version,
      dinner(group.id, memberIds, 'Café doble'),
    );
    b.repos.expenses.remove(mine.id, b.repos.expenses.get(mine.id)!.version);

    const result = await b.sync();

    expect(result).toMatchObject({ rejected: 0, failed: 0 });
    expect(await serverExpense(mine.id)).toMatchObject({ deleted: true });
    await a.sync();
    expect(a.repos.expenses.get(mine.id)).toBeUndefined();
  });
});

describe('la app anterior (sync_push v1)', () => {
  it('recibe failed/forbidden y conserva el cambio en el teléfono', async () => {
    const { b, group, memberIds, expense } = await shared();
    asIfOwner(b, () =>
      b.repos.expenses.update(
        expense.id,
        b.repos.expenses.get(expense.id)!.version,
        dinner(group.id, memberIds, 'Cena según B'),
      ),
    );
    const v1 = createSyncRemote((name, args) =>
      b.rpc(name === 'sync_push_v2' ? 'sync_push' : name, args),
    );

    const { result } = await notices(b, v1);

    expect(result).toMatchObject({ rejected: 0, failed: 1 });
    expect(b.repos.expenses.get(expense.id)?.title).toBe('Cena según B');
    expect(b.store.counts()).toMatchObject({ failed: 1, conflicts: 0 });
    expect(await serverExpense(expense.id)).toMatchObject({ title: 'Cena de A' });
  });
});
