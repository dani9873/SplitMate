# Ayuda contextual «?»: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Botones «?» que explican en una hoja inferior los conceptos poco obvios de SplitMate.

**Architecture:** `src/ui/HelpButton.tsx` (presentación: `IconButton` + `Sheet`) y
`src/features/help/` (catálogo de temas traducidos y `<HelpTopic>`). Las pantallas solo colocan
`<HelpTopic topic="…" />`. Diseño: `design/ux-ayuda/diseno.md`.

**Tech Stack:** Expo SDK 57, React Native 0.86, NativeWind, i18next, lucide-react-native, Jest +
React Native Testing Library 14.

## Global Constraints

- Cero textos fijos en componentes: todo en `src/i18n/locales/{es,en}.json`.
- Sin dependencias nuevas, sin cambios de datos, esquema, servidor ni Supabase, sin builds.
- El «?» usa `IconButton` sin `repeatable` (guardia de doble toque).
- Colores solo por tokens; nada de colores fijos nuevos.
- Rama `fase-ux-ayuda`; commits pequeños en español, con la línea `Co-Authored-By`.
- Al terminar cada tarea: commit y `design/ux-ayuda/progreso.md` al día.
- En las pruebas, RNTL 14: `render`, `userEvent.press` y `act` se esperan con `await`.

---

### Tarea 1: `HelpButton` en `src/ui`

**Files:**

- Create: `src/ui/HelpButton.tsx`, `src/ui/__tests__/HelpButton.test.tsx`,
  `design/ux-ayuda/progreso.md`
- Modify: `src/ui/IconButton.tsx` (acepta `ref`), `src/ui/index.ts`

**Interfaces:**

- Produces: `HelpSection { heading?: string; text: string }` y
  `HelpButton({ label, title, sections, testID? })`. `testID` va en el botón; la hoja usa
  `` `${testID}-sheet` ``.

- [ ] **Paso 1: Crear `progreso.md`** con las seis tareas en `- [ ]` y «Siguiente paso: Tarea 1».

- [ ] **Paso 2: Escribir la prueba que falla** (`src/ui/__tests__/HelpButton.test.tsx`)

```tsx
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
    await act(async () => {
      fireEvent.press(button);
      fireEvent.press(button);
    });
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('al cerrar quita la hoja y devuelve el foco del lector al botón', async () => {
    jest.useFakeTimers();
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent');
    await mount();
    await act(async () => fireEvent.press(screen.getByTestId('help')));
    // El segundo «Cerrar» es la X; el primero es el fondo.
    await act(async () => fireEvent.press(screen.getAllByLabelText('Cerrar')[1]!));
    expect(screen.queryByText('Todos lo mismo.')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
  });
});
```

- [ ] **Paso 3: Verla fallar.** `npx jest src/ui/__tests__/HelpButton` → «Cannot find module '../HelpButton'».

- [ ] **Paso 4: Implementar.** En `IconButton.tsx`, añadir a `IconButtonProps`
      `ref?: Ref<View>;` (importar `type Ref` de `react` y `type View` de `react-native`); `ref` ya
      llega al `Pressable` por `{...props}`.

`src/ui/HelpButton.tsx`:

```tsx
import { CircleQuestionMark } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, ScrollView, View } from 'react-native';

import { IconButton } from './IconButton';
import { Sheet } from './Sheet';
import { Text } from './Text';

/** Espera a que la hoja termine de bajar antes de mover el foco del lector de pantalla. */
const FOCUS_RETURN_MS = 350;

export interface HelpSection {
  /** Subtítulo, ya traducido. */
  readonly heading?: string;
  /** Explicación, ya traducida. */
  readonly text: string;
}

export interface HelpButtonProps {
  /** Nombre accesible del botón, ya traducido. */
  label: string;
  title: string;
  sections: readonly HelpSection[];
  testID?: string;
}

/** Botón «?» que abre una explicación corta en una hoja inferior. */
export function HelpButton({ label, title, sections, testID }: HelpButtonProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<View>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const show = () => {
    Keyboard.dismiss();
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    timer.current = setTimeout(() => {
      if (button.current) {
        AccessibilityInfo.sendAccessibilityEvent(button.current, 'focus');
      }
    }, FOCUS_RETURN_MS);
  };

  return (
    <>
      <IconButton
        ref={button}
        testID={testID}
        icon={CircleQuestionMark}
        label={label}
        tone="fgMuted"
        onPress={show}
      />
      <Sheet
        visible={open}
        onClose={close}
        title={title}
        testID={testID ? `${testID}-sheet` : undefined}
      >
        <ScrollView className="shrink" contentContainerClassName="gap-4 px-5 pb-3">
          {sections.map((section) => (
            <View key={section.text} className="gap-1">
              {section.heading ? (
                <Text variant="bodyStrong" accessibilityRole="header">
                  {section.heading}
                </Text>
              ) : null}
              <Text tone="muted">{section.text}</Text>
            </View>
          ))}
        </ScrollView>
      </Sheet>
    </>
  );
}
```

