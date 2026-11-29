import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const require = createRequire(import.meta.url);

let passed = 0;
const check = async (name, fn) => {
  await fn();
  passed += 1;
  console.log(`ok ${passed} - ${name}`);
};

/** Lets the plugin's coalescing microtask and the throttled gate pass run before the DOM is inspected. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 120));
/** Waits past the gate's 500 ms throttle when a test fires two batches back to back. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 650));

const pluginName = "sidebar-inbox-item";

// --- host module stubs -------------------------------------------------------

const gui = {
  Plugin: { define: (definition) => ({ __definition: definition, ...definition }) },
  Style: "registry.style",
  Command: "registry.command",
  SettingsPage: "registry.settings-page",
  Store: { global: (schema, initial) => ({ schema, initial, scope: "global" }) },
};
const effect = {
  Schema: {
    Struct: (fields) => ({ tag: "struct", fields }),
    Boolean: { tag: "boolean" },
  },
};

const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "@opencode/plugin/gui") return gui;
  if (request === "effect") return effect;
  return originalLoad.call(this, request, ...rest);
};

globalThis.requestAnimationFrame = globalThis.requestAnimationFrame ?? ((callback) => setTimeout(callback, 0));
globalThis.cancelAnimationFrame = globalThis.cancelAnimationFrame ?? ((id) => clearTimeout(id));

// --- fake DOM ----------------------------------------------------------------

function matchesSimple(element, selector) {
  const pattern = /^([a-z0-9-]*)((?:[.#][a-zA-Z0-9_-]+)*)((?:\[[^\]]+\])*)$/.exec(selector);
  if (!pattern) return false;

  const [, tag, classes, attributes] = pattern;
  if (tag && element.tagName.toLowerCase() !== tag.toLowerCase()) return false;

  for (const marker of classes.match(/[.#][a-zA-Z0-9_-]+/g) ?? []) {
    if (marker[0] === ".") {
      const names = String(element.className ?? "").split(/\s+/).filter(Boolean);
      if (!names.includes(marker.slice(1))) return false;
    } else if (!element.getAttribute("id") || element.getAttribute("id") !== marker.slice(1)) {
      return false;
    }
  }

  for (const [, name, operator, value] of attributes.matchAll(/\[([a-z0-9-]+)(?:([\^=]?=)?"([^"]*)")?\]/gi)) {
    const actual = element.getAttribute(name);

    if (actual === null) return false;
    if (!operator) continue;
    if (operator === "=" && actual !== value) return false;
    if (operator === "^=" && !actual.startsWith(value)) return false;
  }

  return true;
}

/** Descendant combinators only: `a b` matches a b-descendant-of-a; selector lists split on commas. */
function matches(element, selector) {
  const list = selector.split(",").map((part) => part.trim()).filter(Boolean);

  for (const item of list) {
    const parts = item.split(/\s+/);

    if (parts.some((part) => part.includes(">") || part.includes("+") || part.includes("~"))) continue;

    let candidate = element;
    let matched = true;

    for (let index = parts.length - 1; index >= 0; index -= 1) {
      if (!candidate || !matchesSimple(candidate, parts[index])) {
        matched = false;
        break;
      }

      if (index > 0) candidate = candidate.parentElement;
    }

    if (matched) return true;
  }

  return false;
}

class FakeElement {
  constructor(tagName, document) {
    this.tagName = tagName;
    this.ownerDocument = document;
    this.attributes = new Map();
    this._children = [];
    this.parentElement = null;
    this.listeners = new Map();
    this.textContent = "";
    this._hidden = false;
  }

  get children() {
    return this._children;
  }

  set children(value) {
    this._children = value;
  }

  get isConnected() {
    return Boolean(this.parentElement);
  }

  get firstChild() {
    return this._children[0] ?? null;
  }

  get lastChild() {
    return this._children[this._children.length - 1] ?? null;
  }

  get firstElementChild() {
    return this._children[0] ?? null;
  }

  get lastElementChild() {
    return this._children[this._children.length - 1] ?? null;
  }

  get nextElementSibling() {
    const siblings = this.parentElement?._children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }

  get nextSibling() {
    const siblings = this.parentElement?._children ?? [];
    const index = siblings.indexOf(this);
    return index === -1 ? null : siblings[index + 1] ?? null;
  }

