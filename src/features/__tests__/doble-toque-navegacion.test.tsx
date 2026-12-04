import { useState } from 'react';
import { fireEvent } from '@testing-library/react-native';
import { act, renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';

import { openAccountDatabase } from '@/db/client';
import { createTestGroup, createTestRepositories, type TestRepositories } from '@/db/test-utils';
import { AuthProvider } from '@/features/auth';
import { TEST_SESSION, createFakeAuthService } from '@/features/auth/test-utils';
import { RootNavigator } from '@/features/navigation';
import { changeLanguage } from '@/i18n';

// En un teléfono lento, el segundo toque de un doble toque se atiende cuando la primera pantalla ya
// se dibujó, o llega mientras corre la animación: cualquier ventana de tiempo ya venció. Aquí se
// imita con un segundo toque, sobre el mismo botón, mucho después del primero.

const route = (path: string) => require(`../../../app/${path}`).default;

jest.mock('@/db/client', () => ({ openAccountDatabase: jest.fn() }));
jest.setTimeout(60_000);

const LATE_MS = 2_000;

let ctx: TestRepositories;

function TestRoot() {
  const [service] = useState(() => createFakeAuthService({ restore: async () => TEST_SESSION }));
  return (
    <AuthProvider service={service}>
      <RootNavigator />
    </AuthProvider>
  );
}

const routes = () => ({
  _layout: TestRoot,
  '(auth)/_layout': route('(auth)/_layout'),
  '(auth)/welcome': route('(auth)/welcome'),
  '(app)/_layout': route('(app)/_layout'),
  '(app)/(tabs)/_layout': route('(app)/(tabs)/_layout'),
  '(app)/(tabs)/index': route('(app)/(tabs)/index'),
  '(app)/(tabs)/activity': route('(app)/(tabs)/activity'),
  '(app)/(tabs)/settings': route('(app)/(tabs)/settings'),
  '(app)/join': route('(app)/join'),
  '(app)/groups/new': route('(app)/groups/new'),
  '(app)/groups/[groupId]/index': route('(app)/groups/[groupId]/index'),
  '(app)/groups/[groupId]/settings': route('(app)/groups/[groupId]/settings'),
  '(app)/groups/[groupId]/invite': route('(app)/groups/[groupId]/invite'),
  '(app)/groups/[groupId]/history': route('(app)/groups/[groupId]/history'),
  '(app)/groups/[groupId]/entries/new': route('(app)/groups/[groupId]/entries/new'),
});

/** Toca, deja pasar el tiempo y vuelve a tocar el mismo botón de la pantalla de origen. */
async function tapAndTapLate(testID: string) {
  const button = await screen.findByTestId(testID);
  await act(async () => {
    fireEvent.press(button);
  });
  await act(async () => {
    jest.advanceTimersByTime(LATE_MS);
  });
  await act(async () => {
    fireEvent.press(button);
  });
}

/** Con una sola pantalla apilada, un `back` devuelve al origen. */
async function expectSingleScreen(opened: string, origin: string) {
  await screen.findByTestId(opened);
  await act(() => router.back());
  expect(screen.queryByTestId(opened)).toBeNull();
  expect(screen.getByTestId(origin)).toBeOnTheScreen();
}

describe('doble toque lento sobre un botón que navega', () => {
  beforeEach(async () => {
    ctx = await createTestRepositories();
    jest.mocked(openAccountDatabase).mockResolvedValue({ db: ctx.db, close: jest.fn() });
    await act(() => changeLanguage('es'));
  });

  afterAll(async () => {
    await act(() => changeLanguage('en'));
  });

  it('"Nuevo grupo" en la lista abre una sola pantalla', async () => {
    createTestGroup(ctx);
    await renderRouter(routes(), { initialUrl: '/' });

    await tapAndTapLate('new-group');

    await expectSingleScreen('create-group-screen', 'groups-screen');
  });

  it('"Crear grupo" del estado vacío abre una sola pantalla', async () => {
    await renderRouter(routes(), { initialUrl: '/' });
    const button = await screen.findByRole('button', { name: 'Crear grupo' });

    await act(async () => {
      fireEvent.press(button);
    });
    await act(async () => {
      jest.advanceTimersByTime(LATE_MS);
    });
    await act(async () => {
      fireEvent.press(button);
    });

    await expectSingleScreen('create-group-screen', 'groups-screen');
  });

  it('los ajustes de un grupo se abren una sola vez', async () => {
    const { group } = createTestGroup(ctx);
    await renderRouter(routes(), { initialUrl: `/groups/${group.id}` });

    await tapAndTapLate('group-settings');

    await expectSingleScreen('group-settings-screen', 'group-detail-screen');
  });

  it('el historial de un grupo se abre una sola vez', async () => {
    const { group } = createTestGroup(ctx);
    await renderRouter(routes(), { initialUrl: `/groups/${group.id}` });

    await tapAndTapLate('group-history');

    await expectSingleScreen('history-screen', 'group-detail-screen');
  });

  it('"Invitar" abre una sola pantalla', async () => {
    const { group } = createTestGroup(ctx);
    await renderRouter(routes(), { initialUrl: `/groups/${group.id}` });

    await tapAndTapLate('group-invite');
    await act(() => router.back());

    expect(screen.getByTestId('group-detail-screen')).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: /Invitar/ })).toBeNull();
  });

  it('la tarjeta de un grupo abre una sola pantalla', async () => {
    const { group } = createTestGroup(ctx);
    await renderRouter(routes(), { initialUrl: '/' });

    await tapAndTapLate(`group-card-${group.id}`);

    await expectSingleScreen('group-detail-screen', 'groups-screen');
  });

  it('"Unirme con un enlace" abre una sola pantalla', async () => {
    createTestGroup(ctx);
    await renderRouter(routes(), { initialUrl: '/' });

    await tapAndTapLate('join-with-link');

    await expectSingleScreen('join-screen', 'groups-screen');
  });

  it('"Nuevo gasto" abre un solo formulario', async () => {
    const { group } = createTestGroup(ctx);
    await renderRouter(routes(), { initialUrl: `/groups/${group.id}` });

    await tapAndTapLate('add-entry');

    await expectSingleScreen('entry-form-screen', 'group-detail-screen');
  });

  it('dos botones distintos tocados uno tras otro abren solo la primera pantalla', async () => {
    const { group } = createTestGroup(ctx);
    await renderRouter(routes(), { initialUrl: `/groups/${group.id}` });
    const settings = await screen.findByTestId('group-settings');
    const addEntry = screen.getByTestId('add-entry');

    await act(async () => {
      fireEvent.press(settings);
    });
    await act(async () => {
      fireEvent.press(addEntry);
    });

    expect(screen.queryByTestId('entry-form-screen')).toBeNull();
    await expectSingleScreen('group-settings-screen', 'group-detail-screen');
  });

  it('al volver a la pantalla de origen, el botón navega otra vez', async () => {
    const { group } = createTestGroup(ctx);
    await renderRouter(routes(), { initialUrl: `/groups/${group.id}` });

    await tapAndTapLate('group-settings');
    await expectSingleScreen('group-settings-screen', 'group-detail-screen');
    await act(async () => {
      jest.advanceTimersByTime(LATE_MS);
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('group-settings'));
    });

    expect(await screen.findByTestId('group-settings-screen')).toBeOnTheScreen();
  });
});
