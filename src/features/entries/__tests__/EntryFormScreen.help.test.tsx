import { userEvent } from '@testing-library/react-native';
import { Slot, router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Text } from 'react-native';

import { DatabaseProvider } from '@/db/DatabaseProvider';
import { createTestGroup, createTestRepositories, type TestRepositories } from '@/db/test-utils';
import { AuthProvider } from '@/features/auth';
import { TEST_SESSION, createFakeAuthService } from '@/features/auth/test-utils';
import { changeLanguage } from '@/i18n';

import { EntryFormScreen } from '../EntryFormScreen';

let ctx: TestRepositories;
let group: ReturnType<typeof createTestGroup>;

function Providers() {
  const service = createFakeAuthService({ restore: async () => TEST_SESSION });
  return (
    <AuthProvider service={service}>
      <DatabaseProvider value={{ db: ctx.db, repos: ctx.repos, bus: ctx.bus }}>
        <Slot />
      </DatabaseProvider>
    </AuthProvider>
  );
}

async function openNew(query = '') {
  await renderRouter(
    {
      _layout: Providers,
      'groups/[groupId]/index': () => <Text testID="group-detail-screen">grupo</Text>,
      'groups/[groupId]/entries/new': EntryFormScreen,
    },
    { initialUrl: `/groups/${group.group.id}` },
  );
  await screen.findByTestId('group-detail-screen');
  await act(() => router.push(`/groups/${group.group.id}/entries/new${query}` as never));
  await screen.findByTestId('entry-form-screen');
}

beforeEach(async () => {
  await act(() => changeLanguage('es'));
  ctx = await createTestRepositories();
  group = createTestGroup(ctx);
});
afterEach(async () => {
  await act(() => changeLanguage('en'));
});

describe('ayuda en el formulario de movimiento', () => {
  it('un gasto tiene ayuda de tipo, moneda, categoría, pagó y dividir, sin la de tasa', async () => {
    await openNew();
    for (const id of ['entryType', 'entryCurrency', 'category', 'payer', 'split']) {
      expect(screen.getByTestId(`help-${id}`)).toBeOnTheScreen();
    }
    expect(screen.queryByTestId('help-exchangeRate')).toBeNull();
    expect(screen.queryByTestId('help-receiver')).toBeNull();
  });

  it('un ingreso explica «Recibió» en vez de «Pagó»', async () => {
    await openNew('?type=income');
    expect(screen.getByTestId('help-receiver')).toBeOnTheScreen();
    expect(screen.queryByTestId('help-payer')).toBeNull();
  });

  it('una transferencia conserva solo la ayuda de tipo y de moneda', async () => {
    await openNew('?type=transfer');
    expect(screen.getByTestId('help-entryType')).toBeOnTheScreen();
    expect(screen.getByTestId('help-entryCurrency')).toBeOnTheScreen();
    expect(screen.queryByTestId('help-split')).toBeNull();
  });

  it('con otra moneda aparece la ayuda de la tasa', async () => {
    const user = userEvent.setup();
    await openNew();
    await user.press(screen.getByTestId('entry-currency'));
    await user.press((await screen.findAllByTestId('currency-EUR'))[0]!);
    expect(screen.getByTestId('help-exchangeRate')).toBeOnTheScreen();
  });

  it('con varios pagadores sigue habiendo un solo «?»', async () => {
    await openNew();
    await fireEvent(screen.getByTestId('multiple-payers'), 'valueChange', true);
    expect(screen.getAllByTestId('help-payer')).toHaveLength(1);
  });

  it('abrir la ayuda no cambia lo escrito', async () => {
    const user = userEvent.setup();
    await openNew();
    await user.type(screen.getByTestId('entry-title'), 'Cena');
    await user.press(screen.getByTestId('help-split'));
    expect(screen.getByRole('header', { name: 'Formas de dividir' })).toBeOnTheScreen();
    expect(screen.getByTestId('entry-title').props.value).toBe('Cena');
  });
});