  get parentNode() {
    return this.parentElement;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  detach() {
    if (this.parentElement) {
      const siblings = this.parentElement._children;
      const index = siblings.indexOf(this);

      if (index !== -1) siblings.splice(index, 1);
      this.parentElement = null;
    }
  }

  appendChild(child) {
    child.detach();
    child.parentElement = this;
    this._children.push(child);
    return child;
  }

  insertBefore(child, reference) {
    child.detach();
    const index = reference ? this._children.indexOf(reference) : -1;
    child.parentElement = this;
    if (index === -1) this._children.push(child);
    else this._children.splice(index, 0, child);
    return child;
  }

  remove() {
    this.detach();
  }

  closest(selector) {
    let element = this;

    while (element) {
      if (matches(element, selector)) return element;
      element = element.parentElement;
    }

    return null;
  }

  contains(other) {
    let element = other;

    while (element) {
      if (element === this) return true;
      element = element.parentElement;
    }

    return false;
  }

  querySelector(selector) {
    return this.descendants().find((element) => matches(element, selector)) ?? null;
  }

  querySelectorAll(selector) {
    return this.descendants().filter((element) => matches(element, selector));
  }

  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  descendants() {
    const result = [];

    for (const child of this._children) {
      result.push(child);
      result.push(...child.descendants());
    }

    return result;
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, right: 28, bottom: 28, x: 0, y: 0, width: 28, height: 28 };
  }
}

class FakeDocument {
  constructor() {
    this.attributes = new Map();
    this.listeners = new Map();
    this.documentElement = new FakeElement("html", this);
    this.hidden = false;
  }

  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type, listener) {
    const list = this.listeners.get(type) ?? [];
    const index = list.indexOf(listener);
    if (index !== -1) list.splice(index, 1);
  }

  dispatch(type, event) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  createElement(tagName) {
    return new FakeElement(tagName, this);
  }

  createElementNS(_namespace, tagName) {
    return new FakeElement(tagName, this);
  }

  querySelector(selector) {
    return this.documentElement.querySelector(selector);
  }

  querySelectorAll(selector) {
    return this.documentElement.querySelectorAll(selector);
  }
}

class FakeObserver {
  constructor(callback) {
    this.callback = callback;
    this.observed = [];
    this.disconnected = false;
    FakeObserver.instances.push(this);
  }

  observe(target, options) {
    this.observed.push({ target, options });
  }

  disconnect() {
    this.disconnected = true;
  }

  trigger(records = []) {
    this.callback(records);
  }
}
FakeObserver.instances = [];

globalThis.MutationObserver = FakeObserver;

const reports = [];
globalThis.fetch = async (url, options) => {
  reports.push({ url, body: options?.body });
  return { ok: true };
};

const event = (type, target, extra = {}) => ({
  type,
  target,
  clientX: 14,
  clientY: 14,
  preventDefault() {},
  stopPropagation() {},
  ...extra,
});

const press = (doc, target) => doc.dispatch("click", event("click", target));
const pointer = (doc, type, target) => doc.dispatch(type, event(type, target));

/** Direct children of a container that are inbox rows (moved rows live inside the wrapper, not beside it). */
const directRows = (element) =>
  Array.from(element._children).filter((child) => child.getAttribute("data-slot") === pluginName).length;

/** Counts wrapper descendants that are inbox rows. */
const rowsInside = (element) => element.querySelectorAll(`[data-slot="${pluginName}"]`).length;

// --- fixtures ----------------------------------------------------------------

function makeHeader(doc, { clock = false } = {}) {
  const header = doc.createElement("div");
  header.setAttribute("data-slot", "sidebar-header");

  const home = doc.createElement("div");
  home.appendChild(doc.createElement("button"));
  home._children[0].setAttribute("data-action", "vertical-tabs-home");
  header.appendChild(home);

  if (clock) {
    const clockButton = doc.createElement("button");
    clockButton.setAttribute("data-ocst-kind", "toggle");
    header.appendChild(clockButton);
  }

  const wrapper = doc.createElement("div");
  const collapse = doc.createElement("button");
  collapse.setAttribute("aria-controls", "vertical-tabs-sidebar");
  wrapper.appendChild(collapse);
  header.appendChild(wrapper);

  doc.documentElement.appendChild(header);

  return { header, home, wrapper, collapse };
}

function makeInbox(doc, rows = []) {
  const inbox = doc.createElement("div");
  inbox.setAttribute("data-slot", "sidebar-inbox");

  const scroll = doc.createElement("div");
  scroll.setAttribute("data-slot", "sidebar-inbox-scroll");
  for (const row of rows) scroll.appendChild(row);

  inbox.appendChild(scroll);
  doc.documentElement.appendChild(inbox);

  return { inbox, scroll };
}

function makeRow(doc, { unread = false, title = "Session A" } = {}) {
  const row = doc.createElement("button");
  row.setAttribute("data-slot", pluginName);
  row.setAttribute("data-roving", "");
  row.textContent = title;
  if (unread) row.setAttribute("data-status", "unread");

  return row;
}

