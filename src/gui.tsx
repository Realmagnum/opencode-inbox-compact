/**
 * OpenCode GUI plugin: compact session rows for the "Inbox" interface layout,
 * plus an opt-in "Unread" section.
 *
 * Compaction (v1): keeps the status and the time, drops the project/branch group
 * and lays the row out as a single 24px line, so the sidebar fits roughly twice
 * as many sessions. The switch is a 28px icon button in the sidebar header,
 * beside the icons the other plugins inject there, and it is the plugin's master
 * switch: turning it off also hides the unread section (its preference is kept).
 *
 * Unread section (v1.3): a host version that removed its own "Unread" section
 * from the Inbox sidebar (2.4.x lists needs/recent/working/archived/drafts only)
 * can opt back in. When `unreadSection` is on, every Inbox row that carries an
 * unread marker (host `data-status="done"|"failed"|"unread"`, `data-unread` or
 * an unread dot inside the row) — or whose title the host marked unread anywhere
 * else in the document — is raised under the plugin's own "Unread" header at the
 * top of `[data-slot="sidebar-inbox-scroll"]`.
 *
 * The raise is visual only: **host rows are never moved**. The host renders
 * them from a keyed `For` (`app/src/shell/titlebar/inbox.tsx`) that keeps DOM
 * node references across renders; re-parenting one of those nodes makes the
 * host's reconciler insert a new row before an anchor that is no longer its
 * child, which throws `NotFoundError: insertBefore` out of Solid and takes the
 * whole renderer down (OpenCode Desktop 2.4.2 crash loop). The plugin instead
 * reorders with CSS: `display:contents` on the host's anonymous section
 * wrappers promotes their rows to the scroll container's flex layout, unread
 * rows take `order:-1` and the sticky header takes `order:0`, so the header
 * paints first and every row stays exactly where the host put it. Rows whose
 * marker is gone simply drop the flag on the next pass.
 *
 * The host provides `@opencode/plugin/gui`, `effect` and (at build time only)
 * `opencode-plugin-dom` to the bundle, so those are required, never bundled.
 *
 * DOM contract: the decoration runs through `createMutationGate`
 * (opencode-plugin-dom) — one gate for both the header switch and the unread
 * section. It observes child-list changes in the sidebar and the watched unread
 * attributes (`data-status`, `data-unread`, `lang`), throttled and skipped while
 * hidden; its relevance filter rejects streamed text everywhere else. There is
 * no raw MutationObserver in this source.
 */
"use strict";

import { Plugin, SettingsPage, type Context, Store, Style, Command } from "@opencode/plugin/gui"
import { Schema } from "effect"
import type { JSX } from "solid-js"

import { LABELS, labelFor, type LabelKey } from "./settings"
import { SETTINGS_CSS, SettingsView } from "./settings-view"
import { createMutationGate } from "opencode-plugin-dom"

const ATTRIBUTE = "data-oc-inbox-compact"
const TOGGLE = "data-oc-inbox-toggle"
const CLASS = "oc-inbox-compact-toggle"
const ITEM_ID = "inbox-compact"
const INBOX = '[data-slot="sidebar-inbox"]'
const ITEM = '[data-slot="sidebar-inbox-item"]'
const SCROLL = '[data-slot="sidebar-inbox-scroll"]'
const HEADER = '[data-slot="sidebar-header"]'
const UNREAD = "data-oc-inbox-unread"
const HEADER_UNREAD = "data-oc-inbox-unread-h"
const ROW_FLAG = "data-oc-inbox-unread-row"
const SIDEBAR_TOGGLE = 'button[aria-controls="vertical-tabs-sidebar"]'
const COLLAPSED = '[data-slot="collapsed-sidebar-toggle"]'
const CLOCK = '[data-ocst-kind="toggle"]'
const ICON = "#opencode-v2-icon-align-right"
const DEBUG_URL = "http://127.0.0.1:8777/dbg"

