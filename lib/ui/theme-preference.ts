/**
 * Light / dark theme preference, kept in localStorage on this device.
 *
 * `THEME_SCRIPT` runs inline in <head> (app/layout.tsx) before the first
 * paint, so a saved dark theme never flashes light. It resolves "system"
 * from the OS setting and follows OS changes live, and switches to light
 * while printing so printed pages are never dark. See Next.js "Preventing
 * flash before hydration" (node_modules/next/dist/docs/01-app/02-guides/).
 *
 * The site's CSP allows inline scripts (lib/http/security-headers.ts).
 */
export type ThemeChoice = "light" | "dark" | "system";

export const THEME_CHOICES: readonly ThemeChoice[] = ["light", "dark", "system"];
export const THEME_STORAGE_KEY = "hirgal-theme";
/** Used when nothing is saved yet. */
export const DEFAULT_THEME_CHOICE: ThemeChoice = "light";

const APPLY_EVENT = "hirgal-theme-change";

export const THEME_SCRIPT = `(function(){try{var d=document.documentElement,k=${JSON.stringify(THEME_STORAGE_KEY)},m=window.matchMedia("(prefers-color-scheme: dark)");function c(){var t=localStorage.getItem(k);return t==="light"||t==="dark"||t==="system"?t:${JSON.stringify(DEFAULT_THEME_CHOICE)}}function a(){var t=c();d.setAttribute("data-theme",t==="system"?(m.matches?"dark":"light"):t)}a();m.addEventListener("change",a);window.addEventListener("storage",function(e){if(e.key===k)a()});window.addEventListener(${JSON.stringify(APPLY_EVENT)},a);window.addEventListener("beforeprint",function(){d.setAttribute("data-theme","light")});window.addEventListener("afterprint",a)}catch(e){}})()`;

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return typeof value === "string" && (THEME_CHOICES as readonly string[]).includes(value);
}

/** The saved choice on this device (client only). */
export function readThemeChoice(): ThemeChoice {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeChoice(saved) ? saved : DEFAULT_THEME_CHOICE;
  } catch {
    return DEFAULT_THEME_CHOICE;
  }
}

/** Saves the choice and re-applies the theme through the inline script. */
export function saveThemeChoice(choice: ThemeChoice): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // Storage blocked (private mode): the choice lasts for this page only.
    const dark = choice === "dark" || (choice === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    return;
  }
  window.dispatchEvent(new Event(APPLY_EVENT));
}