En `src/ui/index.ts`: `export { HelpButton, type HelpButtonProps, type HelpSection } from './HelpButton';`

- [ ] **Paso 5: Verla pasar.** `npx jest src/ui` → todo en verde. `npx tsc --noEmit` sin errores.
- [ ] **Paso 6: Commit.** `feat(ui): botón de ayuda con hoja inferior`

---

### Tarea 2: textos y catálogo de temas

**Files:**

- Create: `src/features/help/topics.ts`, `src/features/help/HelpTopic.tsx`,
  `src/features/help/index.ts`, `src/features/help/__tests__/HelpTopic.test.tsx`
- Modify: `src/i18n/locales/es.json`, `src/i18n/locales/en.json` (clave `help` al final)

**Interfaces:**

- Consumes: `HelpButton`, `HelpSection` (Tarea 1).
- Produces: `type HelpTopicId`, `HELP_TOPICS`, y `<HelpTopic topic={id} />` con
  `testID="help-<id>"`.

- [ ] **Paso 1: Prueba que falla** (`src/features/help/__tests__/HelpTopic.test.tsx`)

```tsx
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { changeLanguage, i18n } from '@/i18n';

import { HelpTopic } from '../HelpTopic';
import { HELP_TOPICS, type HelpTopicId } from '../topics';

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
      const { title, sections } = HELP_TOPICS[id](i18n.t);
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
```

- [ ] **Paso 2: Verla fallar.** `npx jest src/features/help`.

- [ ] **Paso 3: Añadir los textos.** En `es.json`:

