/** Settings page for opencode-inbox-compact: styled like the other plugins' pages. */
export type InboxSettings = {
  enabled: boolean
  unreadSection: boolean
}

export const DEFAULT_SETTINGS: InboxSettings = { enabled: true, unreadSection: false }

export const SETTINGS_CSS = `
.oci-settings-row {
  display: flex; align-items: center; justify-content: space-between;
  gap: 24px; padding: 14px 0;
  border-bottom: 1px solid var(--v2-border-border-base, light-dark(rgba(0,0,0,.10), rgba(255,255,255,.08)));
}
.oci-settings-row:last-child { border-bottom: none; }
.oci-settings-copy { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.oci-settings-label { font-size: 13px; font-weight: 530; color: var(--v2-text-text-base, light-dark(#1f1f1f,#eeeeee)); }
.oci-settings-desc { font-size: 12px; color: var(--v2-text-text-faint, light-dark(#6b6b6b,#8a8a8a)); }
.oci-settings-card {
  border: 1px solid var(--v2-border-border-base, light-dark(rgba(0,0,0,.10), rgba(255,255,255,.08)));
  border-radius: 10px; padding: 4px 16px; margin-bottom: 20px;
}
.oci-settings-card-title {
  font-size: 12px; font-weight: 600; letter-spacing: .03em; text-transform: uppercase;
  color: var(--v2-text-text-faint, light-dark(#6b6b6b,#8a8a8a)); margin: 14px 0 4px;
}
.oci-switch {
  position: relative; flex: none; width: 34px; height: 20px; border-radius: 999px;
  border: 1px solid var(--v2-border-border-base, light-dark(rgba(0,0,0,.16), rgba(255,255,255,.16)));
  background: var(--v2-background-bg-layer-02, light-dark(rgba(0,0,0,.04), rgba(255,255,255,.06)));
  cursor: pointer; transition: background-color 120ms ease, border-color 120ms ease; padding: 0;
}
.oci-switch[data-on="true"] {
  background: var(--v2-background-bg-accent, #9d7cd8); border-color: transparent;
}
.oci-switch::after {
  content: ""; position: absolute; top: 2px; inset-inline-start: 2px;
  width: 14px; height: 14px; border-radius: 999px; background: #fff;
  transition: transform 120ms ease;
}
.oci-switch[data-on="true"]::after { transform: translateX(14px); }
[dir="rtl"] .oci-switch[data-on="true"]::after { transform: translateX(-14px); }
.settings-nav-groups [data-slot="tabs-v2-trigger-wrapper"][data-value="inbox-compact"] [data-slot="tabs-v2-trigger"] svg {
  color: light-dark(#6b4fae, #9d7cd8) !important;
}
`

const LABELS = {
  en: {
    title: "Inbox compact",
    desc: "Compact session rows and an Unread section for the Inbox sidebar.",
    section: "Sidebar",
    compact: "Compact list",
    compactDesc: "Fit roughly twice as many sessions into the sidebar.",
    unread: "Unread section",
    unreadDesc: "Collect sessions with unread messages at the top of the Inbox sidebar.",
  },
  ru: {
    title: "Компактный инбокс",
    desc: "Компактные строки сессий и раздел «Непрочитанные» в сайдбаре.",
    section: "Сайдбар",
    compact: "Компактный список",
    compactDesc: "Поместить в сайдбар примерно вдвое больше сессий.",
    unread: "Раздел «Непрочитанные»",
    unreadDesc: "Собирать сессии с непрочитанными сообщениями вверху сайдбара инбокса.",
  },
}

type Key = keyof typeof LABELS.en

function label(lang: string | undefined, key: Key): string {
  const locale = String(lang || "en").toLowerCase().replace("_", "-").split("-")[0]
  return (LABELS[locale as keyof typeof LABELS]?.[key] ?? LABELS.en[key]) as string
}