/** How often an absent sidebar is re-probed, in milliseconds. */
const PROBE_INTERVAL = 500
/** The row attributes the host flips when a session becomes unread or read. */
const WATCHED_ATTRIBUTES = ["data-status", "data-unread", "lang"] as const

/**
 * Cross-reload handover: a GUI reload re-evaluates this module but keeps
 * `globalThis`, so the previous instance can still be stopped and its leaked
 * document listeners ignored.
 */
const shared = globalThis as {
  __OC_INBOX_COMPACT_OWNER__?: symbol
  __OC_INBOX_COMPACT_DISPOSE__?: (() => void) | undefined
}

/** The probe is off unless the window sets `globalThis.__OC_INBOX_COMPACT_DEBUG__`. */
const DEBUG = () => (globalThis as { __OC_INBOX_COMPACT_DEBUG__?: boolean }).__OC_INBOX_COMPACT_DEBUG__ === true

function report(kind: string, data: unknown) {
  if (!DEBUG()) return

  try {
    void fetch(DEBUG_URL, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ kind, at: Date.now(), data }),
    }).catch(() => {})
  } catch {}
}

const CSS = [
  // --- compaction (unchanged v1 behaviour) ------------------------------------
  `html[${ATTRIBUTE}] ${ITEM}{display:grid!important;grid-template-columns:minmax(0,1fr) auto!important;align-items:center!important;height:24px!important;padding:2px 8px!important;gap:6px!important;border-radius:4px!important}`,
  `html[${ATTRIBUTE}] ${ITEM}>:first-child{width:auto!important;min-width:0!important;height:16px!important}`,
  `html[${ATTRIBUTE}] ${ITEM}>:nth-child(2){width:auto!important;height:16px!important;padding:0!important;gap:4px!important}`,
  `html[${ATTRIBUTE}] ${ITEM}>:nth-child(2)>div.absolute{display:none!important}`,
  // The project/branch group is the first child of the second line in both host
  // row variants: `span.flex-1` in the status row, a bare `span.truncate` in the
  // archived/draft row. Hiding by position covers both; the class rule stays for
  // hosts that add a leading badge.
  `html[${ATTRIBUTE}] ${ITEM}>:nth-child(2)>:first-child{display:none!important}`,
  `html[${ATTRIBUTE}] ${ITEM}>:nth-child(2)>span:not(.ms-auto){display:none!important}`,
  `html[${ATTRIBUTE}] ${ITEM}>:nth-child(2)>span.flex-1{display:none!important}`,
  `html[${ATTRIBUTE}] ${ITEM}>:nth-child(2)>:last-child{margin-inline-start:0!important;gap:4px!important}`,
  `html[${ATTRIBUTE}] ${SCROLL}{gap:1px!important}`,
  `.${CLASS}{display:inline-flex!important;align-items:center!important;justify-content:center!important;width:28px!important;height:28px!important;flex:none!important;padding:0!important;border:0!important;border-radius:6px!important;background:transparent!important;color:var(--v2-icon-icon-muted,light-dark(#5f5f5f,#8a8a8a))!important;cursor:pointer!important;-webkit-app-region:no-drag!important;transition:color 120ms ease,background-color 120ms ease,opacity 120ms ease!important}`,
  `.${CLASS} svg{width:16px!important;height:16px!important}`,
  `.${CLASS}:hover,.${CLASS}:focus-visible{background:var(--v2-overlay-simple-overlay-hover,light-dark(rgba(0,0,0,.05),rgba(255,255,255,.06)))!important;color:var(--v2-text-text-base,light-dark(#1f1f1f,#eeeeee))!important}`,
  `.${CLASS}[data-on="true"]{color:var(--v2-text-text-base,light-dark(#1f1f1f,#eeeeee))!important}`,
  `.${CLASS}[data-on="false"]{color:var(--v2-text-text-faint,light-dark(#6b6b6b,#8a8a8a))!important;opacity:.65!important}`,
  `html:not(:has(${INBOX})) [${TOGGLE}]{display:none!important}`,
  // --- unread section (inert unless the plugin injected its header) ------------
  // Rows are raised, never moved: promoting the host's section wrappers to
  // `display:contents` puts every row into the scroll container's flex layout
  // without touching a single node the host's keyed `For` owns.
  `[data-oc-inbox-unread] [data-slot="sidebar-inbox-scroll"]>div{display:contents!important}`,
  `[data-oc-inbox-unread] [data-oc-inbox-unread-row="true"]{order:-1!important;flex:none!important;min-height:0!important;margin:0!important;position:relative!important;z-index:1!important}`,
  // Header sits at the top of the same layout, above the raised rows.
  `[data-oc-inbox-unread-h]{order:0!important;position:sticky!important;top:0!important;z-index:36!important;flex:none!important;background:var(--v2-background-bg-base,light-dark(#ffffff,#181818))!important;display:flex!important;align-items:center!important;width:100%!important;min-height:20px!important;padding:2px 1.5px!important;border:0!important;color:var(--v2-text-text-faint,light-dark(#6b6b6b,#8a8a8a))!important;font-size:13px!important;line-height:16px!important;text-align:start!important;cursor:pointer!important;-webkit-app-region:no-drag!important}`,
  `[data-oc-inbox-unread-h]:hover{color:var(--v2-text-text-base,light-dark(#1f1f1f,#eeeeee))!important}`,
  `[data-oc-inbox-unread-count]{margin-inline-start:6px!important;font-size:12px!important;opacity:.75!important}`,
  // A raised row keeps the host's own two-line markup, so pin the compact height
  // and clip: whatever a host variant puts on the second line can never bleed
  // into the next row when the row box is one line tall.
  `html[${ATTRIBUTE}] [data-oc-inbox-unread-row="true"]{height:24px!important;min-height:24px!important;max-height:24px!important;overflow:hidden!important}`,
  `html[${ATTRIBUTE}] [data-oc-inbox-unread-row="true"]>:nth-child(n+3){display:none!important}`,
].join("\n") + "\n" + SETTINGS_CSS