```json
"help": {
  "buttonLabel": "Ayuda: {{topic}}",
  "entryType": {
    "title": "Tipos de movimiento",
    "expense": "Alguien pagó algo para el grupo. Ejemplo: Ana paga la cena de tres.",
    "income": "Entró dinero que es del grupo. Ejemplo: devuelven el depósito del alquiler.",
    "transfer": "Una persona le da dinero a otra, por ejemplo para devolverle lo que debe. SplitMate solo lo anota: no mueve dinero."
  },
  "entryCurrency": {
    "title": "Moneda del movimiento",
    "text": "Elige la moneda en la que se pagó. Si no es la del grupo, te pedimos la tasa de cambio y los saldos se calculan en la moneda del grupo."
  },
  "exchangeRate": {
    "title": "Tasa de cambio",
    "text": "Cuánto vale 1 unidad de la moneda del movimiento en la moneda del grupo. Ejemplo: si 1 EUR fueron 1.10 USD, escribe 1.10.",
    "manual": "SplitMate no consulta tasas: escribe la que usaste. Queda guardada con el movimiento."
  },
  "category": {
    "title": "Categorías",
    "text": "Sirven para reconocer de qué fue cada movimiento. Es opcional: toca otra vez la elegida para quitarla."
  },
  "payer": {
    "title": "Pagó",
    "text": "Quien puso el dinero. No tiene que ser parte de la división.",
    "multiple": "Si pagaron entre varios, activa «Varios pagadores» y escribe cuánto puso cada uno. La suma debe dar el total."
  },
  "receiver": {
    "title": "Recibió",
    "text": "Quien tiene ahora el dinero que entró.",
    "multiple": "Si lo recibieron entre varios, activa «Varios receptores» y escribe cuánto tiene cada uno. La suma debe dar el total."
  },
  "split": {
    "title": "Formas de dividir",
    "equalTitle": "Igual",
    "equal": "Lo mismo para cada persona marcada. Ejemplo: 10.00 entre 3 da 3.34, 3.33 y 3.33.",
    "exactTitle": "Montos",
    "exact": "Escribes cuánto le toca a cada una. Ejemplo: de 50, 30 y 20. Deben sumar el total.",
    "percentageTitle": "Porcentajes (%)",
    "percentage": "Cada persona toma un porcentaje y deben sumar 100. Ejemplo: de 80, 75 % son 60 y 25 % son 20.",
    "sharesTitle": "Partes",
    "shares": "Quien tiene más partes paga más. Ejemplo: de 90, con 2 partes y 1 parte, tocan 60 y 30.",
    "rounding": "Si no da exacto, los centavos que sobran se reparten de uno en uno. La suma siempre es el total."
  },
  "groupCurrency": {
    "title": "Moneda del grupo",
    "text": "En ella se calculan los saldos. Cada movimiento puede estar en otra moneda, con su tasa de cambio.",
    "locked": "Cuando el grupo ya tiene movimientos, no se puede cambiar."
  },
  "inviteLink": {
    "title": "Enlaces de invitación",
    "linkTitle": "Qué es el enlace",
    "link": "Una dirección para entrar a este grupo. Cualquiera que la tenga puede usarla: compártela solo con quien quieras que entre.",
    "noAccountTitle": "Miembros sin cuenta",
    "noAccount": "Son personas anotadas por su nombre que todavía no usan la app. Ya cuentan en gastos y saldos. Al entrar con el enlace pueden elegir su nombre."
  },
  "inviteDuration": {
    "title": "Vencimiento",
    "text": "Pasado ese tiempo, el enlace deja de servir y hay que crear otro. Quienes ya entraron siguen en el grupo.",
    "revoke": "Si quieres cortarlo antes, revócalo en la lista de enlaces."
  },
  "inviteUses": {
    "title": "Usos y estados",
    "uses": "Cada enlace admite hasta 10 usos: se gasta uno por cada persona que entra con él.",
    "statuses": "Vigente sirve; vencido se pasó de fecha; agotado ya no tiene usos; revocado se anuló.",
    "again": "«Compartir de nuevo» solo aparece en el teléfono que creó el enlace."
  },
  "whoAreYou": {
    "title": "¿Quién eres?",
    "existing": "Si tu nombre está en la lista, elígelo: los gastos y saldos anotados con ese nombre pasan a ser tuyos.",
    "new": "Si no está, elige «Soy alguien nuevo»: entras sin movimientos anteriores."
  },
  "balances": {
    "title": "Saldos",
    "owed": "«Le deben»: puso más de lo que le tocaba.",
    "owes": "«Debe»: le tocaba más de lo que puso.",
    "how": "Se calculan con todos los gastos, ingresos y transferencias del grupo, en la moneda del grupo."
  },
  "settlement": {
    "title": "Transferencias sugeridas",
    "few": "Para quedar a mano con la menor cantidad de pagos posible. Por eso puede que le pagues a alguien con quien no compartiste ese gasto.",
    "example": "Ejemplo: si Ana le debe 10 a Beto y Beto le debe 10 a Carla, basta con que Ana le pague 10 a Carla.",
    "markPaid": "«Marcar como pagada» anota la transferencia cuando ya se pagaron por fuera. SplitMate no mueve dinero."
  }
}
```

En `en.json`:

