import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import {
  academies,
  academyMemberships,
  academySubscriptions,
  auditLogs,
  programs,
  resources,
  subscriptionPlans,
  users,
} from "@/lib/db/schema";
import type { AuthContext } from "@/lib/auth/auth-context";
import type { AcademyRole } from "@/lib/auth/roles";

// R2 is never called from the test suite (same boundary as academy-logo.test.ts).
vi.mock("@/lib/storage/client", () => ({
  sumObjectSizesByPrefix: vi.fn(async () => ({ ok: true as const, totalBytes: 0 })),
  getUploadUrl: vi.fn(async () => ({ ok: true as const, uploadUrl: "https://r2.example/put", expiresInSeconds: 300 })),
  getDownloadUrl: vi.fn(async ({ key }: { key: string }) => ({ ok: true as const, downloadUrl: `https://r2.example/${key}` })),
  deleteObject: vi.fn(async () => ({ ok: true as const })),
  headObject: vi.fn(),
  getObjectPrefix: vi.fn(),
}));

import { deleteObject, getDownloadUrl, getObjectPrefix, headObject, sumObjectSizesByPrefix } from "@/lib/storage/client";
import { getResourceKey } from "@/lib/storage/keys";
import {
  createResource,
  deleteResource,
  getResourceFileUrl,
  listResources,
  requestResourceUpload,
  RESOURCES_PAGE_SIZE,
  type CreateResourceInput,
} from "./resources";

const MB = 1024 * 1024;
const userIds: string[] = [];
const academyIds: string[] = [];
let planId: string;

async function createUser(): Promise<string> {
  const [user] = await db
    .insert(users)
    .values({ email: `resources-test-${randomUUID()}@example.com`, passwordHash: "not-a-real-hash" })
    .returning({ id: users.id });
  userIds.push(user.id);
  return user.id;
}

async function createAcademy(): Promise<string> {
  const createdBy = await createUser();
  const [academy] = await db
    .insert(academies)
    .values({ name: "Resources Test", slug: `resources-test-${randomUUID()}`, defaultCurrency: "USD", createdBy })
    .returning({ id: academies.id });
  academyIds.push(academy.id);
  await db.insert(academySubscriptions).values({
    academyId: academy.id,
    planId,
    status: "active",
    endsAt: new Date(Date.now() + 30 * 86_400_000),
    createdBy,
  });
  return academy.id;
}

async function addMember(academyId: string, role: AcademyRole, academyWide = role !== "trainer"): Promise<AuthContext> {
  const userId = await createUser();
  await db.insert(academyMemberships).values({ userId, academyId, role, status: "active", academyWide });
  return { userId, branchIds: [], academyWide: false };
}

async function addProgram(academyId: string, status: "active" | "archived" = "active"): Promise<string> {
  const [row] = await db
    .insert(programs)
    .values({ academyId, name: `Program ${randomUUID()}`, status })
    .returning({ id: programs.id });
  return row.id;
}

let academyId: string;
let otherAcademyId: string;
let owner: AuthContext;
let manager: AuthContext;
let branchManager: AuthContext;
let trainer: AuthContext;
let outsider: AuthContext;

function input(overrides: Partial<CreateResourceInput> = {}): CreateResourceInput {
  return {
    key: getResourceKey({ academyId }),
    name: "Student Handbook",
    program: "general",
    visibility: "public",
    staffAudience: null,
    pageCount: 24,
    ...overrides,
  };
}

async function add(overrides: Partial<CreateResourceInput> = {}): Promise<string> {
  const result = await createResource(owner, input(overrides));
  if (!result.ok) throw new Error(result.error.message);
  return result.resourceId;
}

beforeAll(async () => {
  const [plan] = await db
    .insert(subscriptionPlans)
    .values({
      isActive: false,
      description: "Automated test fixture (lib/academies/resources.test.ts)",
      name: `Resources Test Plan ${randomUUID()}`,
      priceAmountCents: 1000,
      currency: "USD",
      billingPeriod: "monthly",
      maxBranches: 5,
      maxStudents: 100,
      maxStaff: 10,
      maxCourses: 10,
      maxStorageBytes: 100 * MB,
      reportsLevel: "basic",
    })
    .returning({ id: subscriptionPlans.id });
  planId = plan.id;
  academyId = await createAcademy();
  otherAcademyId = await createAcademy();
  owner = await addMember(academyId, "academy_owner");
  manager = await addMember(academyId, "manager");
  branchManager = await addMember(academyId, "manager", false);
  trainer = await addMember(academyId, "trainer");
  outsider = await addMember(otherAcademyId, "academy_owner");
});

