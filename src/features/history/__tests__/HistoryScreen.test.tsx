import { act, screen, userEvent, waitFor } from '@testing-library/react-native';

import { createTestGroup, createTestRepositories, type TestRepositories } from '@/db/test-utils';
import type { HistoryEntry } from '@/db/sync';
import { changeLanguage } from '@/i18n';
import { renderWithDatabase } from '@/test/render';

import { createFakeHistoryService } from '../fake-history';
import { HistoryError } from '../history-service';
import { HistoryScreen } from '../HistoryScreen';
import { expenseEntry, memberEntry, THING } from '../test-entries';

const mockParams: { groupId?: string } = {};
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
}));

beforeEach(async () => {
  mockPush.mockClear();
  await act(() => changeLanguage('es'));
});

afterAll(async () => {
  await act(() => changeLanguage('en'));
});

async function setup(
  service = createFakeHistoryService(),
  stored: (ids: readonly string[]) => HistoryEntry[] = () => [],
) {
  const ctx: TestRepositories = await createTestRepositories();
  const { group, ids } = createTestGroup(ctx);
  ctx.repos.history.save(group.id, stored(ids));
  mockParams.groupId = group.id;
  await renderWithDatabase(<HistoryScreen />, ctx, { history: service });
  await screen.findByTestId('history-screen');
  return { ctx, group, ids, service };
}

const created = (ids: readonly string[], id: number, title: string, day: number) =>
  expenseEntry(
    {
      id,
      action: 'create',
      actorMemberId: ids[0] as string,
      changedAt: new Date(2026, 9, day, 12, 0).getTime(),
    },
    { title },
  );

describe('pantalla del historial', () => {
  it('vacío: lo dice, después de buscar lo nuevo desde 0', async () => {
    const { group, service } = await setup();

    expect(await screen.findByText('Todavía no hay cambios')).toBeOnTheScreen();
    expect(service.fetchNew).toHaveBeenCalledWith(group.id, 0);
  });

  it('pide desde lo último guardado, guarda lo nuevo y lo muestra por día', async () => {
    const service = createFakeHistoryService();
    let ids_: readonly string[] = [];
    service.fetchNew.mockImplementation(async () => ({
      entries: [created(ids_, 5, 'Taxi', 12)],
      hasMore: false,
    }));
    const { ctx, group } = await setup(service, (ids) => {
      ids_ = ids;
      return [created(ids, 2, 'Cena', 10)];
    });

    expect(await screen.findByText('Ana anotó «Taxi» · $45.00')).toBeOnTheScreen();
    expect(screen.getByText('Ana anotó «Cena» · $45.00')).toBeOnTheScreen();
    expect(service.fetchNew).toHaveBeenCalledWith(group.id, 2);
    expect(ctx.repos.history.list(group.id).map((e) => e.id)).toEqual([5, 2]);
    // El orden lo cubre history-rows.test: la lista virtualizada no lo refleja en el árbol.
    expect(screen.getByText(/10 de octubre/)).toBeOnTheScreen();
    expect(screen.getByText(/12 de octubre/)).toBeOnTheScreen();
  });

  it('sin conexión muestra lo guardado y lo avisa', async () => {
    const service = createFakeHistoryService({
      fetchNew: jest.fn().mockRejectedValue(new HistoryError('OFFLINE')),
    });
    await setup(service, (ids) => [created(ids, 2, 'Cena', 10)]);

    expect(
      await screen.findByText('Sin conexión: esto es lo que ya estaba descargado.'),
    ).toBeOnTheScreen();
    expect(screen.getByText('Ana anotó «Cena» · $45.00')).toBeOnTheScreen();
  });

  it('si falla, conserva lo guardado y deja reintentar', async () => {
    const user = userEvent.setup();
    const fetchNew = jest
      .fn()
      .mockRejectedValueOnce(new HistoryError('SERVER'))
      .mockResolvedValue({ entries: [], hasMore: false });
    await setup(createFakeHistoryService({ fetchNew }), (ids) => [created(ids, 2, 'Cena', 10)]);

    expect(await screen.findByText('No se pudo actualizar el historial.')).toBeOnTheScreen();
    expect(screen.getByText('Ana anotó «Cena» · $45.00')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Reintentar' }));

    await waitFor(() => expect(fetchNew).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByText('No se pudo actualizar el historial.')).toBeNull(),
    );
  });

  it('si quedaron más, ofrece cargarlos', async () => {
    const user = userEvent.setup();
    const service = createFakeHistoryService();
    let ids_: readonly string[] = [];
    service.fetchNew
      .mockImplementationOnce(async () => ({
        entries: [created(ids_, 1, 'Cena', 10)],
        hasMore: true,
      }))
      .mockImplementationOnce(async () => ({
        entries: [created(ids_, 2, 'Taxi', 11)],
        hasMore: false,
      }));
    const { group } = await setup(service, (ids) => {
      ids_ = ids;
      return [];
    });

    await user.press(await screen.findByRole('button', { name: 'Cargar más' }));

    expect(await screen.findByText('Ana anotó «Taxi» · $45.00')).toBeOnTheScreen();
    expect(service.fetchNew).toHaveBeenLastCalledWith(group.id, 1);
    expect(screen.queryByRole('button', { name: 'Cargar más' })).toBeNull();
  });

  it('tocar un movimiento abre su detalle; un miembro no es tocable', async () => {
    const user = userEvent.setup();
    const { group } = await setup(createFakeHistoryService(), (ids) => [
      created(ids, 2, 'Cena', 10),
      memberEntry({ id: 3, action: 'create', actorMemberId: ids[0] as string }, 'Dani'),
    ]);

    await user.press(await screen.findByText('Ana agregó a Dani'));
    expect(mockPush).not.toHaveBeenCalled();
    await user.press(screen.getByText('Ana anotó «Cena» · $45.00'));

    expect(mockPush).toHaveBeenCalledWith(`/groups/${group.id}/entries/${THING}`);
  });

  it('el «?» explica que nadie puede borrarlo', async () => {
    const user = userEvent.setup();
    await setup();

    await user.press(screen.getByTestId('help-history'));

    expect(screen.getByRole('header', { name: 'Historial del grupo' })).toBeOnTheScreen();
    expect(screen.getByText(/Nadie puede borrarlo/)).toBeOnTheScreen();
  });
});
