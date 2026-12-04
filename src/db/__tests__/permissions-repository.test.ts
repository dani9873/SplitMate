import { RepositoryError, type AddExpenseInput } from '../repositories';
import { readPermissionContext } from '../repositories/permissions';
import { createTestGroup, createTestRepositories, type TestRepositories } from '../test-utils';

/**
 * Los permisos en el teléfono (Fase 4c): lo que el servidor rechazaría ni siquiera se guarda. La
 * barrera real es el servidor.
 */

const ANA_ACCOUNT = '01990000-0000-7000-8000-0000000000aa';
const NOW = 1_790_000_000_000;

const code = (expected: string) => expect.objectContaining({ code: expected });

function grant(
  ctx: TestRepositories,
  groupId: string,
  userId: string,
  role: 'owner' | 'member',
  deletedAt: number | null = null,
) {
  ctx.sqlite.run(
    `INSERT INTO group_access (id, group_id, user_id, role, created_at, updated_at, deleted_at, version)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
    [`${groupId}:${userId}`, groupId, userId, role, NOW, NOW, deletedAt],
  );
}

function addAccount(ctx: TestRepositories, id: string) {
  ctx.sqlite.run(
    `INSERT INTO users (id, created_at, updated_at, display_name, is_remote) VALUES (?, ?, ?, '?', 1)`,
    [id, NOW, NOW],
  );
}

const dinner = (groupId: string, ids: readonly string[], title = 'Cena'): AddExpenseInput => ({
  groupId,
  title,
  amount: 3000,
  currency: 'USD',
  payers: [{ memberId: ids[0] as string, amount: 3000 }],
  split: { method: 'equal', participants: [ids[0] as string, ids[1] as string] },
  occurredOn: '2026-10-09',
});

const payment = (groupId: string, ids: readonly string[]) => ({
  groupId,
  fromMemberId: ids[1] as string,
  toMemberId: ids[0] as string,
  amount: 500,
  currency: 'USD',
  occurredOn: '2026-10-09',
});

/**
 * Un grupo compartido en el que este teléfono es Beto: Ana (otra cuenta) es la dueña. Hay un gasto y
 * una transferencia de Ana y otro par de Beto, todos ya en el servidor.
 */
async function asMember() {
  const ctx = await createTestRepositories();
  const { group, ids } = createTestGroup(ctx);
  const me = ctx.repos.profile.get()!.id;
  const [ana, beto] = ids as [string, string, string];
  const mine = {
    expense: ctx.repos.expenses.add(dinner(group.id, ids, 'De Beto')),
    transfer: ctx.repos.transfers.add(payment(group.id, ids)),
  };
  const hers = {
    expense: ctx.repos.expenses.add(dinner(group.id, ids, 'De Ana')),
    transfer: ctx.repos.transfers.add(payment(group.id, ids)),
  };
  addAccount(ctx, ANA_ACCOUNT);
  ctx.sqlite.run(`UPDATE group_members SET user_id = NULL WHERE id = ?`, [ana]);
  ctx.sqlite.run(`UPDATE group_members SET user_id = ? WHERE id = ?`, [me, beto]);
  ctx.sqlite.run(`UPDATE group_members SET user_id = ? WHERE id = ?`, [ANA_ACCOUNT, ana]);
  ctx.sqlite.run(`UPDATE expenses SET created_by = ? WHERE id = ?`, [ANA_ACCOUNT, hers.expense.id]);
  ctx.sqlite.run(`UPDATE transfers SET created_by = ? WHERE id = ?`, [
    ANA_ACCOUNT,
    hers.transfer.id,
  ]);
  for (const table of ['expenses', 'transfers']) {
    ctx.sqlite.run(`UPDATE ${table} SET server_version = 1, synced_version = version`);
  }
  grant(ctx, group.id, ANA_ACCOUNT, 'owner');
  grant(ctx, group.id, me, 'member');
  return { ...ctx, group, ids, me, ana, beto, mine, hers };
}

/** El mismo grupo visto por la dueña: Ana es este teléfono y Beto, otra cuenta. */
async function asOwner() {
  const s = await asMember();
  s.sqlite.run(`UPDATE group_access SET role = 'owner' WHERE user_id = ?`, [s.me]);
  s.sqlite.run(`UPDATE group_access SET role = 'member' WHERE user_id = ?`, [ANA_ACCOUNT]);
  return s;
}

const dump = (ctx: TestRepositories) =>
  ['expenses', 'expense_payers', 'expense_splits', 'transfers', 'group_members'].map(
    (table) => ctx.sqlite.exec(`SELECT * FROM ${table} ORDER BY id`)[0]?.values,
  );

describe('readPermissionContext', () => {
  it('un grupo que todavía no se sube es de quien lo creó, y no es compartido', async () => {
    const ctx = await createTestRepositories();
    const { group } = createTestGroup(ctx);

    expect(readPermissionContext(ctx.db, group.id)).toEqual({
      localUserId: ctx.repos.profile.get()!.id,
      isOwner: true,
      shared: false,
    });
  });

  it('sin perfil local ni filas de acceso no hay a quién restringir', async () => {
    const ctx = await createTestRepositories();
    const user = ctx.repos.users.create({ displayName: 'Ana' });
    const group = ctx.repos.groups.create({
      name: 'Viaje',
      currency: 'USD',
      createdBy: user.id,
      members: [{ displayName: 'Ana', userId: user.id }],
    });

    expect(readPermissionContext(ctx.db, group.id)).toEqual({
      localUserId: null,
      isOwner: true,
      shared: false,
    });
  });

  it('sin filas de acceso, un grupo creado por otra cuenta no es mío', async () => {
    const ctx = await createTestRepositories();
    const { group } = createTestGroup(ctx);
    addAccount(ctx, ANA_ACCOUNT);
    ctx.sqlite.run(`UPDATE groups SET created_by = ?`, [ANA_ACCOUNT]);

    expect(readPermissionContext(ctx.db, group.id).isOwner).toBe(false);
  });

  it('con filas de acceso manda el papel, y es compartido si hay otra cuenta activa', async () => {
    const s = await asMember();

    expect(readPermissionContext(s.db, s.group.id)).toEqual({
      localUserId: s.me,
      isOwner: false,
      shared: true,
    });
  });

  it('un acceso retirado no cuenta ni como dueño ni como compartido', async () => {
    const ctx = await createTestRepositories();
    const { group } = createTestGroup(ctx);
    const me = ctx.repos.profile.get()!.id;
    addAccount(ctx, ANA_ACCOUNT);
    grant(ctx, group.id, me, 'owner', NOW);
    grant(ctx, group.id, ANA_ACCOUNT, 'member', NOW);

    expect(readPermissionContext(ctx.db, group.id)).toMatchObject({
      isOwner: false,
      shared: false,
    });
  });
});

describe('un miembro con los movimientos de otra persona', () => {
  it.each([
    [
      'editar un gasto',
      (s: Awaited<ReturnType<typeof asMember>>) =>
        s.repos.expenses.update(
          s.hers.expense.id,
          s.hers.expense.version,
          dinner(s.group.id, s.ids, 'Cambiada'),
        ),
    ],
    [
      'eliminar un gasto',
      (s: Awaited<ReturnType<typeof asMember>>) =>
        s.repos.expenses.remove(s.hers.expense.id, s.hers.expense.version),
    ],
    [
      'editar una transferencia',
      (s: Awaited<ReturnType<typeof asMember>>) =>
        s.repos.transfers.update(
          s.hers.transfer.id,
          s.hers.transfer.version,
          payment(s.group.id, s.ids),
        ),
    ],
    [
      'eliminar una transferencia',
      (s: Awaited<ReturnType<typeof asMember>>) =>
        s.repos.transfers.remove(s.hers.transfer.id, s.hers.transfer.version),
    ],
  ])('no puede %s y nada cambia', async (_name, change) => {
    const s = await asMember();
    const before = dump(s);

    expect(() => change(s)).toThrow(code('NOT_ALLOWED'));
    expect(() => change(s)).toThrow(RepositoryError);
    expect(dump(s)).toEqual(before);
  });

  it('no puede restaurar un gasto ni una transferencia ajenos', async () => {
    const s = await asMember();
    s.sqlite.run(`UPDATE expenses SET deleted_at = ? WHERE id = ?`, [NOW, s.hers.expense.id]);
    s.sqlite.run(`UPDATE transfers SET deleted_at = ? WHERE id = ?`, [NOW, s.hers.transfer.id]);
    const before = dump(s);

    expect(() => s.repos.expenses.restore(s.hers.expense.id, s.hers.expense.version)).toThrow(
      code('NOT_ALLOWED'),
    );
    expect(() => s.repos.transfers.restore(s.hers.transfer.id, s.hers.transfer.version)).toThrow(
      code('NOT_ALLOWED'),
    );
    expect(dump(s)).toEqual(before);
  });

  it('un movimiento ya subido y sin creador es solo de la dueña', async () => {
    const s = await asMember();
    s.sqlite.run(`UPDATE expenses SET created_by = NULL WHERE id = ?`, [s.hers.expense.id]);

    expect(() => s.repos.expenses.remove(s.hers.expense.id, s.hers.expense.version)).toThrow(
      code('NOT_ALLOWED'),
    );
  });
});

describe('lo que un miembro sí puede', () => {
  it('editar, eliminar y restaurar lo suyo', async () => {
    const s = await asMember();
    const { expense, transfer } = s.mine;

    const edited = s.repos.expenses.update(
      expense.id,
      expense.version,
      dinner(s.group.id, s.ids, 'Cambiada'),
    );
    s.repos.expenses.remove(expense.id, edited.version);
    s.repos.expenses.restore(expense.id, edited.version + 1);
    s.repos.transfers.remove(transfer.id, transfer.version);
    s.repos.transfers.restore(transfer.id, transfer.version + 1);

    expect(s.repos.expenses.get(expense.id)?.title).toBe('Cambiada');
    expect(s.repos.transfers.get(transfer.id)).toBeDefined();
  });

  it('un movimiento sin creador que aún no se subió es suyo', async () => {
    const s = await asMember();
    // Anterior a la columna y todavía sin subir.
    s.sqlite.run(
      `UPDATE expenses SET created_by = NULL, server_version = NULL, synced_version = 0
       WHERE id = ?`,
      [s.mine.expense.id],
    );

    expect(() => s.repos.expenses.remove(s.mine.expense.id, s.mine.expense.version)).not.toThrow();
  });

  it('crear movimientos', async () => {
    const s = await asMember();

    expect(s.repos.expenses.add(dinner(s.group.id, s.ids)).createdBy).toBe(s.me);
    expect(s.repos.transfers.add(payment(s.group.id, s.ids)).createdBy).toBe(s.me);
  });
});

describe('nombres de miembros', () => {
  const memberOf = (s: Awaited<ReturnType<typeof asMember>>, id: string) =>
    s.repos.members.listByGroup(s.group.id).find((m) => m.id === id)!;

  it('un miembro renombra el suyo y no el de otra persona, tenga cuenta o no', async () => {
    const s = await asMember();
    const [, , carla] = s.ids as [string, string, string];

    s.repos.members.rename(s.beto, memberOf(s, s.beto).version, 'Betito');
    expect(memberOf(s, s.beto).displayName).toBe('Betito');
    expect(() => s.repos.members.rename(s.ana, memberOf(s, s.ana).version, 'Anita')).toThrow(
      code('NOT_ALLOWED'),
    );
    expect(() => s.repos.members.rename(carla, memberOf(s, carla).version, 'Carlita')).toThrow(
      code('NOT_ALLOWED'),
    );
    expect(memberOf(s, s.ana).displayName).toBe('Ana');
  });

  it('un miembro puede seguir agregando miembros', async () => {
    const s = await asMember();

    expect(() => s.repos.members.add(s.group.id, 'Dani')).not.toThrow();
  });

  it('la dueña renombra a cualquiera', async () => {
    const s = await asOwner();

    s.repos.members.rename(s.ana, memberOf(s, s.ana).version, 'Anita');

    expect(memberOf(s, s.ana).displayName).toBe('Anita');
  });
});

describe('«soy yo»', () => {
  const myMember = (s: Awaited<ReturnType<typeof asMember>>) =>
    s.repos.members.listMine().map((m) => m.id);

  it('en un grupo compartido, quien no es dueño no lo cambia ni lo suelta', async () => {
    const s = await asMember();
    const [, , carla] = s.ids as [string, string, string];
    const before = dump(s);

    expect(() => s.repos.members.setCurrentMember(s.group.id, carla)).toThrow(code('NOT_ALLOWED'));
    expect(() => s.repos.members.setCurrentMember(s.group.id, null)).toThrow(code('NOT_ALLOWED'));
    expect(dump(s)).toEqual(before);
  });

  it('volver a elegirse a sí mismo no es un cambio', async () => {
    const s = await asMember();
    const before = dump(s);

    expect(() => s.repos.members.setCurrentMember(s.group.id, s.beto)).not.toThrow();
    expect(dump(s)).toEqual(before);
  });

  it('sin tener ninguno, elige una vez', async () => {
    const s = await asMember();
    const [, , carla] = s.ids as [string, string, string];
    s.sqlite.run(`UPDATE group_members SET user_id = NULL WHERE id = ?`, [s.beto]);

    s.repos.members.setCurrentMember(s.group.id, carla);

    expect(myMember(s)).toEqual([carla]);
    expect(() => s.repos.members.setCurrentMember(s.group.id, s.beto)).toThrow(code('NOT_ALLOWED'));
  });

  it('la dueña lo cambia', async () => {
    const s = await asOwner();
    const [, , carla] = s.ids as [string, string, string];

    s.repos.members.setCurrentMember(s.group.id, carla);

    expect(myMember(s)).toEqual([carla]);
  });
});
