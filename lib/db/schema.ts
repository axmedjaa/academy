import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  integer,
  bigint,
  boolean,
  numeric,
  timestamp,
  time,
  date,
  pgEnum,
  uniqueIndex,
  unique,
  index,
  check,
  jsonb,
  type AnyPgColumn,
  foreignKey,
} from "drizzle-orm/pg-core";

// Only "active"/"disabled" are used anywhere in PLAN.md (Phase 0 §6, Account &
// Membership Lifecycle: "A disabled users.status account cannot obtain a session").
export const userStatusEnum = pgEnum("user_status", ["active", "disabled"]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    status: userStatusEnum("status").notNull().default("active"),
    failedLoginAttempts: integer("failed_login_attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    // Migration 0047. True for a staff account an administrator created with
    // a temporary password, until its owner chooses their own. While true,
    // the account's sessions resolve no AuthContext (lib/auth/auth-context.ts)
    // and only /change-password accepts them.
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("users_email_unique").on(table.email)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("sessions_token_hash_unique").on(table.tokenHash),
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_expires_at_idx").on(table.expiresAt),
  ],
);

export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("password_reset_tokens_token_hash_unique").on(
      table.tokenHash,
    ),
  ],
);

// Mirrors passwordResetTokens' exact shape/security convention (hashed
// token, TTL via expiresAt, single-use via usedAt) plus the one field that
// flow doesn't need: the pending newEmail, since users.email is
// deliberately NOT updated until this token is verified (old email stays
// authoritative until then — see lib/auth/email-change.ts).
export const emailChangeTokens = pgTable(
  "email_change_tokens",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    newEmail: text("new_email").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("email_change_tokens_token_hash_unique").on(table.tokenHash),
    index("email_change_tokens_user_id_idx").on(table.userId),
  ],
);

// Platform Owner / Platform Admin — see Cross-Cutting Architecture
// Decisions: "Platform access via platform_memberships (platform_owner |
// platform_admin)". Not the same enum as academy roles (academy_memberships,
// a later phase) — platform and academy access are entirely separate.
export const platformRoleEnum = pgEnum("platform_role", [
  "platform_owner",
  "platform_admin",
]);

export const platformMemberships = pgTable(
  "platform_memberships",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    role: platformRoleEnum("role").notNull(),
    // Display name for the Platform -> Staff list. Nullable: memberships
    // created before 0041 have none and the UI falls back to the email.
    fullName: text("full_name"),
    // NULL = active. Set = archived (lib/platform-staff/staff.ts): the
    // membership grants no platform role (lib/auth/auth-context.ts ignores
    // it) and every session was revoked when it was archived.
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Not explicitly stated in PLAN.md's constraints list, but implied by
    // the identity model description ("platform access via ... (platform_owner
    // | platform_admin)" — one role, not a set) — a user has at most one
    // platform-level role.
    uniqueIndex("platform_memberships_user_id_unique").on(table.userId),
    index("platform_memberships_archived_at_idx").on(table.archivedAt),
  ],
);

// capability is free-form text, not an enum: the actual grantable/ungrantable
// capability set is an application-layer concern (hasPermission(), Item 10;
// Master Permission Matrix), not a fixed list at the schema level — later
// phases introduce new capabilities without a schema change.
export const platformAdminPermissions = pgTable(
  "platform_admin_permissions",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    capability: text("capability").notNull(),
  },
  (table) => [
    uniqueIndex("platform_admin_permissions_user_capability_unique").on(
      table.userId,
      table.capability,
    ),
  ],
);

export const auditResultEnum = pgEnum("audit_result", ["success", "failure"]);

/**
 * Single audit_logs table for the whole app (Cross-Cutting Architecture
 * Decisions), written exclusively through recordAudit(). academy_id and
 * branch_id now carry real FK constraints (Phase 1, Item 19 — academies/
 * branches exist as of this migration; the tables are declared further
 * down this file, but the forward reference is safe because
 * `.references()` takes a callback Drizzle only invokes after the module
 * has fully loaded). Both stay nullable: plenty of audit rows have no
 * academy/branch context at all (e.g. platform-level actions), and
 * neither FK cascades — academies/branches are never hard-deleted
 * anywhere in this plan, so an audit row can never be orphaned by a
 * delete that isn't supposed to happen in the first place.
 */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    actorRole: text("actor_role"),
    academyId: uuid("academy_id").references(() => academies.id),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    branchId: uuid("branch_id").references(() => branches.id),
    before: jsonb("before"),
    after: jsonb("after"),
    context: jsonb("context"),
    reason: text("reason"),
    requestId: text("request_id"),
    result: auditResultEnum("result").notNull().default("success"),
    failureReason: text("failure_reason"),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("audit_logs_academy_id_created_at_idx").on(
      table.academyId,
      table.createdAt,
    ),
    index("audit_logs_actor_user_id_created_at_idx").on(
      table.actorUserId,
      table.createdAt,
    ),
    index("audit_logs_request_id_idx").on(table.requestId),
  ],
);

// Retired: authenticator-app (TOTP) verification was replaced by emailed
// sign-in codes (lib/auth/mfa-email-otp.ts). Existing rows are kept, not
// read; nothing writes new ones. Original notes follow.
// No unique constraint on user_id: enrollMfaForUser reuses an existing
// unverified row rather than relying on a DB constraint to prevent
// duplicates (see lib/auth/mfa.ts) — PLAN.md's column list is exactly
// id/user_id/secret_encrypted/verified_at/created_at, nothing more.
export const mfaTotpCredentials = pgTable("mfa_totp_credentials", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  secretEncrypted: text("secret_encrypted").notNull(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  // Security audit finding (TOTP replay prevention, RFC 6238 §5/NIST SP
  // 800-63B §5.1.4.1: "verifiers SHOULD NOT allow more than one valid
  // authentication per code"). Deliberately beyond PLAN.md's original
  // id/user_id/secret_encrypted/verified_at/created_at list (see this
  // table's own module comment above) — `verifyMfaChallenge`
  // (lib/auth/mfa.ts) previously accepted the same valid 6-digit code
  // repeatedly for its whole ~90s validity window (±1 step), so a code
  // captured once (shoulder-surfing, a compromised proxy, a malicious
  // browser extension) could authenticate a second, attacker-controlled
  // session before it expired. Nullable (a brand-new credential has never
  // verified a code yet); holds the absolute TOTP step counter
  // (`floor(unixSeconds / period)`) of the most recently successfully
  // verified code — see `validateTotpChallenge`'s own comment for how
  // this is checked and updated atomically.
  lastUsedStep: integer("last_used_step"),
});

export const mfaRecoveryCodes = pgTable(
  "mfa_recovery_codes",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("mfa_recovery_codes_code_hash_unique").on(table.codeHash),
  ],
);

// Additional (not replacement) login-time MFA method alongside TOTP above —
// a short-lived, low-entropy 6-digit code, unlike the 256-bit tokens
// elsewhere in this schema, so lookups are always scoped by userId (never
// by codeHash alone: two different users can plausibly get the same code).
// `attempts` is this table's own brute-force guard — a code is dead once it
// hits the verify function's attempt cap, even before `expiresAt`, forcing
// a resend rather than allowing unlimited guesses against one code within
// its TTL. No unique index on codeHash for the same low-entropy reason.
export const mfaEmailOtps = pgTable(
  "mfa_email_otps",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("mfa_email_otps_user_id_idx").on(table.userId)],
);

// Phase 1, Item 19. PLAN.md's exact column list (Phase 1 §2): "id, name,
// slug unique, default_currency, settings jsonb, type, address, phone,
// email, website, logo_ref, registration_number, primary_contact_name,
// primary_contact_phone, created_by, approved_by, approved_at nullable,
// closed_at nullable, created_at) — no status column." Per Decision #1
// there is deliberately no independent academies.status lifecycle: access
// is governed entirely by academy_subscriptions.status (a later item)
// plus closed_at for permanent closure.
//
// The "expanded profile" fields (type/address/phone/email/website/
// logo_ref/registration_number/primary_contact_*) are nullable text
// columns here: PLAN.md's onboarding checklist treats "profile complete"
// as a computed precondition for activateAcademy (Phase 1 §2 "Onboarding,
// end to end", step 7), which only makes sense if these fields can be
// empty before that point is reached. `type` has no fixed value set
// anywhere in PLAN.md/DESIGN.md (unlike user_status/platform_role, which
// are exhaustively enumerated), so it's free text, not a pgEnum.
// Required-ness for registration itself is a later item's concern
// (registerAcademy's Zod schema), not a NOT NULL constraint here.
// default_currency and created_by are NOT NULL: every academy needs a
// currency for financial calculations from day one, and every academy
// row is created by a specific platform_owner (Phase 1 §2's
// registerAcademy transaction).
export const academies = pgTable(
  "academies",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    defaultCurrency: text("default_currency").notNull(),
    settings: jsonb("settings"),
    type: text("type"),
    address: text("address"),
    phone: text("phone"),
    email: text("email"),
    website: text("website"),
    logoRef: text("logo_ref"),
    registrationNumber: text("registration_number"),
    primaryContactName: text("primary_contact_name"),
    primaryContactPhone: text("primary_contact_phone"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("academies_slug_unique").on(table.slug)],
);

// Branches archive instead of getting deleted (Archive & Deactivation
// Rules: "Branches ... Restorable: yes, by the same roles"), so this
// models an active/archived lifecycle — same two-value-enum convention
// established by userStatusEnum above.
export const branchStatusEnum = pgEnum("branch_status", [
  "active",
  "archived",
]);

export const branches = pgTable(
  "branches",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    name: text("name").notNull(),
    code: text("code").notNull(),
    status: branchStatusEnum("status").notNull().default("active"),
    address: text("address"),
    phone: text("phone"),
    // Multi-branch: the academy's Main Branch (Head Office). Exactly one per
    // academy — the partial unique index below makes a second one
    // impossible at the database level; migration 0037 marked each existing
    // academy's oldest branch, and registration creates the first branch
    // as main. Never settable through the branch forms.
    isMain: boolean("is_main").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Database Constraints & Indexes: "branches: (academy_id, code) unique."
    uniqueIndex("branches_academy_id_code_unique").on(
      table.academyId,
      table.code,
    ),
    // Database Constraints & Indexes: "branches(academy_id)".
    index("branches_academy_id_idx").on(table.academyId),
    uniqueIndex("branches_one_main_per_academy")
      .on(table.academyId)
      .where(sql`${table.isMain}`),
  ],
);

// Matches lib/auth/roles.ts's ACADEMY_ROLES exactly. PLAN.md/DESIGN.md
// only ever name these six roles as display labels (Master Permission
// Matrix, DESIGN.md role tables) — never as snake_case identifiers — so
// this pgEnum is the authoritative point (as lib/auth/roles.ts itself
// says) that fixes the values; update that file's comment to point here
// rather than re-deriving the slugs if it's ever touched again.
export const academyRoleEnum = pgEnum("academy_role", [
  "academy_owner",
  "academy_admin",
  "manager",
  "admissions_officer",
  "finance_officer",
  "trainer",
]);

// Account & Membership Lifecycle: "Removing an academy membership revokes
// that user's active sessions for that academy context" — removal is
// described as an action with side effects on an existing row, not a
// hard delete, consistent with the project-wide no-hard-delete
// convention (Planning Gaps Resolution §12/§6). Modeled as an
// active/removed status rather than reusing "archived" (that word is
// reserved in PLAN.md for the Archive & Deactivation Rules table's
// entities — branches/staff/students/courses — which academy_memberships
// is not one of).
export const membershipStatusEnum = pgEnum("membership_status", [
  "active",
  "removed",
]);

export const academyMemberships = pgTable(
  "academy_memberships",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    role: academyRoleEnum("role").notNull(),
    status: membershipStatusEnum("status").notNull().default("active"),
    // Multi-branch: all-branch ("academy-wide") access for a non-owner. Off
    // means the member works only in the branches they are assigned to
    // (staff_branch_assignments). The academy owner is always all-branch
    // regardless of this flag. Granted and revoked only by the owner, only
    // for staff assigned to the Main Branch (lib/academies/branch-access.ts);
    // migration 0037 set it for every admin, manager and finance officer who
    // already had all-branch access before branches were scoped.
    academyWide: boolean("academy_wide").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Database Constraints & Indexes: "academy_memberships: unique
    // (user_id, academy_id)."
    uniqueIndex("academy_memberships_user_id_academy_id_unique").on(
      table.userId,
      table.academyId,
    ),
    // Database Constraints & Indexes' index list: "academy_memberships
    // (academy_id, user_id)" — reversed column order from the unique
    // constraint above, since this index serves "list every member of
    // this academy" lookups rather than "does this user already belong".
    index("academy_memberships_academy_id_user_id_idx").on(
      table.academyId,
      table.userId,
    ),
  ],
);

// Phase 1, Item 22. PLAN.md's exact column list (Phase 1 §2): "id, name,
// description, price_amount_cents, currency, billing_period, max_branches,
// max_students, max_staff, max_courses, max_storage_bytes, sms_enabled,
// email_enabled, certificate_enabled, reports_level, is_active, created_at,
// updated_at)." PLAN.md doesn't enumerate concrete values for
// billing_period or reports_level anywhere (unlike user_status/
// platform_role/branch_status, which are given explicit value lists) — two
// judgment calls, documented on each enum below.
//
// billing_period must be a fixed, closed set rather than free text: Phase 1
// §6's renewSubscription rule computes "ends_at = max(current ends_at, now)
// + plan.billing_period", i.e. billing_period drives real date arithmetic,
// which only works if its values map to well-defined durations.
// monthly/quarterly/annual are the three periods every mainstream SaaS
// billing model uses; nothing in PLAN.md suggests a fourth (e.g. weekly).
export const billingPeriodEnum = pgEnum("billing_period", [
  "monthly",
  "quarterly",
  "annual",
]);

// reports_level is named "_level" (not "_enabled" like its sibling feature
// flags sms_enabled/email_enabled/certificate_enabled), implying a graded
// tier rather than a boolean — otherwise PLAN.md would have called it
// reports_enabled to match the others. "none/basic/advanced" is the
// smallest tier set that justifies a dedicated level field instead of a
// boolean: "none" for the cheapest plan tier (no reporting), "basic" for
// standard operational reports, "advanced" for the breakdown/export-style
// reporting Phase 1 §3's /platform/reports describes for the platform
// itself — mirrored here as the per-academy-plan feature ceiling.
export const reportsLevelEnum = pgEnum("reports_level", [
  "none",
  "basic",
  "advanced",
]);

export const subscriptionPlans = pgTable(
  "subscription_plans",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    name: text("name").notNull(),
    description: text("description"),
    // NULL = price not set yet; such a plan can't be active
    // (subscription_plans_active_requires_price, migration 0040).
    priceAmountCents: integer("price_amount_cents"),
    currency: text("currency").notNull(),
    billingPeriod: billingPeriodEnum("billing_period").notNull(),
    // Resource limits: NULL = unlimited (migration 0040). Enforced by
    // lib/subscriptions/usage.ts's checkAllowance.
    maxBranches: integer("max_branches"),
    maxStudents: integer("max_students"),
    maxStaff: integer("max_staff"),
    maxCourses: integer("max_courses"),
    // bigint, not integer: a plain 4-byte Postgres integer caps at
    // ~2.1 billion, i.e. ~2GB — far too small for a per-academy storage
    // allowance expressed in bytes (a realistic plan tier is tens/hundreds
    // of GB or more). mode: "number" keeps this a plain JS number in app
    // code (safe up to 2^53 bytes, ~9 petabytes — nowhere near a plan
    // limit) rather than forcing bigint arithmetic everywhere it's used.
    maxStorageBytes: bigint("max_storage_bytes", { mode: "number" }),
    // Feature entitlements (lib/subscriptions/entitlements.ts registers each
    // one with its server-side check).
    smsEnabled: boolean("sms_enabled").notNull().default(false),
    emailEnabled: boolean("email_enabled").notNull().default(true),
    exportsEnabled: boolean("exports_enabled").notNull().default(true),
    advancedReportsEnabled: boolean("advanced_reports_enabled").notNull().default(true),
    // Retained, no longer read: certificates are a core feature on every
    // plan, and advanced reports moved to advanced_reports_enabled
    // (migration 0040). Kept so nothing reading old rows breaks.
    certificateEnabled: boolean("certificate_enabled").notNull().default(false),
    reportsLevel: reportsLevelEnum("reports_level").notNull(),
    /** Display order on Platform -> Plans and the landing page. */
    sortOrder: integer("sort_order").notNull().default(0),
    // Archive & Deactivation Rules' project-wide "archive, never delete"
    // posture (Planning Gaps Resolution §12), applied here via is_active
    // rather than a status enum since is_active is the exact field name
    // PLAN.md's own column list gives — setPlanActive(false) is the
    // "Retire (not delete)" action DESIGN.md's /platform/plans row
    // describes; there is no deletePlan action anywhere in PLAN.md's
    // server-action list.
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Consolidated "Database Constraints & Indexes" only states this
    // nonnegativity rule for `*_amount_cents` columns explicitly, but the
    // same rule is extended here (judgment call) to the per-resource limit
    // columns — a negative allowance has no meaning and would silently
    // break checkAllowance() (a later item) if it ever got past the Zod
    // layer via a direct DB write.
    check("subscription_plans_price_amount_cents_nonnegative", sql`${table.priceAmountCents} >= 0`),
    check("subscription_plans_max_branches_nonnegative", sql`${table.maxBranches} >= 0`),
    check("subscription_plans_max_students_nonnegative", sql`${table.maxStudents} >= 0`),
    check("subscription_plans_max_staff_nonnegative", sql`${table.maxStaff} >= 0`),
    check("subscription_plans_max_courses_nonnegative", sql`${table.maxCourses} >= 0`),
    check("subscription_plans_max_storage_bytes_nonnegative", sql`${table.maxStorageBytes} >= 0`),
    check("subscription_plans_active_requires_price", sql`NOT ${table.isActive} OR ${table.priceAmountCents} IS NOT NULL`),
  ],
);

