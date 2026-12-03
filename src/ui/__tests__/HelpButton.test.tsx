import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { AccessibilityInfo, Keyboard } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { changeLanguage } from '@/i18n';

import { HelpButton } from '../HelpButton';

const metrics = {
  frame: { x: 0, y: 0, width: 400, height: 800 },
  insets: { top: 32, right: 0, bottom: 24, left: 0 },
};

const mount = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <HelpButton
        testID="help"
        label="Ayuda: Dividir"
        title="Dividir"
        sections={[{ heading: 'Igual', text: 'Todos lo mismo.' }, { text: 'Siempre cuadra.' }]}
      />
    </SafeAreaProvider>,
  );

beforeEach(async () => {
  await act(() => changeLanguage('es'));
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('HelpButton', () => {
  it('es un botón con nombre y no muestra la explicación hasta tocarlo', async () => {
    await mount();
    expect(screen.getByRole('button', { name: 'Ayuda: Dividir' })).toBeOnTheScreen();
    expect(screen.queryByText('Todos lo mismo.')).toBeNull();
  });

  it('abre la hoja con título y secciones, y cierra el teclado', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    const user = userEvent.setup();
    await mount();
    await user.press(screen.getByTestId('help'));
    expect(dismiss).toHaveBeenCalled();
    expect(screen.getByRole('header', { name: 'Dividir' })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Igual' })).toBeOnTheScreen();
    expect(screen.getByText('Todos lo mismo.')).toBeOnTheScreen();
    expect(screen.getByText('Siempre cuadra.')).toBeOnTheScreen();
  });

  it('un doble toque abre una sola hoja', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    await mount();
    const button = screen.getByTestId('help');
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('al cerrar quita la hoja y devuelve el foco del lector al botón', async () => {
    jest.useFakeTimers();
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent');
    await mount();
    await fireEvent.press(screen.getByTestId('help'));
    // La hoja es modal: para las consultas el fondo queda oculto y «Cerrar» es solo la X.
    await fireEvent.press(screen.getByLabelText('Cerrar'));
    expect(screen.queryByText('Todos lo mismo.')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
  });
});
