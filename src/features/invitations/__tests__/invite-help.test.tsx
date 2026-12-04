import { act, screen, userEvent } from '@testing-library/react-native';

import { createTestGroup, createTestRepositories } from '@/db/test-utils';
import { changeLanguage } from '@/i18n';
import { renderWithDatabase } from '@/test/render';

import { createFakeInvitationService } from '../fake-invitations';
import { InviteGroupScreen } from '../InviteGroupScreen';
import { InviteScreen } from '../InviteScreen';
import { clearPendingInvite, setPendingInvite } from '../pending-invite';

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
  await act(async () => clearPendingInvite());
  await act(() => changeLanguage('en'));
});

describe('ayuda de las invitaciones', () => {
  it('invitar explica el enlace, el vencimiento y los usos', async () => {
    const ctx = await createTestRepositories();
    const { group } = createTestGroup(ctx);
    mockParams.groupId = group.id;
    const user = userEvent.setup();
    await renderWithDatabase(<InviteGroupScreen />, ctx);
    await screen.findByTestId('help-inviteLink');
    expect(screen.getByTestId('help-inviteDuration')).toBeOnTheScreen();
    expect(screen.getByTestId('help-inviteUses')).toBeOnTheScreen();
    await user.press(screen.getByTestId('help-inviteLink'));
    expect(screen.getByRole('header', { name: 'Miembros sin cuenta' })).toBeOnTheScreen();
  });

  it('unirse explica «¿Quién eres?» sin cambiar la elección', async () => {
    setPendingInvite('j'.repeat(43));
    const invitations = createFakeInvitationService({
      preview: jest.fn().mockResolvedValue({
        group: {
          id: '01990000-0000-7000-8000-000000000001',
          name: 'Viaje',
          emoji: null,
          color: 'teal',
          currency: 'USD',
        },
        members: [{ id: '01990000-0000-7000-8000-0000000000a1', displayName: 'Xime' }],
        accounts: 1,
        expiresAt: Date.UTC(2027, 0, 1),
        alreadyMember: false,
      }),
    });
    const ctx = await createTestRepositories();
    ctx.repos.profile.ensure('Ana');
    const user = userEvent.setup();
    await renderWithDatabase(<InviteScreen />, ctx, { invitations });
    await user.press(await screen.findByTestId('help-whoAreYou'));
    expect(screen.getByText(/Si tu nombre está en la lista/)).toBeOnTheScreen();
    expect(screen.getByText(/saliendo del grupo y volviendo a unirte/)).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: 'Xime' })).not.toBeChecked();
  });
});
