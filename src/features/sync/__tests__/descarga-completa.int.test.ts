/**
 * @jest-environment node
 */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { createSupabaseTestServer, type SupabaseTestServer } from '@/test/supabase-pglite';

import { createDevice, type Device } from '../test-utils';

/**
 * La descarga completa que pide la migración 0006, contra el servidor de prueba. Los teléfonos de
 * prueba nacen ya migrados, así que aquí se corren las sentencias reales de la migración que dejan
 * los cursores en 0, sobre una base que ya había sincronizado.
 */

let server: SupabaseTestServer;

beforeAll(async () => {
  server = await createSupabaseTestServer();
}, 90_000);

afterAll(async () => {
  await server.close();
});

function restartDownload(device: Device) {
  const sql = readFileSync(
    path.join(__dirname, '../../../db/migrations/0006_permisos_e_historial.sql'),
    'utf8',
  );
  const statements = sql
    .split('--> statement-breakpoint')
    .filter((statement) =>
      /^(DELETE FROM `sync_pull_pages`|UPDATE `sync_cursors`)/m.test(statement),
    );
  expect(statements).toHaveLength(2);
  statements.forEach((statement) => device.sqlite.run(statement));
  // El estado de una base recién migrada: nada sabe todavía quién anotó cada cosa.
  device.sqlite.run('UPDATE expenses SET created_by = NULL');
  device.sqlite.run('UPDATE transfers SET created_by = NULL');
}

const values = (device: Device, query: string) => device.sqlite.exec(query)[0]?.values ?? [];

function addDinner(device: Device, groupId: string, ids: readonly string[], title: string) {
  return device.repos.expenses.add({
    groupId,
    title,
    amount: 3000,
    currency: 'USD',
    payers: [{ memberId: ids[0] as string, amount: 3000 }],
    split: { method: 'equal', participants: [ids[0] as string, ids[1] as string] },
    occurredOn: '2026-10-09',
  });
}

/** A (dueña) y B dentro del mismo grupo, con un gasto de cada una ya sincronizado en los dos. */
async function shared() {
  const a = await createDevice(server, await server.createUser('Ana'), { name: 'Ana' });
  const b = await createDevice(server, await server.createUser('Beto'), { name: 'Beto' });
  const { group, memberIds } = a.createGroup({ name: 'Viaje', members: ['Ana', 'Beto'] });
  const ofA = addDinner(a, group.id, memberIds, 'Cena de A');
  await a.sync();
  const { token } = (await a.rpc('create_invitation', {
    p_group_id: group.id,
    p_expires_hours: 168,
    p_max_uses: 10,
  })) as { token: string };
  await b.rpc('accept_invitation', { p_token: token, p_member_id: memberIds[1] as string });
  await b.sync();
  const ofB = addDinner(b, group.id, memberIds, 'Cena de B');
  await b.sync();
  await a.sync();
  return { a, b, group, memberIds, ofA, ofB };
}

describe('descarga completa tras la migración 0006', () => {
  it('trae quién anotó lo que ya estaba y no pierde lo que está sin subir', async () => {
    const { a, b, group, memberIds, ofA, ofB } = await shared();
    const pending = addDinner(b, group.id, memberIds, 'Café sin subir');
    b.repos.expenses.remove(ofB.id, b.repos.expenses.get(ofB.id)!.version);
    restartDownload(b);

    // Sin red para subir: la descarga sola ya trae el creador, sin tocar lo pendiente.
    const pulled = await b.remote.pull(b.store.pullCursors(), 1000);
    b.store.applyPull(pulled);

    expect(values(b, `SELECT created_by FROM expenses WHERE id = '${ofA.id}'`)).toEqual([
      [a.userId],
    ]);
    // El borrado sin subir sigue borrado y pendiente, y además sabe quién lo anotó.
    expect(
      values(
        b,
        `SELECT created_by, deleted_at IS NOT NULL, version <> synced_version
         FROM expenses WHERE id = '${ofB.id}'`,
      ),
    ).toEqual([[b.userId, 1, 1]]);
    expect(b.repos.expenses.get(pending.id)?.title).toBe('Café sin subir');
    expect(b.store.counts()).toMatchObject({ pending: 2 });

    await b.sync();

    expect(b.store.counts()).toEqual({ pending: 0, failed: 0, conflicts: 0, lost: 0 });
    expect(
      await server.query(`select title, deleted_at is not null as deleted from public.expenses
        where group_id = '${group.id}' order by title`),
    ).toEqual([
      { title: 'Café sin subir', deleted: false },
      { title: 'Cena de A', deleted: false },
      { title: 'Cena de B', deleted: true },
    ]);
  });

  it('si le quitan el acceso justo antes, el grupo pasa a solo lectura y no se pierde nada', async () => {
    const { a, b, group, memberIds } = await shared();
    addDinner(b, group.id, memberIds, 'Café sin subir');
    restartDownload(b);
    await a.rpc('remove_access', { p_group_id: group.id, p_user_id: b.userId });

    const result = await b.sync();

    expect(result).toMatchObject({ lost: 1, held: 0 });
    expect(values(b, 'SELECT access_lost_at IS NOT NULL FROM groups')).toEqual([[1]]);
    expect(values(b, 'SELECT count(*) FROM expenses')).toEqual([[3]]);
    expect(b.store.counts()).toMatchObject({ lost: 1, pending: 0 });
  });
});
