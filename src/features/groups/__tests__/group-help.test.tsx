import { act, screen, userEvent } from '@testing-library/react-native';

import { createTestGroup, createTestRepositories } from '@/db/test-utils';
import { changeLanguage } from '@/i18n';
import { renderWithDatabase } from '@/test/render';

import { CreateGroupScreen } from '../CreateGroupScreen';
import { GroupSettingsScreen } from '../GroupSettingsScreen';

const mockParams: { groupId?: string } = {};
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
}));

beforeEach(async () => {
  await act(() => changeLanguage('es'));
});
afterEach(async () => {
  await act(() => changeLanguage('en'));
});

describe('ayuda de la moneda del grupo', () => {
  it('al crear un grupo', async () => {
    const user = userEvent.setup();
    await renderWithDatabase(<CreateGroupScreen />);
    await user.press(screen.getByTestId('help-groupCurrency'));
    expect(screen.getByRole('header', { name: 'Moneda del grupo' })).toBeOnTheScreen();
  });

  it('en los ajustes, aunque la moneda ya no se pueda cambiar', async () => {
    const ctx = await createTestRepositories();
    const { group, ids } = createTestGroup(ctx);
    ctx.repos.expenses.add({
      groupId: group.id,
      title: 'Cena',
      amount: 3000,
      currency: 'USD',
      payers: [{ memberId: ids[0]!, amount: 3000 }],
      split: { method: 'equal', participants: [ids[0]!, ids[1]!] },
      occurredOn: '2026-12-01',
    });
    mockParams.groupId = group.id;
    await renderWithDatabase(<GroupSettingsScreen />, ctx);
    expect(await screen.findByTestId('help-groupCurrency')).toBeOnTheScreen();
  });
});
