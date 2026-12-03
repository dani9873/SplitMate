import { act, screen } from '@testing-library/react-native';

import { createTestGroup, createTestRepositories } from '@/db/test-utils';
import { UndoProvider } from '@/features/undo';
import { changeLanguage } from '@/i18n';
import { renderWithDatabase } from '@/test/render';

import { BalancesView } from '../BalancesView';

beforeEach(async () => {
  await act(() => changeLanguage('es'));
});
afterEach(async () => {
  await act(() => changeLanguage('en'));
});

async function mount(withExpense: boolean) {
  const ctx = await createTestRepositories();
  const { group, ids } = createTestGroup(ctx);
  if (withExpense) {
    ctx.repos.expenses.add({
      groupId: group.id,
      title: 'Cena',
      amount: 3000,
      currency: 'USD',
      payers: [{ memberId: ids[0]!, amount: 3000 }],
      split: { method: 'equal', participants: [ids[0]!, ids[1]!] },
      occurredOn: '2026-12-01',
    });
  }
  await renderWithDatabase(
    <UndoProvider>
      <BalancesView groupId={group.id} />
    </UndoProvider>,
    ctx,
  );
  await screen.findByTestId('balances-view');
}

describe('ayuda de saldos', () => {
  it('con deudas explica los saldos y las transferencias sugeridas', async () => {
    await mount(true);
    expect(screen.getByTestId('help-balances')).toBeOnTheScreen();
    expect(screen.getByTestId('help-settlement')).toBeOnTheScreen();
  });

  it('con todos al día solo explica los saldos', async () => {
    await mount(false);
    expect(screen.getByTestId('help-balances')).toBeOnTheScreen();
    expect(screen.queryByTestId('help-settlement')).toBeNull();
  });
});
