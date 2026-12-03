import { and, count, desc, eq, ilike, isNull, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { academies, programs, resources } from "@/lib/db/schema";
import { checkAcademyAccessForContext } from "@/lib/academies/access-gate";
import { viewOnlyWithoutAllBranches } from "@/lib/academies/branch-access";
import { GENERAL_PROGRAM, STAFF_AUDIENCES, type ResourceVisibility, type StaffAudience } from "@/lib/academies/resource-options";
import { resolveStaffLabels, UNKNOWN_STAFF_LABEL } from "@/lib/academies/staff-labels";
import { ACADEMY_RESOURCES_ACTION, getAcademyPermissionLevel } from "@/lib/auth/academy-permissions";
import type { AuthContext } from "@/lib/auth/auth-context";
import type { AcademyRole } from "@/lib/auth/roles";
import { recordAudit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { deleteObject, getDownloadUrl, getUploadUrl } from "@/lib/storage/client";
import { getResourceKey, isResourceKey } from "@/lib/storage/keys";
import { PDF_CONTENT_TYPE, PDF_POLICY } from "@/lib/storage/upload-policy";
import { verifyUploadedObject } from "@/lib/storage/verify-upload";
import { checkStorageAllowance, enforceStoredUploadWithinAllowance, storageFullMessage } from "@/lib/subscriptions/usage";

/**
 * Resources (design A16b / B14 / B15): the academy's PDF library.
 *
 * Who sees a document is decided here, per document, for both the list and
 * the file itself:
 * - public: anyone with its link, signed in or not;
 * - staff: members of this academy in its audience. Owner, Admin and Manager
 *   run the library and see every document.
 *
 * Adding and deleting need the "manage" level and all-branch access, since
 * the library is academy-wide (same rule as programs and courses).
 *
 * Files are uploaded straight to private storage with a presigned PUT and
 * verified here before a row is written, as in lib/academies/academy-logo.ts.
 */

export interface ResourceActionError {
  code: "forbidden" | "blocked" | "validation" | "not_found" | "storage";
  message: string;
}

type Failure = { ok: false; error: ResourceActionError };

const fail = (code: ResourceActionError["code"], message: string): Failure => ({ ok: false, error: { code, message } });

const FORBIDDEN = fail("forbidden", "You don't have permission to manage this academy's resources.");
const NOT_FOUND = fail("not_found", "Document not found.");
const NOT_PDF = fail("validation", "Only PDF files can be added.");
const TOO_LARGE = fail("validation", "This file is larger than 20 MB.");

const SEES_EVERY_DOCUMENT: readonly AcademyRole[] = ["academy_owner", "academy_admin", "manager"];

interface ResourceAccess {
  academyId: string;
  role: AcademyRole;
  canManage: boolean;
}

type ResolvedAccess = { ok: true; access: ResourceAccess } | Failure;

async function resolveAccess(context: AuthContext): Promise<ResolvedAccess> {
  const access = await checkAcademyAccessForContext(context);
  if (access.level === "blocked") return fail("blocked", access.message);
  const level = viewOnlyWithoutAllBranches(
    getAcademyPermissionLevel(access.membershipRole, ACADEMY_RESOURCES_ACTION),
    access.academyWide,
  );
  if (level === "none") return FORBIDDEN;
  return {
    ok: true,
    access: { academyId: access.academyId, role: access.membershipRole, canManage: level === "manage" },
  };
}

async function resolveManager(context: AuthContext): Promise<ResolvedAccess> {
  const resolved = await resolveAccess(context);
  return resolved.ok && !resolved.access.canManage ? FORBIDDEN : resolved;
}

/** The documents this role may see; undefined means all of them. */
function visibleTo(role: AcademyRole): SQL | undefined {
  if (SEES_EVERY_DOCUMENT.includes(role)) return undefined;
  return or(
    eq(resources.visibility, "public"),
    eq(resources.staffAudience, "all"),
    role === "trainer" ? eq(resources.staffAudience, "trainers") : undefined,
  );
}

const isUuid = (value: string) => z.string().uuid().safeParse(value).success;

/* ------------------------------------------------------------------ */
/* List                                                                */
/* ------------------------------------------------------------------ */

/** Three rows of three cards (within the app's 10-per-page limit). */
export const RESOURCES_PAGE_SIZE = 9;

export interface ResourceRecord {
  id: string;
  name: string;
  programName: string | null;
  visibility: ResourceVisibility;
  staffAudience: StaffAudience | null;
  fileSizeBytes: number;
  pageCount: number | null;
  createdAt: Date;
  createdByName: string;
}

export interface ResourceFilters {
  q?: string;
  /** A program id, or "general" for documents in no program. */
  program?: string;
  visibility?: string;
  page?: number;
}

export type ListResourcesResult =
  | {
      ok: true;
      resources: ResourceRecord[];
      totalCount: number;
      programs: { id: string; name: string; active: boolean }[];
      canManage: boolean;
    }
  | Failure;

export async function listResources(context: AuthContext, filters: ResourceFilters = {}): Promise<ListResourcesResult> {
  const resolved = await resolveAccess(context);
  if (!resolved.ok) return resolved;
  const { academyId, role, canManage } = resolved.access;

  const conditions = [eq(resources.academyId, academyId), visibleTo(role)];
  const q = filters.q?.trim().slice(0, 200);
  if (q) conditions.push(ilike(resources.name, `%${q.replace(/[\\%_]/g, "\\$&")}%`));
  if (filters.program === GENERAL_PROGRAM) conditions.push(isNull(resources.programId));
  else if (filters.program && isUuid(filters.program)) conditions.push(eq(resources.programId, filters.program));
  if (filters.visibility === "public" || filters.visibility === "staff") {
    conditions.push(eq(resources.visibility, filters.visibility));
  }
  const where = and(...conditions);
  const page = Math.max(1, Math.trunc(filters.page ?? 1));

  const [rows, [total], programRows] = await Promise.all([
    db
      .select({ resource: resources, programName: programs.name })
      .from(resources)
      .leftJoin(programs, eq(programs.id, resources.programId))
      .where(where)
      .orderBy(desc(resources.createdAt), desc(resources.id))
      .limit(RESOURCES_PAGE_SIZE)
      .offset((page - 1) * RESOURCES_PAGE_SIZE),
    db.select({ value: count() }).from(resources).where(where),
    db
      .select({ id: programs.id, name: programs.name, status: programs.status })
      .from(programs)
      .where(eq(programs.academyId, academyId))
      .orderBy(programs.name),
  ]);
  const names = await resolveStaffLabels(
    academyId,
    rows.map((row) => row.resource.createdBy),
  );

  return {
    ok: true,
    resources: rows.map(({ resource, programName }) => ({
      id: resource.id,
      name: resource.name,
      programName,
      visibility: resource.visibility,
      staffAudience: resource.staffAudience,
      fileSizeBytes: resource.fileSizeBytes,
      pageCount: resource.pageCount,
      createdAt: resource.createdAt,
      createdByName: names.get(resource.createdBy) ?? UNKNOWN_STAFF_LABEL,
    })),
    totalCount: total?.value ?? 0,
    programs: programRows.map(({ id, name, status }) => ({ id, name, active: status === "active" })),
    canManage,
  };
}

/* ------------------------------------------------------------------ */
/* Add                                                                 */
/* ------------------------------------------------------------------ */

export type RequestResourceUploadResult = { ok: true; uploadUrl: string; key: string } | Failure;

/** Step 1: a presigned PUT for one server-chosen key. Writes nothing. */
export async function requestResourceUpload(
  context: AuthContext,
  input: { fileSizeBytes: number },
): Promise<RequestResourceUploadResult> {
  const resolved = await resolveManager(context);
  if (!resolved.ok) return resolved;
  const { academyId } = resolved.access;

  if (!Number.isFinite(input.fileSizeBytes) || input.fileSizeBytes <= 0) return fail("validation", "That file is empty.");
  if (input.fileSizeBytes > PDF_POLICY.maxSizeBytes) return TOO_LARGE;

  const storage = await checkStorageAllowance(academyId, input.fileSizeBytes);
  if (!storage.ok) return fail("validation", storage.error.message);
  if (!storage.allowed) return fail("validation", storageFullMessage(storage.limitBytes ?? 0));

  const key = getResourceKey({ academyId });
  const upload = await getUploadUrl({ key, contentType: PDF_CONTENT_TYPE });
  if (!upload.ok) return fail("storage", "The upload could not be started. Please try again.");
  return { ok: true, uploadUrl: upload.uploadUrl, key };
}

const createResourceSchema = z
  .object({
    key: z.string(),
    name: z.string().trim().min(1, "Enter a name for this document.").max(200, "Keep the name under 200 characters."),
    program: z.union([z.literal(GENERAL_PROGRAM), z.string().uuid()], { error: "Choose a program." }),
    visibility: z.enum(["public", "staff"], { error: "Choose who can see this document." }),
    staffAudience: z.enum(STAFF_AUDIENCES, { error: "Choose which staff can see this document." }).nullable(),
    pageCount: z.number().nullable(),
  })
  .refine((data) => data.visibility === "public" || data.staffAudience !== null, {
    message: "Choose which staff can see this document.",
  });

export type CreateResourceInput = z.input<typeof createResourceSchema>;
export type CreateResourceResult = { ok: true; resourceId: string } | Failure;

/** Step 2: checks the stored file is really a PDF within the limits, then
 * adds the document. A file that fails is removed from storage. */
export async function createResource(context: AuthContext, input: CreateResourceInput): Promise<CreateResourceResult> {
  const resolved = await resolveManager(context);
  if (!resolved.ok) return resolved;
  const { academyId, role } = resolved.access;

  const parsed = createResourceSchema.safeParse(input);
  if (!parsed.success) return fail("validation", parsed.error.issues[0]?.message ?? "Invalid input.");
  const { key, name, program, visibility } = parsed.data;
  const staffAudience = visibility === "staff" ? parsed.data.staffAudience : null;
  // Read by the browser and only ever displayed: an odd value is dropped.
  const pages = parsed.data.pageCount;
  const pageCount = pages !== null && Number.isInteger(pages) && pages > 0 && pages <= 100_000 ? pages : null;

  if (!isResourceKey(key, academyId)) return fail("validation", "Invalid upload reference.");
  // Before any check below that may delete the object: a key already in use
  // is another document's live file.
  const [inUse] = await db.select({ id: resources.id }).from(resources).where(eq(resources.fileKey, key)).limit(1);
  if (inUse) return fail("validation", "This file has already been added.");

  const programId = program === GENERAL_PROGRAM ? null : program;
  if (programId) {
    const [row] = await db
      .select({ id: programs.id })
      .from(programs)
      .where(and(eq(programs.id, programId), eq(programs.academyId, academyId), eq(programs.status, "active")))
      .limit(1);
    if (!row) return fail("validation", "That program is no longer available. Choose another.");
  }

  const verified = await verifyUploadedObject(key, PDF_POLICY);
  if (!verified.ok) {
    switch (verified.error.code) {
      case "invalid_format":
        await deleteObject(key);
        return NOT_PDF;
      case "too_large":
        await deleteObject(key);
        return TOO_LARGE;
      case "empty":
        await deleteObject(key);
        return fail("validation", verified.error.message);
      case "not_found":
        return fail("not_found", verified.error.message);
      default:
        return fail("storage", "The upload could not be verified. Please try again.");
    }
  }

  const stored = await enforceStoredUploadWithinAllowance(academyId, key);
  if (!stored.ok) return fail("validation", stored.message);

  const resourceId = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(resources)
      .values({
        academyId,
        programId,
        name,
        visibility,
        staffAudience,
        fileKey: key,
        fileSizeBytes: verified.sizeBytes,
        pageCount,
        createdBy: context.userId,
      })
      .returning({ id: resources.id });
    await recordAudit(
      {
        actorUserId: context.userId,
        actorRole: role,
        academyId,
        action: "createResource",
        entityType: "resource",
        entityId: row.id,
        after: { name, programId, visibility, staffAudience },
      },
      tx,
    );
    return row.id;
  });
  return { ok: true, resourceId };
}