function makeMarkerRow(doc, { title = "Session A" } = {}) {
  const row = doc.createElement("button");
  row.setAttribute("data-slot", pluginName);
  row.textContent = title;
  row.setAttribute("data-status", "unread");

  return row;
}

function makeContext(value) {
  const prefs = {
    value,
    calls: [],
    set(next) {
      prefs.value = { ...prefs.value, ...next };
      prefs.calls.push(next);
    },
  };

  return {
    prefs,
    stores: { prefs },
    added: new Map(),
    add(registry, item) {
      const list = this.added.get(registry);

      if (list) list.push(item);
      else this.added.set(registry, [item]);

      return () => {};
    },
  };
}

const built = require("../gui-experimental.cjs");
const plugin = built.default ?? built;
const internals = built.__internals ?? plugin.__internals;

// --- checks ------------------------------------------------------------------

await check("package exports the built gui bundle", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

  assert.equal(pkg.name, "opencode-inbox-compact");
  assert.equal(pkg.exports["./gui-experimental"], "./gui-experimental.cjs");
  assert.ok(existsSync(join(root, pkg.exports["./gui-experimental"])));
});

await check("bundle default-exports a Plugin.define with a setup, two preferences and internals", () => {
  assert.ok(plugin.__definition, "definition present");
  assert.equal(typeof plugin.setup, "function");
  assert.deepEqual(plugin.__definition.stores.prefs.initial, { enabled: true, unreadSection: false });
  assert.ok(internals, "internals export present");
  assert.equal(typeof internals.isUnreadRow, "function");
  assert.equal(typeof internals.titleKeyOf, "function");
});

await check("default preference leaves the unread section off", () => {
  globalThis.document = new FakeDocument();
  makeHeader(globalThis.document);
  makeInbox(globalThis.document, [makeRow(globalThis.document, { title: "Session A" })]);
  const context = makeContext({ enabled: true, unreadSection: false });

  plugin.setup(context);

  assert.equal(context.prefs.value.unreadSection, false);
  assert.deepEqual(context.prefs.calls, []);
  assert.equal(globalThis.document.querySelectorAll("[data-oc-inbox-unread-h]").length, 0);
});

await check("settings page is registered with the plugin id and a localised title", () => {
  globalThis.document = new FakeDocument();
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: false });

  plugin.setup(context);

  const pages = context.added.get(gui.SettingsPage);

  assert.ok(Array.isArray(pages) && pages.length === 1, "one settings page factory");

  const page = pages[0]();

  assert.equal(page.id, "inbox-compact");
  assert.equal(page.title, "Inbox compact");
  assert.equal(typeof page.render, "function")
  assert.equal(page.icon, "align-right");
});

await check("the settings page renders the styled card with two switches and a Plugin badge", () => {
  globalThis.document = new FakeDocument();
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: false });

  plugin.setup(context);

  const view = context.added.get(gui.SettingsPage)[0]().render();

  assert.equal(view.tagName, "div");
  assert.ok(view.querySelector(".oci-settings-card"), "card container");
  assert.equal(view.querySelectorAll(".oci-switch").length, 2, "compact and unread switches");
  assert.equal(view.querySelectorAll(".oci-settings-row").length, 2, "two labelled rows");
  assert.equal(view.querySelector("span").textContent, "Plugin", "purple [Plugin] badge");
  assert.equal(view.querySelector("h1").textContent, "Inbox compact");

  const switches = view.querySelectorAll(".oci-switch");

  assert.equal(switches[0].getAttribute("data-on"), "true", "compact on by default");
  assert.equal(switches[1].getAttribute("data-on"), "false", "unread section off by default");
});

await check("the unread section stays out while the option is off", async () => {
  globalThis.document = new FakeDocument();
  const { scroll } = makeInbox(globalThis.document, [makeRow(globalThis.document, { title: "Session A" })]);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: false });

  plugin.setup(context);

  const observer = FakeObserver.instances.at(-1);
  observer.trigger([{ type: "attributes", target: scroll }]);
  await flush();

  assert.equal(globalThis.document.querySelectorAll("[data-oc-inbox-unread-h]").length, 0);
  assert.equal(directRows(scroll), 1);
});