beforeEach(async () => {
  vi.mocked(deleteObject).mockClear();
  vi.mocked(getDownloadUrl).mockClear();
  vi.mocked(headObject).mockResolvedValue({
    ok: true,
    exists: true,
    info: { contentType: "application/pdf", contentLength: 2 * MB },
  });
  vi.mocked(getObjectPrefix).mockResolvedValue({ ok: true, exists: true, bytes: Buffer.from("%PDF-1.7\n") });
  vi.mocked(sumObjectSizesByPrefix).mockResolvedValue({ ok: true, totalBytes: 0 });
  await db.delete(resources).where(inArray(resources.academyId, academyIds));
});

afterAll(async () => {
  await db.delete(resources).where(inArray(resources.academyId, academyIds));
  await db.delete(auditLogs).where(inArray(auditLogs.academyId, academyIds));
  await db.delete(programs).where(inArray(programs.academyId, academyIds));
  await db.delete(academySubscriptions).where(inArray(academySubscriptions.academyId, academyIds));
  await db.delete(academyMemberships).where(inArray(academyMemberships.academyId, academyIds));
  await db.delete(academies).where(inArray(academies.id, academyIds));
  await db.delete(subscriptionPlans).where(eq(subscriptionPlans.id, planId));
  await db.delete(users).where(inArray(users.id, userIds));
});