// Phase 1, Item 23. PLAN.md's exact column list (Phase 1 §2): "id,
// academy_id, plan_id, status, starts_at, ends_at, trial_ends_at,
// activated_at, suspended_at, cancelled_at, renewed_at, renewed_by,
// created_by, updated_by, notes)" — deliberately no created_at/updated_at
// columns despite every other table in this file having them: PLAN.md's
// lists for academies/subscription_plans explicitly end with "..., created_at"
// / "..., created_at, updated_at", while this one's list ends at "notes" —
// so this table's column set is followed literally rather than assuming
// symmetry with its siblings. `starts_at` is the closest analogue to a
// creation timestamp for this table.
//
// status values mirror the state-transition table (Phase 1 §6, "Subscription
// state machine — exact transition table"): Draft, Trial, Active, Past Due,
// Suspended, Expired, Cancelled. Rendered here as lowercase snake_case
// (draft/trial/active/past_due/suspended/expired/cancelled) to match every
// other status-like enum in this file (user_status, branch_status,
// membership_status) — PLAN.md's table headers use Title Case for
// readability, not as literal identifiers (the same judgment already applied
// to billing_period/reports_level above). The full transition logic (which
// of these are reachable from which, including the two lazily-computed
// entries — Trial->Expired and Active->PastDue->Suspended) lives in
// lib/subscriptions/state-machine.ts, not in this enum.
export const subscriptionStatusEnum = pgEnum("subscription_status", [
  "draft",
  "trial",
  "active",
  "past_due",
  "suspended",
  "expired",
  "cancelled",
]);

export const academySubscriptions = pgTable(
  "academy_subscriptions",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    planId: uuid("plan_id")
      .notNull()
      .references(() => subscriptionPlans.id),
    status: subscriptionStatusEnum("status").notNull().default("draft"),
    // Not null + defaultNow(): every subscription's grace/expiry math is
    // anchored to starts_at (Database Constraints & Indexes: "ends_at >=
    // starts_at; trial_ends_at, when set, >= starts_at"), and this table has
    // no created_at of its own (see comment above) for starts_at to fall
    // back on if it were left nullable.
    startsAt: timestamp("starts_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Nullable: a Draft/Trial subscription that hasn't been priced into a
    // billing period yet has no end date; ends_at is populated once
    // activateAcademy/renewSubscription (Items 24/26/30, not yet built)
    // establish one. The nonnegativity-style check below still holds when
    // ends_at is null — Postgres treats `NULL >= starts_at` as not
    // violating the constraint, so no separate `IS NULL OR` clause is
    // needed (same reasoning PLAN.md's own "when set" qualifier on
    // trial_ends_at implies).
    endsAt: timestamp("ends_at", { withTimezone: true }),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    renewedAt: timestamp("renewed_at", { withTimezone: true }),
    renewedBy: uuid("renewed_by").references(() => users.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedBy: uuid("updated_by").references(() => users.id),
    notes: text("notes"),
  },
  (table) => [
    // Not explicitly listed in Database Constraints & Indexes, but every
    // other academy-scoped table in this file carries an index on
    // academy_id for "list this academy's rows" lookups (see
    // branches_academy_id_idx) — extended here by the same judgment call.
    index("academy_subscriptions_academy_id_idx").on(table.academyId),
    // Database Constraints & Indexes: "academy_subscriptions: ends_at >=
    // starts_at; trial_ends_at, when set, >= starts_at."
    check(
      "academy_subscriptions_ends_at_after_starts_at",
      sql`${table.endsAt} >= ${table.startsAt}`,
    ),
    check(
      "academy_subscriptions_trial_ends_at_after_starts_at",
      sql`${table.trialEndsAt} >= ${table.startsAt}`,
    ),
  ],
);

// Phase 1, Item 25. PLAN.md's exact column list (Phase 1 §2): "id,
// academy_id, subscription_id, amount_cents, currency, payment_method,
// payment_reference, evidence_file_ref nullable, received_at, recorded_by,
// verified_by, status, notes, created_at)" — deliberately no updated_at, no
// verified_at/rejected_at/reversed_at, and (unlike student_payments'
// reversed_payment_id self-FK, Phase 2) no linked-row reversal column:
// PLAN.md §6 states these rows are "append-only with a status field," so
// verify/reject/reverse all flip `status` in place on the same row rather
// than writing a new linked row. The exact moment/actor of a reject or
// reverse (as opposed to record/verify, which the row itself remembers via
// recorded_by/verified_by) lives on that action's audit_logs row instead
// (actor_user_id + created_at + the required `reason`) — this table's own
// columns are exactly PLAN.md's literal list, nothing added for symmetry
// with student_payments' richer reversal shape.
//
// status values (verify/reject/reverse workflow, DESIGN.md §8's
// /platform/payments row actions "Verify / Reject / Reverse"): a row is
// created "pending"; from pending it goes to "verified" (verifySubscriptionPayment,
// stamping verified_by) or "rejected" (rejectSubscriptionPayment, verified_by
// stays null); only a "verified" row can be reversed, to "reversed"
// (reverseSubscriptionPayment) — matching Phase 1 §6's renewSubscription
// precondition text "verify it is status = Verified and not reversed," which
// only makes sense if reversed is a distinct value a previously-verified row
// can move to. "rejected" and "reversed" are both terminal: PLAN.md never
// describes un-rejecting or re-verifying a payment. Lowercase snake_case to
// match every other status-like enum in this file.
export const subscriptionPaymentStatusEnum = pgEnum(
  "subscription_payment_status",
  ["pending", "verified", "rejected", "reversed"],
);

export const subscriptionPayments = pgTable(
  "subscription_payments",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => academySubscriptions.id),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    // Judgment call: unlike student_payments.method (Phase 2), which PLAN.md
    // gives an explicit exhaustive value list (`enum(cash, mobile_money,
    // bank_transfer)`), PLAN.md never enumerates concrete values for
    // subscription_payments' payment_method anywhere — the same reasoning
    // already applied to academies.type above (free text, not a pgEnum,
    // when PLAN.md doesn't give a closed value set). Recorded free-text by
    // whoever enters the payment (e.g. "bank_transfer", "mobile_money",
    // "cheque", "cash") rather than constrained to student_payments' set,
    // since a platform-level manual payment can arrive by methods an
    // academy's own students never use (e.g. an international wire).
    paymentMethod: text("payment_method").notNull(),
    paymentReference: text("payment_reference"),
    // Evidence upload is a future interface only (Cross-Cutting Architecture
    // Decisions — no lib/storage module exists yet this phase): stored as a
    // plain nullable file reference/key, not a real upload. Building actual
    // storage is out of scope for this item.
    evidenceFileRef: text("evidence_file_ref"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    verifiedBy: uuid("verified_by").references(() => users.id),
    status: subscriptionPaymentStatusEnum("status")
      .notNull()
      .default("pending"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Database Constraints & Indexes' explicit index list: "subscription_payments(subscription_id)".
    index("subscription_payments_subscription_id_idx").on(
      table.subscriptionId,
    ),
    // Not explicitly listed, but extended here by the same judgment call as
    // academy_subscriptions_academy_id_idx above — every academy-scoped
    // table in this file carries an academy_id lookup index.
    index("subscription_payments_academy_id_idx").on(table.academyId),
    // Non-negativity constraints: "All *_amount_cents columns: nonnegative,
    // except reversal/adjustment rows which are explicitly signed/linked" —
    // this table has no signed reversal row (reverse flips status in place,
    // per the comment above), so amount_cents is unconditionally nonnegative.
    check(
      "subscription_payments_amount_cents_nonnegative",
      sql`${table.amountCents} >= 0`,
    ),
  ],
);

// Phase 1, Item 29. PLAN.md's exact column list (Phase 1 §2): "id,
// academy_id, active_students_count, active_staff_count, branch_count,
// course_count, storage_used_bytes, calculated_at)".
//
// Row model — judgment call: PLAN.md's "Database Constraints & Indexes"
// section lists a unique constraint explicitly for every table that needs
// "one current row" semantics (e.g. academy_memberships' (user_id,
// academy_id)) but names none for academy_usage, and Phase 4 §"Reconciled
// write paths" describes usage as something that gets a "counter
// increment" on events like student enrollment — i.e. an existing row
// being mutated, not a fresh row appended per event. Despite that, this
// table is modeled the same way academy_subscriptions already is in this
// file (no unique-per-academy constraint, "current" = the newest row by
// its own timestamp column, see lib/academies/access-gate.ts's
// checkAcademyAccess "current subscription" lookup) rather than an
// upsert-in-place single row: recalculateUsage (lib/subscriptions/usage.ts)
// is a full, audited recomputation from source-of-truth counts, and
// keeping every recomputation as its own row gives the /platform/usage
// page an actual history of when usage was last (re)computed and what it
// was, for free, with no separate audit-log lookup — consistent with this
// codebase's general preference for append-only records over in-place
// mutation (e.g. subscription_payments' "append-only with a status field"
// rule). Future per-event counter increments (Phase 2+, e.g. student
// enrollment) can still land as a new row the same way; nothing here
// forecloses that.
//
// All five count/byte columns are nonnegative integers/bigint, matching
// subscription_plans' max_* sibling columns (max_storage_bytes bigint,
// mode: "number", for the same >2GB reasoning given there) — a negative
// usage figure has no meaning.
export const academyUsage = pgTable(
  "academy_usage",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    activeStudentsCount: integer("active_students_count").notNull().default(0),
    activeStaffCount: integer("active_staff_count").notNull().default(0),
    branchCount: integer("branch_count").notNull().default(0),
    courseCount: integer("course_count").notNull().default(0),
    storageUsedBytes: bigint("storage_used_bytes", { mode: "number" })
      .notNull()
      .default(0),
    calculatedAt: timestamp("calculated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Not explicitly listed in Database Constraints & Indexes, but every
    // other academy-scoped table in this file carries an academy_id lookup
    // index (see branches_academy_id_idx/academy_subscriptions_academy_id_idx)
    // — "latest row per academy" (the /platform/usage read path) is exactly
    // the query this serves, paired with calculated_at for the ordering.
    index("academy_usage_academy_id_calculated_at_idx").on(
      table.academyId,
      table.calculatedAt,
    ),
    check(
      "academy_usage_active_students_count_nonnegative",
      sql`${table.activeStudentsCount} >= 0`,
    ),
    check(
      "academy_usage_active_staff_count_nonnegative",
      sql`${table.activeStaffCount} >= 0`,
    ),
    check("academy_usage_branch_count_nonnegative", sql`${table.branchCount} >= 0`),
    check("academy_usage_course_count_nonnegative", sql`${table.courseCount} >= 0`),
    check(
      "academy_usage_storage_used_bytes_nonnegative",
      sql`${table.storageUsedBytes} >= 0`,
    ),
  ],
);

// Phase 1, Item 30. PLAN.md's exact column list (Phase 1 §2): "id,
// subscription_payment_id unique, academy_subscription_id, consumed_at,
// consumed_by" — "the mechanism that makes 'a verified payment can only
// fund one renewal, ever' a hard database guarantee rather than an
// application-logic promise" (PLAN.md's own words, quoted in the comment
// on subscription_payments above this one referencing "renewSubscription
// rule below"). One row per renewal ever performed: `renewSubscription`
// (lib/subscriptions/renew.ts) inserts exactly one of these, inside the
// same transaction that locks and validates the funding
// subscription_payments row, atomically with the academy_subscriptions
// update and the audit write — see that file's module comment for the
// full 7-step algorithm PLAN.md §6 specifies.
//
// subscriptionPaymentId is UNIQUE (not just indexed): this is the actual
// double-spend guard PLAN.md's renewSubscription rule depends on — "the
// table's unique constraint on subscription_payment_id makes a
// double-spend impossible even under a race — the second concurrent
// transaction's insert simply fails." renewSubscription also serializes
// concurrent calls earlier (locking the academy_subscriptions row, then
// the candidate subscription_payments row, both via SELECT ... FOR
// UPDATE) so in practice a racing second call is rejected cleanly before
// ever reaching this INSERT — but the unique constraint is the layer that
// makes the guarantee a real one, independent of the application code
// getting its locking order right.
//
// No `updated_at`/status column: like subscription_payments, this is an
// append-only fact table (a consumption, once recorded, is never edited
// or reversed here — PLAN.md's algorithm has no "un-consume" step;
// reversing the underlying payment via reverseSubscriptionPayment, a
// different item's action, does not touch this table).
export const subscriptionPaymentConsumptions = pgTable(
  "subscription_payment_consumptions",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    subscriptionPaymentId: uuid("subscription_payment_id")
      .notNull()
      .references(() => subscriptionPayments.id),
    academySubscriptionId: uuid("academy_subscription_id")
      .notNull()
      .references(() => academySubscriptions.id),
    consumedAt: timestamp("consumed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    consumedBy: uuid("consumed_by")
      .notNull()
      .references(() => users.id),
  },
  (table) => [
    // The double-spend guard itself — see the table-level comment above.
    uniqueIndex(
      "subscription_payment_consumptions_subscription_payment_id_unique",
    ).on(table.subscriptionPaymentId),
    // Not explicitly listed in Database Constraints & Indexes, but
    // extended here by the same judgment call as every other FK-scoped
    // lookup index in this file — "renewal history for this subscription"
    // is exactly the query the /platform/subscriptions page's history
    // view would run.
    index(
      "subscription_payment_consumptions_academy_subscription_id_idx",
    ).on(table.academySubscriptionId),
  ],
);

// Phase 2, Item 33. PLAN.md's exact column list (Phase 2 §2): "id,
// academy_id FK academies NOT NULL, user_id FK users NOT NULL,
// employee_number text nullable, full_name text NOT NULL, phone text NOT
// NULL, email text nullable, hire_date date nullable, status
// enum(active,archived) NOT NULL default active, created_at, updated_at;
// unique (academy_id, user_id); index (academy_id)."
//
// Deliberately no `role` column, even though academy_memberships.role
// (academyRoleEnum, above) exists and Item 35 is literally named
// "assignStaffRole": PLAN.md's own literal column list for staff_profiles
// has no role field, and role/system-access for a staff member is granted
// through their academy_memberships row, not duplicated here. A
// staff_profiles row models the *employment record* — who this person is
// as an employee (employee number, contact details, hire date) — a
// separate concept from academy_memberships, which grants a user a login
// and a role in a given academy. The two rows are linked only loosely (via
// user_id + academy_id, not a direct FK to each other) because PLAN.md
// never lists one; assignStaffRole (Item 35, not this item) is expected to
// operate on the caller's existing academy_memberships row for that
// user/academy. Flagging this here since it's the one place this item's
// brief asked to double-check the literal column list rather than assume
// symmetry with academy_memberships.
export const staffProfiles = pgTable(
  "staff_profiles",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    employeeNumber: text("employee_number"),
    fullName: text("full_name").notNull(),
    phone: text("phone").notNull(),
    email: text("email"),
    hireDate: date("hire_date"),
    // Reuses branchStatusEnum (active/archived) rather than declaring a new,
    // value-identical two-value enum. This isn't just a coincidental value
    // match: the Archive & Deactivation Rules table (below, further down
    // this file's conceptual source — see PLAN.md) lists "Staff" as its own
    // row with the exact same "archive, never delete, restorable"
    // active/archived semantics already modeled for "Branches" via
    // branchStatusEnum — the same lifecycle concept, just a different
    // entity. Contrast with membershipStatusEnum above, which deliberately
    // did NOT reuse this enum for a different reason: academy_memberships
    // isn't one of the Archive & Deactivation Rules entities at all, so
    // "archived" would have been the wrong word there. Judgment call/minor
    // naming quirk worth flagging: the underlying Postgres enum type stays
    // named "branch_status" even though it's now shared by a non-branch
    // table. Not renamed here (e.g. to a generic "archive_status") to avoid
    // an unrelated ALTER TYPE migration touching the already-shipped
    // `branches` table as a side effect of this item's schema addition.
    status: branchStatusEnum("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Database Constraints & Indexes doesn't restate this one (it lists
    // staff_branch_assignments' unique constraint but not this table's),
    // but Phase 2 §2's own literal column list for staff_profiles states
    // it directly: "unique (academy_id, user_id)" — one employment record
    // per user per academy.
    uniqueIndex("staff_profiles_academy_id_user_id_unique").on(
      table.academyId,
      table.userId,
    ),
    // Phase 2 §2: "index (academy_id)" — also explicitly repeated in the
    // consolidated Database Constraints & Indexes' index list
    // ("staff_profiles(academy_id)").
    index("staff_profiles_academy_id_idx").on(table.academyId),
  ],
);

// Phase 2, Item 33. PLAN.md's exact column list (Phase 2 §2): "id,
// academy_id FK NOT NULL, staff_profile_id FK staff_profiles NOT NULL,
// branch_id FK branches NOT NULL, created_at; unique
// (staff_profile_id, branch_id)."
//
// The consolidated Database Constraints & Indexes section spells this same
// constraint as "staff_branch_assignments: unique (staff_id, branch_id)" —
// a shorthand referring to the same staff_profile_id column Phase 2 §2's
// own table definition names explicitly (this table has no separate
// `staff_id` column; PLAN.md's own phase-section column lists are treated
// as the more authoritative, literal source everywhere else in this file,
// e.g. academy_subscriptions/academy_usage above, so the same judgment
// applies here).
export const staffBranchAssignments = pgTable(
  "staff_branch_assignments",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    staffProfileId: uuid("staff_profile_id")
      .notNull()
      .references(() => staffProfiles.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex(
      "staff_branch_assignments_staff_profile_id_branch_id_unique",
    ).on(table.staffProfileId, table.branchId),
  ],
);

// SEC-H-01 (SECURITY_AUDIT_PRE_DEPLOYMENT.md), migration
// drizzle/0045_staff_invitations.sql. LEGACY: staff are now created directly
// with a temporary password (lib/academies/staff.ts createStaff) and no new
// invitations are issued. Rows already pending can still be accepted until
// they expire or are cancelled (lib/academies/staff-invitations.ts); the
// table and its history are kept. The raw token was never stored — only its
// SHA-256 hash, like password_reset_tokens.
export const staffInvitationStatusEnum = pgEnum("staff_invitation_status", [
  "pending",
  "accepted",
  "revoked",
]);

export const staffInvitations = pgTable(
  "staff_invitations",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    /** Lower-cased; the only account that may accept. */
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull(),
    role: academyRoleEnum("role").notNull(),
    /** All-branch access granted by an owner (then branchIds is the Main Branch). */
    academyWide: boolean("academy_wide").notNull().default(false),
    /** Resolved and authorized when the invitation was created. */
    branchIds: uuid("branch_ids").array().notNull().default(sql`'{}'::uuid[]`),
    fullName: text("full_name").notNull(),
    phone: text("phone").notNull(),
    employeeNumber: text("employee_number"),
    hireDate: date("hire_date"),
    status: staffInvitationStatusEnum("status").notNull().default("pending"),
    invitedBy: uuid("invited_by")
      .notNull()
      .references(() => users.id),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedUserId: uuid("accepted_user_id").references(() => users.id),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("staff_invitations_token_hash_unique").on(table.tokenHash),
    // At most one open invitation per person per academy.
    uniqueIndex("staff_invitations_academy_email_pending_unique")
      .on(table.academyId, table.email)
      .where(sql`${table.status} = 'pending'`),
    index("staff_invitations_academy_status_idx").on(table.academyId, table.status),
    check("staff_invitations_email_lowercase", sql`${table.email} = lower(${table.email})`),
    check("staff_invitations_role_not_retired", sql`${table.role} not in ('admissions_officer', 'finance_officer')`),
    check(
      "staff_invitations_accepted_consistent",
      sql`(${table.status} = 'accepted') = (${table.acceptedAt} is not null and ${table.acceptedUserId} is not null)`,
    ),
  ],
);