/** The sidebar header row that already hosts the other plugins' icons. */
function findHeaderSlot(doc: Document) {
  for (const header of doc.querySelectorAll(HEADER)) {
    const inside = header.querySelector(SIDEBAR_TOGGLE)

    if (inside && !inside.closest(COLLAPSED) && inside.parentElement) {
      return { header, before: inside.parentElement }
    }
  }

  const toggle = Array.from(doc.querySelectorAll(SIDEBAR_TOGGLE)).find((element) => !element.closest(COLLAPSED))
  const wrapper = toggle && toggle.parentElement
  const found = wrapper && wrapper.parentElement

  return found ? { header: found, before: wrapper } : null
}

function createToggle(doc: Document) {
  const button = doc.createElement("button")

  button.type = "button"
  button.setAttribute(TOGGLE, "")
  button.className = CLASS

  const icon = doc.createElementNS("http://www.w3.org/2000/svg", "svg")
  icon.setAttribute("data-slot", "icon-svg")
  icon.setAttribute("width", "16")
  icon.setAttribute("height", "16")
  icon.setAttribute("viewBox", "0 0 16 16")
  icon.setAttribute("fill", "none")
  icon.setAttribute("aria-hidden", "true")

  const use = doc.createElementNS("http://www.w3.org/2000/svg", "use")
  use.setAttribute("href", ICON)
  icon.appendChild(use)

  button.appendChild(icon)

  return button
}

/**
 * The row's title as plain text — recognises the same session in another layout.
 * The first line wraps an avatar and the title (`span[dir="auto"]`); the row's
 * whole `textContent` would splice in the avatar initial, project, status and
 * age, and change with every clock tick, so it can never key a remembered title.
 */
function titleKeyOf(row: Element): string {
  const line = row.firstElementChild
  const title = line && typeof line.querySelector === "function" ? line.querySelector('span[dir="auto"]') : null
  const text = (title && title.textContent) || row.textContent || ""

  return text.trim().split("\n")[0] ?? ""
}

