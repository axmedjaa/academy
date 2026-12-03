import { and, eq, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { batchEnrollments, examResults, feePeriods, programEnrollments, studentCourseRefunds } from "@/lib/db/schema";
import { checkAcademyAccessForContext } from "@/lib/academies/access-gate";
import { getBatch } from "@/lib/academies/batches";
import { getAllowedBatchIds } from "@/lib/academies/exams";
import { computeFeePeriodStatus, getApprovedPaidCentsByPeriod, todayDateOnly } from "@/lib/academies/fee-periods";
import {
  ACADEMY_EXAMS_ACTION,
  ACADEMY_FEE_PERIODS_ACTION,
  ACADEMY_RESULTS_ACTION,
  getAcademyPermissionLevel,
} from "@/lib/auth/academy-permissions";
import type { AuthContext } from "@/lib/auth/auth-context";

type CurrencyTotal = { currency: string; amountCents: number };

/**
 * The Report cards on the batch page: students, fees and exam results of ONE
 * batch. Read only. The batch itself is read with `getBatch` (academy and
 * branch scope); fees need the fee-periods permission and results the same
 * permission as the Results page, and are null without it.
 */
export interface BatchReport {
  /** People, not course enrollments: a student taking three courses is one. */
  students: { active: number; completed: number; withdrawn: number };
  fees: null | {
    /** Approved fee payments of everyone who was ever in the batch, minus
     * the refunds given on withdrawal. */
    collected: CurrencyTotal[];
    /** Still owed past its due date, active enrollments only (same rule as
     * the Fee periods page). */
    overdue: CurrencyTotal[];
  };
  results: null | { published: number; passed: number };
}

export type GetBatchReportResult = { ok: true; report: BatchReport } | { ok: false };

const toTotals = (map: Map<string, number>): CurrencyTotal[] =>
  [...map].map(([currency, amountCents]) => ({ currency, amountCents }));

async function getStudentCounts(batchId: string): Promise<BatchReport["students"]> {
  const perStudent = db
    .select({
      active: sql<boolean>`bool_or(${batchEnrollments.status} = 'active')`.as("is_active"),
      completed: sql<boolean>`bool_or(${batchEnrollments.status} = 'completed')`.as("is_completed"),
    })
    .from(batchEnrollments)
    .where(eq(batchEnrollments.batchId, batchId))
    .groupBy(batchEnrollments.studentId)
    .as("per_student");
  const [row] = await db
    .select({
      active: sql<number>`count(*) filter (where ${perStudent.active})::int`,
      completed: sql<number>`count(*) filter (where not ${perStudent.active} and ${perStudent.completed})::int`,
      withdrawn: sql<number>`count(*) filter (where not ${perStudent.active} and not ${perStudent.completed})::int`,
    })
    .from(perStudent);
  return row;
}

async function getFees(academyId: string, batchId: string): Promise<NonNullable<BatchReport["fees"]>> {
  // An installment or refund belongs to a course enrollment or to a
  // whole-program enrollment, never both, so each is counted once.
  const inBatch = or(eq(batchEnrollments.batchId, batchId), eq(programEnrollments.batchId, batchId));
  const [periods, refunds] = await Promise.all([
    db
      .select({
        id: feePeriods.id,
        expectedAmountCents: feePeriods.expectedAmountCents,
        dueDate: feePeriods.dueDate,
        currency: feePeriods.currency,
        status: sql<string>`coalesce(${batchEnrollments.status}, ${programEnrollments.status})`,
      })
      .from(feePeriods)
      .leftJoin(batchEnrollments, eq(batchEnrollments.id, feePeriods.enrollmentId))
      .leftJoin(programEnrollments, eq(programEnrollments.id, feePeriods.programEnrollmentId))
      .where(and(eq(feePeriods.academyId, academyId), inBatch)),
    db
      .select({
        currency: studentCourseRefunds.currency,
        amountCents: sql<number>`sum(${studentCourseRefunds.amountCents})::int`,
      })
      .from(studentCourseRefunds)
      .leftJoin(batchEnrollments, eq(batchEnrollments.id, studentCourseRefunds.enrollmentId))
      .leftJoin(programEnrollments, eq(programEnrollments.id, studentCourseRefunds.programEnrollmentId))
      .where(and(eq(studentCourseRefunds.academyId, academyId), inBatch))
      .groupBy(studentCourseRefunds.currency),
  ]);
  const paidByPeriod = await getApprovedPaidCentsByPeriod(db, periods.map((period) => period.id));
  const today = todayDateOnly();
  const collected = new Map<string, number>();
  const overdue = new Map<string, number>();
  const add = (map: Map<string, number>, currency: string, cents: number) => map.set(currency, (map.get(currency) ?? 0) + cents);
  for (const period of periods) {
    const paidCents = paidByPeriod.get(period.id) ?? 0;
    if (paidCents > 0) add(collected, period.currency, paidCents);
    if (period.status === "active" && computeFeePeriodStatus(period.expectedAmountCents, paidCents, period.dueDate, today) === "overdue") {
      add(overdue, period.currency, period.expectedAmountCents - paidCents);
    }
  }
  for (const refund of refunds) add(collected, refund.currency, -refund.amountCents);
  return { collected: toTotals(collected), overdue: toTotals(overdue) };
}

async function getResults(academyId: string, batchId: string): Promise<NonNullable<BatchReport["results"]>> {
  const [row] = await db
    .select({
      published: sql<number>`count(*)::int`,
      passed: sql<number>`count(*) filter (where ${examResults.passFail} = 'pass')::int`,
    })
    .from(examResults)
    .where(and(eq(examResults.academyId, academyId), eq(examResults.batchId, batchId), eq(examResults.status, "published")));
  return row;
}

export async function getBatchReport(actorContext: AuthContext, batchId: string): Promise<GetBatchReportResult> {
  const [access, batch] = await Promise.all([checkAcademyAccessForContext(actorContext), getBatch(actorContext, batchId)]);
  if (access.level === "blocked" || !batch.ok) return { ok: false };
  const { academyId, membershipRole } = access;

  const canSeeFees = getAcademyPermissionLevel(membershipRole, ACADEMY_FEE_PERIODS_ACTION) !== "none";
  const examsLevel = getAcademyPermissionLevel(membershipRole, ACADEMY_EXAMS_ACTION);
  let canSeeResults =
    ["full", "manage", "enter_marks"].includes(examsLevel) ||
    getAcademyPermissionLevel(membershipRole, ACADEMY_RESULTS_ACTION) === "approve";
  if (canSeeResults) {
    const allowedBatchIds = await getAllowedBatchIds(db, access, actorContext.userId);
    canSeeResults = allowedBatchIds === null || allowedBatchIds.includes(batchId);
  }

  const [students, fees, results] = await Promise.all([
    getStudentCounts(batchId),
    canSeeFees ? getFees(academyId, batchId) : null,
    canSeeResults ? getResults(academyId, batchId) : null,
  ]);
  return { ok: true, report: { students, fees, results } };
}
