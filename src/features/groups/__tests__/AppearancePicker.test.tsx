import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { changeLanguage } from '@/i18n';
import type { GroupColor } from '@/lib/group-appearance';
import { groupPalette } from '@/ui';

import { AppearancePicker } from '../AppearancePicker';

function Picker({ initialEmoji }: { initialEmoji: string | null }) {
  const [emoji, setEmoji] = useState(initialEmoji);
  const [color, setColor] = useState<GroupColor>('teal');
  return (
    <AppearancePicker
      name="Viaje"
      emoji={emoji}
      color={color}
      onEmojiChange={setEmoji}
      onColorChange={setColor}
    />
  );
}

const background = (name: string) =>
  StyleSheet.flatten(screen.getByRole('radio', { name }).props.style)?.backgroundColor;

beforeEach(async () => {
  await act(() => changeLanguage('es'));
});
afterAll(async () => {
  await act(() => changeLanguage('en'));
});

describe('AppearancePicker', () => {
  it('el emoji elegido muestra el color del grupo y cambia con él', async () => {
    await render(<Picker initialEmoji="🏠" />);
    expect(background('Ícono 🏠')).toBe(groupPalette.light.teal.tile);

    await fireEvent.press(screen.getByRole('radio', { name: 'Coral' }));

    expect(background('Ícono 🏠')).toBe(groupPalette.light.coral.tile);
  });

  it('al elegir otro emoji, el color pasa a la nueva selección', async () => {
    await render(<Picker initialEmoji="🏠" />);

    await fireEvent.press(screen.getByRole('radio', { name: 'Ícono 🍕' }));

    expect(background('Ícono 🍕')).toBe(groupPalette.light.teal.tile);
    expect(background('Ícono 🏠')).toBeUndefined();
  });
});
