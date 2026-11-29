/** Localised labels for the Inbox plugin (en/ru; falls back to en). */

export const LABELS = {
  en: {
    compact: "Compact list",
    sectionUnread: "Unread",
    settingsTitle: "Inbox compact",
    unreadSection: "Unread section",
    unreadSectionHint: "Collect sessions with unread messages at the top of the Inbox sidebar",
  },
  ru: {
    compact: "Компактный список",
    sectionUnread: "Непрочитанные",
    settingsTitle: "Компактный инбокс",
    unreadSection: "Раздел «Непрочитанные»",
    unreadSectionHint: "Собирать сессии с непрочитанными сообщениями вверху сайдбара инбокса",
  },
} as const

export type LabelKey = keyof typeof LABELS.en

/** The host sets `document.documentElement.lang` reactively, so labels follow the UI language. */
export function labelFor(lang: string | undefined, key: LabelKey): string {
  const locale = String(lang || "en")
    .toLowerCase()
    .replace("_", "-")
    .split("-")[0]

  return (LABELS[locale as keyof typeof LABELS]?.[key] ?? LABELS.en[key]) as string
}