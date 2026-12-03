/**
 * Resources: who a document can be shared with. Plain data, shared by the
 * server (lib/academies/resources.ts) and the upload form.
 */

export const STAFF_AUDIENCES = ["all", "trainers", "managers"] as const;
export type StaffAudience = (typeof STAFF_AUDIENCES)[number];

export const STAFF_AUDIENCE_LABELS: Record<StaffAudience, string> = {
  all: "All staff",
  trainers: "Trainers",
  managers: "Managers",
};

export type ResourceVisibility = "public" | "staff";

/** Filter and form value for documents that belong to no program. */
export const GENERAL_PROGRAM = "general";

/** The badge on a document: "Public" or "Staff: Trainers". */
export function audienceLabel(visibility: ResourceVisibility, staffAudience: StaffAudience | null): string {
  return visibility === "public" ? "Public" : `Staff: ${STAFF_AUDIENCE_LABELS[staffAudience ?? "all"]}`;
}

/** 95 KB, 1.8 MB. */
export function formatFileSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function formatPageCount(pages: number): string {
  return `${pages} ${pages === 1 ? "page" : "pages"}`;
}
