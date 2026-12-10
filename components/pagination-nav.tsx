import { buildPaginationItems, pageSizeParamName } from "@/lib/ui/pagination";
import { GoToPage, PageSizeSelect, PaginationLinks } from "@/components/pagination-links";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";

export interface PaginationNavProps {
  page: number;
  pageSize: number;
  totalCount: number;
  /** The page's own resolved `searchParams` (Next's async server-component
   * prop, already awaited by the caller) — every existing filter/search
   * value is preserved on every page link; only `paramName` itself changes. */
  searchParams: Record<string, string | string[] | undefined>;
  /** Query-param key this control reads/writes — defaults to `"page"`,
   * every existing single-list page's own convention. Override when a page
   * paginates more than one independent list at once (e.g.
   * `/academy/finance`'s Charges and Payments tabs each need their own
   * page number, so one uses `"chargesPage"` and the other
   * `"paymentsPage"` — otherwise paging one would silently also move the
   * other). */
  paramName?: string;
  /** Set false when the page already shows its own "Showing X of Y" line. */
  showTotal?: boolean;
  /** Rows-per-page choices (default first). When given, a size box is shown
   * and writes `pageSize` (or `<paramName>Size`); the page must read it back
   * with `parsePageSizeParam` and pass the result as `pageSize`. */
  pageSizeOptions?: readonly number[];
}

/** `searchParams` as plain strings, without the page param (the client
 * controls add it back), dropping empty values. */
function toQuery(searchParams: Record<string, string | string[] | undefined>, paramName: string): Record<string, string> {
  const record: Record<string, string> = {};
  for (const [key, value] of Object.entries(searchParams)) {
    if (key === paramName) continue;
    const v = Array.isArray(value) ? value[0] : value;
    if (v) record[key] = v;
  }
  return record;
}

/** The href for one page: every other filter/search param is kept. */
function buildPageHref(
  searchParams: Record<string, string | string[] | undefined>,
  page: number,
  paramName: string,
): string {
  return `?${new URLSearchParams({ ...toQuery(searchParams, paramName), [paramName]: String(page) }).toString()}`;
}

/**
 * The one shared, server-rendered pagination control for every paginated
 * list page across both consoles — currently `/academy/students`,
 * `/academy/admissions`, `/academy/audit-logs`, and `/platform/audit-logs`:
 * the only pages with real server-side pagination (`page`/`pageSize`/
 * `totalCount` from their own data-access layer; see each page's own
 * comment). Deliberately not scoped under `app/academy/` — it's shared by
 * the Platform Owner console too. Real `<a href>` links (PaginationLinks makes a plain click a client
 * navigation, so the page doesn't reload)
 * built from the caller's existing `searchParams`, same "GET query param,
 * re-navigate, server-render" convention those pages already used — no
 * client JS, no new fetch, no change to how any page loads its data.
 *
 * Layout: "Total N" and the rows-per-page box on the left; "Go to" and the
 * page numbers on the right (wrapping on narrow screens).
 *
 * Renders nothing at all when there's only one page (or none) and no size
 * box to undo — DESIGN.md's "never show a control with nothing useful to
 * do".
 */
export function PaginationNav({
  page,
  pageSize,
  totalCount,
  searchParams,
  paramName = "page",
  showTotal = true,
  pageSizeOptions,
}: PaginationNavProps) {
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const sizeParam = pageSizeParamName(paramName);
  // With a rows-per-page box the bar stays while there are more rows than
  // the smallest size, so a bigger choice can always be taken back.
  const canResize = Boolean(pageSizeOptions?.length) && totalCount > (pageSizeOptions?.[0] ?? Infinity);
  if (totalPages <= 1 && !canResize) {
    return null;
  }

  const items = buildPaginationItems(page, totalPages);
  const hasPrevious = page > 1;
  const hasNext = page < totalPages;
  const query = toQuery(searchParams, paramName);

  return (
    <nav aria-label="Results pagination" className="mt-4">
      <PaginationLinks className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex flex-wrap items-center gap-3">
          {showTotal && (
            <p className="text-sm text-muted">
              Total <span className="font-semibold text-ink tabular-nums">{totalCount.toLocaleString("en-US")}</span>
            </p>
          )}
          {canResize && pageSizeOptions && (
            <PageSizeSelect query={query} pageParam={paramName} sizeParam={sizeParam} pageSize={pageSize} options={pageSizeOptions} />
          )}
        </div>
        {totalPages > 1 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 max-sm:w-full max-sm:justify-between">
            <GoToPage query={query} pageParam={paramName} page={page} totalPages={totalPages} />
            <Pagination className="mx-0 w-auto justify-end">
              <PaginationContent>
                <PaginationItem>
                  <PaginationPrevious href={hasPrevious ? buildPageHref(searchParams, page - 1, paramName) : undefined} />
                </PaginationItem>
                {items.map((item, index) =>
                  item === "ellipsis" ? (
                    <PaginationItem key={`ellipsis-${index}`}>
                      <PaginationEllipsis />
                    </PaginationItem>
                  ) : (
                    <PaginationItem key={item}>
                      <PaginationLink href={buildPageHref(searchParams, item, paramName)} isActive={item === page}>
                        {item}
                      </PaginationLink>
                    </PaginationItem>
                  ),
                )}
                <PaginationItem>
                  <PaginationNext href={hasNext ? buildPageHref(searchParams, page + 1, paramName) : undefined} />
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          </div>
        )}
      </PaginationLinks>
    </nav>
  );
}