```json
"help": {
  "buttonLabel": "Help: {{topic}}",
  "entryType": {
    "title": "Entry types",
    "expense": "Someone paid for something for the group. Example: Ana pays dinner for three.",
    "income": "Money came in that belongs to the group. Example: the rental deposit is returned.",
    "transfer": "One person gives money to another, for example to pay back what they owe. SplitMate only records it: no money moves."
  },
  "entryCurrency": {
    "title": "Entry currency",
    "text": "Pick the currency it was paid in. If it isn't the group's currency, we ask for the exchange rate and balances are worked out in the group currency."
  },
  "exchangeRate": {
    "title": "Exchange rate",
    "text": "What 1 unit of the entry currency is worth in the group currency. Example: if 1 EUR was 1.10 USD, type 1.10.",
    "manual": "SplitMate doesn't look up rates: type the one you got. It is saved with the entry."
  },
  "category": {
    "title": "Categories",
    "text": "They help you recognize what each entry was for. Optional: tap the selected one again to remove it."
  },
  "payer": {
    "title": "Paid by",
    "text": "Whoever put up the money. They don't have to be part of the split.",
    "multiple": "If several people paid, turn on “Several payers” and type what each one put in. It must add up to the total."
  },
  "receiver": {
    "title": "Received by",
    "text": "Whoever now holds the money that came in.",
    "multiple": "If several people received it, turn on “Several receivers” and type what each one holds. It must add up to the total."
  },
  "split": {
    "title": "Ways to split",
    "equalTitle": "Equal",
    "equal": "The same for each selected person. Example: 10.00 among 3 gives 3.34, 3.33 and 3.33.",
    "exactTitle": "Amounts",
    "exact": "You type what each person owes. Example: out of 50, 30 and 20. They must add up to the total.",
    "percentageTitle": "Percentages (%)",
    "percentage": "Each person takes a percentage and they must add up to 100. Example: out of 80, 75% is 60 and 25% is 20.",
    "sharesTitle": "Shares",
    "shares": "More shares means paying more. Example: out of 90, with 2 shares and 1 share, they owe 60 and 30.",
    "rounding": "If it doesn't divide evenly, the leftover cents are handed out one at a time. The parts always add up to the total."
  },
  "groupCurrency": {
    "title": "Group currency",
    "text": "Balances are worked out in it. Each entry can use another currency, with its exchange rate.",
    "locked": "Once the group has entries, it can't be changed."
  },
  "inviteLink": {
    "title": "Invite links",
    "linkTitle": "What the link is",
    "link": "An address to join this group. Anyone who has it can use it: share it only with people you want in.",
    "noAccountTitle": "Members without an account",
    "noAccount": "People added by name who don't use the app yet. They already count in expenses and balances. When they join with the link they can pick their name."
  },
  "inviteDuration": {
    "title": "Expiry",
    "text": "After that time the link stops working and you need a new one. People who already joined stay in the group.",
    "revoke": "To cut it off sooner, revoke it in the list of links."
  },
  "inviteUses": {
    "title": "Uses and statuses",
    "uses": "Each link allows up to 10 uses: one is spent for each person who joins with it.",
    "statuses": "Active works; expired is past its date; used up has no uses left; revoked was cancelled.",
    "again": "“Share again” only shows on the phone that created the link."
  },
  "whoAreYou": {
    "title": "Who are you?",
    "existing": "If your name is on the list, pick it: the expenses and balances under that name become yours.",
    "new": "If it isn't, choose “I'm someone new”: you join with no earlier entries."
  },
  "balances": {
    "title": "Balances",
    "owed": "“Is owed”: put in more than their part.",
    "owes": "“Owes”: their part was more than what they put in.",
    "how": "Worked out from all the group's expenses, income and payments, in the group currency."
  },
  "settlement": {
    "title": "Suggested payments",
    "few": "To settle up with as few payments as possible. So you might pay someone you didn't share that expense with.",
    "example": "Example: if Ana owes Beto 10 and Beto owes Carla 10, it is enough for Ana to pay Carla 10.",
    "markPaid": "“Mark as paid” records the payment once you have paid outside the app. SplitMate doesn't move money."
  }
}
```

Los nombres citados en los textos son los que ya muestra la app en cada idioma (en inglés, la
transferencia se llama «Payment»).

- [ ] **Paso 4: Implementar.** `src/features/help/topics.ts`:

