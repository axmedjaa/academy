import { useSyncExternalStore } from "react";

/** The theme currently on <html data-theme> ("light" | "dark"), set by the
 * inline theme script in app/layout.tsx (lib/ui/theme-preference.ts).
 * Re-renders when it changes. Light on the server and during hydration,
 * then the real value. Client components only. */
export function useDocumentTheme(): "light" | "dark" {
  return useSyncExternalStore(subscribe, readTheme, () => "light");
}

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

function readTheme(): "light" | "dark" {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}
