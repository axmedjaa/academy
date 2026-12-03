import { redirect } from "next/navigation";
import { getAuthContext } from "@/lib/auth/auth-context";
import { listResources, RESOURCES_PAGE_SIZE } from "@/lib/academies/resources";
import { GENERAL_PROGRAM } from "@/lib/academies/resource-options";
import { parsePageParam } from "@/lib/ui/pagination";
import { PAGE_WRAP, PageHeader, PageMessage } from "@/app/academy/_shell/ui";
import { ClearFilters, FilterSelect, SearchField } from "@/app/academy/_shell/filter-controls";
import { PaginationNav } from "@/components/pagination-nav";
import { AddResourceButton } from "./add-resource";
import { ResourceGrid } from "./resource-grid";

const FILTERS = ["q", "program", "visibility"];

/**
 * Resources (design A16b / B14): the academy's PDF documents as cards, with
 * search, program and "who can see" filters in the URL. `listResources`
 * returns only the documents this member may see.
 */
export default async function AcademyResourcesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getAuthContext();
  if (!context) redirect("/login");

  const params = await searchParams;
  const get = (key: string) => {
    const value = params[key];
    return (Array.isArray(value) ? value[0] : value) ?? "";
  };
  const page = parsePageParam(params);
  const result = await listResources(context, {
    q: get("q"),
    program: get("program"),
    visibility: get("visibility"),
    page,
  });

  if (!result.ok) {
    return (
      <PageMessage
        title={result.error.code === "blocked" ? "Access unavailable" : "Access denied"}
        message={result.error.message}
      />
    );
  }

  const { resources, totalCount, programs, canManage } = result;
  // Deleting the only document on the last page leaves that page empty.
  const lastPage = Math.max(1, Math.ceil(totalCount / RESOURCES_PAGE_SIZE));
  if (page > lastPage) {
    const query = new URLSearchParams(FILTERS.filter((key) => get(key)).map((key) => [key, get(key)]));
    query.set("page", String(lastPage));
    redirect(`/academy/resources?${query}`);
  }

  const filtered = FILTERS.some((key) => get(key) !== "");
  const addButton = canManage ? (
    <AddResourceButton programs={programs.filter((program) => program.active).map(({ id, name }) => ({ id, name }))} />
  ) : undefined;

  return (
    <div className={PAGE_WRAP}>
      <PageHeader
        title="Resources"
        description="PDF documents for students, parents and staff. Each document shows only to the people you choose."
        actions={addButton}
      />

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <SearchField placeholder="Search documents" />
        <FilterSelect
          param="program"
          label="Program"
          options={[
            { value: "", label: "All programs" },
            ...programs.map((program) => ({ value: program.id, label: program.name })),
            { value: GENERAL_PROGRAM, label: "General" },
          ]}
        />
        <FilterSelect
          param="visibility"
          label="Who can see"
          options={[
            { value: "", label: "Who can see" },
            { value: "public", label: "Public" },
            { value: "staff", label: "Staff only" },
          ]}
        />
        {filtered && <ClearFilters params={FILTERS} compact />}
        <span role="status" className="ml-auto text-[13px] text-muted">
          {totalCount} {totalCount === 1 ? "document" : "documents"}
        </span>
      </div>

      {totalCount > 0 ? (
        <ResourceGrid resources={resources} canManage={canManage} />
      ) : filtered ? (
        <div className="rounded-card border border-border bg-surface p-8 text-center text-muted">
          No documents match. Try other words or clear the filters.
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2.5 rounded-card border border-border bg-surface px-6 py-10 text-center">
          <p className="font-semibold text-ink">No documents yet</p>
          <p className="text-muted">
            {canManage ? "Add the first PDF for your students or staff." : "Documents shared with you will show here."}
          </p>
          {addButton}
        </div>
      )}

      <PaginationNav page={page} pageSize={RESOURCES_PAGE_SIZE} totalCount={totalCount} searchParams={params} showTotal={false} />
    </div>
  );
}