/** True when the host marks this row (or anything inside it) as unread. */
function isUnreadRow(row: Element): boolean {
  // The Inbox registry calls a session unread when its last entry finished
  // (`done`/`failed`); the Home list calls the same state `unread`. Both mean a
  // response is waiting to be read. Manual "mark as unread" is `unread`.
  const status = row.getAttribute("data-status")

  if (status === "unread" || status === "done" || status === "failed") return true
  if (row.getAttribute("data-unread") !== null) return true
  return row.querySelector('[data-unread], .tab-avatar-unread-dot, .sidebar-toggle-unread') !== null
}

/**
 * Titles the host marks unread inside the sidebar this pass, for rows whose own
 * marker the host renders elsewhere. Rebuilt per pass, so a row whose marker is
 * gone is collectable no more, and scoped to the sidebar so a pass never walks
 * the session timeline.
 */
function collectUnreadTitles(scope: ParentNode): Set<string> {
  const titles = new Set<string>()

  for (const marker of scope.querySelectorAll(
    '[data-status="unread"], [data-unread], .project-avatar-unread-dot, .tab-avatar-unread-dot, .sidebar-toggle-unread',
  )) {
    const row = typeof marker.closest === "function" ? marker.closest(ITEM) : null
    const title = row ? titleKeyOf(row) : ""

    if (title) titles.add(title)
  }

  return titles
}