// document_type's exhaustive value list is given directly in PLAN.md's
// Phase 2 §2 staff_documents column list — a closed set, unlike the
// judgment-call free-text fields elsewhere in this file (academies.type,
// subscription_payments.payment_method). Kept as its own pgEnum rather
// than shared with student_documents' similarly-named document_type
// column (a later, not-yet-built table in this same phase): the two value
// sets differ — student_documents is id_copy/certificate/other, this one
// additionally has "contract" — so they aren't the same enum and can't be
// merged without silently allowing "contract" on a student document.
export const staffDocumentTypeEnum = pgEnum("staff_document_type", [
  "id_copy",
  "certificate",
  "contract",
  "other",
]);

// Phase 2, Item 33. PLAN.md's exact column list (Phase 2 §2): "id,
// academy_id FK NOT NULL, staff_profile_id FK staff_profiles NOT NULL,
// document_type enum(id_copy,certificate,contract,other) NOT NULL,
// file_ref text NOT NULL, uploaded_by FK users NOT NULL, status
// enum(active,archived) NOT NULL default active, created_at; index
// (staff_profile_id)." No updated_at: unlike staff_profiles, PLAN.md's
// literal list for this table ends at created_at (matches the same
// "follow the literal list, don't assume symmetry with a sibling table"
// judgment already applied to academy_subscriptions above).
//
// file_ref is a plain nullable-free text reference, matching
// subscription_payments.evidenceFileRef's judgment call above: no
// lib/storage module exists yet, so this is an interface placeholder, not
// a real upload — building actual storage/upload handling is out of scope
// for this schema-only item (and belongs to uploadStaffDocument, Item
// 35/36, not built here).
//
// status reuses branchStatusEnum for the same reason as
// staffProfiles.status above: "Documents (staff/student)" is its own row
// in the Archive & Deactivation Rules table sharing the identical
// active/archived, "frees storage allowance on archive" lifecycle.
export const staffDocuments = pgTable(
  "staff_documents",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    staffProfileId: uuid("staff_profile_id")
      .notNull()
      .references(() => staffProfiles.id),
    documentType: staffDocumentTypeEnum("document_type").notNull(),
    fileRef: text("file_ref").notNull(),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    status: branchStatusEnum("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 2 §2: "index (staff_profile_id)".
    index("staff_documents_staff_profile_id_idx").on(table.staffProfileId),
  ],
);

// Phase 2, Item 37. PLAN.md's exact column list (Phase 2 §2): "id,
// academy_id FK academies NOT NULL, branch_id FK branches NOT NULL,
// student_number text NOT NULL, full_name text NOT NULL, date_of_birth date
// nullable, gender text nullable, phone text nullable, email text nullable,
// guardian_name text nullable, guardian_phone text nullable, status
// enum(active,archived) NOT NULL default active, created_by FK users NOT
// NULL, created_at, updated_at; unique (academy_id, student_number); index
// (academy_id), (branch_id)."
//
// gender is free text, not a pgEnum: PLAN.md never gives an exhaustive
// value list for it anywhere (unlike status, which is given directly as
// "enum(active,archived)") — the same judgment already applied to
// academies.type/subscription_payments.paymentMethod above.
//
// status reuses branchStatusEnum (active/archived) rather than a new
// student-specific enum, for the same reason staffProfiles.status did in
// Item 33: the Archive & Deactivation Rules table lists "Students" as its
// own row with the identical archive-never-delete/restorable/
// frees-allowance-slot semantics already modeled by branchStatusEnum for
// branches and reused for staff — the same lifecycle concept, just another
// entity, not a reason to fork a value-identical enum.
export const students = pgTable(
  "students",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    studentNumber: text("student_number").notNull(),
    fullName: text("full_name").notNull(),
    // The student's registration date, entered by staff ("Registration
    // date" on every form). Migration 0057 renamed it from date_of_birth:
    // staff had always used that field for this date, so the values stay.
    registrationDate: date("registration_date"),
    gender: text("gender"),
    phone: text("phone"),
    email: text("email"),
    guardianName: text("guardian_name"),
    guardianPhone: text("guardian_phone"),
    // Where the student lives: street or neighbourhood, and district.
    address: text("address"),
    district: text("district"),
    // Added for the Student List avatar column — a real R2 OBJECT KEY
    // (e.g. "academies/<id>/student-photos/<uuid>.jpg"), never a URL —
    // signed URLs expire, so the database must never contain one. Same
    // "Ref holds a key" convention as academies.logo_ref/books.cover_ref
    // (see lib/academies/academy-logo.ts's own module comment); managed
    // exclusively by lib/academies/students.ts's
    // confirmStudentPhotoUpload/removeStudentPhoto and
    // lib/academies/register-student.ts's registerStudent — never settable
    // via updateStudent's general field-resubmit path, since an
    // unvalidated string here could otherwise be used to request a signed
    // GET for an arbitrary R2 key. Deliberately its own column (not
    // reusing student_id_cards.photo_file_ref) — that one is scoped to a
    // specific issued card, gated by a separate permission
    // (academy.student_id_cards), is a plain pasted URL rather than a
    // verified upload, and a student can have zero, one, or many cards
    // over time, so it has no single canonical "this student's photo"
    // value the way this column does.
    profileImageRef: text("profile_image_ref"),
    // Migration 0057: why the student was registered without an enrollment
    // ("Don't enroll yet"), e.g. "Waiting for the March program". Shown on
    // the student's page and in Admissions while they are not enrolled.
    enrollmentNote: text("enrollment_note"),
    status: branchStatusEnum("status").notNull().default("active"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 2 §2 / Security considerations: "(academy_id, student_number)
    // uniqueness is a DB-level unique constraint" — student IDs are unique
    // within an academy and independent across academies (two academies can
    // both use STD-000001, per the Phase 2 acceptance criteria).
    uniqueIndex("students_academy_id_student_number_unique").on(
      table.academyId,
      table.studentNumber,
    ),
    // Phase 2 §2: "index (academy_id), (branch_id)".
    index("students_academy_id_idx").on(table.academyId),
    index("students_branch_id_idx").on(table.branchId),
  ],
);

// document_type's exhaustive value list is given directly in PLAN.md's
// Phase 2 §2 student_documents column list: id_copy/certificate/other — no
// "contract" (unlike staffDocumentTypeEnum above, which does have
// "contract"). Kept as its own pgEnum rather than reusing
// staffDocumentTypeEnum: the two value sets differ, so sharing one enum
// would silently let a student document be filed with a "contract" type
// that PLAN.md's own column list for this table never allows.
export const studentDocumentTypeEnum = pgEnum("student_document_type", [
  "id_copy",
  "certificate",
  "other",
]);

// Phase 2, Item 37. PLAN.md's exact column list (Phase 2 §2): "id,
// academy_id FK NOT NULL, student_id FK students NOT NULL, document_type
// enum(id_copy,certificate,other) NOT NULL, file_ref text NOT NULL,
// uploaded_by FK users NOT NULL, status enum(active,archived) NOT NULL
// default active, created_at; index (student_id)." No updated_at: PLAN.md's
// literal list ends at created_at, matching the same "follow the literal
// list, don't assume symmetry with a sibling table" judgment already
// applied to staffDocuments/academySubscriptions above.
//
// file_ref is a plain text reference, not a real upload — same
// interface-placeholder judgment call as staffDocuments.fileRef above (no
// lib/storage module exists yet; building actual storage/upload handling is
// out of scope for this schema-only item and belongs to
// uploadStudentDocument, a later item, not this one).
//
// status reuses branchStatusEnum for the same reason staffDocuments.status
// did: "Documents (staff/student)" is its own single row in the Archive &
// Deactivation Rules table, covering both staff and student documents under
// one identical active/archived lifecycle.
export const studentDocuments = pgTable(
  "student_documents",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    documentType: studentDocumentTypeEnum("document_type").notNull(),
    fileRef: text("file_ref").notNull(),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    status: branchStatusEnum("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 2 §2: "index (student_id)".
    index("student_documents_student_id_idx").on(table.studentId),
  ],
);

// Phase 2, Item 40. PLAN.md's exact column list (Phase 2 §2): "id,
// academy_id FK NOT NULL, student_id FK students NOT NULL, card_number text
// NOT NULL, photo_file_ref text nullable, issued_at timestamp NOT NULL,
// issued_by FK users NOT NULL, reprint_count integer NOT NULL default 0,
// status enum(active,archived) NOT NULL default active, created_at; unique
// card_number; index (student_id)." No updated_at: PLAN.md's literal list
// ends at created_at, matching the same "follow the literal list, don't
// assume symmetry with a sibling table" judgment already applied to
// staffDocuments/studentDocuments above.
//
// card_number's uniqueness is deliberately a single global unique index,
// not `(academy_id, card_number)` like students.studentNumber — Database
// Constraints & Indexes states this exactly ("student_id_cards.card_number
// unique", no academy qualifier, unlike the adjacent
// "students: (academy_id, student_number) unique" line right above it in
// that same list) and this item's own brief repeats it explicitly ("it's a
// single unique constraint, not per-academy"). lib/academies/id-cards.ts's
// generateCardNumber() retries on a 23505 from this index rather than
// pre-checking then inserting, the same race-safe pattern
// lib/academies/branches.ts's isUniqueViolation() documents.
//
// photoFileRef is a plain nullable text reference, not a real upload — same
// interface-placeholder judgment call as staffDocuments.fileRef/
// studentDocuments.fileRef above (no lib/storage module exists yet).
//
// status reuses branchStatusEnum for the same reason staffProfiles.status/
// students.status did: "Student ID cards" isn't its own line in the
// Archive & Deactivation Rules table, but the identical active/archived,
// never-hard-deleted lifecycle is the only one this codebase's schema
// convention uses anywhere status is a two-value enum, and reprinting a
// card (issueStudentIdCard again for the same student) is modeled as
// incrementing reprint_count on a fresh active row rather than archiving
// the old one — PLAN.md's brief for this item never describes an
// archive/void action for an individual card, so `status` exists here only
// for schema-convention consistency with every sibling table in this file,
// not because a later item is known to flip it.
export const studentIdCards = pgTable(
  "student_id_cards",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    cardNumber: text("card_number").notNull(),
    photoFileRef: text("photo_file_ref"),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull(),
    issuedBy: uuid("issued_by")
      .notNull()
      .references(() => users.id),
    reprintCount: integer("reprint_count").notNull().default(0),
    status: branchStatusEnum("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Database Constraints & Indexes: "student_id_cards.card_number unique"
    // — global, not scoped to academy_id (see the table-level comment above).
    uniqueIndex("student_id_cards_card_number_unique").on(table.cardNumber),
    // Phase 2 §2: "index (student_id)".
    index("student_id_cards_student_id_idx").on(table.studentId),
    check("student_id_cards_reprint_count_nonnegative", sql`${table.reprintCount} >= 0`),
  ],
);

// ===========================================================================
// Phase 3 — Training Operations
// ===========================================================================

// Phase 3, Item 43. PLAN.md's exact column list (Phase 3 §2): "id,
// academy_id FK NOT NULL, name text NOT NULL, description text nullable,
// status enum(active,archived) NOT NULL default active, created_at,
// updated_at; unique (academy_id, name))."
//
// status reuses branchStatusEnum (active/archived) rather than a new
// programs-specific enum — same convention as staffProfiles.status/
// students.status above: PLAN.md's phase intro line for this table group
// ("All tables above: status = archived ... is the only removal path")
// describes the identical archive-never-delete/restorable lifecycle
// branchStatusEnum already models, and PLAN.md's own column list gives
// `programs` the literal same two-value set, not a new one.
export const programs = pgTable(
  "programs",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    name: text("name").notNull(),
    description: text("description"),
    status: branchStatusEnum("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 3 §2: "unique (academy_id, name)".
    uniqueIndex("programs_academy_id_name_unique").on(table.academyId, table.name),
  ],
);

// Migration 0058. PDF documents for students, parents and staff
// (lib/academies/resources.ts). The file is in private object storage under
// `fileKey`. A null `programId` is a "General" document; a null
// `pageCount` means the browser could not read it from the PDF.
export const resources = pgTable(
  "resources",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    programId: uuid("program_id").references(() => programs.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    visibility: text("visibility").$type<"public" | "staff">().notNull(),
    /** Set exactly when `visibility` is "staff". */
    staffAudience: text("staff_audience").$type<"all" | "trainers" | "managers">(),
    fileKey: text("file_key").notNull(),
    fileSizeBytes: integer("file_size_bytes").notNull(),
    pageCount: integer("page_count"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("resources_file_key_unique").on(table.fileKey),
    index("resources_academy_created_idx").on(table.academyId, table.createdAt),
    index("resources_program_id_idx").on(table.programId),
    check(
      "resources_visibility_valid",
      sql`(${table.visibility} = 'public' AND ${table.staffAudience} IS NULL) OR (${table.visibility} = 'staff' AND ${table.staffAudience} IS NOT NULL AND ${table.staffAudience} IN ('all', 'trainers', 'managers'))`,
    ),
    check("resources_file_size_positive", sql`${table.fileSizeBytes} > 0`),
    check("resources_page_count_positive", sql`${table.pageCount} IS NULL OR ${table.pageCount} > 0`),
  ],
);

// Phase 3, Item 43. PLAN.md's exact column list (Phase 3 §2): "id,
// academy_id FK NOT NULL, program_id FK programs NOT NULL, name text NOT
// NULL, code text nullable, description text nullable, duration_weeks
// integer nullable, status enum(active,archived) NOT NULL default active,
// created_at, updated_at; unique (academy_id, name); index (program_id))."
//
// courses are academy-wide, like programs — no branch_id column (only
// `batches`, below, is branch-scoped; see this item's own brief).
// status reuses branchStatusEnum for the same reason programs.status does.
export const courses = pgTable(
  "courses",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    programId: uuid("program_id")
      .notNull()
      .references(() => programs.id),
    name: text("name").notNull(),
    code: text("code"),
    description: text("description"),
    durationWeeks: integer("duration_weeks"),
    status: branchStatusEnum("status").notNull().default("active"),
    // Simple course/enrollment model extension (post-LMS-revert) — a
    // course-level schedule window, distinct from (and independent of)
    // batches.start_date/end_date: a batch is one scheduled *offering* of a
    // course (an academy may run several cohorts of the same course), while
    // these two columns represent the course's own overall dates as shown
    // on its admin summary card. Nullable: existing courses predate this
    // column and have no meaningful default; new/edited courses are
    // expected to set both via the course form, but the DB does not force
    // it (same nullable-with-encouraged-UI-requirement convention as every
    // other optional business field in this table, e.g. description/code).
    startDate: date("start_date"),
    endDate: date("end_date"),
    // Plain externally-hosted-URL text field — same convention as
    // academies.logoRef / student_id_cards.photoFileRef (no real upload
    // pipeline anywhere in this codebase; a course image is just a URL the
    // admin pastes in, rendered via a plain <img>).
    imageRef: text("image_ref"),
    // Reuses the existing staff/instructor identity (staffProfiles) rather
    // than inventing a separate "instructor" concept — instructor
    // assignment already exists at the *batch* level
    // (batch_trainer_assignments), but this is the course's own single
    // primary-instructor field for the simplified admin summary view the
    // client asked for ("Instructor: Ahmed" on the course card). Nullable —
    // a course may not have an instructor assigned yet.
    instructorId: uuid("instructor_id").references(() => staffProfiles.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 3 §2: "unique (academy_id, name)".
    uniqueIndex("courses_academy_id_name_unique").on(table.academyId, table.name),
    // Phase 3 §2: "index (program_id)".
    index("courses_program_id_idx").on(table.programId),
  ],
);

// Phase 3, Item 43. PLAN.md's exact column list (Phase 3 §2): "id,
// academy_id FK NOT NULL, branch_id FK branches NOT NULL, course_id FK
// courses NOT NULL, name text NOT NULL, code text NOT NULL, start_date date
// NOT NULL, end_date date nullable, status
// enum(planned,active,completed,archived) NOT NULL default planned,
// created_at, updated_at; unique (academy_id, code); index (course_id),
// (branch_id))."
//
// status is a new 4-value enum (planned/active/completed/archived) — no
// existing enum in this file matches that set (branchStatusEnum is only
// active/archived), per this item's own brief.
export const batchStatusEnum = pgEnum("batch_status", [
  "planned",
  "active",
  "completed",
  "archived",
]);

export const batches = pgTable(
  "batches",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id),
    // Migration 0049: set for a PROGRAM-BASED batch (its courses were taken
    // from this program); null for a course-based batch (courses picked one
    // by one). Program students enroll against a program-based batch.
    programId: uuid("program_id").references(() => programs.id),
    name: text("name").notNull(),
    code: text("code").notNull(),
    // LEGACY (migration 0050): a batch no longer has an overall start or end
    // date — only its courses do (batch_courses.start_date/end_date). Kept
    // nullable so existing rows keep their old values; never written or shown.
    startDate: date("start_date"),
    endDate: date("end_date"),
    status: batchStatusEnum("status").notNull().default("planned"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 3 §2: "unique (academy_id, code)".
    uniqueIndex("batches_academy_id_code_unique").on(table.academyId, table.code),
    // Phase 3 §2: "index (course_id), (branch_id)".
    index("batches_course_id_idx").on(table.courseId),
    index("batches_branch_id_idx").on(table.branchId),
  ],
);

