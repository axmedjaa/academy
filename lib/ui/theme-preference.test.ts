import { describe, expect, it } from "vitest";
import { DEFAULT_THEME_CHOICE, isThemeChoice, THEME_SCRIPT, THEME_STORAGE_KEY } from "./theme-preference";

/** Runs THEME_SCRIPT against a minimal fake browser and returns hooks to
 * inspect <html data-theme> and fire the events the script listens for. */
function runScript({ saved, osDark = false, storageThrows = false }: { saved?: string; osDark?: boolean; storageThrows?: boolean }) {
  const attrs: Record<string, string> = {};
  const listeners: Record<string, Array<(e?: unknown) => void>> = {};
  const media = { matches: osDark, listeners: [] as Array<() => void> };
  const store: Record<string, string> = saved === undefined ? {} : { [THEME_STORAGE_KEY]: saved };
  const document = { documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v) } };
  const localStorage = {
    getItem: (k: string) => {
      if (storageThrows) throw new Error("blocked");
      return store[k] ?? null;
    },
  };
  const window = {
    matchMedia: () => ({ get matches() { return media.matches; }, addEventListener: (_: string, f: () => void) => media.listeners.push(f) }),
    addEventListener: (type: string, f: (e?: unknown) => void) => (listeners[type] ??= []).push(f),
  };
  new Function("window", "document", "localStorage", THEME_SCRIPT)(window, document, localStorage);
  return {
    theme: () => attrs["data-theme"],
    store,
    fire: (type: string, event?: unknown) => listeners[type]?.forEach((f) => f(event)),
    setOsDark: (dark: boolean) => {
      media.matches = dark;
      media.listeners.forEach((f) => f());
    },
  };
}

describe("THEME_SCRIPT", () => {
  it("uses the default (light) when nothing is saved", () => {
    expect(DEFAULT_THEME_CHOICE).toBe("light");
    expect(runScript({ osDark: true }).theme()).toBe("light");
  });

  it("applies a saved light or dark choice", () => {
    expect(runScript({ saved: "dark" }).theme()).toBe("dark");
    expect(runScript({ saved: "light", osDark: true }).theme()).toBe("light");
  });

  it("ignores an unknown saved value", () => {
    expect(runScript({ saved: "purple" }).theme()).toBe("light");
  });

  it("follows the OS setting for system, including live changes", () => {
    const page = runScript({ saved: "system", osDark: true });
    expect(page.theme()).toBe("dark");
    page.setOsDark(false);
    expect(page.theme()).toBe("light");
  });

  it("prints light and restores the theme afterwards", () => {
    const page = runScript({ saved: "dark" });
    page.fire("beforeprint");
    expect(page.theme()).toBe("light");
    page.fire("afterprint");
    expect(page.theme()).toBe("dark");
  });

  it("re-applies when the choice changes in this tab or another tab", () => {
    const page = runScript({ saved: "light" });
    page.store[THEME_STORAGE_KEY] = "dark";
    page.fire("hirgal-theme-change");
    expect(page.theme()).toBe("dark");
    page.store[THEME_STORAGE_KEY] = "light";
    page.fire("storage", { key: "unrelated" });
    expect(page.theme()).toBe("dark");
    page.fire("storage", { key: THEME_STORAGE_KEY });
    expect(page.theme()).toBe("light");
  });

  it("never throws when storage is blocked", () => {
    expect(() => runScript({ storageThrows: true })).not.toThrow();
  });
});

describe("isThemeChoice", () => {
  it("accepts only light, dark and system", () => {
    expect(["light", "dark", "system"].every(isThemeChoice)).toBe(true);
    expect(isThemeChoice("Dark")).toBe(false);
    expect(isThemeChoice(null)).toBe(false);
  });
});