```ts
import type { TFunction } from 'i18next';

import type { HelpSection } from '@/ui';

export interface HelpContent {
  readonly title: string;
  readonly sections: readonly HelpSection[];
}

/** Temas de ayuda. Claves literales: `tsc` rechaza una que no exista. */
export const HELP_TOPICS = {
  entryType: (t: TFunction) => ({
    title: t('help.entryType.title'),
    sections: [
      { heading: t('entries.type.expense'), text: t('help.entryType.expense') },
      { heading: t('entries.type.income'), text: t('help.entryType.income') },
      { heading: t('entries.type.transfer'), text: t('help.entryType.transfer') },
    ],
  }),
  entryCurrency: (t: TFunction) => ({
    title: t('help.entryCurrency.title'),
    sections: [{ text: t('help.entryCurrency.text') }],
  }),
  exchangeRate: (t: TFunction) => ({
    title: t('help.exchangeRate.title'),
    sections: [{ text: t('help.exchangeRate.text') }, { text: t('help.exchangeRate.manual') }],
  }),
  category: (t: TFunction) => ({
    title: t('help.category.title'),
    sections: [{ text: t('help.category.text') }],
  }),
  payer: (t: TFunction) => ({
    title: t('help.payer.title'),
    sections: [{ text: t('help.payer.text') }, { text: t('help.payer.multiple') }],
  }),
  receiver: (t: TFunction) => ({
    title: t('help.receiver.title'),
    sections: [{ text: t('help.receiver.text') }, { text: t('help.receiver.multiple') }],
  }),
  split: (t: TFunction) => ({
    title: t('help.split.title'),
    sections: [
      { heading: t('help.split.equalTitle'), text: t('help.split.equal') },
      { heading: t('help.split.exactTitle'), text: t('help.split.exact') },
      { heading: t('help.split.percentageTitle'), text: t('help.split.percentage') },
      { heading: t('help.split.sharesTitle'), text: t('help.split.shares') },
      { text: t('help.split.rounding') },
    ],
  }),
  groupCurrency: (t: TFunction) => ({
    title: t('help.groupCurrency.title'),
    sections: [{ text: t('help.groupCurrency.text') }, { text: t('help.groupCurrency.locked') }],
  }),
  inviteLink: (t: TFunction) => ({
    title: t('help.inviteLink.title'),
    sections: [
      { heading: t('help.inviteLink.linkTitle'), text: t('help.inviteLink.link') },
      { heading: t('help.inviteLink.noAccountTitle'), text: t('help.inviteLink.noAccount') },
    ],
  }),
  inviteDuration: (t: TFunction) => ({
    title: t('help.inviteDuration.title'),
    sections: [{ text: t('help.inviteDuration.text') }, { text: t('help.inviteDuration.revoke') }],
  }),
  inviteUses: (t: TFunction) => ({
    title: t('help.inviteUses.title'),
    sections: [
      { text: t('help.inviteUses.uses') },
      { text: t('help.inviteUses.statuses') },
      { text: t('help.inviteUses.again') },
    ],
  }),
  whoAreYou: (t: TFunction) => ({
    title: t('help.whoAreYou.title'),
    sections: [{ text: t('help.whoAreYou.existing') }, { text: t('help.whoAreYou.new') }],
  }),
  balances: (t: TFunction) => ({
    title: t('help.balances.title'),
    sections: [
      { text: t('help.balances.owed') },
      { text: t('help.balances.owes') },
      { text: t('help.balances.how') },
    ],
  }),
  settlement: (t: TFunction) => ({
    title: t('help.settlement.title'),
    sections: [
      { text: t('help.settlement.few') },
      { text: t('help.settlement.example') },
      { text: t('help.settlement.markPaid') },
    ],
  }),
} satisfies Record<string, (t: TFunction) => HelpContent>;

export type HelpTopicId = keyof typeof HELP_TOPICS;
```

`src/features/help/HelpTopic.tsx`:

```tsx
import { useTranslation } from 'react-i18next';

import { HelpButton } from '@/ui';

import { HELP_TOPICS, type HelpTopicId } from './topics';

/** El «?» de un tema del catálogo, en el idioma activo. */
export function HelpTopic({ topic }: { topic: HelpTopicId }) {
  const { t } = useTranslation();
  const { title, sections } = HELP_TOPICS[topic](t);
  return (
    <HelpButton
      testID={`help-${topic}`}
      label={t('help.buttonLabel', { topic: title })}
      title={title}
      sections={sections}
    />
  );
}
```

`src/features/help/index.ts`:

```ts
export { HelpTopic } from './HelpTopic';
export { HELP_TOPICS, type HelpContent, type HelpTopicId } from './topics';
```

- [ ] **Paso 5: Verla pasar.** `npx jest src/features/help src/i18n` (incluye la paridad `es`/`en`)
      y `npx tsc --noEmit`.
- [ ] **Paso 6: Commit.** `feat(ayuda): textos es/en y catálogo de temas`

---

### Tarea 3: formulario de movimiento

**Files:**

- Modify: `src/features/entries/EntryFormScreen.tsx` (selector de tipo, moneda, tasa),
  `src/features/entries/form-sections.tsx` (categoría, pagó/recibió, dividir)