// Phase 3, Item 44. PLAN.md's exact column list (Phase 3 §2): "id,
// academy_id FK NOT NULL, batch_id FK batches NOT NULL, staff_profile_id FK
// staff_profiles NOT NULL, assigned_at timestamp NOT NULL, status
// enum(active,removed) NOT NULL default active, created_at; unique
// (batch_id, staff_profile_id))."
//
// status reuses membershipStatusEnum (active/removed) rather than a new
// value-identical enum: PLAN.md's own literal value list for this column
// (active/removed) is exactly membershipStatusEnum's existing two values,
// and "a trainer's assignment to a batch was removed" is the same
// active/removed lifecycle concept academyMemberships already models — not
// the archive/archived lifecycle branchStatusEnum covers for the entities
// in the Archive & Deactivation Rules table (batch_trainer_assignments is
// not one of those; Item 44's own brief confirms membershipStatusEnum "can
// be reused verbatim... same convention Phase 2 used repeatedly").
//
// The unique constraint is a PLAIN (batch_id, staff_profile_id) index, not
// partial/status-scoped — deliberately different from batch_enrollments
// below, whose brief explicitly calls out "unique (student_id, batch_id)
// for active enrollment" (a partial index). No such "for active" qualifier
// appears anywhere in PLAN.md for this table, so re-assigning a previously
// "removed" trainer to the same batch is modeled as reactivating the same
// row in place (flipping status back to "active"), not inserting a second
// row — see lib/academies/batch-assignments.ts's assignTrainerToBatch.
// A batch runs one or more courses (Review Summary "Batches hold several
// courses"). `batch_courses` is the authoritative list; `batches.course_id`
// is kept as the batch's primary (first) course so existing rows and any
// reader that still needs a single course keep working, and is kept in
// sync by lib/academies/batches.ts. Enrollments, timetable entries and
// exams name their course and reference (batch_id, course_id) here, so a
// row can only name a course that belongs to its batch, and a course can't
// be removed from a batch while anything still uses it there.
export const batchCourses = pgTable(
  "batch_courses",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id),
    // Migration 0048: this course's own schedule inside the batch,
    // independent of the batch's overall start_date/end_date. Nullable:
    // rows created before 0048 (and courses whose dates aren't set yet)
    // have none, and the app shows "Not set" rather than inventing one.
    startDate: date("start_date"),
    endDate: date("end_date"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "batch_courses_end_date_not_before_start_date",
      sql`${table.endDate} IS NULL OR ${table.startDate} IS NULL OR ${table.endDate} >= ${table.startDate}`,
    ),
    uniqueIndex("batch_courses_batch_id_course_id_unique").on(table.batchId, table.courseId),
    index("batch_courses_academy_id_idx").on(table.academyId),
    index("batch_courses_course_id_idx").on(table.courseId),
  ],
);

export const batchTrainerAssignments = pgTable(
  "batch_trainer_assignments",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    staffProfileId: uuid("staff_profile_id")
      .notNull()
      .references(() => staffProfiles.id),
    assignedAt: timestamp("assigned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    status: membershipStatusEnum("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("batch_trainer_assignments_batch_id_staff_profile_id_unique").on(
      table.batchId,
      table.staffProfileId,
    ),
  ],
);

// Phase 3, Item 44. PLAN.md's exact column list (Phase 3 §2): "id,
// academy_id FK NOT NULL, batch_id FK batches NOT NULL, student_id FK
// students NOT NULL, enrolled_at timestamp NOT NULL, status
// enum(active,withdrawn,completed) NOT NULL default active, created_at;
// unique (student_id, batch_id) for active enrollment, per Database
// Constraints & Indexes; index (academy_id, student_id))."
//
// status is a new 3-value set (active/withdrawn/completed) — no existing
// enum in this file matches it (membershipStatusEnum is only
// active/removed; batchStatusEnum's four values don't fit either), per this
// item's own brief.
//
// The "unique (student_id, batch_id) for active enrollment" wording
// (repeated verbatim in the consolidated Database Constraints & Indexes
// section, line "batch_enrollments: unique (student_id, batch_id) for
// active enrollments") is a genuine partial unique index — WHERE
// status = 'active' — not a plain table-wide unique constraint: a withdrawn
// enrollment must not block the same student from being enrolled in the
// same batch again later (explicitly required by this item's test list).
// drizzle-kit 0.31.10 supports a partial index via the builder's `.where()`
// (verified against node_modules/drizzle-orm/pg-core/indexes.d.ts —
// `IndexBuilder.where(condition: SQL)`), so this one, unlike grade_bands'
// exclusion constraint, IS fully expressible declaratively here — no
// hand-appended migration SQL needed.
export const batchEnrollmentStatusEnum = pgEnum("batch_enrollment_status", [
  "active",
  "withdrawn",
  "completed",
]);

/** Migration 0057: "full" = free, "partial" = part of the fee waived. */
export const SCHOLARSHIP_KINDS = ["full", "partial"] as const;
export type ScholarshipKind = (typeof SCHOLARSHIP_KINDS)[number];
/** What staff can choose for a new enrollment or a fee change. Partial
 * scholarships were removed from the product (2026-12-10): part of a fee
 * off is entered as a discount. "partial" stays valid in the database for
 * rows saved before and is still shown, but is never written again. */
export const SELECTABLE_SCHOLARSHIP_KINDS = ["full"] as const;

export const batchEnrollments = pgTable(
  "batch_enrollments",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    // The course of the batch this enrollment is for (a student enrolls in
    // the courses they take, not the whole batch).
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    status: batchEnrollmentStatusEnum("status").notNull().default("active"),
    // Migration 0049: set when this course enrollment is an ACADEMIC part of
    // a complete program enrollment. Such a row never has its own fee
    // schedule or fee periods (the program enrollment carries the one
    // program fee); it exists for course dates, exams, results, certificates.
    programEnrollmentId: uuid("program_enrollment_id").references((): AnyPgColumn => programEnrollments.id),
    // Migration 0057: a scholarship on this course's fee. "full" = free (no
    // fee schedule, nothing is ever due); "partial" = the schedule's
    // discount is a scholarship. null = none. Never set on a program course
    // (the program enrollment carries it).
    scholarship: text("scholarship").$type<ScholarshipKind>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("batch_enrollments_scholarship_valid", sql`${table.scholarship} IS NULL OR ${table.scholarship} IN ('full', 'partial')`),
    uniqueIndex("batch_enrollments_student_batch_course_active_unique")
      .on(table.studentId, table.batchId, table.courseId)
      .where(sql`${table.status} = 'active'`),
    foreignKey({
      name: "batch_enrollments_batch_course_fk",
      columns: [table.batchId, table.courseId],
      foreignColumns: [batchCourses.batchId, batchCourses.courseId],
    }),
    // Phase 3 §2: "index (academy_id, student_id)".
    index("batch_enrollments_academy_id_student_id_idx").on(
      table.academyId,
      table.studentId,
    ),
  ],
);

// Migration 0049 — a student's enrollment in a COMPLETE PROGRAM (e.g. Full
// Stack Development), through one program-based batch. The program fee is
// billed once, against THIS row (enrollment_fee_schedules / fee_periods
// .program_enrollment_id), never per included course. The included courses
// are batch_enrollments rows pointing back here (program_enrollment_id),
// purely academic.
export const programEnrollments = pgTable(
  "program_enrollments",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    programId: uuid("program_id")
      .notNull()
      .references(() => programs.id),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    status: batchEnrollmentStatusEnum("status").notNull().default("active"),
    // Migration 0057: same meaning as batch_enrollments.scholarship, for the
    // one program fee.
    scholarship: text("scholarship").$type<ScholarshipKind>(),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("program_enrollments_scholarship_valid", sql`${table.scholarship} IS NULL OR ${table.scholarship} IN ('full', 'partial')`),
    // One active enrollment per student per program.
    uniqueIndex("program_enrollments_student_program_active_unique")
      .on(table.studentId, table.programId)
      .where(sql`${table.status} = 'active'`),
    index("program_enrollments_academy_id_student_id_idx").on(table.academyId, table.studentId),
    index("program_enrollments_batch_id_idx").on(table.batchId),
  ],
);

// Phase 3, Item 45. PLAN.md's exact column list (Phase 3 §2): "id,
// academy_id FK NOT NULL, branch_id FK branches NOT NULL, batch_id FK
// batches NOT NULL, day_of_week enum(mon,tue,wed,thu,fri,sat,sun) NOT NULL,
// start_time time NOT NULL, end_time time NOT NULL, room text nullable,
// trainer_staff_profile_id FK staff_profiles nullable, created_at,
// updated_at; check end_time > start_time; no attendance/check-in column
// exists on this table or anywhere else — Decision #21)."
//
// CRITICAL — Decision #21 (PLAN.md, searched verbatim): no attendance/
// check-in concept anywhere. This table has no such column by design, and
// none should ever be added to it or to any sibling table in this phase.
//
// day_of_week's exhaustive value list is given directly in PLAN.md's
// column list (mon..sun) — a closed set, so a real pgEnum, not free text.
export const dayOfWeekEnum = pgEnum("day_of_week", [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
]);

export const timetables = pgTable(
  "timetables",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    // The batch course this class teaches.
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id),
    dayOfWeek: dayOfWeekEnum("day_of_week").notNull(),
    // PLAN.md gives these as bare `time` columns (no timezone) — a weekly
    // recurring slot ("every Monday 09:00–10:00") is wall-clock time at the
    // branch's location, not an instant, unlike every `timestamp` column
    // elsewhere in this file (all declared `{ withTimezone: true }`).
    // drizzle-orm's pg-core `time()` builder maps directly to Postgres
    // `time` (no timezone) by default.
    startTime: time("start_time").notNull(),
    endTime: time("end_time").notNull(),
    room: text("room"),
    trainerStaffProfileId: uuid("trainer_staff_profile_id").references(
      () => staffProfiles.id,
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("timetables_academy_id_idx").on(table.academyId),
    index("timetables_branch_id_idx").on(table.branchId),
    index("timetables_batch_id_idx").on(table.batchId),
    foreignKey({
      name: "timetables_batch_course_fk",
      columns: [table.batchId, table.courseId],
      foreignColumns: [batchCourses.batchId, batchCourses.courseId],
    }),
    // PLAN.md §2: "check end_time > start_time".
    check("timetables_end_time_after_start_time", sql`${table.endTime} > ${table.startTime}`),
  ],
);

// Phase 3, Item 46. PLAN.md's exact column list (Phase 3 §2): "id,
// academy_id FK NOT NULL, name text NOT NULL, status
// enum(draft,pending_approval,approved,active,retired) NOT NULL default
// draft, created_by FK users NOT NULL, approved_by FK users nullable,
// approved_at timestamp nullable, activated_at timestamp nullable,
// retired_at timestamp nullable, created_at, updated_at; index
// (academy_id, status))."
//
// The full Draft -> Pending Approval -> Approved -> Active/Retired
// approval FLOW (submitGradeConfigForApproval/approveGradeConfig) is a
// later item, not this one — this item only builds the schema + the
// exclusion-constraint validation + plain-CRUD createGradeConfiguration/
// updateGradeBands in `draft` status (see lib/academies/
// grade-configurations.ts's module comment).
export const gradeConfigurationStatusEnum = pgEnum("grade_configuration_status", [
  "draft",
  "pending_approval",
  "approved",
  "active",
  "retired",
]);

export const gradeConfigurations = pgTable(
  "grade_configurations",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    name: text("name").notNull(),
    status: gradeConfigurationStatusEnum("status").notNull().default("draft"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 3 §2: "index (academy_id, status)".
    index("grade_configurations_academy_id_status_idx").on(table.academyId, table.status),
  ],
);

// Phase 3, Item 46. PLAN.md's exact column list (Phase 3 §2): "id,
// grade_configuration_id FK grade_configurations NOT NULL, label text NOT
// NULL, min_mark numeric NOT NULL, max_mark numeric NOT NULL, is_pass
// boolean NOT NULL, created_at; check max_mark >= min_mark; exclusion
// constraint via btree_gist on (grade_configuration_id,
// numrange(min_mark, max_mark)) — mandatory on every configuration
// regardless of status, not just active ones."
//
// IMPORTANT — read before touching this table: the no-overlap guarantee
// for grade bands within a configuration is NOT fully expressed by this
// Drizzle table definition. drizzle-orm 0.45.2 / drizzle-kit 0.31.10 have
// no declarative builder for a Postgres `EXCLUDE USING gist` constraint
// (verified: no `ExcludeConstraint`/"EXCLUDE USING" API anywhere in
// node_modules/drizzle-orm or drizzle-kit) — only `check()`/`uniqueIndex()`
// are supported, neither of which can express "no two rows for the same
// grade_configuration_id may have overlapping numeric ranges." The `check`
// constraint below (max_mark >= min_mark) IS fully expressed here, but the
// exclusion constraint itself was hand-appended to the generated migration
// SQL file (drizzle/0013_*.sql — see that file's trailing statements) as:
//   CREATE EXTENSION IF NOT EXISTS btree_gist;
//   ALTER TABLE grade_bands ADD CONSTRAINT grade_bands_no_overlap
//     EXCLUDE USING gist (grade_configuration_id WITH =, numrange(min_mark, max_mark) WITH &&);
// A future `db:generate` run will NOT know this constraint exists (it's
// invisible to drizzle-kit's introspection of this schema.ts file), so
// do not be surprised if a later diff doesn't mention it — check the
// database/migration SQL directly, not this file alone, when reasoning
// about grade_bands' actual constraints.
export const gradeBands = pgTable(
  "grade_bands",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    gradeConfigurationId: uuid("grade_configuration_id")
      .notNull()
      .references(() => gradeConfigurations.id),
    label: text("label").notNull(),
    minMark: numeric("min_mark").notNull(),
    maxMark: numeric("max_mark").notNull(),
    isPass: boolean("is_pass").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("grade_bands_max_mark_gte_min_mark", sql`${table.maxMark} >= ${table.minMark}`),
  ],
);

// Phase 3, Item 50a. PLAN.md's exact column list (Phase 3 §2): "id,
// academy_id FK academies NOT NULL, entity_type
// enum(result,grade_configuration,expense,student_payment) NOT NULL,
// entity_id uuid NOT NULL, requested_by FK users NOT NULL, status
// enum(pending,approved,rejected) NOT NULL default pending, reason text
// nullable, decided_by FK users nullable, decided_at timestamp nullable,
// created_at; index (entity_type, entity_id), (academy_id, status))."
//
// Single reusable table for the whole app's approval workflow (Cross-
// Cutting Architecture Decisions: "single reusable approval_requests
// table, introduced in Phase 3 (results/grades) and reused in Phase 4
// (finance)") — entity_type's value list includes `expense`/
// `student_payment` now even though neither is used until Phase 4, per
// PLAN.md's own literal column list for this table (not scope creep: the
// enum values are schema, not behavior — no Phase 4 logic is built here).
//
// entity_id is a bare polymorphic uuid with deliberately NO foreign key:
// it points at a different table depending on entity_type
// (exam_results/grade_configurations this phase, expense_records/
// student_payments in Phase 4) — a single FK target isn't possible, and
// PLAN.md's column list itself gives entity_id no FK reference (contrast
// with every other *_id column on this table, which are all FKs).
export const approvalRequestEntityTypeEnum = pgEnum("approval_request_entity_type", [
  "result",
  "grade_configuration",
  "expense",
  "student_payment",
]);

