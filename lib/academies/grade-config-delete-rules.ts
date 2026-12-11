/** Statuses a grade configuration can be deleted from. Pending approval must
 * be rejected first; the active one is what new exams use, so another one
 * has to be made active (which retires it) before it can go. Its own module
 * so the Grades page (a client component) can use it without pulling in
 * the server-only grade-configurations.ts. */
export const DELETABLE_GRADE_CONFIG_STATUSES = ["draft", "approved", "retired"] as const;

export function isDeletableGradeConfigStatus(status: string): boolean {
  return (DELETABLE_GRADE_CONFIG_STATUSES as readonly string[]).includes(status);
}
