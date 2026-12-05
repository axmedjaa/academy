import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  academies,
  academyMemberships,
  academyRolePermissionLimits,
  academySubscriptions,
  auditLogs,
  subscriptionPlans,
  users,
} from "@/lib/db/schema";
import type { AuthContext } from "@/lib/auth/auth-context";
import type { AcademyRole } from "@/lib/auth/roles";
import {
  ACADEMY_SETTINGS_ACTION,
  ACADEMY_STAFF_ACTION,
  ACADEMY_STUDENT_PAYMENTS_ACTION,
  ACADEMY_STUDENTS_ACTION,
  applyPermissionLimit,
  getAcademyPermissionLevel,
} from "@/lib/auth/academy-permissions";
import { checkAcademyAccess } from "./access-gate";
import { getVisibleAcademyNavItems } from "./nav-items";
import { getAcademySettings, updateAcademySettings } from "./settings";
import { getRolePermissions, loadPermissionLimits, setRolePermission } from "./role-permissions";

const userIds: string[] = [];
const academyIds: string[] = [];
let planId: string;

async function createUser(): Promise<string> {
  const [user] = await db
    .insert(users)
    .values({ email: `role-permissions-test-${randomUUID()}@example.com`, passwordHash: "not-a-real-hash" })
    .returning({ id: users.id });
  userIds.push(user.id);
  return user.id;
}

async function createAcademy(): Promise<string> {
  const createdBy = await createUser();
  const [academy] = await db
    .insert(academies)
    .values({ name: "Role Permissions Test", slug: `role-permissions-test-${randomUUID()}`, defaultCurrency: "USD", createdBy })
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

async function addMember(academyId: string, role: AcademyRole): Promise<AuthContext> {
  const userId = await createUser();
  await db.insert(academyMemberships).values({ userId, academyId, role, status: "active", academyWide: role !== "trainer" });
  return { userId, branchIds: [], academyWide: false };
}

async function accessOf(context: AuthContext) {
  const access = await checkAcademyAccess(context.userId);
  if (access.level === "blocked") throw new Error(access.message);
  return access;
}

let academyId: string;
let otherAcademyId: string;
let owner: AuthContext;
let manager: AuthContext;
let trainer: AuthContext;
let otherManager: AuthContext;

beforeAll(async () => {
  const [plan] = await db
    .insert(subscriptionPlans)
    .values({
      isActive: false,
      description: "Automated test fixture (lib/academies/role-permissions.test.ts)",
      name: `Role Permissions Test Plan ${randomUUID()}`,
      priceAmountCents: 1000,
      currency: "USD",
      billingPeriod: "monthly",
      maxBranches: 5,
      maxStudents: 100,
      maxStaff: 10,
      maxCourses: 10,
      reportsLevel: "basic",
    })
    .returning({ id: subscriptionPlans.id });
  planId = plan.id;
  academyId = await createAcademy();
  otherAcademyId = await createAcademy();
  owner = await addMember(academyId, "academy_owner");
  manager = await addMember(academyId, "manager");
  trainer = await addMember(academyId, "trainer");
  otherManager = await addMember(otherAcademyId, "manager");
});

beforeEach(async () => {
  await db.delete(academyRolePermissionLimits).where(inArray(academyRolePermissionLimits.academyId, academyIds));
});

afterAll(async () => {
  await db.delete(academyRolePermissionLimits).where(inArray(academyRolePermissionLimits.academyId, academyIds));
  await db.delete(auditLogs).where(inArray(auditLogs.academyId, academyIds));
  await db.delete(academySubscriptions).where(inArray(academySubscriptions.academyId, academyIds));
  await db.delete(academyMemberships).where(inArray(academyMemberships.academyId, academyIds));
  await db.delete(academies).where(inArray(academies.id, academyIds));
  await db.delete(subscriptionPlans).where(eq(subscriptionPlans.id, planId));
  await db.delete(users).where(inArray(users.id, userIds));
});

describe("applyPermissionLimit", () => {
  it("only ever lowers a level", () => {
    expect(applyPermissionLimit("full", undefined)).toBe("full");
    expect(applyPermissionLimit("approve", "view")).toBe("view");
    expect(applyPermissionLimit("manage", "hidden")).toBe("none");
    expect(applyPermissionLimit("none", "view")).toBe("none");
  });

  it("never limits the owner", () => {
    const limits = { [ACADEMY_STAFF_ACTION]: "hidden" as const };
    expect(getAcademyPermissionLevel({ membershipRole: "academy_owner", permissionLimits: limits }, ACADEMY_STAFF_ACTION)).toBe("full");
    expect(getAcademyPermissionLevel({ membershipRole: "manager", permissionLimits: limits }, ACADEMY_STAFF_ACTION)).toBe("none");
  });
});

describe("who can see and change permissions", () => {
  it("shows the owner Administrator, Manager and Trainer, with options up to each role's normal access", async () => {
    const result = await getRolePermissions(owner);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.roles.map((r) => r.role)).toEqual(["academy_admin", "manager", "trainer"]);

    const trainerRows = result.roles.find((r) => r.role === "trainer")!.rows;
    const row = (action: string) => trainerRows.find((r) => r.action === action)!;
    expect(row(ACADEMY_STAFF_ACTION)).toMatchObject({ setting: "hidden", allowed: ["hidden"] });
    expect(row(ACADEMY_STUDENTS_ACTION)).toMatchObject({ setting: "view", allowed: ["hidden", "view"] });
  });

  it("refuses everyone but the owner", async () => {
    expect((await getRolePermissions(manager)).ok).toBe(false);
    const set = await setRolePermission(manager, { role: "trainer", action: ACADEMY_STUDENTS_ACTION, setting: "hidden" });
    expect(set.ok).toBe(false);
    if (!set.ok) expect(set.error.code).toBe("forbidden");
  });

  it("never gives a role more than its normal access", async () => {
    const above = await setRolePermission(owner, { role: "trainer", action: ACADEMY_STUDENTS_ACTION, setting: "manage" });
    expect(above.ok).toBe(false);
    const none = await setRolePermission(owner, { role: "trainer", action: ACADEMY_STAFF_ACTION, setting: "view" });
    expect(none.ok).toBe(false);
    const unknown = await setRolePermission(owner, { role: "manager", action: "academy.nope", setting: "hidden" });
    expect(unknown.ok).toBe(false);
  });
});