export const approvalRequestStatusEnum = pgEnum("approval_request_status", [
  "pending",
  "approved",
  "rejected",
]);

export const approvalRequests = pgTable(
  "approval_requests",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    entityType: approvalRequestEntityTypeEnum("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id),
    status: approvalRequestStatusEnum("status").notNull().default("pending"),
    reason: text("reason"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 3 §2: "index (entity_type, entity_id), (academy_id, status)".
    index("approval_requests_entity_type_entity_id_idx").on(
      table.entityType,
      table.entityId,
    ),
    index("approval_requests_academy_id_status_idx").on(table.academyId, table.status),
  ],
);

// Phase 3, Item 48. PLAN.md's exact column list (Phase 3 §2): "id,
// academy_id FK NOT NULL, batch_id FK batches NOT NULL, name text NOT NULL,
// max_marks numeric NOT NULL, exam_date date nullable, status
// enum(scheduled,marks_entry,completed,archived) NOT NULL default
// scheduled, created_at, updated_at; index (batch_id))."
//
// max_marks nonnegativity: not explicitly stated by PLAN.md for this table
// (unlike e.g. subscription_plans' max_* columns), but added here by the
// same judgment call already applied to every other numeric allowance/limit
// column in this file (see subscription_plans' comment) — a negative
// max_marks has no meaning and would silently break enterMarks'
// marks_obtained-vs-max_marks range check (lib/academies/exams.ts) if it
// ever got past the Zod layer via a direct DB write.
export const examStatusEnum = pgEnum("exam_status", [
  "scheduled",
  "marks_entry",
  "completed",
  "archived",
]);

export const exams = pgTable(
  "exams",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    // The batch course this exam is for.
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id),
    name: text("name").notNull(),
    maxMarks: numeric("max_marks").notNull(),
    examDate: date("exam_date"),
    status: examStatusEnum("status").notNull().default("scheduled"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 3 §2: "index (batch_id)".
    index("exams_batch_id_idx").on(table.batchId),
    foreignKey({
      name: "exams_batch_course_fk",
      columns: [table.batchId, table.courseId],
      foreignColumns: [batchCourses.batchId, batchCourses.courseId],
    }),
    check("exams_max_marks_nonnegative", sql`${table.maxMarks} >= 0`),
  ],
);

// Phase 3, Item 48. PLAN.md's exact column list (Phase 3 §2): "id,
// academy_id FK NOT NULL, exam_id FK exams NOT NULL, student_id FK students
// NOT NULL, batch_id FK batches NOT NULL — denormalized, required for the
// Phase 5 certificate-eligibility query — marks_obtained numeric nullable,
// grade_configuration_id FK grade_configurations NOT NULL (snapshotted at
// publish time, never updated after), grade_band_label text nullable
// (snapshotted), pass_fail enum(pending,pass,fail) NOT NULL default
// pending, status enum(draft,marks_entered,submitted,under_review,approved,
// rejected,published) NOT NULL default draft, entered_by FK users NOT
// NULL, submitted_at timestamp nullable, approved_by FK users nullable,
// approved_at timestamp nullable, published_at timestamp nullable,
// created_at, updated_at; unique (exam_id, student_id); index
// (academy_id, batch_id), (student_id))."
//
// ---------------------------------------------------------------------
// CRITICAL — grade_configuration_id timing (Item 48's own judgment call,
// documented here since it directly constrains what Item 49 must do)
// ---------------------------------------------------------------------
// This column is NOT NULL, yet PLAN.md's own comment on it says it is
// "snapshotted at publish time, never updated after" — and publish
// (publishResults) is Item 49, not this one. The Result Lifecycle table
// (PLAN.md, Lifecycle & State-Transition Tables) resolves this: the FIRST
// row this table ever gets is written by `createExam` itself ("— -> Draft
// | createExam implicitly creates a Draft exam_results row per enrolled
// student | system, on exam creation"), not by `enterMarks`. Since the
// column is NOT NULL, `createExam` (lib/academies/exams.ts) must therefore
// populate it at that same moment — it sets it to the academy's currently
// `active` grade_configuration (a hard precondition: createExam refuses
// with an explicit error if the academy has none), NOT a value enterMarks
// invents later. This is a *working/placeholder* value, not the true
// snapshot: nothing in this column is immutable until `Published` (see the
// "Immutable fields once Published" note right after that lifecycle table),
// so Item 49's publishResults is still free — and, per that same
// "snapshotted at publish time" wording, still REQUIRED — to overwrite it
// with whatever configuration is active at the actual moment of publish
// before locking it. `enterMarks` (Draft -> Marks Entered) never touches
// this column for a pre-existing row; the one exception is the late-
// enrollment edge case documented on `enterMarks` itself (lib/academies/
// exams.ts), where a student enrolled after `createExam` already ran has no
// row yet — `enterMarks` inserts one there and, needing the same NOT NULL
// value, applies the identical "academy's current active configuration,
// hard precondition" rule createExam already uses.
//
// pass_fail/grade_band_label are deliberately left at their defaults
// (`pending`/`null`) by both createExam and enterMarks — PLAN.md's own
// default for pass_fail is `pending`, and evaluating marks_obtained against
// grade_bands is described as part of the publish/approval machinery (Item
// 49), not marks entry. Out of this item's scope by design.
export const examResultPassFailEnum = pgEnum("exam_result_pass_fail", [
  "pending",
  "pass",
  "fail",
]);

export const examResultStatusEnum = pgEnum("exam_result_status", [
  "draft",
  "marks_entered",
  "submitted",
  "under_review",
  "approved",
  "rejected",
  "published",
]);

export const examResults = pgTable(
  "exam_results",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    examId: uuid("exam_id")
      .notNull()
      .references(() => exams.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    // Denormalized from the exam's own batch_id — PLAN.md's own words:
    // "required for the Phase 5 certificate-eligibility query" (that later
    // query needs "does this (student_id, batch_id) have a Published pass
    // result" without joining through exams at all).
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    marksObtained: numeric("marks_obtained"),
    gradeConfigurationId: uuid("grade_configuration_id")
      .notNull()
      .references(() => gradeConfigurations.id),
    gradeBandLabel: text("grade_band_label"),
    passFail: examResultPassFailEnum("pass_fail").notNull().default("pending"),
    status: examResultStatusEnum("status").notNull().default("draft"),
    enteredBy: uuid("entered_by")
      .notNull()
      .references(() => users.id),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 3 §2: "unique (exam_id, student_id)".
    uniqueIndex("exam_results_exam_id_student_id_unique").on(
      table.examId,
      table.studentId,
    ),
    // Phase 3 §2: "index (academy_id, batch_id), (student_id)".
    index("exam_results_academy_id_batch_id_idx").on(table.academyId, table.batchId),
    index("exam_results_student_id_idx").on(table.studentId),
    // Not stated explicitly by PLAN.md for this column, but added here by
    // the same nonnegativity judgment call as exams.max_marks above — a
    // negative marks_obtained has no meaning. The complementary
    // "marks_obtained <= exam.max_marks" rule is NOT expressed as a DB
    // constraint (a cross-table check needs a trigger, not a plain `check`
    // builder) — it's enforced in application logic by
    // lib/academies/exams.ts's `enterMarks`, documented there.
    check("exam_results_marks_obtained_nonnegative", sql`${table.marksObtained} >= 0`),
  ],
);

// Phase 3, Item 50b. PLAN.md's exact column list (Phase 3 §2): "id,
// academy_id FK NOT NULL, original_result_id FK exam_results NOT NULL,
// requested_by FK users NOT NULL, reason text NOT NULL,
// proposed_marks_obtained numeric nullable, status
// enum(requested,approved,rejected,applied) NOT NULL default requested,
// decided_by FK users nullable, decided_at timestamp nullable, applied_at
// timestamp nullable, created_at; index (original_result_id)."
//
// ---------------------------------------------------------------------
// Conceptual "Correction Requested" state — NOT a new exam_results.status
// value
// ---------------------------------------------------------------------
// The Result Lifecycle table's "Published -> Correction Requested" row
// might read as if exam_results.status needs a new enum member, but
// examResultStatusEnum's literal column list (see the comment on
// `examResults` above) never changes — "Correction Requested" is derived
// at read time from "does this result have a `result_corrections` row with
// status = 'requested'", not a status this table's own enum stores. The
// underlying exam_results row stays `status = "published"` throughout the
// whole correction process (request -> decide -> apply); only this table's
// own `status` column moves through requested/approved/rejected/applied.
// See lib/academies/result-corrections.ts's module comment for the full
// reasoning, including how this integrates with `approval_requests`
// (Item 50a) despite that table's entity_type enum having no
// "result_correction" value of its own.
export const resultCorrectionStatusEnum = pgEnum("result_correction_status", [
  "requested",
  "approved",
  "rejected",
  "applied",
]);

