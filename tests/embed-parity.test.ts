import { afterEach, describe, expect, it } from "@rstest/core";
import {
  applyEmbedLocale,
  registerEmbedLocaleSetter,
} from "@/embed/localeBridge";
import { createUiStore, useUiStore } from "@/store/uiStore";
import type { FumettoLocale } from "@/types/comic";
import {
  EMBED_PORTAL_CLASS,
  EMBED_ROOT_CLASS,
  isFumettoOwnedEvent,
  registerEmbedPortal,
  resolveFumettoPortalTarget,
  unregisterEmbedPortal,
} from "@/utils/portal";

class MockElement {
  tagName: string;
  id = "";
  classListSet = new Set<string>();
  parentNode: MockElement | null = null;
  children: MockElement[] = [];
  isConnected = false;

  constructor(tagName = "DIV", classes: string[] = [], id = "") {
    this.tagName = tagName.toUpperCase();
    for (const cls of classes) this.classListSet.add(cls);
    this.id = id;
  }

  get parentElement(): MockElement | null {
    return this.parentNode;
  }

  appendChild(child: MockElement): MockElement {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.children.push(child);
    child.setConnected(this.isConnected);
    return child;
  }

  removeChild(child: MockElement): MockElement {
    const idx = this.children.indexOf(child);
    if (idx !== -1) this.children.splice(idx, 1);
    child.parentNode = null;
    child.setConnected(false);
    return child;
  }

  setConnected(connected: boolean): void {
    this.isConnected = connected;
    for (const child of this.children) {
      child.setConnected(connected);
    }
  }

