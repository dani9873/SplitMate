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
