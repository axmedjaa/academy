import { redirect } from "next/navigation";
import { getAuthContext } from "@/lib/auth/auth-context";
import { hasPermission } from "@/lib/auth/permissions";
import { getPlanSubscriberCounts, listFilteredSubscriptionPlansPage, parsePlanFilters } from "@/lib/subscriptions/plans";
import { CreatePlanButton, PlansManager } from "./plans-manager";
import { PAGE_WRAP, PageHeader, PageMessage } from "@/app/academy/_shell/ui";
import { NoteBlock } from "@/app/academy/_shell/page-blocks";
import { PaginationNav } from "@/components/pagination-nav";
import { LIST_PAGE_SIZE_OPTIONS, parsePageParam, parsePageSizeParam } from "@/lib/ui/pagination";

const PLANS_MANAGE_CAPABILITY = "plans.manage";

// PLAN.md Item 22 / DESIGN.md §8: "/platform/plans... Entirely absent for
// platform_admin regardless of grants (§5)." Gated exactly like
// app/platform/staff/page.tsx (Item 31): resolve AuthContext, redirect to
// /login if unauthenticated, hasPermission() check, calm access-denied
// message otherwise (never a raw error page). Because "plans.manage" is in
// UNGRANTABLE_CAPABILITIES (lib/auth/permissions.ts), hasPermission()
// returns true here only for platform_owner — no platform_admin grant can
// ever satisfy it, which is exactly the "absent regardless of any grant"
// requirement.
export default async function PlatformPlansPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getAuthContext();

  if (!context) {
    redirect("/login");
  }

  const allowed = await hasPermission(context, PLANS_MANAGE_CAPABILITY);

  if (!allowed) {
    return <PageMessage title="Access denied" message="You don't have permission to view this page." />;
  }

  // Perf investigation (Afoogy slow-dashboard task): previously called
  // listSubscriptionPlans() (every row, no DB-level LIMIT/OFFSET) and
  // sliced the already-fetched array in JS — harmless at a handful of
  // rows, but that function's own unbounded SELECT means every load of
  // this page shipped the *entire* subscription_plans table across the
  // wire first. listSubscriptionPlansPage() pushes LIMIT/OFFSET and the
  // page-nav total down to Postgres instead; listSubscriptionPlans()
  // itself is untouched for its other caller (the academy registration
  // plan picker, which still needs every row).
  const params = await searchParams;
  const pageSize = parsePageSizeParam(params, LIST_PAGE_SIZE_OPTIONS);
  const page = parsePageParam(params);
  // Design P06 filter bar (search, status, price) as URL params, applied
  // in SQL so paging, refresh and links keep them.
  const filters = parsePlanFilters(params);
  const { plans, totalCount, overallCount } = await listFilteredSubscriptionPlansPage(filters, page, pageSize);
  const subscriberCounts = await getPlanSubscriberCounts(plans.map((plan) => plan.id));
  const filtersActive = Object.keys(filters).length > 0;

  return (
    <div className={PAGE_WRAP}>
      <PageHeader
        title="Plans"
        description="Prices, limits and features for every plan. Active plans with a price appear on the website in this order. Retired plans stay on existing subscriptions and can't be chosen for new ones."
        actions={<CreatePlanButton />}
      />
      <PlansManager
        plans={plans}
        subscriberCounts={subscriberCounts}
        filtersActive={filtersActive}
        canReorder={!filtersActive && page === 1 && totalCount <= pageSize}
        matchingCount={totalCount}
        overallCount={overallCount}
      />
      <div className="mb-4">
        <PaginationNav page={page} pageSize={pageSize} totalCount={totalCount} searchParams={params} pageSizeOptions={LIST_PAGE_SIZE_OPTIONS} showTotal={false} />
      </div>
      <NoteBlock>
        Plans are never deleted. Changing a plan&apos;s limits or features applies at once to every academy on it; lowering a limit
        never deletes data or suspends anyone. Prices apply from each academy&apos;s next renewal.
      </NoteBlock>
    </div>
  );
}
