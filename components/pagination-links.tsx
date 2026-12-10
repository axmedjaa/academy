"use client";

import { createContext, useContext, useTransition } from "react";
import { useRouter } from "next/navigation";

type Navigate = (href: string) => void;

const NavigateContext = createContext<Navigate | null>(null);

/**
 * Makes PaginationNav navigate on the client: its page links (still real
 * `<a href>`s, so middle-click / "open in new tab" keep working), the
 * rows-per-page box and the "Go to" field. Only the list re-renders, inside
 * a transition, so the page never reloads and the route's loading skeleton
 * never replaces it. The old rows stay, dimmed, until the new page arrives
 * (`data-pagination-pending`, styled in globals.css), then the view scrolls
 * back to the list's top (`[data-pagination-top]`, else the page top).
 */
export function PaginationLinks({ className, children }: { className?: string; children: React.ReactNode }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const navigate: Navigate = (href) => {
    startTransition(() => {
      router.push(href, { scroll: false });
    });
    const top = document.querySelector("[data-pagination-top]");
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (top) top.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
    else window.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
  };

  return (
    <NavigateContext.Provider value={navigate}>
      <div
        data-pagination-pending={pending ? "" : undefined}
        aria-busy={pending || undefined}
        onClick={(event) => {
          if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[data-slot="pagination-link"]');
          if (!link || link.getAttribute("aria-current") === "page") return;
          event.preventDefault();
          const href = link.getAttribute("href");
          if (href) navigate(href);
        }}
        className={`transition-opacity duration-150 data-[pagination-pending]:opacity-60 ${className ?? ""}`}
      >
        {children}
      </div>
    </NavigateContext.Provider>
  );
}

function useNavigate(): Navigate {
  const navigate = useContext(NavigateContext);
  if (!navigate) throw new Error("Pagination controls must sit inside <PaginationLinks>.");
  return navigate;
}

/** `query` plus one or more replaced params, as a `?query=string`. A `null`
 * value drops the param. */
function hrefWith(query: Record<string, string>, changes: Record<string, string | null>): string {
  const next: Record<string, string> = { ...query };
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return `?${new URLSearchParams(next).toString()}`;
}

const CONTROL =
  "h-9 rounded-control border border-border-strong bg-surface text-sm text-ink tabular-nums transition-colors duration-150 hover:border-brand-line focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30";

/** Rows-per-page box. Picking a size goes back to page 1; the first option
 * (the default) is left out of the URL. */
export function PageSizeSelect({
  query,
  pageParam,
  sizeParam,
  pageSize,
  options,
}: {
  query: Record<string, string>;
  pageParam: string;
  sizeParam: string;
  pageSize: number;
  options: readonly number[];
}) {
  const navigate = useNavigate();
  return (
    <label className="flex items-center gap-2 text-sm text-muted">
      <span className="sr-only">Rows per page</span>
      <select
        value={pageSize}
        onChange={(event) => {
          const size = Number(event.target.value);
          navigate(hrefWith(query, { [pageParam]: null, [sizeParam]: size === options[0] ? null : String(size) }));
        }}
        className={`${CONTROL} cursor-pointer pl-3 pr-8`}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option} / page
          </option>
        ))}
      </select>
    </label>
  );
}

/** "Go to [page]" — Enter jumps to the typed page (kept within 1…last). */
export function GoToPage({
  query,
  pageParam,
  page,
  totalPages,
}: {
  query: Record<string, string>;
  pageParam: string;
  page: number;
  totalPages: number;
}) {
  const navigate = useNavigate();
  return (
    <form
      key={page}
      // A page past either end is clamped below, not refused by the browser.
      noValidate
      className="flex items-center gap-2 text-sm text-muted"
      onSubmit={(event) => {
        event.preventDefault();
        const input = event.currentTarget.elements.namedItem("goto") as HTMLInputElement;
        const typed = Number.parseInt(input.value, 10);
        if (!Number.isFinite(typed)) {
          input.value = String(page);
          return;
        }
        const target = Math.min(Math.max(typed, 1), totalPages);
        input.value = String(target);
        if (target !== page) navigate(hrefWith(query, { [pageParam]: String(target) }));
      }}
    >
      <label htmlFor={`goto-${pageParam}`}>Go to</label>
      <input
        id={`goto-${pageParam}`}
        name="goto"
        type="number"
        inputMode="numeric"
        enterKeyHint="go"
        min={1}
        max={totalPages}
        defaultValue={page}
        aria-label={`Go to page (1 to ${totalPages})`}
        className={`${CONTROL} w-16 px-2 text-center [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
      />
    </form>
  );
}