/* ------------------------------------------------------------------ */
/* Delete                                                              */
/* ------------------------------------------------------------------ */

export type DeleteResourceResult = { ok: true } | Failure;

/** Removes the document, then its file (best-effort: a leftover file is
 * unreachable without the row, and is logged). */
export async function deleteResource(context: AuthContext, resourceId: string): Promise<DeleteResourceResult> {
  const resolved = await resolveManager(context);
  if (!resolved.ok) return resolved;
  const { academyId, role } = resolved.access;
  if (!isUuid(resourceId)) return NOT_FOUND;

  const deleted = await db.transaction(async (tx) => {
    const [row] = await tx
      .delete(resources)
      .where(and(eq(resources.id, resourceId), eq(resources.academyId, academyId)))
      .returning();
    if (!row) return null;
    await recordAudit(
      {
        actorUserId: context.userId,
        actorRole: role,
        academyId,
        action: "deleteResource",
        entityType: "resource",
        entityId: row.id,
        before: { name: row.name, programId: row.programId, visibility: row.visibility, staffAudience: row.staffAudience },
      },
      tx,
    );
    return row;
  });
  if (!deleted) return NOT_FOUND;

  const removed = await deleteObject(deleted.fileKey);
  if (!removed.ok) {
    logger.warn("resource deletion: R2 object could not be deleted (orphaned)", { academyId, key: deleted.fileKey });
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Open a file                                                         */
/* ------------------------------------------------------------------ */

export type GetResourceFileUrlResult = { ok: true; url: string } | Failure;

/**
 * A short-lived link to the PDF. `context` is null for a visitor, who can
 * open public documents only. A document the caller may not see and one that
 * doesn't exist give the same answer.
 */
export async function getResourceFileUrl(
  context: AuthContext | null,
  resourceId: string,
  disposition: "attachment" | "inline",
): Promise<GetResourceFileUrlResult> {
  if (!isUuid(resourceId)) return NOT_FOUND;
  const [row] = await db
    .select({
      academyId: resources.academyId,
      name: resources.name,
      visibility: resources.visibility,
      fileKey: resources.fileKey,
    })
    .from(resources)
    .innerJoin(academies, eq(academies.id, resources.academyId))
    .where(and(eq(resources.id, resourceId), isNull(academies.closedAt)))
    .limit(1);
  if (!row) return NOT_FOUND;

  if (row.visibility !== "public") {
    if (!context) return NOT_FOUND;
    const resolved = await resolveAccess(context);
    if (!resolved.ok || resolved.access.academyId !== row.academyId) return NOT_FOUND;
    const [visible] = await db
      .select({ id: resources.id })
      .from(resources)
      .where(and(eq(resources.id, resourceId), visibleTo(resolved.access.role)))
      .limit(1);
    if (!visible) return NOT_FOUND;
  }

  const link = await getDownloadUrl({
    key: row.fileKey,
    file: { name: /\.pdf$/i.test(row.name) ? row.name : `${row.name}.pdf`, disposition },
  });
  return link.ok ? { ok: true, url: link.downloadUrl } : fail("storage", "The document could not be opened. Please try again.");
}