/**
 * Imperative twin of the sibling plugins' JSX settings views: same card, same
 * labelled switch rows, same purple accent. Built with plain DOM so the GUI
 * bundle keeps its single-file, dependency-free runtime contract.
 */
export function SettingsView(props: {
  settings: () => InboxSettings
  update: (patch: Partial<InboxSettings>) => void
  lang: () => string
}): HTMLElement {
  const doc = globalThis.document
  const current = (): InboxSettings => ({ ...DEFAULT_SETTINGS, ...props.settings() })
  const t = (key: Key) => label(props.lang(), key)

  const root = doc.createElement("div")
  root.setAttribute(
    "style",
    "max-width:760px;margin:0 auto;padding:32px 24px;font-family:var(--font-family-sans, -apple-system, BlinkMacSystemFont, sans-serif);color:var(--v2-text-text-base, light-dark(#1f1f1f,#eeeeee))",
  )

  const header = doc.createElement("div")
  header.setAttribute("style", "margin-bottom:28px")
  const titleRow = doc.createElement("div")
  titleRow.setAttribute("style", "display:flex;align-items:center;gap:8px;margin-bottom:6px")

  const h1 = doc.createElement("h1")
  h1.textContent = t("title")
  h1.setAttribute(
    "style",
    "font-size:20px;font-weight:600;margin:0;color:var(--v2-text-text-base, light-dark(#121212,#fff))",
  )

  const badge = doc.createElement("span")
  badge.textContent = "Plugin"
  badge.setAttribute(
    "style",
    "font-size:11px;font-weight:500;color:light-dark(#6b4fae,#b392f0);background:light-dark(rgba(107,79,174,.10),rgba(157,124,216,.15));border:1px solid light-dark(rgba(107,79,174,.30),rgba(157,124,216,.35));border-radius:10px;padding:1px 7px;line-height:1.4",
  )

  const desc = doc.createElement("p")
  desc.textContent = t("desc")
  desc.setAttribute("style", "font-size:13px;color:var(--v2-text-text-muted, light-dark(#5f5f5f,#b0b0b0));margin:0;line-height:1.5")

  titleRow.appendChild(h1)
  titleRow.appendChild(badge)
  header.appendChild(titleRow)
  header.appendChild(desc)

  const card = doc.createElement("div")
  card.className = "oci-settings-card"
  const cardTitle = doc.createElement("div")
  cardTitle.className = "oci-settings-card-title"
  cardTitle.textContent = t("section")
  card.appendChild(cardTitle)

  const switches: Array<{ key: keyof InboxSettings; node: HTMLElement }> = []
  const paint = () => {
    for (const item of switches) {
      const on = current()[item.key] ? "true" : "false"

      if (item.node.getAttribute("data-on") !== on) item.node.setAttribute("data-on", on)
      if (item.node.getAttribute("aria-checked") !== on) item.node.setAttribute("aria-checked", on)
    }
  }

  const row = (key: keyof InboxSettings, labelKey: Key, descKey: Key) => {
    const element = doc.createElement("div")
    element.className = "oci-settings-row"

    const copy = doc.createElement("div")
    copy.className = "oci-settings-copy"
    const name = doc.createElement("span")
    name.className = "oci-settings-label"
    name.textContent = t(labelKey)
    const hint = doc.createElement("span")
    hint.className = "oci-settings-desc"
    hint.textContent = t(descKey)
    copy.appendChild(name)
    copy.appendChild(hint)

    const button = doc.createElement("button")
    button.type = "button"
    button.setAttribute("role", "switch")
    button.className = "oci-switch"
    button.setAttribute("aria-label", t(labelKey))
    switches.push({ key, node: button })
    button.addEventListener("click", () => {
      props.update({ [key]: !current()[key] })
      paint()
    })

    element.appendChild(copy)
    element.appendChild(button)
    card.appendChild(element)
  }

  row("enabled", "compact", "compactDesc")
  row("unreadSection", "unread", "unreadDesc")
  paint()

  root.appendChild(header)
  root.appendChild(card)

  return root
}