export const resultCorrections = pgTable(
  "result_corrections",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    originalResultId: uuid("original_result_id")
      .notNull()
      .references(() => examResults.id),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id),
    reason: text("reason").notNull(),
    proposedMarksObtained: numeric("proposed_marks_obtained"),
    status: resultCorrectionStatusEnum("status").notNull().default("requested"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 3 §2: "index (original_result_id)".
    index("result_corrections_original_result_id_idx").on(table.originalResultId),
    // Not stated explicitly by PLAN.md for this column, but the same
    // nonnegativity judgment call as exam_results.marks_obtained above —
    // applied consistently since a proposed correction is still a mark.
    check(
      "result_corrections_proposed_marks_obtained_nonnegative",
      sql`${table.proposedMarksObtained} >= 0`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Phase 4 — Finance (Item 51: student_charges/student_payments/receipts;
// Item 53: income_records/expense_records). PLAN.md Phase 4 §2's exact
// column lists are quoted on each table below. None of these five tables is
// ever hard-deleted (Phase 4 §6/§9, Database Constraints & Indexes'
// deletion-behavior note) — every status column below is append-only/status-
// driven, and every "reversed"/self-FK column here is declared but the
// reversal action itself (reverseTransaction/adjustTransaction) is Item 54
// (Wave 2), not built by this wave.
// ---------------------------------------------------------------------------

// PLAN.md Phase 4 §2: "student_charges ... status enum(open,partially_paid,
// paid,cancelled) NOT NULL default open." The Finance Lifecycle table
// (Lifecycle & State-Transition Tables, Phase 4) derives partially_paid/paid
// automatically from approved student_payments totals (a side effect of
// approveStudentPayment, Item 52 — not built by this wave); cancelled is
// reachable only from open/partially_paid, reason required, never from paid.
export const studentChargeStatusEnum = pgEnum("student_charge_status", [
  "open",
  "partially_paid",
  "paid",
  "cancelled",
]);

export const studentCharges = pgTable(
  "student_charges",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    description: text("description").notNull(),
    amountCents: integer("amount_cents").notNull(),
    // PLAN.md: "currency text NOT NULL default academy's default_currency."
    // That default is a per-academy value (academies.default_currency), not
    // a fixed literal a DB column default can express — so this column has
    // no DB-level default and lib/academies/student-payments.ts's
    // createStudentCharge resolves it from the academy row itself whenever
    // the caller doesn't supply one explicitly, same judgment call already
    // documented for the analogous problem elsewhere in this file
    // (studentIdCards-style per-academy defaults).
    currency: text("currency").notNull(),
    dueDate: date("due_date"),
    status: studentChargeStatusEnum("status").notNull().default("open"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 4 §2: "index (student_id)".
    index("student_charges_student_id_idx").on(table.studentId),
    // Not explicitly listed for this table, but every academy-scoped table
    // elsewhere in this file carries an academy_id lookup index — same
    // judgment call as e.g. subscription_payments_academy_id_idx.
    index("student_charges_academy_id_idx").on(table.academyId),
    check("student_charges_amount_cents_nonnegative", sql`${table.amountCents} >= 0`),
  ],
);

// PLAN.md Phase 4 §2: "student_payments ... status
// enum(pending_approval,approved,rejected,reversed) NOT NULL default
// pending_approval." method is a genuinely closed set given literally by
// PLAN.md ("cash,mobile_money,bank_transfer" — unlike
// subscription_payments.payment_method, which PLAN.md never enumerates), so
// this is a real pgEnum, not free text.
export const studentPaymentMethodEnum = pgEnum("student_payment_method", [
  "cash",
  "mobile_money",
  "bank_transfer",
]);

export const studentPaymentStatusEnum = pgEnum("student_payment_status", [
  "pending_approval",
  "approved",
  "rejected",
  "reversed",
]);

export const studentPayments = pgTable(
  "student_payments",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    chargeId: uuid("charge_id").references(() => studentCharges.id),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    method: studentPaymentMethodEnum("method").notNull(),
    reference: text("reference"),
    // Distinct from `reference` (a transaction/reference number) — free-form
    // staff notes, e.g. "Second installment". Added per the Afoogy manual
    // student-payment verification report's Notes requirement.
    notes: text("notes"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    status: studentPaymentStatusEnum("status").notNull().default("pending_approval"),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    // Self-FK (Item 52/54's reversal action populates this on the NEW row it
    // creates — the original approved row is left untouched, per Phase 4's
    // "no posted financial record is ever deleted" rule). Declared here per
    // this item's brief; no reversal logic is built by this wave.
    reversedPaymentId: uuid("reversed_payment_id").references(
      (): AnyPgColumn => studentPayments.id,
    ),
    reversalReason: text("reversal_reason"),
    // SEC-M-06 (migration 0046): one key per form submission; a retry with
    // the same key returns the original row. NULL for rows written without
    // one (existing data, reversals, internal callers).
    idempotencyKey: uuid("idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("student_payments_academy_idempotency_unique")
      .on(table.academyId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    // Phase 4 §2: "index (academy_id, created_at), (student_id)".
    index("student_payments_academy_id_created_at_idx").on(table.academyId, table.createdAt),
    index("student_payments_student_id_idx").on(table.studentId),
    check("student_payments_amount_cents_nonnegative", sql`${table.amountCents} >= 0`),
  ],
);

// PLAN.md Phase 4 §2: "receipts ... unique student_payment_id; unique
// (academy_id, receipt_number)." No status column — PLAN.md's Finance
// Lifecycle table: "issued directly on payment approval (issueReceipt) — no
// separate approval state ... never reversed directly; reversing the
// underlying student_payments row leaves the receipt record in place."
export const receipts = pgTable(
  "receipts",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    studentPaymentId: uuid("student_payment_id")
      .notNull()
      .references(() => studentPayments.id),
    receiptNumber: text("receipt_number").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull(),
    issuedBy: uuid("issued_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("receipts_student_payment_id_unique").on(table.studentPaymentId),
    uniqueIndex("receipts_academy_id_receipt_number_unique").on(
      table.academyId,
      table.receiptNumber,
    ),
  ],
);

// Phase 4, Item 53. PLAN.md Phase 4 §2: "income_records ... status
// enum(posted,reversed) NOT NULL default posted." No pending/approval state
// at all — Item 53's pre-resolved decision B: createIncomeRecord writes
// status="posted" directly; no submitIncomeForApproval/approveIncome/
// rejectIncome action exists anywhere in PLAN.md's §4 action list.
export const incomeRecordStatusEnum = pgEnum("income_record_status", [
  "posted",
  "reversed",
]);

export const incomeRecords = pgTable(
  "income_records",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    branchId: uuid("branch_id").references(() => branches.id),
    category: text("category").notNull(),
    description: text("description"),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    status: incomeRecordStatusEnum("status").notNull().default("posted"),
    // Self-FK, declared for Item 54 (Wave 2) — not built by this wave.
    reversedRecordId: uuid("reversed_record_id").references(
      (): AnyPgColumn => incomeRecords.id,
    ),
    // SEC-M-06 (migration 0046): one key per form submission; a retry with
    // the same key returns the original row. NULL for rows written without
    // one (existing data, reversals, internal callers).
    idempotencyKey: uuid("idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("income_records_academy_idempotency_unique")
      .on(table.academyId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    // Not explicitly listed for this table, but every academy-scoped table
    // elsewhere in this file carries an academy_id lookup index.
    index("income_records_academy_id_idx").on(table.academyId),
    check("income_records_amount_cents_nonnegative", sql`${table.amountCents} >= 0`),
  ],
);

// Phase 4, Item 53. PLAN.md Phase 4 §2: "expense_records ... status
// enum(draft,pending_approval,approved,rejected,reversed) NOT NULL default
// draft." The Finance Lifecycle table: draft -> pending_approval via
// submitExpenseForApproval (Finance Officer), pending_approval -> approved
// (Academy Administrator or Manager only) / rejected (reason required),
// approved -> reversed (Item 54, not built by this wave).
export const expenseRecordStatusEnum = pgEnum("expense_record_status", [
  "draft",
  "pending_approval",
  "approved",
  "rejected",
  "reversed",
]);

export const expenseRecords = pgTable(
  "expense_records",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    branchId: uuid("branch_id").references(() => branches.id),
    category: text("category").notNull(),
    description: text("description"),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    submittedBy: uuid("submitted_by")
      .notNull()
      .references(() => users.id),
    status: expenseRecordStatusEnum("status").notNull().default("draft"),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    // Self-FK, declared for Item 54 (Wave 2) — not built by this wave.
    reversedRecordId: uuid("reversed_record_id").references(
      (): AnyPgColumn => expenseRecords.id,
    ),
    // SEC-M-06 (migration 0046): one key per form submission; a retry with
    // the same key returns the original row. NULL for rows written without
    // one (existing data, reversals, internal callers).
    idempotencyKey: uuid("idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("expense_records_academy_idempotency_unique")
      .on(table.academyId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    index("expense_records_academy_id_idx").on(table.academyId),
    check("expense_records_amount_cents_nonnegative", sql`${table.amountCents} >= 0`),
  ],
);

// Phase 5, Item 56. PLAN.md's exact column list (Phase 5 §2): "id,
// academy_id FK NOT NULL, student_id FK students NOT NULL, batch_id FK
// batches NOT NULL — a certificate is issued for a specific batch/course,
// not just 'the academy,' so eligibility can be checked against that
// batch's results — certificate_code text NOT NULL, issued_at timestamp
// NOT NULL, issued_by FK users NOT NULL, status enum(issued,cancelled) NOT
// NULL default issued, cancelled_at timestamp nullable, cancelled_by FK
// users nullable, cancellation_reason text nullable, created_at; unique
// certificate_code; unique (student_id, batch_id) — at most one
// certificate per completed batch, DB-enforced (Planning Gaps Resolution
// §7/§15); index (academy_id, student_id))."
//
// No `Draft`/`Generated`/`Reissued`/`Expired` states exist (Certificate
// Lifecycle table, Planning Gaps Resolution §7) — a certificate is
// immutable data the moment it's issued, so this table has no
// `updated_at` column (matching the same "no updated_at on
// insert-then-terminal-flip-only tables" convention already used
// elsewhere in this file, e.g. `receipts`) even though `cancelCertificate`
// does flip `status`/`cancelled_at`/`cancelled_by`/`cancellation_reason`
// in place — those four columns are themselves the full record of that
// one allowed transition, so a separate generic `updated_at` would be
// redundant.
export const certificateStatusEnum = pgEnum("certificate_status", ["issued", "cancelled"]);

export const certificates = pgTable(
  "certificates",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id),
    // The course this certificate is for (one certificate per student per
    // completed course, also when a batch runs several courses). Must be one
    // of the batch's courses (composite FK below). Migration 0035 backfilled
    // older rows from the student's passing course, else the batch's
    // primary course — the course those certificates already displayed.
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id),
    certificateCode: text("certificate_code").notNull(),
    issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
    issuedBy: uuid("issued_by")
      .notNull()
      .references(() => users.id),
    status: certificateStatusEnum("status").notNull().default("issued"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id),
    cancellationReason: text("cancellation_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 5 §2: "unique certificate_code" — also the hot path for public
    // verification (PLAN.md's indexes-to-add list calls this out by name:
    // "certificates(certificate_code) — mirrors the unique constraint but
    // called out since it's the hot path for public verification"), so a
    // plain unique index (not a bare column-level `.unique()`) is used here,
    // same convention as e.g. `academies.slug`.
    uniqueIndex("certificates_certificate_code_unique").on(table.certificateCode),
    // At most one certificate per student per course in a batch,
    // DB-enforced; this is what blocks `issueCertificate` from creating a
    // second certificate for the same course (Certificate Lifecycle table).
    // One certificate per student per course in a batch (a multi-course
    // batch can give a student several). Replaces the earlier
    // (student_id, batch_id) unique index (migration 0035).
    uniqueIndex("certificates_student_batch_course_unique").on(table.studentId, table.batchId, table.courseId),
    foreignKey({
      name: "certificates_batch_course_fk",
      columns: [table.batchId, table.courseId],
      foreignColumns: [batchCourses.batchId, batchCourses.courseId],
    }),
    // Phase 5 §2: "index (academy_id, student_id)".
    index("certificates_academy_id_student_id_idx").on(table.academyId, table.studentId),
  ],
);

// Phase 5, Item 57/62. PLAN.md's exact column list (Phase 5 §2):
// "certificate_verifications (id PK, certificate_id FK certificates NOT
// NULL, verified_at timestamp NOT NULL, ip text NOT NULL, user_agent text
// nullable, created_at; index (certificate_id, verified_at))." One row is
// written per successful public `/verify/[certificateCode]` lookup (a code
// that resolves to a real certificate) — see lib/academies/certificates.ts's
// `verifyCertificate` for the deliberate choice not to log lookups for
// codes that don't exist, to avoid an audit-log-based enumeration side
// channel.
export const certificateVerifications = pgTable(
  "certificate_verifications",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    certificateId: uuid("certificate_id")
      .notNull()
      .references(() => certificates.id),
    verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull().defaultNow(),
    ip: text("ip").notNull(),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 5 §2: "index (certificate_id, verified_at)".
    index("certificate_verifications_certificate_id_verified_at_idx").on(
      table.certificateId,
      table.verifiedAt,
    ),
  ],
);

// Phase 5, Item 58a (notifications infrastructure only — enqueueNotification
// is NOT yet wired into any Phase 0-4/Wave-1 trigger point; that's Item 58b,
// a later wave). PLAN.md's exact column list (Phase 5 §2):
// "notifications (id PK, academy_id FK nullable — platform-level events have
// no academy — user_id FK users nullable (recipient), event_type text NOT
// NULL, channel enum(email,sms,in_app) NOT NULL, template_id text NOT NULL,
// payload jsonb nullable (redacted per the same rule as audit_logs), status
// enum(pending,sent,failed) NOT NULL default pending, attempt_count integer
// NOT NULL default 0, idempotency_key text NOT NULL, last_error text
// nullable, sent_at timestamp nullable, created_at; unique (idempotency_key,
// channel); index (status, created_at) for the worker's retry scan —
// already listed in Database Constraints & Indexes)."
//
// academy_id/user_id are both nullable per that column list — a
// platform-level notification (e.g. a platform_admin-facing alert) may have
// no academy, and some events may not resolve to a single recipient user at
// enqueue time.
export const notificationChannelEnum = pgEnum("notification_channel", [
  "email",
  "sms",
  "in_app",
]);

export const notificationStatusEnum = pgEnum("notification_status", [
  "pending",
  "sent",
  "failed",
]);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id").references(() => academies.id),
    userId: uuid("user_id").references(() => users.id),
    eventType: text("event_type").notNull(),
    channel: notificationChannelEnum("channel").notNull(),
    templateId: text("template_id").notNull(),
    payload: jsonb("payload"),
    status: notificationStatusEnum("status").notNull().default("pending"),
    attemptCount: integer("attempt_count").notNull().default(0),
    // Derived by lib/notifications/notifications.ts as
    // `${eventType}:${entityId}` — PLAN.md's conceptual idempotency key is
    // "(event_type, entity_id)" (e.g. ("result.published", exam_result_id)),
    // but entity_id isn't a literal column on this table (a single event can
    // fan out to multiple channel rows, each sharing one derived key). See
    // that module's own comment for the full derivation rationale.
    idempotencyKey: text("idempotency_key").notNull(),
    lastError: text("last_error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    // Phase 5, Item 59 addition (gap #1 identified during planning — the
    // Item 58a table PLAN.md specified has no read/unread marker at all,
    // yet DESIGN.md §9.8 requires "read/unread filter, mark-as-read
    // (single/bulk)" on `/academy/notifications`). Nullable, default null =
    // unread; set once, to `now()`, by `markNotificationRead`/
    // `markNotificationsRead` (lib/notifications/list-notifications.ts).
    // Additive-only change to an already-shipped (commit b9fe15d) table —
    // no existing column/behavior touched.
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Phase 5 §2: "unique (idempotency_key, channel)" — this, not a bare
    // unique on idempotency_key alone, is what lets one event fan out to
    // multiple channel rows (e.g. in_app + email) while still blocking a
    // duplicate enqueue of the *same* (event, entity, channel) triple.
    uniqueIndex("notifications_idempotency_key_channel_unique").on(
      table.idempotencyKey,
      table.channel,
    ),
    // Phase 5 §2 / Database Constraints & Indexes: "index (status,
    // created_at) for the worker's retry scan".
    index("notifications_status_created_at_idx").on(table.status, table.createdAt),
    // Item 59 addition: `listNotificationsForUser`'s own-inbox read always
    // filters on `user_id` and, when `unreadOnly` is requested, on
    // `read_at IS NULL` too — this composite index serves both the
    // unfiltered "my notifications, newest first" scan and the unread-only
    // variant without a second index.
    index("notifications_user_id_read_at_idx").on(table.userId, table.readAt),
  ],
);

// Post-59 fix — per-user read-tracking for the SHARED (null `user_id`)
// notifications `listNotificationsForUser`'s module comment already
// documents (see lib/notifications/list-notifications.ts): an
// `academy_id`-only row, addressed to every current member of that
// academy rather than one specific user (e.g. `*.approval_requested`),
// has no single `notifications.read_at` that could mean "read" without
// hiding it for every other member who can also see it. This table gives
// each such row its own per-viewer read marker instead, so "Mark as read"
// can actually work on a shared row the same way it works on an owned
// one — `markNotificationRead`/`markNotificationsRead` upsert into this
// table for a shared row instead of touching `notifications.read_at`.
// Owned (non-null `user_id`) rows are untouched by this table entirely;
// they keep using `notifications.read_at` exactly as before.
export const notificationReads = pgTable(
  "notification_reads",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    notificationId: uuid("notification_id")
      .notNull()
      .references(() => notifications.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    readAt: timestamp("read_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // One read marker per (notification, viewer) — also the upsert's own
    // `ON CONFLICT` target, so a second mark-as-read call on an already-
    // read shared row is a true no-op (same "preserve the first read
    // time" intent as notifications.read_at's own `coalesce` update).
    uniqueIndex("notification_reads_notification_id_user_id_unique").on(
      table.notificationId,
      table.userId,
    ),
    // Read path for `listNotificationsForUser`'s per-row LEFT JOIN
    // (matched on notification_id + user_id together, already covered by
    // the unique index above) and for a future "how many shared
    // notifications has this user read" query, if ever needed.
    index("notification_reads_user_id_idx").on(table.userId),
  ],
);

// Phase 5, Item 59 — gap #2 identified during planning: no preference-
// storage table exists anywhere in the schema, yet DESIGN.md §9.8/§9.11
// require *functioning* preference toggles ("optional event types get a
// normal toggle; mandatory ones render as a disabled, always-on toggle...
// never a togglable-looking control that silently does nothing"). A row's
// absence means "using the default" (enabled, unless the template is
// mandatory per `MANDATORY_NOTIFICATION_TEMPLATE_IDS` in
// lib/notifications/templates.ts) — this table only ever stores an explicit
// override away from that default.
//
// ---------------------------------------------------------------------
// Scoping judgment call: per-user-per-academy, not pure per-user-global
// ---------------------------------------------------------------------
// PLAN.md doesn't specify preference scoping at all; this is a documented
// judgment call. `academy_id` is included (nullable, mirroring
// `notifications.academy_id`'s own nullability so a platform-level event's
// preference can be recorded the same way a platform-level notification
// itself is) rather than making preferences pure per-user-global, because:
//   1. DESIGN.md §9.11 places the toggle UI *inside* `/academy/settings` —
//      an academy-scoped screen, not `/account/security` or any other
//      cross-academy personal-settings screen — so the control's own home
//      is already academy-scoped.
//   2. A real user can hold roles (and therefore receive notifications) at
//      more than one academy (`academy_memberships` has no
//      one-membership-per-user constraint — see access-gate.ts's own
//      "ambiguous_academy" comment). A pure per-user-global row would force
//      "mute result-published emails" to apply identically across every
//      academy that user belongs to, which is very unlikely to be what
//      someone toggling a switch inside one specific academy's settings
//      screen intends.
// `user_id` (not `academy_id` alone) is still the primary owner column —
// "preferences belong to the person, not the academy, matching how a
// user's inbox works" — so this table is best read as "this user's
// preference, as set from within this academy's settings screen (or, when
// academy_id is null, for a platform-level template)."
//
// ---------------------------------------------------------------------
// Uniqueness + the "two NULLs are equal" requirement
// ---------------------------------------------------------------------
// Constraint: unique (user_id, academy_id, template_id). A plain
// `uniqueIndex(...).on(...)` (this file's usual convention — see every
// other unique constraint in this file) does NOT achieve this: Postgres's
// default unique-index semantics treat two NULLs as *distinct*, so a plain
// unique index would silently allow multiple platform-level
// (academy_id IS NULL) preference rows for the same (user_id, template_id)
// pair — exactly the duplicate-row case this constraint exists to prevent.
// This table therefore uses the `unique(...).on(...).nullsNotDistinct()`
// table-constraint builder instead (Postgres 15+'s `NULLS NOT DISTINCT`
// clause — confirmed available: this environment runs PostgreSQL 18.4),
// which is the one deviation from this file's `uniqueIndex` convention in
// this table, done because `uniqueIndex`'s builder in this codebase's
// installed drizzle-orm/drizzle-kit versions has no `.nullsNotDistinct()`
// method (only the `unique()` constraint builder does). This is what lets
// the upsert in `setNotificationPreference`
// (lib/notifications/preferences.ts) target "the row for this
// user+template, academy-scoped or platform-level" with an ON CONFLICT
// clause that actually fires for the NULL-academy case too.
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    academyId: uuid("academy_id").references(() => academies.id),
    // Not a DB-level enum/FK — validated at the application layer against
    // `NOTIFICATION_TEMPLATE_IDS` (lib/notifications/templates.ts) by
    // `setNotificationPreference`'s Zod schema, same "fixed TS-level set,
    // plain `text` column" convention `notifications.template_id` itself
    // already uses on this same table family.
    templateId: text("template_id").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("notification_preferences_user_academy_template_unique")
      .on(table.userId, table.academyId, table.templateId)
      .nullsNotDistinct(),
    // Read path for both getNotificationPreferences (all templates for one
    // user+academy) and the settings-page upsert lookup.
    index("notification_preferences_user_id_academy_id_idx").on(table.userId, table.academyId),
  ],
);

// ===========================================================================
// Student Fee Periods (new feature — not in PLAN.md/DESIGN.md's original
// scope; see lib/academies/fee-periods.ts's module comment for the full
// design rationale).
//
// Two tables, deliberately separate from `student_charges`/`student_payments`:
//   - `enrollment_fee_schedules`: the recurring rule ("$50/month starting
//     this date") for one enrollment. At most one per enrollment.
//   - `fee_periods`: the concrete, deterministically-generated periods that
//     rule produces ("September 2026, expected $50") — what the student
//     OWES for a period, never what they've paid.
//
// A fee period's paid/remaining/status is intentionally NOT a stored column
// here (unlike `student_charges.status`) — it's derived at read time from
// `payment_allocations` joined to `student_payments` where
// `status = 'approved'`. This means the entire existing approve/reject/
// reverse/adjust machinery on `student_payments` (lib/academies/
// student-payments.ts, lib/academies/finance-reversals.ts) works for
// fee-period payments completely unchanged — approving, rejecting, or
// reversing a payment automatically changes what a later read computes,
// with no separate recalculation step to keep in sync (and no risk of it
// drifting out of sync, unlike a stored+recalculated status).
// ===========================================================================

// Interval, in whole calendar months, between one fee period's start and
// the next — a plain checked integer rather than a named pgEnum
// (monthly/quarterly/yearly), deliberately: it generalizes to every
// interval the business actually needs (1/2/3/4/6/12 months) through the
// exact same calendar-accurate period-boundary math
// (lib/academies/fee-periods.ts's addMonths/addDays), with no per-name
// branch to add whenever a new interval is needed. The fixed allowed set
// is enforced by the CHECK constraint below, not by a closed DB enum type.
export const FEE_INTERVAL_MONTHS_OPTIONS = [1, 2, 3, 4, 6, 12] as const;

export const enrollmentFeeSchedules = pgTable(
  "enrollment_fee_schedules",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    // Exactly one owner (migration 0049): a course enrollment (every row
    // before 0049) or a program enrollment.
    enrollmentId: uuid("enrollment_id").references(() => batchEnrollments.id),
    programEnrollmentId: uuid("program_enrollment_id").references(() => programEnrollments.id),
    intervalMonths: integer("interval_months").notNull(),
    // The TOTAL to be paid (after any discount) — see fee-periods.ts.
    amountCents: integer("amount_cents").notNull(),
    // Migration 0049: the discount already taken off `amount_cents`
    // (original fee = amount_cents + discount_cents). 0 for every older row.
    discountCents: integer("discount_cents").notNull().default(0),
    currency: text("currency").notNull(),
    // The first period's start date — every later period is derived from
    // this anchor by stepping forward whole `interval_months` units, so
    // period boundaries never drift (see generateFeePeriodsForEnrollment).
    anchorDate: date("anchor_date").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // At most one fee schedule per enrollment — setEnrollmentFeeSchedule
    // upserts this row rather than inserting a second one.
    uniqueIndex("enrollment_fee_schedules_enrollment_id_unique").on(table.enrollmentId),
    uniqueIndex("enrollment_fee_schedules_program_enrollment_id_unique").on(table.programEnrollmentId),
    index("enrollment_fee_schedules_academy_id_idx").on(table.academyId),
    check("enrollment_fee_schedules_amount_cents_positive", sql`${table.amountCents} > 0`),
    check("enrollment_fee_schedules_discount_cents_nonnegative", sql`${table.discountCents} >= 0`),
    check(
      "enrollment_fee_schedules_one_owner",
      sql`(${table.enrollmentId} IS NULL) <> (${table.programEnrollmentId} IS NULL)`,
    ),
    check(
      "enrollment_fee_schedules_interval_months_valid",
      sql`${table.intervalMonths} IN (1, 2, 3, 4, 6, 12)`,
    ),
  ],
);

// IMPORTANT — read before touching this table: like `gradeBands` above, the
// no-overlap guarantee for fee_periods within one enrollment is NOT fully
// expressed by this Drizzle table definition. The `uniqueIndex` below only
// blocks an EXACT duplicate (enrollment_id, period_start, period_end)
// triple — it does NOT stop two rows with different boundaries from
// overlapping (e.g. a 1-month period and a 6-month period both anchored on
// the same start date, which is exactly what an enrollment's fee schedule
// interval being changed without moving its anchorDate used to produce —
// see lib/academies/fee-periods.ts's generateFeePeriodsForEnrollment for
// the application-level fix). drizzle-orm 0.45.2 / drizzle-kit 0.31.10
// still have no declarative builder for a Postgres `EXCLUDE USING gist`
// constraint, so the real database-level guarantee is a hand-appended
// custom migration, same mechanism as gradeBands' own (see that table's
// comment above for the full rationale) —
// drizzle/0028_fee_periods_no_overlap.sql:
//   CREATE EXTENSION IF NOT EXISTS btree_gist;
//   ALTER TABLE fee_periods ADD CONSTRAINT fee_periods_no_overlap
//     EXCLUDE USING gist (enrollment_id WITH =, daterange(period_start, period_end, '[]') WITH &&);
// That migration is NOT guaranteed to be applied in every environment: it
// will fail to apply (and does, on at least one real dataset found by this
// task's own read-only audit — see scripts/audit-fee-periods.ts) wherever
// fee_periods already contains overlapping rows from before the generation
// fix existed. Do not assume this constraint is live without checking
// `pg_constraint` — lib/academies/fee-periods.test.ts's own
// "fee_periods_no_overlap exclusion constraint" test does exactly that and
// skips itself when the constraint isn't present, rather than assuming it.
export const feePeriods = pgTable(
  "fee_periods",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    // Exactly one owner (migration 0049), same as its fee schedule.
    enrollmentId: uuid("enrollment_id").references(() => batchEnrollments.id),
    programEnrollmentId: uuid("program_enrollment_id").references(() => programEnrollments.id),
    // Copied from the schedule at generation time (not re-read live) so a
    // period's own history stays accurate even if the schedule's interval
    // is later changed — a later schedule change only affects periods
    // generated after that change, never rewrites history.
    intervalMonths: integer("interval_months").notNull(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    dueDate: date("due_date").notNull(),
    expectedAmountCents: integer("expected_amount_cents").notNull(),
    currency: text("currency").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Prevents duplicate periods for the same enrollment/window — the real
    // safety net against a generation race, same role the DB unique
    // constraint plays for receipt numbers (see student-payments.ts's
    // generateReceiptNumber comment).
    uniqueIndex("fee_periods_enrollment_id_period_start_period_end_unique").on(
      table.enrollmentId,
      table.periodStart,
      table.periodEnd,
    ),
    uniqueIndex("fee_periods_program_enrollment_period_unique").on(
      table.programEnrollmentId,
      table.periodStart,
      table.periodEnd,
    ),
    index("fee_periods_academy_id_idx").on(table.academyId),
    check("fee_periods_one_owner", sql`(${table.enrollmentId} IS NULL) <> (${table.programEnrollmentId} IS NULL)`),
    check("fee_periods_expected_amount_cents_nonnegative", sql`${table.expectedAmountCents} >= 0`),
    check("fee_periods_interval_months_valid", sql`${table.intervalMonths} IN (1, 2, 3, 4, 6, 12)`),
  ],
);

// Junction table letting one `student_payments` row cover one-or-more fee
// periods (or, symmetrically, one fee period receive several separate
// payments over time) without touching `student_payments.charge_id` at all
// — a fee-period payment always has `charge_id = null` and one-or-more rows
// here instead; a one-off-charge payment keeps using `charge_id` exactly as
// it does today, with zero rows here. See lib/academies/fee-periods.ts's
// `recordFeePeriodPayment`.
export const paymentAllocations = pgTable(
  "payment_allocations",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    studentPaymentId: uuid("student_payment_id")
      .notNull()
      .references(() => studentPayments.id),
    feePeriodId: uuid("fee_period_id")
      .notNull()
      .references(() => feePeriods.id),
    amountCents: integer("amount_cents").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("payment_allocations_payment_id_fee_period_id_unique").on(
      table.studentPaymentId,
      table.feePeriodId,
    ),
    index("payment_allocations_fee_period_id_idx").on(table.feePeriodId),
    index("payment_allocations_student_payment_id_idx").on(table.studentPaymentId),
    check("payment_allocations_amount_cents_positive", sql`${table.amountCents} > 0`),
  ],
);

