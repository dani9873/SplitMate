/** @jest-environment node */
import { formatMoney } from '@/lib/format';
import { changeLanguage, i18n } from '@/i18n';
import { createSupabaseTestServer, type SupabaseTestServer } from '@/test/supabase-pglite';

import { createDevice, type Device } from '../../sync/test-utils';
import { describeEntry } from '../describe-entry';
import { createHistoryService } from '../history-service';

/** El historial de punta a punta: lo que manda `group_history` real, validado, guardado y dicho. */

let server: SupabaseTestServer;

beforeAll(async () => {
  server = await createSupabaseTestServer();
  await changeLanguage('es');
}, 90_000);

afterAll(async () => {
  await changeLanguage('en');
  await server.close();
});

const money = (value: Parameters<typeof formatMoney>[0]) => formatMoney(value, 'en-US');

async function download(device: Device, groupId: string) {
  const page = await createHistoryService(device.rpc).fetchNew(
    groupId,
    device.repos.history.lastId(groupId),
  );
  device.repos.history.save(groupId, page.entries);
  const members = new Map(device.repos.members.listAll(groupId).map((m) => [m.id, m.displayName]));
  return device.repos.history
    .list(groupId)
    .reverse()
    .map((entry) => describeEntry(entry, members, i18n.t, money));
}

async function shared() {
  const a = await createDevice(server, await server.createUser('Ana'), { name: 'Ana' });
  const b = await createDevice(server, await server.createUser('Beto'), { name: 'Beto' });
  const { group, memberIds } = a.createGroup({ name: 'Viaje', members: ['Ana', 'Beto'] });
  const [ana, beto] = memberIds as [string, string];
  const dinner = (title: string, amount = 3000, participants = [ana, beto]) => ({
    groupId: group.id,
    title,
    amount,
    currency: 'USD',
    payers: [{ memberId: ana, amount }],
    split: { method: 'equal' as const, participants },
    occurredOn: '2026-10-09',
  });
  const expense = a.repos.expenses.add(dinner('Cena'));
  await a.sync();
  const { token } = (await a.rpc('create_invitation', {
    p_group_id: group.id,
    p_expires_hours: 168,
    p_max_uses: 10,
  })) as { token: string };
  await b.rpc('accept_invitation', { p_token: token, p_member_id: beto });
  await b.sync();
  await a.sync();
  const edit = async (next: ReturnType<typeof dinner>) => {
    a.repos.expenses.update(expense.id, a.repos.expenses.get(expense.id)!.version, next);
    await a.sync();
  };
  return { a, b, group, ana, beto, expense, dinner, edit };
}

describe('historial contra el servidor de prueba', () => {
  it('cuenta lo que pasó, sin nombrar el reparto cuando no cambió', async () => {
    const { a, b, group, ana, expense, dinner, edit } = await shared();
    await edit(dinner('Almuerzo'));
    await edit(dinner('Almuerzo', 4000));
    await edit(dinner('Almuerzo', 5000, [ana]));
    a.repos.expenses.remove(expense.id, a.repos.expenses.get(expense.id)!.version);
    await a.sync();

    const lines = await download(b, group.id);

    expect(lines).toEqual(
      expect.arrayContaining([
        'Ana creó el grupo «Viaje»',
        'Ana anotó «Cena» · $30.00',
        'Beto se unió al grupo',
        'Ana cambió el título de «Cena» a «Almuerzo»',
        'Ana cambió el monto de «Almuerzo» de $30.00 a $40.00',
        'Ana cambió «Almuerzo»: el monto ($40.00 → $50.00), el reparto',
        'Ana eliminó «Almuerzo»',
      ]),
    );
    // Nada se queda sin traducir.
    expect(lines.filter((line) => line.includes('history.'))).toEqual([]);
    // Pedir otra vez no trae ni duplica nada.
    expect(await download(b, group.id)).toEqual(lines);
  });

  it('un gasto que la dueña eliminó se restaura desde otro de sus teléfonos', async () => {
    const { a, group, expense } = await shared();
    const tablet = await createDevice(server, a.userId, { name: 'Ana' });
    await tablet.sync();
    a.repos.expenses.remove(expense.id, a.repos.expenses.get(expense.id)!.version);
    await a.sync();
    await tablet.sync();

    const found = tablet.repos.activity.find(group.id, expense.id)!;
    expect(found.deleted).toBe(true);
    expect(found.item.kind !== 'transfer' && found.item.splits).toHaveLength(2);
    tablet.repos.expenses.restore(expense.id, found.item.version);
    const result = await tablet.sync();

    expect(result).toMatchObject({ rejected: 0, failed: 0 });
    await a.sync();
    expect(a.repos.expenses.get(expense.id)?.splits).toHaveLength(2);
    expect((await download(a, group.id)).at(-1)).toBe('Ana restauró «Cena»');
  });

  it('una cuenta ajena no recibe nada', async () => {
    const { group } = await shared();
    const c = await createDevice(server, await server.createUser('Caro'), { name: 'Caro' });

    const page = await createHistoryService(c.rpc).fetchNew(group.id, 0);

    expect(page).toEqual({ entries: [], hasMore: false });
  });
});
