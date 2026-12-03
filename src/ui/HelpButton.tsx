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
