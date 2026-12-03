import { Bone, SkeletonChips, SkeletonFilters, SkeletonHeader, SkeletonPage } from "@/app/academy/_shell/skeletons";

export default function ResultsLoading() {
  return (
    <SkeletonPage label="results">
      <SkeletonHeader title="Results" description="Marks by exam. Review, approve and publish here." />
      <SkeletonFilters />
      <SkeletonChips count={6} />
      <div aria-hidden="true" className="flex flex-col gap-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex min-h-16 flex-col justify-center gap-2 rounded-card border border-border bg-surface px-4 py-3 shadow-card">
            <Bone className="h-4 w-[min(280px,70%)]" />
            <Bone className="h-3 w-[min(180px,50%)]" />
          </div>
        ))}
      </div>
    </SkeletonPage>
  );
}