await check("the unread section collects marked rows when the option is on", async () => {
  globalThis.document = new FakeDocument();
  const rows = [
    makeRow(globalThis.document, { title: "Session A", unread: true }),
    makeRow(globalThis.document, { title: "Session B" }),
    makeRow(globalThis.document, { title: "Session C", unread: true }),
  ];
  const { scroll } = makeInbox(globalThis.document, rows);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: true });

  plugin.setup(context);
  await flush();

  const wrappers = globalThis.document.querySelectorAll("[data-oc-inbox-unread-h]");

  assert.equal(wrappers.length, 1, "one unread header");

  const wrapper = wrappers[0];

  assert.equal(wrapper.parentElement.getAttribute("data-slot"), "sidebar-inbox", "the header sits beside the list, not inside it");
  assert.equal(scroll.firstElementChild, rows[0], "the scrolling list is untouched");
  assert.equal(rows[0].getAttribute("data-oc-inbox-unread-row"), "true", "marked row raised");
  assert.equal(rows[2].getAttribute("data-oc-inbox-unread-row"), "true", "second marked row raised");
  assert.equal(rows[1].getAttribute("data-oc-inbox-unread-row"), null, "read row carries no flag");
  assert.equal(rowsInside(scroll), 3, "every host row kept its place");
  assert.equal(wrapper.querySelector("span").textContent, "Unread");
  assert.equal(wrapper.querySelector("[data-oc-inbox-unread-count]").textContent, "2");
});

await check("the unread header follows the document language", async () => {
  globalThis.document = new FakeDocument();
  globalThis.document.documentElement.lang = "ru";
  const { scroll } = makeInbox(globalThis.document, [makeRow(globalThis.document, { title: "Сессия А", unread: true })]);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: true });

  plugin.setup(context);
  await flush();

  const wrapper = globalThis.document.querySelector("[data-oc-inbox-unread-h]");

  assert.ok(wrapper, "unread header exists");
  assert.equal(wrapper.querySelector("span").textContent, "Непрочитанные");
});

await check("an empty unread section still shows its header with a zero count", async () => {
  globalThis.document = new FakeDocument();
  const { scroll } = makeInbox(globalThis.document, [makeRow(globalThis.document, { title: "Session B" })]);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: true });

  plugin.setup(context);
  await flush();

  const wrapper = globalThis.document.querySelector("[data-oc-inbox-unread-h]");

  assert.ok(wrapper, "header exists so enabling the option is visible");
  assert.ok(!wrapper.hasAttribute("hidden"), "header stays visible");
  assert.equal(wrapper.querySelector("[data-oc-inbox-unread-count]").textContent, "0");
});

await check("the pass is idempotent: fifty batches keep one header and one raised row", async () => {
  globalThis.document = new FakeDocument();
  const rows = [
    makeRow(globalThis.document, { title: "Session A", unread: true }),
    makeRow(globalThis.document, { title: "Session B" }),
  ];
  const { scroll } = makeInbox(globalThis.document, rows);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: true });

  plugin.setup(context);

  const observer = FakeObserver.instances.at(-1);

  for (let index = 0; index < 50; index += 1) observer.trigger([{ type: "attributes", target: scroll }]);
  await flush();

  assert.equal(globalThis.document.querySelectorAll("[data-oc-inbox-unread-h]").length, 1, "still one header");
  assert.equal(globalThis.document.querySelectorAll('[data-oc-inbox-unread-row="true"]').length, 1, "still one raised row");
  assert.equal(rowsInside(scroll), 2, "the host list is never duplicated");
});

await check("turning the option off drops every flag and removes the header", async () => {
  globalThis.document = new FakeDocument();
  const row = makeRow(globalThis.document, { title: "Session A", unread: true });
  const { scroll } = makeInbox(globalThis.document, [row]);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: true });

  plugin.setup(context);
  await flush();

  assert.equal(row.getAttribute("data-oc-inbox-unread-row"), "true", "row raised");

  context.prefs.value = { enabled: true, unreadSection: false };

  const observer = FakeObserver.instances.at(-1);
  observer.trigger([{ type: "attributes", target: scroll }]);
  await flush();

  assert.equal(globalThis.document.querySelectorAll("[data-oc-inbox-unread-h]").length, 0, "header gone");
  assert.ok(!globalThis.document.documentElement.hasAttribute("data-oc-inbox-unread"), "raise mode gone");
  assert.equal(row.getAttribute("data-oc-inbox-unread-row"), null, "row flag dropped");
  assert.equal(row.parentElement, scroll, "row never left the host container");
});