- Test: `src/features/entries/__tests__/EntryFormScreen.help.test.tsx`

**Interfaces:** Consumes `<HelpTopic>` (Tarea 2).

- [ ] **Paso 1: Prueba que falla**

```tsx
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
    await act(async () => fireEvent(screen.getByTestId('multiple-payers'), 'valueChange', true));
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
```

- [ ] **Paso 2: Verla fallar.** `npx jest EntryFormScreen.help`.

- [ ] **Paso 3: Implementar.** Importar `{ HelpTopic } from '../help'` en ambos archivos.

Selector de tipo (`EntryFormScreen.tsx`):

```tsx
{
  isNew ? (
    <View className="flex-row items-center gap-1">
      <SegmentedControl
        className="flex-1"
        label={t('entries.type.label')}
        value={values.type}
        onChange={(next) => set('type', next)}
        segments={ENTRY_TYPES.map((value) => ({
          value,
          label: t(`entries.type.${value}`),
          testID: `type-${value}`,
        }))}
      />
      <HelpTopic topic="entryType" />
    </View>
  ) : null;
}
```

Moneda: el `Button` de `entry-currency` (sin `className="self-start"`) dentro de
`<View className="flex-row items-center gap-1 self-start">…<HelpTopic topic="entryCurrency" /></View>`.

Tasa: envolver el `Input` `exchange-rate` y añadirle `className="flex-1"`:

```tsx
<View className="flex-row items-start gap-1">
  <Input testID="exchange-rate" className="flex-1" /* props actuales sin cambios */ />
  <View className="mt-6">
    <HelpTopic topic="exchangeRate" />
  </View>
</View>
```

En `form-sections.tsx`, un ayudante junto a `SectionLabel`:

```tsx
function HeadingWithHelp({ children, topic }: { children: string; topic: HelpTopicId }) {
  return (
    <View className="flex-row items-center gap-1">
      <SectionLabel>{children}</SectionLabel>
      <HelpTopic topic={topic} />
    </View>
  );
}
```

- `CategoryField`: `<HeadingWithHelp topic="category">{t('entries.category.label')}</HeadingWithHelp>`.
- `SplitSection`: `<HeadingWithHelp topic="split">{t(`entries.split.label.${kind}`)}</HeadingWithHelp>`.
- `PayersSection`:

```tsx
const helpTopic = kind === 'expense' ? 'payer' : 'receiver';
// …
{
  values.multiplePayers ? (
    <HeadingWithHelp topic={helpTopic}>{t(`entries.payer.label.${kind}`)}</HeadingWithHelp>
  ) : (
    <View className="flex-row items-center gap-1">
      <View className="flex-1">
        <MemberSelect /* props actuales sin cambios */ />
      </View>
      <HelpTopic topic={helpTopic} />
    </View>
  );
}
```

- [ ] **Paso 4: Verla pasar.** `npx jest src/features/entries src/features/__tests__` (los flujos
      existentes deben seguir en verde) y `npx tsc --noEmit`.
- [ ] **Paso 5: Commit.** `feat(movimientos): ayuda contextual en el formulario`

---

### Tarea 4: moneda del grupo (crear y ajustes)

**Files:**

- Modify: `src/features/currency/CurrencyPicker.tsx` (`CurrencyField` acepta `accessory`),
  `src/features/groups/CreateGroupScreen.tsx`, `src/features/groups/GroupSettingsScreen.tsx`
- Test: `src/features/groups/__tests__/group-help.test.tsx`

**Interfaces:** Produces `CurrencyFieldProps.accessory?: ReactNode` (se pinta junto a la etiqueta).

- [ ] **Paso 1: Prueba que falla**

```tsx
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
```

- [ ] **Paso 2: Verla fallar.** `npx jest group-help`.
- [ ] **Paso 3: Implementar.** En `CurrencyField`, añadir la prop `accessory?: ReactNode` y cambiar
      la etiqueta:

```tsx
<View className="flex-row items-center gap-1">
  <Text variant="label" tone="muted">
    {label}
  </Text>
  {accessory}
</View>
```

En las dos pantallas: `accessory={<HelpTopic topic="groupCurrency" />}` en `CurrencyField`.