function define() {
  return Plugin.define({
    stores: {
      prefs: Store.global(Schema.Struct({ enabled: Schema.Boolean, unreadSection: Schema.Boolean }), { enabled: true, unreadSection: false }),
    },
    setup(context: Context) {
      const doc = globalThis.document
      const root = doc ? doc.documentElement : undefined
      const prefs = (context as { stores?: { prefs?: any } }).stores?.prefs

      const enabled = () => Boolean(prefs && prefs.value ? prefs.value.enabled ?? true : true)
      const unreadOn = () => Boolean(prefs && prefs.value ? prefs.value.unreadSection ?? false : false)
      const lang = () => (doc ? doc.documentElement.lang : "en")

      // Claim this window before touching its DOM: a previous module evaluation
      // may still be running, and its cleanup is the only way to stop its gate
      // and remove its document listeners.
      const token = Symbol("opencode-inbox-compact")
      const previous = shared.__OC_INBOX_COMPACT_DISPOSE__

      if (typeof previous === "function") {
        try {
          previous()
        } catch {}
      }

      shared.__OC_INBOX_COMPACT_OWNER__ = token

      /** False in handlers and passes an older instance still fires. */
      const owns = () => shared.__OC_INBOX_COMPACT_OWNER__ === token

      let button: Element | undefined
      /** This instance's teardown, so the returned cleanup never disposes a newer one. */
      let teardown: (() => void) | undefined
      /** Our sticky "Unread" header — the only node the plugin injects into the scroll. */
      let section: { header: Element; label: Element; count: Element } | undefined

      // A GUI reload re-evaluates this file, so module scope is fresh and the
      // previous instance's nodes (and its row flags) are still in the document.
      // Drop them before mounting: otherwise every reload adds another header and
      // every row the old build flagged stays raised with nothing above it.
      if (doc) {
        for (const stale of doc.querySelectorAll(`[${TOGGLE}]`)) stale.remove()
        for (const stale of doc.querySelectorAll("[data-oc-inbox-unread-h]")) stale.remove()
        for (const stale of doc.querySelectorAll("[data-oc-inbox-unread]")) stale.removeAttribute("data-oc-inbox-unread")
        for (const stale of doc.querySelectorAll('[data-oc-inbox-unread-row]')) stale.removeAttribute("data-oc-inbox-unread-row")
      }

      const mark = (name: string, value: string) => {
        if (!button) return
        if (button.getAttribute(name) !== value) button.setAttribute(name, value)
      }

      const paint = (desired?: boolean) => {
        if (!button) return
        const on = desired ?? enabled()
        const label = labelFor(lang(), "compact" as LabelKey)

        mark("data-on", on ? "true" : "false")
        mark("aria-pressed", on ? "true" : "false")

        if (button.getAttribute("aria-label") !== label) {
          button.setAttribute("aria-label", label)
          button.setAttribute("title", label)
        }
      }

      /** True when `element` already sits before `reference` in the same parent. */
      const precedes = (element: Element, reference: Element) => {
        if (element === reference) return true
        if (element.parentElement !== reference.parentElement) return false
        if (typeof element.compareDocumentPosition === "function") return (element.compareDocumentPosition(reference) & 4) !== 0

        return element.nextElementSibling === reference
      }

      const mount = (next: { header: Element; before: Element }) => {
        if (!button) return
        // Other plugins inject icons into the same row, so compare order rather
        // than requiring strict neighbours: a strict check re-inserts the switch
        // on every pass and wakes our own observer.
        if (button.parentElement !== next.header || !precedes(button, next.before)) {
          next.header.insertBefore(button, next.before)
        }
        paint()
      }

      const ensureHeader = () => {
        if (!doc || !button) return
        if (button.parentElement && button.parentElement.isConnected) return

        const next = findHeaderSlot(doc)
        if (!next) return

        mount(next)
      }

      /** Flags or unflags one host row — the only per-row write, and idempotent. */
      const raise = (row: Element, on: boolean) => {
        if (on) {
          if (row.getAttribute(ROW_FLAG) !== "true") row.setAttribute(ROW_FLAG, "true")
        } else if (row.getAttribute(ROW_FLAG) !== null) row.removeAttribute(ROW_FLAG)
      }

      /** Drops every row flag and the header, leaving the host list exactly as it was. */
      const restoreRows = () => {
        if (root) root.removeAttribute(UNREAD)

        if (doc) {
          for (const row of doc.querySelectorAll(`[${ROW_FLAG}]`)) row.removeAttribute(ROW_FLAG)
        }

        if (section) {
          section.header.remove()
          section = undefined
        }
      }

      /**
       * Keeps the header and the row flags in step with the host's markers.
       * Every write is idempotent (one attribute per row, one attribute on the
       * root), so a pass that changes nothing schedules no further pass.
       */
      const ensureSection = (desired?: boolean) => {
        if (!doc || doc.hidden || !owns()) return

        const scroll = doc.querySelector(SCROLL) as Element | null
        const headerSwitch = button
        // The header switch is the plugin's master switch: with compaction off
        // the section goes away too, without forgetting the unread preference.
        const on = desired ?? (enabled() && unreadOn())

        if (!on || !scroll) {
          restoreRows()
          return
        }

        if (!section) {
          const header = doc.createElement("button")
          header.type = "button"
          header.setAttribute(HEADER_UNREAD, "")
          header.setAttribute("aria-expanded", "true")

          const label = doc.createElement("span")
          const count = doc.createElement("span")
          count.setAttribute("data-oc-inbox-unread-count", "")

          header.appendChild(label)
          header.appendChild(count)

          section = { header, label, count }
        }

        // The header lives beside the host's list, right above the scroll box:
        // sticky there it stays over the top of the scrolling list, and it stays
        // out of the container whose children the host's `For` reconciles.
        const anchor = doc.querySelector(INBOX) ?? scroll

        if (section.header.parentElement !== anchor) {
          if (anchor.firstElementChild && anchor.firstElementChild !== headerSwitch) anchor.insertBefore(section.header, anchor.firstElementChild)
          else anchor.appendChild(section.header)
        }

        const labelText = labelFor(lang(), "sectionUnread" as LabelKey)
        if (section.label.textContent !== labelText) section.label.textContent = labelText

        const scope = (scroll.closest('[data-slot="vertical-tabs-sidebar"]') ?? doc) as ParentNode
        const unreadTitles = collectUnreadTitles(scope)
        let moved = 0

        for (const row of Array.from(scroll.querySelectorAll(ITEM))) {
          const unread = isUnreadRow(row) || unreadTitles.has(titleKeyOf(row))

          if (unread) moved += 1
          raise(row, unread)
        }

        if (root && !root.hasAttribute(UNREAD)) root.setAttribute(UNREAD, "")
        if (section.count.textContent !== String(moved)) section.count.textContent = String(moved)
      }

      const apply = (on: boolean) => {
        if (root) {
          if (on) root.setAttribute(ATTRIBUTE, "")
          else root.removeAttribute(ATTRIBUTE)
        }
        // Use the requested value: the persisted store may only catch up later.
        paint(on)
      }

      const applyUnread = (on: boolean) => {
        if (on) ensureSection(on)
        else restoreRows()
      }

      const writePrefs = (next: { enabled: boolean; unreadSection: boolean }) => {
        if (prefs && typeof prefs.set === "function") prefs.set(next)
        else if (prefs && typeof prefs.update === "function") prefs.update((draft: { enabled?: boolean; unreadSection?: boolean }) => Object.assign(draft, next))
      }

      const toggle = () => {
        const next = !enabled()

        writePrefs({ enabled: next, unreadSection: unreadOn() })
        apply(next)
        // Master switch: turning compaction off hides the unread section too;
        // the `unreadSection` preference survives for when it comes back.
        applyUnread(next && unreadOn())
      }

      const toggleUnread = () => {
        const next = !unreadOn()

        writePrefs({ enabled: enabled(), unreadSection: next })
        applyUnread(enabled() && next)
      }

      if (doc) {
        button = createToggle(doc)

        const within = (node: Node | null | undefined, container: Node | null | undefined) =>
          Boolean(node && container && (node === container || (typeof (container as Element).contains === "function" && (container as Element).contains(node))))

        const relevant = (records: readonly MutationRecord[]) => {
          const scroll = doc.querySelector(SCROLL) as Element | null
          const header = (button?.parentElement ?? null) as Element | null
          const stamp = (section?.header ?? null) as Element | null

          for (const record of records) {
            if (record.type === "attributes") {
              const target = record.target as Element

              // Our own paint (data-on / aria-*) must never wake the gate again.
              if (typeof target.closest === "function" && target.closest(`[${TOGGLE}]`)) continue
              // Neither must our own writes: the row flag and the root marker.
              if (record.attributeName === ROW_FLAG || record.attributeName === UNREAD) continue
              if (target === root) return true // the document language
              if (within(target, scroll) || within(target, header) || within(target, stamp)) return true
              continue
            }

            if (record.type !== "childList") continue

            const target = record.target

            // New, removed or re-sorted rows all live inside these subtrees.
            if (within(target, scroll) || within(target, header) || within(target, stamp)) return true
            if (within(button ?? null, target)) return true

            for (const node of [...record.addedNodes, ...record.removedNodes]) {
              if (node === button || node === stamp) return true
              if (node.nodeType !== 1) continue

              const element = node as Element

              if (element === scroll || element === header || element === stamp) return true
              if (typeof element.querySelector === "function" && element.querySelector(`${SCROLL}, ${HEADER}, [${HEADER_UNREAD}]`)) return true
            }
          }

          return false
        }

        const run = () => {
          if (doc.hidden || !owns()) return

          ensureHeader()
          ensureSection()
        }

        // One gate for both jobs: the sanctioned primitive keeps the coalescing,
        // the throttle and the hidden-window skip; `relevant` filters streaming
        // text out and the watched attributes are the unread/read flips.
        const gate = createMutationGate({
          run,
          relevant,
          interval: PROBE_INTERVAL,
          attributes: WATCHED_ATTRIBUTES,
          document: doc,
        })

        // Mount the header switch right away (a GUI reload re-evaluated this file
        // and an observer pass may be late); the gate re-attaches it on rebuilds.
        ensureHeader()
        apply(enabled())
        applyUnread(enabled() && unreadOn())

        let handledAt = 0
        let handledBy = ""

        /**
         * Listen on `window`, not on the document: a GUI reload cannot remove
         * the listeners an older build registered on `document`, and each extra
         * one toggles the preference again — the switch then flips back in the
         * same gesture. Window capture runs first, so stopping the event here
         * keeps every stale document listener out.
         */
        const events: EventTarget = typeof window !== "undefined" ? window : doc

        const hitOf = (event: Event) => {
          const target = (event.target ?? null) as Element | null

          return target && typeof target.closest === "function" ? target.closest(`[${TOGGLE}]`) : null
        }

        const activate = (source: string, handler: () => void) => {
          handledAt = Date.now()
          handledBy = source

          report("toggle", { source, enabled: enabled(), attribute: doc.documentElement.hasAttribute(ATTRIBUTE) })

          handler()
        }

        const onPointerDown = (event: Event) => {
          if (!owns() || hitOf(event) !== button) return

          const target = (event.target ?? null) as Element | null

          event.stopPropagation()
          if (DEBUG()) report("pointerdown", { tag: target?.tagName, connected: button.isConnected })

          activate("pointerdown", toggle)
        }

        const onClick = (event: Event) => {
          if (!owns() || hitOf(event) !== button) return

          event.preventDefault()
          event.stopPropagation()

          // A real click after the pointerdown press must not toggle twice.
          if (Date.now() - handledAt < 800 && handledBy !== "click") return

          activate("click", toggle)
        }

        const onKeyDown = (event: Event) => {
          const key = (event as KeyboardEvent).key

          if (!owns() || hitOf(event) !== button) return
          if (key !== "Enter" && key !== " ") return

          event.preventDefault()
          event.stopPropagation()
          activate("keyboard", toggle)
        }

        events.addEventListener("pointerdown", onPointerDown, true)
        events.addEventListener("click", onClick, true)
        events.addEventListener("keydown", onKeyDown, true)

        const dispose = () => {
          gate.stop()
          events.removeEventListener("pointerdown", onPointerDown, true)
          events.removeEventListener("click", onClick, true)
          events.removeEventListener("keydown", onKeyDown, true)
          if (button) button.remove()
          restoreRows()
          if (shared.__OC_INBOX_COMPACT_DISPOSE__ === dispose) shared.__OC_INBOX_COMPACT_DISPOSE__ = undefined
          if (shared.__OC_INBOX_COMPACT_OWNER__ === token) shared.__OC_INBOX_COMPACT_OWNER__ = undefined
        }
        teardown = dispose
        shared.__OC_INBOX_COMPACT_DISPOSE__ = dispose
      }

      context.add(Style, CSS)
      context.add(Command, () => ({
        id: `${ITEM_ID}.toggle`,
        get title() {
          return labelFor(lang(), "compact" as LabelKey)
        },
        run: toggle,
      }))
      context.add(Command, () => ({
        id: `${ITEM_ID}.unread-section`,
        get title() {
          return labelFor(lang(), "unreadSection" as LabelKey)
        },
        run: toggleUnread,
      }))
      context.add(SettingsPage, () => ({
        id: ITEM_ID,
        icon: "align-right" as const,
        get title() {
          return labelFor(lang(), "settingsTitle" as LabelKey)
        },
        render: () => SettingsView({ settings: () => ({ enabled: enabled(), unreadSection: unreadOn() }), lang, update: (patch) => {
              const next = { enabled: enabled(), unreadSection: unreadOn(), ...patch }

              writePrefs(next)
              apply(next.enabled)
              applyUnread(next.enabled && next.unreadSection)
            } }) as unknown as JSX.Element,
      }))

      apply(enabled())

      return () => {
        if (teardown) teardown()
        else {
          if (button) button.remove()
          restoreRows()
        }
      }
    },
  })
}

export default define()

export const __internals = {
  buildCss: CSS,
  labelFor,
  LABELS,
  titleKeyOf,
  isUnreadRow,
  findHeaderSlot,
  ATTRIBUTE,
  TOGGLE,
  CLASS,
  ITEM_ID,
  CSS,
}