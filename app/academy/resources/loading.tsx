import { Bone, SkeletonFilters, SkeletonHeader, SkeletonPage } from "@/app/academy/_shell/skeletons";

export default function ResourcesLoading() {
  return (
    <SkeletonPage label="resources">
      <SkeletonHeader
        title="Resources"
        description="PDF documents for students, parents and staff. Each document shows only to the people you choose."
      />
      <SkeletonFilters dropdowns={2} />
      <div aria-hidden="true" className="grid grid-cols-[repeat(auto-fill,minmax(min(280px,100%),1fr))] gap-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-2.5">
            <Bone className="h-[132px] rounded-xl" />
            <div className="flex min-h-[62px] flex-col gap-2 px-1.5">
              <Bone className="h-4 w-3/4" />
              <Bone className="h-3 w-full" />
            </div>
            <div className="flex items-center justify-between border-t border-[#EEF0F3] px-1.5 pb-1 pt-2.5">
              <Bone className="h-3 w-20" />
              <Bone className="h-11 w-28 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    </SkeletonPage>
  );
}