- [ ] **Paso 4: Verla pasar.** `npx jest src/features/groups src/features/currency` y `tsc`.
- [ ] **Paso 5: Commit.** `feat(grupos): ayuda de la moneda del grupo`

---

### Tarea 5: invitar y unirse

**Files:**

- Modify: `src/features/invitations/InviteGroupScreen.tsx`, `src/features/invitations/InviteScreen.tsx`
- Test: `src/features/invitations/__tests__/invite-help.test.tsx`

- [ ] **Paso 1: Prueba que falla**

```tsx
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
    expect(screen.getByRole('radio', { name: 'Xime' })).not.toBeChecked();
  });
});
```

- [ ] **Paso 2: Verla fallar.** `npx jest invite-help`.
- [ ] **Paso 3: Implementar** (importar `{ HelpTopic } from '../help'`).

Introducción en `InviteContent`:

```tsx
<View className="flex-row items-start gap-1">
  <Text tone="muted" className="flex-1">
    {t('invite.manage.intro')}
  </Text>
  <HelpTopic topic="inviteLink" />
</View>
```

«Cuánto dura el enlace», «Enlaces» (en `InviteGroupScreen.tsx`) y «¿Quién eres?» (en `Ready` de
`InviteScreen.tsx`): envolver cada subtítulo así, con su tema (`inviteDuration`, `inviteUses`,
`whoAreYou`):

```tsx
<View className="flex-row items-center gap-1">
  <Text variant="subheading" accessibilityRole="header">
    {t('invite.manage.duration')}
  </Text>
  <HelpTopic topic="inviteDuration" />
</View>
```

- [ ] **Paso 4: Verla pasar.** `npx jest src/features/invitations` y `tsc`.
- [ ] **Paso 5: Commit.** `feat(invitaciones): ayuda al invitar y al unirse`

---

### Tarea 6: saldos, liquidación y cierre

**Files:**

- Modify: `src/features/balances/BalancesView.tsx`, `CLAUDE.md` («Idea futura: ayuda en la app» y
  «Estado»), `design/ux-ayuda/progreso.md`, `src/i18n/locales/{es,en}.json` (`balance.heading`:
  «Saldo por persona» / «Balance per person»)
- Test: `src/features/balances/__tests__/BalancesView.help.test.tsx`

- [ ] **Paso 1: Prueba que falla**

```tsx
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
```

- [ ] **Paso 2: Verla fallar.** `npx jest BalancesView.help`.
- [ ] **Paso 3: Implementar.** Antes de la primera `Card` de `BalancesContent`, agrupada con ella
      en un `<View className="gap-2">`:

```tsx
<View className="flex-row items-center gap-1">
  <Text variant="subheading" accessibilityRole="header">
    {t('balance.heading')}
  </Text>
  <HelpTopic topic="balances" />
</View>
```

Y el subtítulo `t('balance.suggested')` en la misma forma de fila con
`<HelpTopic topic="settlement" />`.

- [ ] **Paso 4: Verla pasar.** `npx jest src/features/balances src/features/__tests__`.
- [ ] **Paso 5: Documentar.** En `CLAUDE.md`, cambiar «Idea futura: ayuda en la app» por: botones
      «?» hechos en UX-1 (`design/ux-ayuda/`); pendiente para una fase posterior, el manual de uso
      completo.
- [ ] **Paso 6: Verificación completa**, mostrando la salida: `npx tsc --noEmit`, `npm run lint`,
      `npm test -- --watchAll=false`.
- [ ] **Paso 7: Commit.** `feat(saldos): ayuda de saldos y liquidación, cierre de UX-1`

---

## Prueba en el teléfono (la hace el usuario)

Con el development build y Metro (no hace falta build nuevo):

1. Abrir cada «?» en claro y en oscuro, en español y en inglés.
2. Con letra del sistema grande: la hoja de «Dividir entre» se desplaza hasta el final.
3. Con TalkBack: el «?» se anuncia como «Ayuda: …», la hoja se recorre y al cerrar el foco vuelve
   al botón.
4. Con el teclado abierto, tocar un «?»: el teclado se cierra y no se pierde lo escrito.
5. Cerrar con la X, con el fondo y con el botón atrás.
6. Pantalla angosta (Poco X3): las filas con «?» no cortan «Gasto / Ingreso / Transferencia» ni
   el selector de «Pagó».
