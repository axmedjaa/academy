import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { approvalRequests, auditLogs, examResults, exams, gradeBands, gradeConfigurations } from "@/lib/db/schema";
import { courseOfBatch } from "@/lib/academies/test-batch-course";
import { deleteGradeConfiguration, listGradeConfigurations } from "./grade-configurations";
import {
  addActingUser,
  insertStudentDirect,
  registerFixtureCleanup,
  setupAcademy,
} from "./batch-assignments-test-fixtures";

registerFixtureCleanup();

type Status = "draft" | "pending_approval" | "approved" | "active" | "retired";

async function insertConfig(academyId: string, createdBy: string, status: Status, withBands = false): Promise<string> {
  const [row] = await db
    .insert(gradeConfigurations)
    .values({ academyId, name: `Config ${randomUUID()}`, createdBy, status })
    .returning({ id: gradeConfigurations.id });
  if (withBands) {
    await db.insert(gradeBands).values([
      { gradeConfigurationId: row.id, label: "A", minMark: "80", maxMark: "100", isPass: true },
      { gradeConfigurationId: row.id, label: "F", minMark: "0", maxMark: "79", isPass: false },
    ]);
  }
  return row.id;
}

async function configExists(id: string): Promise<boolean> {
  const rows = await db.select({ id: gradeConfigurations.id }).from(gradeConfigurations).where(eq(gradeConfigurations.id, id));
  return rows.length > 0;
}

/** One exam result graded with `gradeConfigurationId`. */
async function useConfigInResult(
  setup: Awaited<ReturnType<typeof setupAcademy>>,
  gradeConfigurationId: string,
): Promise<void> {
  const studentId = await insertStudentDirect(setup.academyId, setup.branchId, setup.creatorUserId);
  const [exam] = await db
    .insert(exams)
    .values({
      academyId: setup.academyId,
      batchId: setup.batchId,
      courseId: await courseOfBatch(setup.batchId),
      name: `Exam ${randomUUID()}`,
      maxMarks: "100",
    })
    .returning({ id: exams.id });
  await db.insert(examResults).values({
    academyId: setup.academyId,
    examId: exam.id,
    batchId: setup.batchId,
    studentId,
    gradeConfigurationId,
    enteredBy: setup.creatorUserId,
  });
}

describe("deleteGradeConfiguration", () => {
  it.each(["draft", "approved", "retired"] as const)("deletes an unused %s configuration with its bands", async (status) => {
    const owner = await setupAcademy("academy_owner");
    const id = await insertConfig(owner.academyId, owner.userId, status, true);

    const result = await deleteGradeConfiguration(owner.context, id);

    expect(result).toEqual({ ok: true });
    expect(await configExists(id)).toBe(false);
    expect(await db.select().from(gradeBands).where(eq(gradeBands.gradeConfigurationId, id))).toHaveLength(0);
  });

  it("refuses the active configuration", async () => {
    const owner = await setupAcademy("academy_owner");
    const id = await insertConfig(owner.academyId, owner.userId, "active");
    const result = await deleteGradeConfiguration(owner.context, id);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("invalid_state");
      expect(result.error.message).toMatch(/Make another one active first/);
    }
    expect(await configExists(id)).toBe(true);
  });

  it("refuses a configuration waiting for approval", async () => {
    const owner = await setupAcademy("academy_owner");
    const id = await insertConfig(owner.academyId, owner.userId, "pending_approval");
    const result = await deleteGradeConfiguration(owner.context, id);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("invalid_state");
      expect(result.error.message).toMatch(/Reject it first/);
    }
    expect(await configExists(id)).toBe(true);
  });

  it("refuses a retired configuration that exam results use, and the list reports the count", async () => {
    const owner = await setupAcademy("academy_owner");
    const id = await insertConfig(owner.academyId, owner.userId, "retired");
    await useConfigInResult(owner, id);

    const result = await deleteGradeConfiguration(owner.context, id);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("conflict");
      expect(result.error.message).toMatch(/1 exam result,/);
    }
    expect(await configExists(id)).toBe(true);

    const list = await listGradeConfigurations(owner.context);
    expect(list.ok).toBe(true);
    if (list.ok) expect(list.configurations.find((c) => c.id === id)?.resultCount).toBe(1);
  });

  it("Academy Administrator and Manager can delete too", async () => {
    for (const role of ["academy_admin", "manager"] as const) {
      const setup = await setupAcademy(role);
      const id = await insertConfig(setup.academyId, setup.userId, "draft");
      expect(await deleteGradeConfiguration(setup.context, id)).toEqual({ ok: true });
    }
  });

  it("refuses a trainer (no access to grades) and changes nothing", async () => {
    const owner = await setupAcademy("academy_owner");
    const id = await insertConfig(owner.academyId, owner.userId, "draft");
    const trainer = await addActingUser(owner.academyId, "trainer");
    const result = await deleteGradeConfiguration(trainer.context, id);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("forbidden");
    expect(await configExists(id)).toBe(true);
  });

  it("another academy's owner gets not found and nothing changes", async () => {
    const owner = await setupAcademy("academy_owner");
    const id = await insertConfig(owner.academyId, owner.userId, "draft");
    const outsider = await setupAcademy("academy_owner");
    const result = await deleteGradeConfiguration(outsider.context, id);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("not_found");
    expect(await configExists(id)).toBe(true);
  });

  it("an invalid id is not found", async () => {
    const owner = await setupAcademy("academy_owner");
    const result = await deleteGradeConfiguration(owner.context, "not-a-uuid");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("not_found");
  });

  it("removes the configuration's old approval requests and records the deleted bands in the audit log", async () => {
    const owner = await setupAcademy("academy_owner");
    const id = await insertConfig(owner.academyId, owner.userId, "draft", true);
    // A rejected submission leaves a decided request behind on the draft.
    await db.insert(approvalRequests).values({
      academyId: owner.academyId,
      entityType: "grade_configuration",
      entityId: id,
      requestedBy: owner.userId,
      status: "rejected",
      reason: "Fix the bands",
      decidedBy: owner.userId,
      decidedAt: new Date(),
    });

    expect(await deleteGradeConfiguration(owner.context, id)).toEqual({ ok: true });

    const requests = await db
      .select()
      .from(approvalRequests)
      .where(and(eq(approvalRequests.entityType, "grade_configuration"), eq(approvalRequests.entityId, id)));
    expect(requests).toHaveLength(0);

    const [audit] = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, id), eq(auditLogs.action, "deleteGradeConfiguration")));
    expect(audit).toBeDefined();
    expect(audit.actorUserId).toBe(owner.userId);
    const before = audit.before as { status: string; bands: { label: string }[] };
    expect(before.status).toBe("draft");
    expect(before.bands.map((band) => band.label).sort()).toEqual(["A", "F"]);
  });
});