await check("a row that loses its unread marker drops its flag on the next pass", async () => {
  globalThis.document = new FakeDocument();
  const row = makeRow(globalThis.document, { title: "Session A", unread: true });
  const { scroll } = makeInbox(globalThis.document, [row]);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: true });

  plugin.setup(context);
  await flush();

  assert.equal(row.getAttribute("data-oc-inbox-unread-row"), "true", "row raised");

  row.removeAttribute("data-status");

  const observer = FakeObserver.instances.at(-1);
  observer.trigger([{ type: "attributes", target: row }]);
  await flush();

  assert.equal(row.getAttribute("data-oc-inbox-unread-row"), null, "row drops back into the list body");
  assert.equal(row.parentElement, scroll, "row never left the host container");
});

await check("a row added to the host list later is raised too", async () => {
  globalThis.document = new FakeDocument();
  const { scroll } = makeInbox(globalThis.document, [makeRow(globalThis.document, { title: "Session A" })]);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: true });

  plugin.setup(context);
  await flush();

  const late = makeRow(globalThis.document, { title: "Session Late", unread: true });

  scroll.appendChild(late);

  const observer = FakeObserver.instances.at(-1);
  observer.trigger([{ type: "childList", target: scroll, addedNodes: [late], removedNodes: [] }]);
  await flush();

  assert.equal(late.getAttribute("data-oc-inbox-unread-row"), "true", "a new unread row is raised");
});

await check("a raised row never leaves the host group its keyed list renders it in", async () => {
  globalThis.document = new FakeDocument();
  const first = makeRow(globalThis.document, { title: "Session A", unread: true });
  const middle = makeRow(globalThis.document, { title: "Session B" });
  const last = makeRow(globalThis.document, { title: "Session C", unread: true });
  const { scroll } = makeInbox(globalThis.document, []);
  const group = globalThis.document.createElement("div");

  group.appendChild(first);
  group.appendChild(middle);
  group.appendChild(last);
  scroll.appendChild(group);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: true });

  plugin.setup(context);
  await flush();

  // The host renders these rows from a keyed `For()`; moving one makes the
  // host's reconciler insert before an anchor that is no longer its child.
  assert.deepEqual(group.children, [first, middle, last], "the host group keeps every row in order");
  assert.equal(first.getAttribute("data-oc-inbox-unread-row"), "true");
  assert.equal(middle.getAttribute("data-oc-inbox-unread-row"), null, "the read row is never touched");
  assert.equal(last.getAttribute("data-oc-inbox-unread-row"), "true");

  const observer = FakeObserver.instances.at(-1);

  first.setAttribute("data-status", "ready");
  observer.trigger([{ type: "attributes", target: first }]);
  await flush();

  assert.equal(first.getAttribute("data-oc-inbox-unread-row"), null, "a read row drops its flag at once");
  assert.deepEqual(group.children, [first, middle, last], "the host order was never disturbed");
});

await check("switching the section off leaves the host list byte-identical", async () => {
  globalThis.document = new FakeDocument();
  const first = makeRow(globalThis.document, { title: "Session A", unread: true });
  const second = makeRow(globalThis.document, { title: "Session B", unread: true });
  const third = makeRow(globalThis.document, { title: "Session C" });
  const { scroll } = makeInbox(globalThis.document, []);
  const group = globalThis.document.createElement("div");

  group.appendChild(first);
  group.appendChild(second);
  group.appendChild(third);
  scroll.appendChild(group);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: true });

  plugin.setup(context);
  await flush();

  assert.deepEqual(group.children, [first, second, third], "nothing was pulled out");

  context.prefs.value = { enabled: true, unreadSection: false };

  const observer = FakeObserver.instances.at(-1);
  observer.trigger([{ type: "attributes", target: scroll }]);
  await settle();

  assert.deepEqual(group.children, [first, second, third], "the host order is whole");
  assert.equal(globalThis.document.querySelectorAll("[data-oc-inbox-unread-row]").length, 0, "no flags survive");
});

await check("the gate observes the attributes unread and read are written to", () => {
  globalThis.document = new FakeDocument();
  makeHeader(globalThis.document);
  makeInbox(globalThis.document, [makeRow(globalThis.document, { title: "Session A" })]);

  plugin.setup(makeContext({ enabled: true, unreadSection: false }));

  const options = FakeObserver.instances.at(-1).observed[0].options;

  assert.equal(options.childList, true);
  assert.equal(options.subtree, true);
  assert.equal(options.attributes, true);
  assert.ok(options.attributeFilter.includes("data-status"), "unread flips are watched");
  assert.ok(options.attributeFilter.includes("data-unread"));
  assert.ok(!options.attributeFilter.includes("class"), "noise stays out");
});

