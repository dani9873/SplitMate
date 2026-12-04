import { act, screen, userEvent } from '@testing-library/react-native';

import { createTestGroup, createTestRepositories, type TestRepositories } from '@/db/test-utils';
import { UndoProvider } from '@/features/undo';
import { changeLanguage } from '@/i18n';
import { renderWithDatabase } from '@/test/render';

import { EntryDetailScreen } from '../EntryDetailScreen';

const mockParams: { groupId?: string; entryId?: string } = {};
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
}));

const ANA_ACCOUNT = '01990000-0000-7000-8000-0000000000aa';
const NOW = 1_790_000_000_000;

beforeEach(async () => {
  await act(() => changeLanguage('es'));
});

afterAll(async () => {
  await act(() => changeLanguage('en'));
});

interface Options {
  /** El papel de este teléfono. */
  role?: 'owner' | 'member';
  /** De quién es el gasto: de este teléfono, de Ana (otra cuenta) o de nadie conocido. */
  creator?: 'me' | 'ana' | 'gone' | null;
  kind?: 'expense' | 'transfer';
  archived?: boolean;
  deleted?: boolean;
}

/** Un grupo compartido en el que este teléfono es Beto y Ana es otra cuenta. */
async function setup({
  role = 'member',
  creator = 'ana',
  kind = 'expense',
  archived = false,
  deleted = false,
}: Options = {}) {
  const ctx: TestRepositories = await createTestRepositories();
  const { group, ids } = createTestGroup(ctx);
  const me = ctx.repos.profile.get()!.id;
  const entry =
    kind === 'expense'
      ? ctx.repos.expenses.add({
          groupId: group.id,
          title: 'Cena',
          amount: 3000,
          currency: 'USD',
          payers: [{ memberId: ids[0] as string, amount: 3000 }],
          split: { method: 'equal', participants: [ids[0] as string, ids[1] as string] },
          occurredOn: '2026-10-08',
        })
      : ctx.repos.transfers.add({
          groupId: group.id,
          fromMemberId: ids[1] as string,
          toMemberId: ids[0] as string,
          amount: 500,
          currency: 'USD',
          occurredOn: '2026-10-08',
        });
  ctx.sqlite.run(
    `INSERT INTO users (id, created_at, updated_at, display_name, is_remote)
     VALUES ('${ANA_ACCOUNT}', ${NOW}, ${NOW}, '?', 1)`,
  );
  ctx.sqlite.run(`UPDATE group_members SET user_id = NULL WHERE id = '${ids[0]}'`);
  ctx.sqlite.run(`UPDATE group_members SET user_id = '${me}' WHERE id = '${ids[1]}'`);
  ctx.sqlite.run(`UPDATE group_members SET user_id = '${ANA_ACCOUNT}' WHERE id = '${ids[0]}'`);
  const createdBy = { me, ana: ANA_ACCOUNT, gone: '01990000-0000-7000-8000-0000000000ee' };
  const table = kind === 'expense' ? 'expenses' : 'transfers';
  ctx.sqlite.run(`UPDATE ${table} SET created_by = ?, server_version = 1`, [
    creator === null ? null : createdBy[creator],
  ]);
  if (deleted) {
    // Como queda al borrarlo: el movimiento y sus líneas, en el mismo instante.
    ctx.sqlite.run(`UPDATE ${table} SET deleted_at = ${NOW}`);
    if (kind === 'expense') {
      ctx.sqlite.run(`UPDATE expense_payers SET deleted_at = ${NOW}`);
      ctx.sqlite.run(`UPDATE expense_splits SET deleted_at = ${NOW}`);
    }
  }
  const grant = (id: string, userId: string, accessRole: string) =>
    ctx.sqlite.run(
      `INSERT INTO group_access (id, group_id, user_id, role, created_at, updated_at, version)
       VALUES ('${id}', '${group.id}', '${userId}', '${accessRole}', ${NOW}, ${NOW}, 1)`,
    );
  grant('a-me', me, role);
  grant('a-ana', ANA_ACCOUNT, role === 'owner' ? 'member' : 'owner');
  if (archived) {
    ctx.sqlite.run(`UPDATE groups SET archived_at = ${NOW}`);
  }
  mockParams.groupId = group.id;
  mockParams.entryId = entry.id;
  await renderWithDatabase(
    <UndoProvider>
      <EntryDetailScreen />
    </UndoProvider>,
    ctx,
  );
  await screen.findByTestId('entry-amount');
  return { ctx, group, ids, entry };
}

