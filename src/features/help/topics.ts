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
    sections: [
      { text: t('help.whoAreYou.existing') },
      { text: t('help.whoAreYou.new') },
      { text: t('help.whoAreYou.later') },
    ],
  }),
  whoAmILocked: (t: TFunction) => ({
    title: t('help.whoAmILocked.title'),
    sections: [{ text: t('help.whoAmILocked.why') }, { text: t('help.whoAmILocked.owner') }],
  }),
  history: (t: TFunction) => ({
    title: t('help.history.title'),
    sections: [
      { text: t('help.history.what') },
      { text: t('help.history.keep') },
      { text: t('help.history.deleted') },
    ],
  }),
  movementPermissions: (t: TFunction) => ({
    title: t('help.movementPermissions.title'),
    sections: [
      { text: t('help.movementPermissions.who') },
      { text: t('help.movementPermissions.add') },
      { text: t('help.movementPermissions.history') },
    ],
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