await check("a second setup clears the flags a stale instance left raised", () => {
  globalThis.document = new FakeDocument();
  const row = makeRow(globalThis.document, { title: "Session A", unread: true });
  const other = makeRow(globalThis.document, { title: "Session B" });
  const { scroll } = makeInbox(globalThis.document, [row, other]);
  makeHeader(globalThis.document);

  // A GUI reload leaves the previous build's header and row flags behind.
  const header = globalThis.document.createElement("button");
  header.setAttribute("data-oc-inbox-unread-h", "");
  globalThis.document.querySelector('[data-slot="sidebar-inbox"]').appendChild(header);
  globalThis.document.documentElement.setAttribute("data-oc-inbox-unread", "");
  row.setAttribute("data-oc-inbox-unread-row", "true");

  plugin.setup(makeContext({ enabled: true, unreadSection: false }));

  assert.equal(globalThis.document.querySelectorAll("[data-oc-inbox-unread-h]").length, 0, "stale header removed");
  assert.equal(row.getAttribute("data-oc-inbox-unread-row"), null, "stale row flag dropped");
  assert.ok(!globalThis.document.documentElement.hasAttribute("data-oc-inbox-unread"), "stale raise mode dropped");
  assert.equal(row.parentElement, scroll, "the host row itself was untouched");
  assert.equal(other.parentElement, scroll);
});

await check("a title the host marked unread elsewhere collects the unmarked inbox row", async () => {
  globalThis.document = new FakeDocument();
  const marker = makeMarkerRow(globalThis.document, { title: "Session A" });
  globalThis.document.documentElement.appendChild(marker);
  const row = makeRow(globalThis.document, { title: "Session A" });
  const { scroll } = makeInbox(globalThis.document, [row]);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: true });

  plugin.setup(context);
  await flush();

  const wrapper = globalThis.document.querySelector("[data-oc-inbox-unread-h]");

  assert.ok(wrapper, "section exists");
  assert.equal(row.getAttribute("data-oc-inbox-unread-row"), "true", "unmarked row raised via title memory");
  assert.equal(rowsInside(scroll), 1, "the row stayed in the host list");
});

await check("rows without an unread marker stay in the host list", async () => {
  globalThis.document = new FakeDocument();
  const row = makeRow(globalThis.document, { title: "Session B" });
  const { scroll } = makeInbox(globalThis.document, [row]);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: true });

  plugin.setup(context);
  await flush();

  assert.equal(row.parentElement, scroll, "unmarked row untouched");
  assert.equal(row.getAttribute("data-oc-inbox-unread-row"), null, "unmarked row never raised");
});

await check("a hidden document performs no pass", async () => {
  globalThis.document = new FakeDocument();
  globalThis.document.hidden = true;
  makeInbox(globalThis.document, [makeRow(globalThis.document, { title: "Session A", unread: true })]);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: true });

  plugin.setup(context);

  const observer = FakeObserver.instances.at(-1);
  const counts = { all: 0 };
  const all = globalThis.document.querySelectorAll.bind(globalThis.document);

  globalThis.document.querySelectorAll = (selector) => {
    counts.all += 1;
    return all(selector);
  };

  observer.trigger([{ type: "attributes", target: globalThis.document.documentElement }]);
  await flush();

  assert.equal(counts.all, 0, "no document-wide query while hidden");
  assert.equal(globalThis.document.querySelectorAll("[data-oc-inbox-unread-h]").length, 0, "no header injected while hidden");
});

await check("two setups disconnect the previous observer", async () => {
  globalThis.document = new FakeDocument();
  makeHeader(globalThis.document);

  plugin.setup(makeContext({ enabled: true, unreadSection: false }));
  const first = FakeObserver.instances.at(-1);

  plugin.setup(makeContext({ enabled: true, unreadSection: false }));
  const second = FakeObserver.instances.at(-1);

  assert.notEqual(first, second);
  assert.equal(first.disconnected, true);
  assert.equal(second.disconnected, false);
});