// ===========================================================================
// Academy Books + Book Sales (new feature). Academy-scoped, never
// platform-wide (§32). Reuses `income_records` for the money-received side
// (see lib/academies/book-sales.ts) rather than a parallel finance ledger.
// ===========================================================================

export const bookStatusEnum = pgEnum("book_status", ["active", "inactive"]);

export const books = pgTable(
  "books",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    name: text("name").notNull(),
    description: text("description"),
    author: text("author"),
    isbn: text("isbn"),
    category: text("category"),
    // Book Management redesign (migration 0042): the subject and class a
    // book is for, shown on the catalogue cards and used by its filters.
    // Nullable so books created before the redesign keep working.
    subject: text("subject"),
    classLevel: text("class_level"),
    priceCents: integer("price_cents").notNull(),
    currency: text("currency").notNull(),
    stockQuantity: integer("stock_quantity").notNull().default(0),
    // R2 object key (never a URL — same convention as academies.logoRef),
    // nullable: a book may be created before a cover is uploaded.
    coverRef: text("cover_ref"),
    status: bookStatusEnum("status").notNull().default("active"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("books_academy_id_idx").on(table.academyId),
    check("books_price_cents_nonnegative", sql`${table.priceCents} >= 0`),
    check("books_stock_quantity_nonnegative", sql`${table.stockQuantity} >= 0`),
  ],
);

export const bookBuyerTypeEnum = pgEnum("book_buyer_type", ["student", "other_person"]);
export const bookDiscountTypeEnum = pgEnum("book_discount_type", ["none", "fixed", "percentage"]);
export const bookSalePaymentStatusEnum = pgEnum("book_sale_payment_status", [
  "unpaid",
  "partially_paid",
  "paid",
]);

export const bookSales = pgTable(
  "book_sales",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    branchId: uuid("branch_id").references(() => branches.id),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id),
    buyerType: bookBuyerTypeEnum("buyer_type").notNull(),
    studentId: uuid("student_id").references(() => students.id),
    otherBuyerName: text("other_buyer_name"),
    otherBuyerPhone: text("other_buyer_phone"),
    quantity: integer("quantity").notNull(),
    // Snapshot of the book's price/currency at sale time — a later price
    // change on the book must never alter a historical sale (§38, §63).
    unitPriceCents: integer("unit_price_cents").notNull(),
    currency: text("currency").notNull(),
    subtotalCents: integer("subtotal_cents").notNull(),
    discountType: bookDiscountTypeEnum("discount_type").notNull().default("none"),
    // For "fixed": whole cents. For "percentage": whole percentage points
    // (0-100). Meaningless (and always 0) when discountType is "none".
    discountValue: integer("discount_value").notNull().default(0),
    discountAmountCents: integer("discount_amount_cents").notNull().default(0),
    finalAmountCents: integer("final_amount_cents").notNull(),
    // Recalculated transactionally on every payment/refund against this
    // sale (recalculateBookSalePaymentStatus) — safe to store because,
    // unlike student_payments, book-sale payments have no approval lag
    // (§46-47 describe no approval step for this domain at all).
    paymentStatus: bookSalePaymentStatusEnum("payment_status").notNull().default("unpaid"),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    // SEC-M-06 (migration 0046): one key per form submission; a retry with
    // the same key returns the original row. NULL for rows written without
    // one (existing data, reversals, internal callers).
    idempotencyKey: uuid("idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("book_sales_academy_idempotency_unique")
      .on(table.academyId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    index("book_sales_academy_id_idx").on(table.academyId),
    index("book_sales_book_id_idx").on(table.bookId),
    index("book_sales_student_id_idx").on(table.studentId),
    check("book_sales_quantity_positive", sql`${table.quantity} > 0`),
    check("book_sales_subtotal_cents_nonnegative", sql`${table.subtotalCents} >= 0`),
    check("book_sales_discount_amount_cents_nonnegative", sql`${table.discountAmountCents} >= 0`),
    check("book_sales_final_amount_cents_nonnegative", sql`${table.finalAmountCents} >= 0`),
  ],
);

export const bookSalePaymentMethodEnum = pgEnum("book_sale_payment_method", ["cash", "mobile_money"]);

export const bookSalePayments = pgTable(
  "book_sale_payments",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    bookSaleId: uuid("book_sale_id")
      .notNull()
      .references(() => bookSales.id),
    amountCents: integer("amount_cents").notNull(),
    method: bookSalePaymentMethodEnum("method").notNull(),
    reference: text("reference"),
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    // Set once this payment's own income_records row has been posted — see
    // book-sales.ts's module comment on why income is booked per payment
    // event rather than once at sale creation for the full final amount.
    incomeRecordId: uuid("income_record_id").references(() => incomeRecords.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("book_sale_payments_book_sale_id_idx").on(table.bookSaleId),
    check("book_sale_payments_amount_cents_positive", sql`${table.amountCents} > 0`),
  ],
);

export const bookSaleRefunds = pgTable(
  "book_sale_refunds",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    bookSaleId: uuid("book_sale_id")
      .notNull()
      .references(() => bookSales.id),
    amountCents: integer("amount_cents").notNull(),
    reason: text("reason").notNull(),
    returnedQuantity: integer("returned_quantity").notNull().default(0),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("book_sale_refunds_book_sale_id_idx").on(table.bookSaleId),
    check("book_sale_refunds_amount_cents_positive", sql`${table.amountCents} > 0`),
    check("book_sale_refunds_returned_quantity_nonnegative", sql`${table.returnedQuantity} >= 0`),
  ],
);

// ---------------------------------------------------------------------------
// Book pre-orders (migration 0042). Demand for books that have NOT arrived
// yet, kept apart from ordinary sales: an order never touches
// books.stock_quantity. Copies received for a campaign form that campaign's
// own pool (usable = received - damaged); books are given to students from
// that pool only, never beyond it. See lib/academies/book-preorders.ts.
// Every write carries a client idempotency key (unique per academy) so a
// double submit cannot create a second order, payment, delivery or handover.
// ---------------------------------------------------------------------------

export const bookPreorderCampaignStatusEnum = pgEnum("book_preorder_campaign_status", [
  "draft",
  "scheduled",
  "open",
  "closed",
  "receiving",
  "completed",
  "cancelled",
]);

export const bookPreorderCampaigns = pgTable(
  "book_preorder_campaigns",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    name: text("name").notNull(),
    opensOn: date("opens_on").notNull(),
    closesOn: date("closes_on").notNull(),
    expectedArrivalOn: date("expected_arrival_on").notNull(),
    status: bookPreorderCampaignStatusEnum("status").notNull().default("draft"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("book_preorder_campaigns_academy_id_idx").on(table.academyId),
    check("book_preorder_campaigns_closes_after_opens", sql`${table.closesOn} >= ${table.opensOn}`),
    check("book_preorder_campaigns_arrival_after_closes", sql`${table.expectedArrivalOn} >= ${table.closesOn}`),
  ],
);

export const bookPreorderCampaignBooks = pgTable(
  "book_preorder_campaign_books",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => bookPreorderCampaigns.id),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id),
    // Optional cap on copies ordered across all students. NULL = no limit.
    quantityLimit: integer("quantity_limit"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("book_preorder_campaign_books_campaign_book_unique").on(table.campaignId, table.bookId),
    index("book_preorder_campaign_books_academy_id_idx").on(table.academyId),
    check("book_preorder_campaign_books_limit_positive", sql`${table.quantityLimit} IS NULL OR ${table.quantityLimit} > 0`),
  ],
);

// Who an order is for (migration 0043): an existing student, or another
// person (a parent, a teacher, someone outside the academy) recorded by name
// with an optional phone and the branch that handles the order.
export const bookPreorderBuyerTypeEnum = pgEnum("book_preorder_buyer_type", ["student", "other_person"]);

export const bookPreorders = pgTable(
  "book_preorders",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    // The order's branch scope: the student's branch at order time, or the
    // branch chosen for an other-person order.
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => bookPreorderCampaigns.id),
    buyerType: bookPreorderBuyerTypeEnum("buyer_type").notNull().default("student"),
    // Set for student orders only.
    studentId: uuid("student_id").references(() => students.id),
    // Set for other-person orders only (phone optional).
    buyerName: text("buyer_name"),
    buyerPhone: text("buyer_phone"),
    // PO-<year>-<seq>, unique per academy, fixed once saved.
    reference: text("reference").notNull(),
    currency: text("currency").notNull(),
    subtotalCents: integer("subtotal_cents").notNull(),
    discountPercent: integer("discount_percent").notNull().default(0),
    discountAmountCents: integer("discount_amount_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull(),
    idempotencyKey: uuid("idempotency_key").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("book_preorders_academy_reference_unique").on(table.academyId, table.reference),
    uniqueIndex("book_preorders_academy_idempotency_unique").on(table.academyId, table.idempotencyKey),
    index("book_preorders_campaign_id_idx").on(table.campaignId),
    index("book_preorders_student_id_idx").on(table.studentId),
    index("book_preorders_branch_id_idx").on(table.branchId),
    check("book_preorders_subtotal_nonnegative", sql`${table.subtotalCents} >= 0`),
    check("book_preorders_discount_percent_range", sql`${table.discountPercent} BETWEEN 0 AND 100`),
    check("book_preorders_discount_amount_nonnegative", sql`${table.discountAmountCents} >= 0`),
    check("book_preorders_total_nonnegative", sql`${table.totalCents} >= 0`),
    check(
      "book_preorders_buyer_shape",
      sql`(${table.buyerType} = 'student' AND ${table.studentId} IS NOT NULL AND ${table.buyerName} IS NULL AND ${table.buyerPhone} IS NULL) OR (${table.buyerType} = 'other_person' AND ${table.studentId} IS NULL AND ${table.buyerName} IS NOT NULL)`,
    ),
  ],
);

export const bookPreorderItems = pgTable(
  "book_preorder_items",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    orderId: uuid("order_id")
      .notNull()
      .references(() => bookPreorders.id),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id),
    quantity: integer("quantity").notNull(),
    // Price snapshot at order time — a later price change never alters it.
    unitPriceCents: integer("unit_price_cents").notNull(),
    subtotalCents: integer("subtotal_cents").notNull(),
    givenQuantity: integer("given_quantity").notNull().default(0),
  },
  (table) => [
    uniqueIndex("book_preorder_items_order_book_unique").on(table.orderId, table.bookId),
    index("book_preorder_items_book_id_idx").on(table.bookId),
    check("book_preorder_items_quantity_positive", sql`${table.quantity} > 0`),
    check("book_preorder_items_unit_price_nonnegative", sql`${table.unitPriceCents} >= 0`),
    check("book_preorder_items_given_range", sql`${table.givenQuantity} >= 0 AND ${table.givenQuantity} <= ${table.quantity}`),
  ],
);

export const bookPreorderPaymentMethodEnum = pgEnum("book_preorder_payment_method", [
  "cash",
  "mobile_money",
  "bank_transfer",
  "other",
]);

export const bookPreorderPayments = pgTable(
  "book_preorder_payments",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    orderId: uuid("order_id")
      .notNull()
      .references(() => bookPreorders.id),
    amountCents: integer("amount_cents").notNull(),
    method: bookPreorderPaymentMethodEnum("method").notNull(),
    reference: text("reference"),
    paidOn: date("paid_on").notNull(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    // Recorded payments are unverified until a staff member confirms the
    // money arrived (design B06). Verification never changes the amount.
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verifiedBy: uuid("verified_by").references(() => users.id),
    // Same convention as book_sale_payments: one income row per payment.
    incomeRecordId: uuid("income_record_id").references(() => incomeRecords.id),
    idempotencyKey: uuid("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("book_preorder_payments_academy_idempotency_unique").on(table.academyId, table.idempotencyKey),
    index("book_preorder_payments_order_id_idx").on(table.orderId),
    check("book_preorder_payments_amount_positive", sql`${table.amountCents} > 0`),
  ],
);

export const bookPreorderReceipts = pgTable(
  "book_preorder_receipts",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => bookPreorderCampaigns.id),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id),
    quantityReceived: integer("quantity_received").notNull(),
    // Included in quantity_received, never usable.
    damagedQuantity: integer("damaged_quantity").notNull().default(0),
    receivedOn: date("received_on").notNull(),
    note: text("note"),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    idempotencyKey: uuid("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("book_preorder_receipts_academy_idempotency_unique").on(table.academyId, table.idempotencyKey),
    index("book_preorder_receipts_campaign_book_idx").on(table.campaignId, table.bookId),
    check("book_preorder_receipts_received_positive", sql`${table.quantityReceived} > 0`),
    check(
      "book_preorder_receipts_damaged_range",
      sql`${table.damagedQuantity} >= 0 AND ${table.damagedQuantity} <= ${table.quantityReceived}`,
    ),
  ],
);