describe('detalle de un movimiento: permisos', () => {
  it.each(['expense', 'transfer'] as const)(
    'ajeno (%s): sin Editar ni Eliminar, dice quién puede y lo explica',
    async (kind) => {
      const user = userEvent.setup();
      await setup({ kind });

      expect(screen.queryByTestId('edit-entry')).toBeNull();
      expect(screen.queryByTestId('delete-entry')).toBeNull();
      expect(screen.getByText('Lo anotó Ana')).toBeOnTheScreen();
      expect(screen.getByText('Solo Ana o el dueño del grupo pueden cambiarlo')).toBeOnTheScreen();

      await user.press(screen.getByTestId('help-movementPermissions'));
      expect(
        screen.getByRole('header', { name: 'Quién puede cambiar un movimiento' }),
      ).toBeOnTheScreen();
    },
  );

  it('propio: con los botones y «Lo anotaste tú»', async () => {
    await setup({ creator: 'me' });

    expect(screen.getByText('Lo anotaste tú')).toBeOnTheScreen();
    expect(screen.getByTestId('edit-entry')).toBeOnTheScreen();
    expect(screen.getByTestId('delete-entry')).toBeOnTheScreen();
    expect(screen.queryByTestId('help-movementPermissions')).toBeNull();
  });

  it('la dueña ve los botones en lo ajeno, con quién lo anotó', async () => {
    await setup({ role: 'owner' });

    expect(screen.getByText('Lo anotó Ana')).toBeOnTheScreen();
    expect(screen.getByTestId('edit-entry')).toBeOnTheScreen();
    expect(screen.getByTestId('delete-entry')).toBeOnTheScreen();
  });

  it.each([
    ['de una cuenta que ya no está', 'gone' as const],
    ['sin creador conocido', null],
  ])('%s: solo el dueño', async (_name, creator) => {
    await setup({ creator });

    expect(screen.getByText('Lo anotó alguien que ya no está en el grupo')).toBeOnTheScreen();
    expect(screen.getByText('Solo el dueño del grupo puede cambiarlo')).toBeOnTheScreen();
    expect(screen.queryByTestId('edit-entry')).toBeNull();
  });

  it('en un grupo archivado no hay botones ni aviso de permisos', async () => {
    await setup({ archived: true });

    expect(screen.queryByTestId('edit-entry')).toBeNull();
    expect(screen.queryByTestId('help-movementPermissions')).toBeNull();
  });

  it('en inglés', async () => {
    await act(() => changeLanguage('en'));
    await setup();

    expect(screen.getByText('Added by Ana')).toBeOnTheScreen();
    expect(screen.getByText('Only Ana or the group owner can change it')).toBeOnTheScreen();
  });
});

describe('detalle de un movimiento eliminado (desde el historial)', () => {
  it.each(['expense', 'transfer'] as const)(
    'de solo lectura (%s), con «Restaurar» para quien puede',
    async (kind) => {
      const user = userEvent.setup();
      const { ctx, entry } = await setup({ kind, creator: 'me', deleted: true });

      expect(screen.getByText('Este movimiento está eliminado.')).toBeOnTheScreen();
      expect(screen.queryByTestId('edit-entry')).toBeNull();
      expect(screen.queryByTestId('delete-entry')).toBeNull();

      await user.press(screen.getByTestId('restore-entry'));

      const repo = kind === 'expense' ? ctx.repos.expenses : ctx.repos.transfers;
      expect(repo.get(entry.id)).toBeDefined();
      expect(screen.queryByText('Este movimiento está eliminado.')).toBeNull();
      expect(screen.getByTestId('edit-entry')).toBeOnTheScreen();
    },
  );

  it('conserva quién pagó y cómo se dividía', async () => {
    await setup({ creator: 'me', deleted: true });

    expect(screen.getByText('Pagado por')).toBeOnTheScreen();
    expect(screen.getAllByText('Ana').length).toBeGreaterThan(0);
    // El total y lo que pagó Ana.
    expect(screen.getAllByText('$30.00').length).toBeGreaterThan(1);
  });

  it('la dueña restaura lo ajeno', async () => {
    await setup({ role: 'owner', deleted: true });

    expect(screen.getByTestId('restore-entry')).toBeOnTheScreen();
  });

  it('sin permiso no hay «Restaurar»', async () => {
    await setup({ deleted: true });

    expect(screen.queryByTestId('restore-entry')).toBeNull();
    expect(screen.getByText('Solo Ana o el dueño del grupo pueden cambiarlo')).toBeOnTheScreen();
  });

  it('en un grupo archivado tampoco', async () => {
    await setup({ creator: 'me', deleted: true, archived: true });

    expect(screen.queryByTestId('restore-entry')).toBeNull();
    expect(screen.getByText('Este movimiento está eliminado.')).toBeOnTheScreen();
  });
});