await check("css keeps the compaction rules and adds the unread section rules", () => {
  const css = internals.CSS;

  assert.match(css, /data-slot="sidebar-inbox-item"\]\{display:grid!important/);
  assert.match(css, /grid-template-columns:minmax\(0,1fr\) auto!important/);
  assert.match(css, /:nth-child\(2\)>:first-child\{display:none!important\}/, "both host second-line variants hide their project");
  assert.match(css, /:nth-child\(2\)>span:not\(\.ms-auto\)\{display:none!important\}/, "the status cluster is the only second-line child kept");
  assert.match(css, /\[data-oc-inbox-unread\] \[data-slot="sidebar-inbox-scroll"\]>div\{display:contents!important\}/, "host wrappers are promoted, not rewritten");
  assert.match(css, /\[data-oc-inbox-unread-row="true"\]\{order:-1!important/, "raised rows sort above the list body");
  assert.match(css, /\[data-oc-inbox-unread-h\]\{order:0!important/, "the header sorts first");
  assert.match(css, /\[data-oc-inbox-unread-h\]\{order:0!important;position:sticky/, "the header sticks over the scrolling list");
  assert.match(css, /\[data-oc-inbox-unread-row="true"\]\{height:24px!important[^}]*overflow:hidden!important\}/, "a raised row cannot bleed into the next one");
  assert.ok(!/\[data-oc-inbox-unread\]>\[data-slot="sidebar-inbox-item"\]/.test(css), "no rule assumes rows live in a plugin wrapper");
  assert.ok(css.includes("oci-settings-card") && css.includes("oci-switch"));
  assert.match(css, /data-value="inbox-compact"[\s\S]*#9d7cd8/);
});

await check("pure helpers recognise unread rows and title keys", () => {
  const doc = new FakeDocument();
  const marked = makeRow(doc, { title: "Session A", unread: true });
  const done = makeRow(doc, { title: "Session D" });
  done.setAttribute("data-status", "done");
  const failed = makeRow(doc, { title: "Session F" });
  failed.setAttribute("data-status", "failed");
  const dotted = makeRow(doc, { title: "Session B" });
  const dot = doc.createElement("span");
  dot.setAttribute("data-unread", "");
  dotted.appendChild(dot);
  const plain = makeRow(doc, { title: "Session C" });

  assert.equal(internals.isUnreadRow(marked), true);
  assert.equal(internals.isUnreadRow(done), true, "a finished response is unread in the Inbox registry");
  assert.equal(internals.isUnreadRow(failed), true, "a failed response is unread in the Inbox registry");
  assert.equal(internals.isUnreadRow(dotted), true);
  assert.equal(internals.isUnreadRow(plain), false);
  assert.equal(internals.titleKeyOf(marked), "Session A");
  assert.equal(internals.titleKeyOf(plain), "Session C");

  // The live row wraps avatar + title in the first line and appends project,
  // status and age; the key must be the title alone, not the whole row's text.
  const structured = doc.createElement("button");
  const line = doc.createElement("span");
  const avatar = doc.createElement("span");
  const title = doc.createElement("span");
  const meta = doc.createElement("span");
  avatar.textContent = "M";
  title.setAttribute("dir", "auto");
  title.textContent = "Session T";
  meta.textContent = "MBP-!Projects Done 12m";
  line.appendChild(avatar);
  line.appendChild(title);
  structured.appendChild(line);
  structured.appendChild(meta);
  assert.equal(internals.titleKeyOf(structured), "Session T");
});

await check("labelFor covers en/ru and falls back to en", () => {
  const labelFor = internals.labelFor;

  assert.equal(labelFor("en", "sectionUnread"), "Unread");
  assert.equal(labelFor("ru", "sectionUnread"), "Непрочитанные");
  assert.equal(labelFor("ru-RU", "compact"), "Компактный список");
  assert.equal(labelFor("de", "compact"), "Compact list");
  assert.equal(labelFor(undefined, "compact"), "Compact list");
});

await check("the compact switch still mounts into the header and toggles", () => {
  globalThis.document = new FakeDocument();
  const { header, wrapper } = makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: false });

  plugin.setup(context);

  const button = header.querySelector(`[${internals.TOGGLE}]`);

  assert.ok(button, "button injected into the header");
  assert.equal(button.parentElement, header);
  assert.equal(button.nextElementSibling, wrapper);
  assert.equal(globalThis.document.documentElement.hasAttribute(internals.ATTRIBUTE), true);

  press(globalThis.document, button);
  assert.deepEqual(context.prefs.calls.at(-1), { enabled: false, unreadSection: false });
  assert.equal(globalThis.document.documentElement.hasAttribute(internals.ATTRIBUTE), false);

  press(globalThis.document, button);
  assert.deepEqual(context.prefs.calls.at(-1), { enabled: true, unreadSection: false });
});

await check("a pointer press followed by its click toggles the compact mode only once", () => {
  globalThis.document = new FakeDocument();
  const { header } = makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: false });

  plugin.setup(context);

  const button = header.querySelector(`[${internals.TOGGLE}]`);

  pointer(globalThis.document, "pointerdown", button);
  press(globalThis.document, button);

  assert.equal(context.prefs.calls.length, 1, "one preference write per gesture");
  assert.deepEqual(context.prefs.calls.at(-1), { enabled: false, unreadSection: false });
  assert.equal(button.getAttribute("data-on"), "false");
  assert.equal(globalThis.document.documentElement.hasAttribute(internals.ATTRIBUTE), false);
});