export const bookPreorderHandovers = pgTable(
  "book_preorder_handovers",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    orderId: uuid("order_id")
      .notNull()
      .references(() => bookPreorders.id),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => bookPreorderItems.id),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => bookPreorderCampaigns.id),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id),
    quantity: integer("quantity").notNull(),
    givenBy: uuid("given_by")
      .notNull()
      .references(() => users.id),
    idempotencyKey: uuid("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("book_preorder_handovers_academy_idempotency_unique").on(table.academyId, table.idempotencyKey),
    index("book_preorder_handovers_order_id_idx").on(table.orderId),
    index("book_preorder_handovers_campaign_book_idx").on(table.campaignId, table.bookId),
    check("book_preorder_handovers_quantity_positive", sql`${table.quantity} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// Book Management, simplified (migrations 0051 + 0052): book ORDERS placed
// for a buyer — a student or another person, like a sale — PAYMENTS the
// buyer makes against an order (each posts an income record), and books
// ISSUED to a student or another person. An order is not a payment:
// payments always belong to an order and its payment status is derived from
// them (never stored). Receiving an order adds its quantities to
// `books.stock_quantity` once; issuing takes from that stock and can never
// take it below zero. The supplier columns are from 0051 and stay for
// history (nullable). The pre-order tables above keep their records.
// ---------------------------------------------------------------------------

export const bookOrderStatusEnum = pgEnum("book_order_status", ["ordered", "received", "cancelled"]);
export const bookOrderPaymentMethodEnum = pgEnum("book_order_payment_method", ["cash", "mobile_money", "bank_transfer"]);

export const bookOrders = pgTable(
  "book_orders",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    // 0052: the buyer. Null only on an order recorded before 0052.
    buyerType: bookBuyerTypeEnum("buyer_type"),
    studentId: uuid("student_id").references(() => students.id),
    buyerName: text("buyer_name"),
    buyerPhone: text("buyer_phone"),
    // 0056: optional contact for an Other Buyer.
    buyerEmail: text("buyer_email"),
    // 0056: 1, 2, 3 ... per academy (unique), assigned by the server.
    orderNumber: integer("order_number").notNull(),
    branchId: uuid("branch_id").references(() => branches.id),
    // Lines at the book's price, then an optional discount: total = subtotal - discount.
    subtotalCents: integer("subtotal_cents").notNull().default(0),
    discountCents: integer("discount_cents").notNull().default(0),
    supplierName: text("supplier_name"),
    supplierPhone: text("supplier_phone"),
    supplierReference: text("supplier_reference"),
    orderDate: date("order_date").notNull(),
    status: bookOrderStatusEnum("status").notNull().default("ordered"),
    currency: text("currency").notNull(),
    // Sum of the lines (quantity x unit cost), computed by the server.
    totalCents: integer("total_cents").notNull(),
    notes: text("notes"),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    receivedBy: uuid("received_by").references(() => users.id),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    idempotencyKey: uuid("idempotency_key").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("book_orders_academy_idempotency_unique").on(table.academyId, table.idempotencyKey),
    uniqueIndex("book_orders_academy_order_number_unique").on(table.academyId, table.orderNumber),
    check("book_orders_order_number_positive", sql`${table.orderNumber} > 0`),
    index("book_orders_academy_id_idx").on(table.academyId),
    index("book_orders_student_id_idx").on(table.studentId),
    check("book_orders_total_cents_nonnegative", sql`${table.totalCents} >= 0`),
    check("book_orders_discount_cents_valid", sql`${table.discountCents} >= 0 AND ${table.discountCents} <= ${table.subtotalCents}`),
    check(
      "book_orders_buyer_shape",
      sql`${table.buyerType} IS NULL OR (${table.buyerType} = 'student' AND ${table.studentId} IS NOT NULL) OR (${table.buyerType} = 'other_person' AND ${table.studentId} IS NULL AND ${table.buyerName} IS NOT NULL)`,
    ),
  ],
);

export const bookOrderItems = pgTable(
  "book_order_items",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    orderId: uuid("order_id")
      .notNull()
      .references(() => bookOrders.id),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id),
    quantity: integer("quantity").notNull(),
    // 0054: copies of this line that physically arrived (Receive Stock).
    quantityReceived: integer("quantity_received").notNull().default(0),
    unitCostCents: integer("unit_cost_cents").notNull(),
    lineTotalCents: integer("line_total_cents").notNull(),
  },
  (table) => [
    uniqueIndex("book_order_items_order_book_unique").on(table.orderId, table.bookId),
    check("book_order_items_received_range", sql`${table.quantityReceived} >= 0 AND ${table.quantityReceived} <= ${table.quantity}`),
    index("book_order_items_book_id_idx").on(table.bookId),
    check("book_order_items_quantity_positive", sql`${table.quantity} > 0`),
    check("book_order_items_unit_cost_nonnegative", sql`${table.unitCostCents} >= 0`),
    check("book_order_items_line_total", sql`${table.lineTotalCents} = ${table.quantity} * ${table.unitCostCents}`),
  ],
);

export const bookOrderPayments = pgTable(
  "book_order_payments",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    orderId: uuid("order_id")
      .notNull()
      .references(() => bookOrders.id),
    amountCents: integer("amount_cents").notNull(),
    method: bookOrderPaymentMethodEnum("method").notNull(),
    reference: text("reference"),
    paidOn: date("paid_on").notNull(),
    // 0052: the income record this payment posted (money received).
    incomeRecordId: uuid("income_record_id").references(() => incomeRecords.id),
    idempotencyKey: uuid("idempotency_key").notNull(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("book_order_payments_academy_idempotency_unique").on(table.academyId, table.idempotencyKey),
    index("book_order_payments_order_id_idx").on(table.orderId),
    check("book_order_payments_amount_cents_positive", sql`${table.amountCents} > 0`),
  ],
);

export const bookIssues = pgTable(
  "book_issues",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    // A student, or (0052) another person by name — never neither.
    studentId: uuid("student_id").references(() => students.id),
    recipientName: text("recipient_name"),
    // 0052: the order the books were given for, when there is one.
    orderId: uuid("order_id").references(() => bookOrders.id),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id),
    quantity: integer("quantity").notNull(),
    issuedOn: date("issued_on").notNull(),
    // The responsible staff member.
    issuedBy: uuid("issued_by")
      .notNull()
      .references(() => users.id),
    notes: text("notes"),
    idempotencyKey: uuid("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("book_issues_academy_idempotency_unique").on(table.academyId, table.idempotencyKey),
    index("book_issues_student_id_idx").on(table.studentId),
    index("book_issues_book_id_idx").on(table.bookId),
    index("book_issues_academy_id_idx").on(table.academyId),
    index("book_issues_order_id_idx").on(table.orderId),
    check("book_issues_quantity_positive", sql`${table.quantity} > 0`),
    check("book_issues_recipient", sql`${table.studentId} IS NOT NULL OR ${table.recipientName} IS NOT NULL`),
  ],
);

// Receiving history for an order (migration 0054): each delivery, per line.
// Only these quantities are added to stock.
export const bookOrderReceipts = pgTable(
  "book_order_receipts",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    orderId: uuid("order_id")
      .notNull()
      .references(() => bookOrders.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => bookOrderItems.id),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id),
    quantity: integer("quantity").notNull(),
    receivedOn: date("received_on").notNull(),
    note: text("note"),
    // One Receive Stock submission may cover several lines; they share this key.
    idempotencyKey: uuid("idempotency_key").notNull(),
    receivedBy: uuid("received_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("book_order_receipts_key_item_unique").on(table.academyId, table.idempotencyKey, table.itemId),
    index("book_order_receipts_order_id_idx").on(table.orderId),
    check("book_order_receipts_quantity_positive", sql`${table.quantity} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// Supplier purchasing (migration 0053), kept apart from student book
// requests (book_orders above): a PURCHASE ORDER to a supplier (books,
// quantities, purchase prices), RECEIPTS of what physically arrived (partial
// deliveries allowed; only received quantities add stock) and PAYMENTS to the
// supplier against the order. Ordered quantities are never stock.
// ---------------------------------------------------------------------------

export const bookPurchaseOrderStatusEnum = pgEnum("book_purchase_order_status", ["ordered", "partially_received", "received", "cancelled"]);

export const bookPurchaseOrders = pgTable(
  "book_purchase_orders",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    supplierName: text("supplier_name").notNull(),
    supplierPhone: text("supplier_phone"),
    supplierReference: text("supplier_reference"),
    orderDate: date("order_date").notNull(),
    status: bookPurchaseOrderStatusEnum("status").notNull().default("ordered"),
    currency: text("currency").notNull(),
    totalCents: integer("total_cents").notNull(),
    notes: text("notes"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    idempotencyKey: uuid("idempotency_key").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("book_purchase_orders_academy_idempotency_unique").on(table.academyId, table.idempotencyKey),
    index("book_purchase_orders_academy_id_idx").on(table.academyId),
    check("book_purchase_orders_total_cents_nonnegative", sql`${table.totalCents} >= 0`),
  ],
);

export const bookPurchaseOrderItems = pgTable(
  "book_purchase_order_items",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => bookPurchaseOrders.id),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id),
    quantityOrdered: integer("quantity_ordered").notNull(),
    quantityReceived: integer("quantity_received").notNull().default(0),
    unitCostCents: integer("unit_cost_cents").notNull(),
    lineTotalCents: integer("line_total_cents").notNull(),
  },
  (table) => [
    uniqueIndex("book_purchase_order_items_order_book_unique").on(table.purchaseOrderId, table.bookId),
    index("book_purchase_order_items_book_id_idx").on(table.bookId),
    check("book_purchase_order_items_quantity_positive", sql`${table.quantityOrdered} > 0`),
    check("book_purchase_order_items_received_range", sql`${table.quantityReceived} >= 0 AND ${table.quantityReceived} <= ${table.quantityOrdered}`),
    check("book_purchase_order_items_unit_cost_nonnegative", sql`${table.unitCostCents} >= 0`),
    check("book_purchase_order_items_line_total", sql`${table.lineTotalCents} = ${table.quantityOrdered} * ${table.unitCostCents}`),
  ],
);

export const bookPurchaseReceipts = pgTable(
  "book_purchase_receipts",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => bookPurchaseOrders.id),
    itemId: uuid("item_id")
      .notNull()
      .references(() => bookPurchaseOrderItems.id),
    bookId: uuid("book_id")
      .notNull()
      .references(() => books.id),
    quantity: integer("quantity").notNull(),
    receivedOn: date("received_on").notNull(),
    note: text("note"),
    // One "Receive Stock" submission may cover several lines; they share this key.
    idempotencyKey: uuid("idempotency_key").notNull(),
    receivedBy: uuid("received_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("book_purchase_receipts_key_item_unique").on(table.academyId, table.idempotencyKey, table.itemId),
    index("book_purchase_receipts_order_id_idx").on(table.purchaseOrderId),
    check("book_purchase_receipts_quantity_positive", sql`${table.quantity} > 0`),
  ],
);

export const bookPurchasePayments = pgTable(
  "book_purchase_payments",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => bookPurchaseOrders.id),
    amountCents: integer("amount_cents").notNull(),
    method: bookOrderPaymentMethodEnum("method").notNull(),
    reference: text("reference"),
    paidOn: date("paid_on").notNull(),
    // 0055: the expense this outgoing payment created (pending approval
    // through the normal expense workflow). One payment, one expense.
    expenseRecordId: uuid("expense_record_id").references(() => expenseRecords.id),
    idempotencyKey: uuid("idempotency_key").notNull(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("book_purchase_payments_academy_idempotency_unique").on(table.academyId, table.idempotencyKey),
    uniqueIndex("book_purchase_payments_expense_record_unique").on(table.expenseRecordId).where(sql`${table.expenseRecordId} IS NOT NULL`),
    index("book_purchase_payments_order_id_idx").on(table.purchaseOrderId),
    check("book_purchase_payments_amount_cents_positive", sql`${table.amountCents} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// Course-withdrawal refunds (migration 0036). A refund is money the academy
// returned (manually, outside the system) when a student withdrew from a
// course — recorded as its own row, never as a student payment (it is not
// money received) and never as a reversal (that means "entered in error").
// The cap per enrollment is net paid for that course minus refunds already
// recorded (lib/academies/course-refund-rules.ts); the server derives the
// academy, branch, student and the original payments it came out of from
// the locked enrollment — none of them is taken from the client.
// ---------------------------------------------------------------------------
export const studentCourseRefunds = pgTable(
  "student_course_refunds",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    // The batch's branch at refund time (enrollments have no branch column).
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    // Exactly one owner (migration 0049): the withdrawn course enrollment
    // (every row before 0049) or the withdrawn program enrollment.
    enrollmentId: uuid("enrollment_id").references(() => batchEnrollments.id),
    programEnrollmentId: uuid("program_enrollment_id").references(() => programEnrollments.id),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    method: studentPaymentMethodEnum("method").notNull(),
    // When the money was returned (operator-entered), distinct from createdAt.
    refundedAt: timestamp("refunded_at", { withTimezone: true }).notNull(),
    reference: text("reference"),
    reason: text("reason").notNull(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    // One per dialog submission: a retried request inserts at most once.
    idempotencyKey: uuid("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("student_course_refunds_idempotency").on(table.academyId, table.idempotencyKey),
    index("student_course_refunds_enrollment_idx").on(table.enrollmentId),
    index("student_course_refunds_program_enrollment_idx").on(table.programEnrollmentId),
    check(
      "student_course_refunds_one_owner",
      sql`(${table.enrollmentId} IS NULL) <> (${table.programEnrollmentId} IS NULL)`,
    ),
    index("student_course_refunds_student_idx").on(table.studentId),
    index("student_course_refunds_academy_date_idx").on(table.academyId, table.refundedAt),
    check("student_course_refunds_amount_cents_positive", sql`${table.amountCents} > 0`),
    check("student_course_refunds_reason_length", sql`length(btrim(${table.reason})) BETWEEN 1 AND 500`),
    check("student_course_refunds_reference_length", sql`${table.reference} IS NULL OR length(${table.reference}) <= 200`),
  ],
);

/** Which original payments a refund came out of, and how much from each. */
export const studentCourseRefundPayments = pgTable(
  "student_course_refund_payments",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    refundId: uuid("refund_id")
      .notNull()
      .references(() => studentCourseRefunds.id),
    studentPaymentId: uuid("student_payment_id")
      .notNull()
      .references(() => studentPayments.id),
    amountCents: integer("amount_cents").notNull(),
  },
  (table) => [
    unique("student_course_refund_payments_once").on(table.refundId, table.studentPaymentId),
    index("student_course_refund_payments_payment_idx").on(table.studentPaymentId),
    check("student_course_refund_payments_amount_cents_positive", sql`${table.amountCents} > 0`),
  ],
);

// Public website contact settings (Platform -> Website settings -> Contact
// information; lib/marketing/website-settings.ts). Platform-level, outside
// every academy tenant. Exactly one row: the primary key is a boolean that
// can only ever be true, so a second settings record is impossible at the
// database level. Every contact field is optional; the public page shows
// only what is set.
export const platformWebsiteSettings = pgTable(
  "platform_website_settings",
  {
    id: boolean("id").primaryKey().default(true),
    supportEmail: text("support_email"),
    phone: text("phone"),
    whatsappNumber: text("whatsapp_number"),
    officeAddress: text("office_address"),
    businessHours: text("business_hours"),
    facebookUrl: text("facebook_url"),
    linkedinUrl: text("linkedin_url"),
    instagramUrl: text("instagram_url"),
    xUrl: text("x_url"),
    youtubeUrl: text("youtube_url"),
    tiktokUrl: text("tiktok_url"),
    contactFormEnabled: boolean("contact_form_enabled").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid("updated_by").references(() => users.id),
  },
  (table) => [check("platform_website_settings_singleton", sql`${table.id}`)],
);

export const contactSubmissionStatusEnum = pgEnum("contact_submission_status", ["new", "read", "archived"]);

// Messages sent through the public website contact form. Readable only by
// the platform owner (lib/marketing/contact-submissions.ts). `dedupe_key`
// (a hash of sender, subject, message and day) makes an accidental
// double-submit store one row, not two.
export const contactSubmissions = pgTable(
  "contact_submissions",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    fullName: text("full_name").notNull(),
    email: text("email").notNull(),
    // So the team can call the sender back. Required by the form; nullable
    // only because messages stored before migration 0039 have none.
    phone: text("phone"),
    subject: text("subject").notNull(),
    message: text("message").notNull(),
    status: contactSubmissionStatusEnum("status").notNull().default("new"),
    dedupeKey: text("dedupe_key").notNull(),
    // Set only when the email provider confirmed it accepted the
    // notification to the support address.
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("contact_submissions_dedupe_key_unique").on(table.dedupeKey),
    index("contact_submissions_status_created_idx").on(table.status, table.createdAt),
  ],
);

/**
 * Per-academy limits on a staff role's access, set by the academy owner on
 * the Settings page (lib/academies/role-permissions.ts). One row per
 * (academy, role, permission row) that is limited: "hidden" removes the
 * row's access, "view" makes it read-only. No row means the role keeps its
 * built-in access (lib/auth/academy-permissions.ts). A limit can only take
 * access away, never add it.
 */
export const academyRolePermissionLimits = pgTable(
  "academy_role_permission_limits",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    academyId: uuid("academy_id")
      .notNull()
      .references(() => academies.id),
    role: academyRoleEnum("role").notNull(),
    action: text("action").notNull(),
    level: text("level").$type<"hidden" | "view">().notNull(),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("academy_role_permission_limits_unique").on(table.academyId, table.role, table.action),
    check("academy_role_permission_limits_level_valid", sql`${table.level} IN ('hidden', 'view')`),
  ],
);
