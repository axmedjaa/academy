"use client";

import { MoonIcon, SunIcon } from "lucide-react";
import { saveThemeChoice } from "@/lib/ui/theme-preference";
import { useDocumentTheme } from "@/lib/ui/use-document-theme";

/** One-click light/dark switch for pages without the console account menu
 * (the public website). Saves the choice on this device, the same setting
 * as Theme in the account menu.
 * - "icon": round icon button, for a header.
 * - "row": icon plus "Dark theme" / "Light theme", for a stacked menu. */
export function ThemeToggleButton({ variant = "icon", className }: { variant?: "icon" | "row"; className?: string }) {
  const theme = useDocumentTheme();
  const next = theme === "dark" ? "light" : "dark";
  const Icon = theme === "dark" ? SunIcon : MoonIcon;
  if (variant === "row") {
    return (
      <button
        type="button"
        onClick={() => saveThemeChoice(next)}
        className={`flex w-full cursor-pointer items-center gap-2.5 border-0 bg-transparent px-1 py-3.5 text-left text-base font-medium text-ink ${className ?? ""}`}
      >
        <Icon className="size-[18px] text-text2" aria-hidden="true" />
        {next === "dark" ? "Dark theme" : "Light theme"}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => saveThemeChoice(next)}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className={`inline-flex h-[42px] w-[42px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-surface text-text2 transition-colors duration-200 hover:bg-app hover:text-ink ${className ?? ""}`}
    >
      <Icon className="size-[18px]" aria-hidden="true" />
    </button>
  );
}