await check("the toggle paints the new state even when the store catches up later", () => {
  globalThis.document = new FakeDocument();
  const { header } = makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: false });
  // A persisted store may only update `value` after an IPC round trip.
  context.prefs.set = (next) => context.prefs.calls.push(next);

  plugin.setup(context);

  const button = header.querySelector(`[${internals.TOGGLE}]`);

  pointer(globalThis.document, "pointerdown", button);

  assert.equal(button.getAttribute("data-on"), "false", "button shows the requested state immediately");
  assert.equal(button.getAttribute("aria-pressed"), "false");
  assert.equal(globalThis.document.documentElement.hasAttribute(internals.ATTRIBUTE), false, "rows uncompact immediately");
  assert.equal(context.prefs.value.enabled, true, "stale store value did not overwrite the UI");
});

await check("the unread-section command toggles the preference", () => {
  globalThis.document = new FakeDocument();
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: false });

  plugin.setup(context);

  const commands = context.added.get(gui.Command);

  assert.ok(Array.isArray(commands) && commands.length === 2, "both commands registered");

  const toggle = commands.find((factory) => factory().id === `${internals.ITEM_ID}.unread-section`);

  assert.ok(toggle, "unread-section command registered");

  const unreadOnBefore = context.prefs.value.unreadSection;

  toggle().run();
  assert.equal(context.prefs.value.unreadSection, !unreadOnBefore);
});

await check("the header switch turns both features off and brings both back", async () => {
  globalThis.document = new FakeDocument();
  const row = makeRow(globalThis.document, { title: "Session A", unread: true });
  const { scroll } = makeInbox(globalThis.document, [row]);
  const { header } = makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: true });

  plugin.setup(context);
  await flush();

  const button = header.querySelector(`[${internals.TOGGLE}]`);

  assert.ok(globalThis.document.querySelector("[data-oc-inbox-unread-h]"), "section on at start");

  press(globalThis.document, button);

  assert.equal(globalThis.document.documentElement.hasAttribute(internals.ATTRIBUTE), false, "compaction off");
  assert.equal(globalThis.document.querySelectorAll("[data-oc-inbox-unread-h]").length, 0, "unread section off too");
  assert.equal(row.parentElement, scroll, "row never left the host list");
  assert.equal(row.getAttribute("data-oc-inbox-unread-row"), null, "row flag dropped");
  assert.deepEqual(context.prefs.calls.at(-1), { enabled: false, unreadSection: true }, "the unread preference is kept");
  assert.equal(button.getAttribute("data-on"), "false");

  press(globalThis.document, button);

  assert.equal(globalThis.document.documentElement.hasAttribute(internals.ATTRIBUTE), true, "compaction back");
  assert.equal(globalThis.document.querySelectorAll("[data-oc-inbox-unread-h]").length, 1, "unread section back");
  assert.equal(row.getAttribute("data-oc-inbox-unread-row"), "true", "row raised again");
  assert.deepEqual(context.prefs.calls.at(-1), { enabled: true, unreadSection: true });
});

await check("a teardown removes the document listeners it added", () => {
  globalThis.document = new FakeDocument();
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: true, unreadSection: false });
  const cleanup = plugin.setup(context);

  assert.equal(globalThis.document.listeners.get("click").length, 1, "one click listener while mounted");

  cleanup();

  assert.equal(globalThis.document.listeners.get("click").length, 0, "click listener removed");
  assert.equal(globalThis.document.listeners.get("pointerdown").length, 0);
  assert.equal(globalThis.document.listeners.get("keydown").length, 0);
});

await check("the unread command keeps the section hidden while the plugin is off", async () => {
  globalThis.document = new FakeDocument();
  makeInbox(globalThis.document, [makeRow(globalThis.document, { title: "Session A", unread: true })]);
  makeHeader(globalThis.document);
  const context = makeContext({ enabled: false, unreadSection: false });

  plugin.setup(context);
  await flush();

  const commands = context.added.get(gui.Command);
  const toggle = commands.find((factory) => factory().id === `${internals.ITEM_ID}.unread-section`);

  toggle().run();

  assert.equal(context.prefs.value.unreadSection, true, "the preference toggles");
  assert.equal(globalThis.document.querySelectorAll("[data-oc-inbox-unread-h]").length, 0, "but the master switch still hides it");
});

await check("package.json wires the scripts", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

  assert.equal(pkg.scripts.test, "node test/unit.mjs");
  assert.ok(pkg.scripts.ci.includes("check:dom"));
});

console.log(`\n${passed} checks passed`);