describe("adding a document", () => {
  it("stores the verified size, not a claimed one, and writes an audit row", async () => {
    const program = await addProgram(academyId);
    const id = await add({ program, name: "  Fee Policy  ", visibility: "staff", staffAudience: "trainers" });
    const [row] = await db.select().from(resources).where(eq(resources.id, id));
    expect(row).toMatchObject({
      academyId,
      programId: program,
      name: "Fee Policy",
      visibility: "staff",
      staffAudience: "trainers",
      fileSizeBytes: 2 * MB,
      pageCount: 24,
      createdBy: owner.userId,
    });
    const [audit] = await db.select().from(auditLogs).where(eq(auditLogs.entityId, id));
    expect(audit).toMatchObject({ action: "createResource", academyId, actorUserId: owner.userId });
  });

  it("is refused for a trainer and for a manager limited to some branches", async () => {
    for (const context of [trainer, branchManager]) {
      expect(await requestResourceUpload(context, { fileSizeBytes: MB })).toMatchObject({ ok: false, error: { code: "forbidden" } });
      expect(await createResource(context, input())).toMatchObject({ ok: false, error: { code: "forbidden" } });
    }
    expect((await requestResourceUpload(manager, { fileSizeBytes: MB })).ok).toBe(true);
  });

  it("refuses a file over 20 MB or over the plan's storage before uploading", async () => {
    expect((await requestResourceUpload(owner, { fileSizeBytes: 20 * MB })).ok).toBe(true);
    expect(await requestResourceUpload(owner, { fileSizeBytes: 20 * MB + 1 })).toMatchObject({
      ok: false,
      error: { message: "This file is larger than 20 MB." },
    });
    vi.mocked(sumObjectSizesByPrefix).mockResolvedValue({ ok: true, totalBytes: 99 * MB });
    expect((await requestResourceUpload(owner, { fileSizeBytes: 2 * MB })).ok).toBe(false);
  });

  it("refuses and removes a file that is not really a PDF", async () => {
    vi.mocked(getObjectPrefix).mockResolvedValue({ ok: true, exists: true, bytes: Buffer.from("<html><script>") });
    const data = input();
    expect(await createResource(owner, data)).toMatchObject({ ok: false, error: { message: "Only PDF files can be added." } });
    expect(deleteObject).toHaveBeenCalledWith(data.key);
  });

  it("never deletes a live file when its key is sent again", async () => {
    const data = input();
    await add(data);
    vi.mocked(sumObjectSizesByPrefix).mockResolvedValue({ ok: true, totalBytes: 500 * MB });
    expect((await createResource(owner, data)).ok).toBe(false);
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it("refuses another academy's key or program, an archived program, and staff documents with no audience", async () => {
    const bad: Partial<CreateResourceInput>[] = [
      { key: getResourceKey({ academyId: otherAcademyId }) },
      { key: `academies/${academyId}/logos/${randomUUID()}.pdf` },
      { program: await addProgram(otherAcademyId) },
      { program: await addProgram(academyId, "archived") },
      { visibility: "staff", staffAudience: null },
      { name: "   " },
    ];
    for (const overrides of bad) {
      expect(await createResource(owner, input(overrides))).toMatchObject({ ok: false, error: { code: "validation" } });
    }
  });
});

describe("who sees a document", () => {
  async function seed() {
    return {
      public: await add({ name: "Public" }),
      all: await add({ name: "All staff", visibility: "staff", staffAudience: "all" }),
      trainers: await add({ name: "Trainers", visibility: "staff", staffAudience: "trainers" }),
      managers: await add({ name: "Managers", visibility: "staff", staffAudience: "managers" }),
    };
  }
  const listed = async (context: AuthContext) => {
    const result = await listResources(context);
    if (!result.ok) throw new Error(result.error.message);
    return { names: result.resources.map((row) => row.name).sort(), total: result.totalCount, canManage: result.canManage };
  };

  it("lists each role only its own documents", async () => {
    await seed();
    const everything = ["All staff", "Managers", "Public", "Trainers"];
    expect(await listed(owner)).toEqual({ names: everything, total: 4, canManage: true });
    expect(await listed(branchManager)).toEqual({ names: everything, total: 4, canManage: false });
    expect(await listed(trainer)).toEqual({ names: ["All staff", "Public", "Trainers"], total: 3, canManage: false });
    expect(await listed(outsider)).toEqual({ names: [], total: 0, canManage: true });
  });

  it("applies the same rules to the file itself", async () => {
    const ids = await seed();
    const opens = async (context: AuthContext | null) => {
      const result: Record<string, boolean> = {};
      for (const [key, id] of Object.entries(ids)) result[key] = (await getResourceFileUrl(context, id, "inline")).ok;
      return result;
    };
    expect(await opens(null)).toEqual({ public: true, all: false, trainers: false, managers: false });
    expect(await opens(outsider)).toEqual({ public: true, all: false, trainers: false, managers: false });
    expect(await opens(trainer)).toEqual({ public: true, all: true, trainers: true, managers: false });
    expect(await opens(manager)).toEqual({ public: true, all: true, trainers: true, managers: true });
  });

  it("gives a hidden document and a missing one the same answer", async () => {
    const ids = await seed();
    const hidden = await getResourceFileUrl(trainer, ids.managers, "inline");
    expect(await getResourceFileUrl(trainer, randomUUID(), "inline")).toEqual(hidden);
    expect(await getResourceFileUrl(null, "not-a-uuid", "inline")).toEqual(hidden);
  });

  it("names the downloaded file after the document", async () => {
    const id = await add({ name: "Exam Timetable" });
    await getResourceFileUrl(null, id, "attachment");
    expect(getDownloadUrl).toHaveBeenCalledWith(
      expect.objectContaining({ file: { name: "Exam Timetable.pdf", disposition: "attachment" } }),
    );
  });
});

describe("filters and paging", () => {
  it("filters by words, program and visibility", async () => {
    const program = await addProgram(academyId);
    await add({ name: "100% Guide", program });
    await add({ name: "1000 Words" });
    await add({ name: "Staff notes", visibility: "staff", staffAudience: "all" });
    const names = async (filters: Parameters<typeof listResources>[1]) => {
      const result = await listResources(owner, filters);
      return result.ok ? result.resources.map((row) => row.name).sort() : null;
    };
    expect(await names({ q: "100%" })).toEqual(["100% Guide"]);
    expect(await names({ program })).toEqual(["100% Guide"]);
    expect(await names({ program: "general" })).toEqual(["1000 Words", "Staff notes"]);
    expect(await names({ visibility: "staff" })).toEqual(["Staff notes"]);
  });

  it("pages the list", async () => {
    await db.insert(resources).values(
      Array.from({ length: RESOURCES_PAGE_SIZE + 1 }, (_, i) => ({
        academyId,
        name: `Doc ${i}`,
        visibility: "public" as const,
        fileKey: getResourceKey({ academyId }),
        fileSizeBytes: 1000,
        createdBy: owner.userId,
      })),
    );
    const second = await listResources(owner, { page: 2 });
    expect(second).toMatchObject({ ok: true, totalCount: RESOURCES_PAGE_SIZE + 1 });
    expect(second.ok && second.resources.length).toBe(1);
  });
});

describe("deleting", () => {
  it("removes the row and its file, and only for this academy's managers", async () => {
    const data = input();
    const id = await add(data);
    expect(await deleteResource(trainer, id)).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(await deleteResource(outsider, id)).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(deleteObject).not.toHaveBeenCalled();

    expect(await deleteResource(manager, id)).toEqual({ ok: true });
    expect(deleteObject).toHaveBeenCalledWith(data.key);
    expect(await getResourceFileUrl(null, id, "inline")).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("keeps a program's documents as General when the program is deleted", async () => {
    const program = await addProgram(academyId);
    const id = await add({ program });
    await db.delete(programs).where(eq(programs.id, program));
    const [row] = await db.select({ programId: resources.programId }).from(resources).where(eq(resources.id, id));
    expect(row).toEqual({ programId: null });
  });
});
