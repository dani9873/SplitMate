import { act, render, screen, userEvent } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { changeLanguage, i18n } from '@/i18n';

import { HelpTopic } from '../HelpTopic';
import { HELP_TOPICS, type HelpContent, type HelpTopicId } from '../topics';

const metrics = {
  frame: { x: 0, y: 0, width: 400, height: 800 },
  insets: { top: 32, right: 0, bottom: 24, left: 0 },
};
const ids = Object.keys(HELP_TOPICS) as HelpTopicId[];

const mount = (topic: HelpTopicId) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <HelpTopic topic={topic} />
    </SafeAreaProvider>,
  );

afterEach(async () => {
  await act(() => changeLanguage('en'));
});

describe.each(['es', 'en'] as const)('catálogo de ayuda en %s', (language) => {
  it('cada tema tiene título y textos traducidos', async () => {
    await act(() => changeLanguage(language));
    for (const id of ids) {
      const { title, sections }: HelpContent = HELP_TOPICS[id](i18n.t);
      for (const text of [title, ...sections.flatMap((s) => [s.heading, s.text])]) {
        if (text === undefined) continue;
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toMatch(/^help\./);
      }
    }
  });
});

describe('HelpTopic', () => {
  it('nombra el botón con el título del tema y abre su explicación', async () => {
    await act(() => changeLanguage('es'));
    const user = userEvent.setup();
    await mount('split');
    await user.press(screen.getByRole('button', { name: 'Ayuda: Formas de dividir' }));
    expect(screen.getByRole('header', { name: 'Partes' })).toBeOnTheScreen();
  });

  it('en inglés', async () => {
    await act(() => changeLanguage('en'));
    await mount('split');
    expect(screen.getByRole('button', { name: 'Help: Ways to split' })).toBeOnTheScreen();
  });
});