  contains(other: unknown): boolean {
    let cur = other as MockElement | null;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  matchesSelector(selector: string): boolean {
    const parts = selector
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return parts.some((part) => {
      if (part.startsWith(".")) return this.classListSet.has(part.slice(1));
      if (part.startsWith("#")) return this.id === part.slice(1);
      return this.tagName === part.toUpperCase();
    });
  }

  closest(selector: string): MockElement | null {
    if (this.matchesSelector(selector)) return this;
    let cur: MockElement | null = this.parentNode;
    while (cur) {
      if (cur.matchesSelector(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  querySelector(selector: string): MockElement | null {
    const directChild = selector.startsWith(":scope > ");
    const clean = directChild ? selector.slice(":scope > ".length) : selector;
    for (const child of this.children) {
      if (child.matchesSelector(clean)) return child;
      if (!directChild) {
        const nested = child.querySelector(clean);
        if (nested) return nested;
      }
    }
    return null;
  }
}

describe("Fumetto embed locale isolation", () => {
  it("syncs isolated embed uiStore instances independently without cross-mount or global leakage", () => {
    const initialGlobalLocale = useUiStore.getState().locale;
    const storeA = createUiStore({ locale: "cs" });
    const storeB = createUiStore({ locale: "en" });

    const seenA: FumettoLocale[] = [];
    const seenB: FumettoLocale[] = [];
    const seenGlobal: FumettoLocale[] = [];

    const unsubA = registerEmbedLocaleSetter((loc) => seenA.push(loc), storeA);
    const unsubB = registerEmbedLocaleSetter((loc) => seenB.push(loc), storeB);
    const unsubGlobal = registerEmbedLocaleSetter((loc) => seenGlobal.push(loc));

    try {
      applyEmbedLocale("sk", { uiStore: storeA });
      expect(storeA.getState().locale).toBe("sk");
      expect(storeB.getState().locale).toBe("en");
      expect(useUiStore.getState().locale).toBe(initialGlobalLocale);
      expect(seenA).toEqual(["sk"]);
      expect(seenB).toEqual([]);
      expect(seenGlobal).toEqual([]);

      applyEmbedLocale("pl", { uiStore: storeB });
      expect(storeA.getState().locale).toBe("sk");
      expect(storeB.getState().locale).toBe("pl");
      expect(seenA).toEqual(["sk"]);
      expect(seenB).toEqual(["pl"]);
      expect(seenGlobal).toEqual([]);
    } finally {
      unsubA();
      unsubB();
      unsubGlobal();
    }
  });
});

describe("Fumetto document.body portal registry & keyboard ownership", () => {
  const originalGlobals = {
    Element: globalThis.Element,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    document: globalThis.document,
  };

  afterEach(() => {
    (globalThis as unknown as Record<string, unknown>).Element = originalGlobals.Element;
    (globalThis as unknown as Record<string, unknown>).HTMLElement = originalGlobals.HTMLElement;
    (globalThis as unknown as Record<string, unknown>).Node = originalGlobals.Node;
    (globalThis as unknown as Record<string, unknown>).document = originalGlobals.document;
  });

  function installMockDom() {
    const html = new MockElement("HTML");
    html.setConnected(true);
    const body = new MockElement("BODY");
    html.appendChild(body);

    const mockDoc = {
      documentElement: html,
      body,
      activeElement: body as MockElement | null,
      getElementById(id: string) {
        return html.querySelector(`#${id}`);
      },
      querySelector(sel: string) {
        return html.querySelector(sel);
      },
      createElement(tag: string) {
        return new MockElement(tag);
      },
    };

    (globalThis as unknown as Record<string, unknown>).Node = MockElement;
    (globalThis as unknown as Record<string, unknown>).Element = MockElement;
    (globalThis as unknown as Record<string, unknown>).HTMLElement = MockElement;
    (globalThis as unknown as Record<string, unknown>).document = mockDoc;

    return { html, body, mockDoc };
  }

  it("resolves embed anchors and parameterless modal calls to the body-mounted .fumetto-embed-portal", () => {
    const { body } = installMockDom();

    const hostWrapper = new MockElement("DIV", ["sciobot-panel"]);
    const embedRoot = new MockElement("DIV", [EMBED_ROOT_CLASS]);
    const appRoot = new MockElement("DIV", ["fumetto-embed-app"]);
    const button = new MockElement("BUTTON");
    appRoot.appendChild(button);
    embedRoot.appendChild(appRoot);
    hostWrapper.appendChild(embedRoot);
    body.appendChild(hostWrapper);

    const portalRoot = new MockElement("DIV", [EMBED_PORTAL_CLASS]);
    const modalInsidePortal = new MockElement("DIV");
    portalRoot.appendChild(modalInsidePortal);
    body.appendChild(portalRoot);

    registerEmbedPortal(
      embedRoot as unknown as HTMLElement,
      portalRoot as unknown as HTMLElement,
    );

    try {
      expect(resolveFumettoPortalTarget(button as unknown as Element)).toBe(
        portalRoot as unknown as HTMLElement,
      );
      expect(
        resolveFumettoPortalTarget(modalInsidePortal as unknown as Element),
      ).toBe(portalRoot as unknown as HTMLElement);
      expect(resolveFumettoPortalTarget()).toBe(
        portalRoot as unknown as HTMLElement,
      );
    } finally {
      unregisterEmbedPortal(
        embedRoot as unknown as HTMLElement,
        portalRoot as unknown as HTMLElement,
      );
      body.removeChild(portalRoot);
    }
  });

  it("enforces strict event ownership so host chat inputs and sibling embeds are never hijacked", () => {
    const { body, mockDoc } = installMockDom();

    const chatComposer = new MockElement("TEXTAREA", ["sciobot-chat-input"]);
    body.appendChild(chatComposer);

    const embedA = new MockElement("DIV", [EMBED_ROOT_CLASS]);
    const stageA = new MockElement("DIV", ["stage-a"]);
    embedA.appendChild(stageA);
    body.appendChild(embedA);
    const portalA = new MockElement("DIV", [EMBED_PORTAL_CLASS]);
    const modalBtnA = new MockElement("BUTTON");
    portalA.appendChild(modalBtnA);
    body.appendChild(portalA);

    const embedB = new MockElement("DIV", [EMBED_ROOT_CLASS]);
    const stageB = new MockElement("DIV", ["stage-b"]);
    embedB.appendChild(stageB);
    body.appendChild(embedB);
    const portalB = new MockElement("DIV", [EMBED_PORTAL_CLASS]);
    body.appendChild(portalB);

    registerEmbedPortal(
      embedA as unknown as HTMLElement,
      portalA as unknown as HTMLElement,
    );
    registerEmbedPortal(
      embedB as unknown as HTMLElement,
      portalB as unknown as HTMLElement,
    );

    const makeEvent = (target: MockElement): Event =>
      ({
        target,
        composedPath: () => {
          const path: MockElement[] = [];
          let cur: MockElement | null = target;
          while (cur) {
            path.push(cur);
            cur = cur.parentNode;
          }
          return path;
        },
      }) as unknown as Event;

    try {
      // Typing in ScioBot chat composer -> NEVER owned by Embed A or Embed B
      mockDoc.activeElement = chatComposer;
      expect(
        isFumettoOwnedEvent(makeEvent(chatComposer), stageA as unknown as Element),
      ).toBe(false);
      expect(
        isFumettoOwnedEvent(makeEvent(chatComposer), stageB as unknown as Element),
      ).toBe(false);

      // Unfocused body event outside Fumetto -> NEVER owned by embeds
      mockDoc.activeElement = body;
      expect(
        isFumettoOwnedEvent(makeEvent(body), stageA as unknown as Element),
      ).toBe(false);

      // Event inside Embed A stage -> owned by Embed A, NOT Embed B
      mockDoc.activeElement = stageA;
      expect(
        isFumettoOwnedEvent(makeEvent(stageA), stageA as unknown as Element),
      ).toBe(true);
      expect(
        isFumettoOwnedEvent(makeEvent(stageA), stageB as unknown as Element),
      ).toBe(false);

      // Event inside Embed A's document.body portal -> owned by Embed A, NOT Embed B
      mockDoc.activeElement = modalBtnA;
      expect(
        isFumettoOwnedEvent(makeEvent(modalBtnA), stageA as unknown as Element),
      ).toBe(true);
      expect(
        isFumettoOwnedEvent(makeEvent(modalBtnA), stageB as unknown as Element),
      ).toBe(false);
    } finally {
      unregisterEmbedPortal(
        embedA as unknown as HTMLElement,
        portalA as unknown as HTMLElement,
      );
      unregisterEmbedPortal(
        embedB as unknown as HTMLElement,
        portalB as unknown as HTMLElement,
      );
    }
  });
});