describe("limits take effect", () => {
  it("View makes Settings read-only and Hidden removes it, for that academy's managers only", async () => {
    expect((await setRolePermission(owner, { role: "manager", action: ACADEMY_SETTINGS_ACTION, setting: "view" })).ok).toBe(true);

    const read = await getAcademySettings(manager);
    expect(read.ok && read.permissionLevel).toBe("view");
    const write = await updateAcademySettings(manager, { name: "Changed" } as never);
    expect(write.ok).toBe(false);
    if (!write.ok) expect(write.error.code).toBe("forbidden");

    expect((await setRolePermission(owner, { role: "manager", action: ACADEMY_SETTINGS_ACTION, setting: "hidden" })).ok).toBe(true);
    expect((await getAcademySettings(manager)).ok).toBe(false);
    expect(getVisibleAcademyNavItems(await accessOf(manager)).some((item) => item.key === "settings")).toBe(false);

    // Another academy's manager and this academy's owner are unaffected.
    expect((await getAcademySettings(otherManager)).ok).toBe(true);
    const ownerRead = await getAcademySettings(owner);
    expect(ownerRead.ok && ownerRead.permissionLevel).toBe("full");
  });

  it("the access gate carries the limits, and Manage removes them again", async () => {
    await setRolePermission(owner, { role: "manager", action: ACADEMY_STUDENT_PAYMENTS_ACTION, setting: "view" });
    await setRolePermission(owner, { role: "trainer", action: ACADEMY_STUDENTS_ACTION, setting: "hidden" });

    expect(getAcademyPermissionLevel(await accessOf(manager), ACADEMY_STUDENT_PAYMENTS_ACTION)).toBe("view");
    expect(getAcademyPermissionLevel(await accessOf(trainer), ACADEMY_STUDENTS_ACTION)).toBe("none");
    expect((await accessOf(trainer)).permissionLimits).toEqual({ [ACADEMY_STUDENTS_ACTION]: "hidden" });

    await setRolePermission(owner, { role: "manager", action: ACADEMY_STUDENT_PAYMENTS_ACTION, setting: "manage" });
    expect(await loadPermissionLimits(academyId, "manager")).toEqual({});
    expect(getAcademyPermissionLevel(await accessOf(manager), ACADEMY_STUDENT_PAYMENTS_ACTION)).toBe("full");
  });

  it("records each change in the audit log", async () => {
    await setRolePermission(owner, { role: "academy_admin", action: ACADEMY_STAFF_ACTION, setting: "view" });
    const rows = await db.select().from(auditLogs).where(eq(auditLogs.academyId, academyId));
    const entry = rows.find((row) => row.action === "setRolePermission" && (row.after as { role?: string })?.role === "academy_admin");
    expect(entry?.before).toMatchObject({ setting: "manage" });
    expect(entry?.after).toMatchObject({ setting: "view" });
  });
});
