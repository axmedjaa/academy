import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, type DbClient } from "@/lib/db";
import { academyRolePermissionLimits } from "@/lib/db/schema";
import { checkAcademyAccessForContext } from "@/lib/academies/access-gate";
import {
  getRoleDefaultPermissionLevel,
  LIMITABLE_ACADEMY_ROLES,
  PERMISSION_MODULE_ACTIONS,
  PERMISSION_MODULES,
  type AcademyPermissionLevel,
  type LimitableAcademyRole,
  type PermissionLimit,
  type PermissionLimits,
} from "@/lib/auth/academy-permissions";
import type { AuthContext } from "@/lib/auth/auth-context";
import type { AcademyRole } from "@/lib/auth/roles";
import { recordAudit } from "@/lib/audit";

/**
 * Settings > Permissions: the academy owner limits what Administrators,
 * Managers and Trainers can do, one permission row at a time.
 *
 * Each row has three settings:
 * - "manage": the role's built-in access (lib/auth/academy-permissions.ts);
 * - "view": read-only;
 * - "hidden": no access, and its pages leave the menu.
 *
 * A limit only ever lowers access, so a row the role can't use by default
 * stays Hidden, and a read-only row can't be set to Manage. Only the owner
 * sees or changes these settings. The access gate loads the limits with the
 * membership (lib/academies/access-gate.ts), and every permission check
 * applies them (getAcademyPermissionLevel).
 */

export type PermissionSetting = "hidden" | "view" | "manage";

export interface RolePermissionRow {
  action: string;
  label: string;
  description: string;
  setting: PermissionSetting;
  /** The settings this role can be given on this row. */
  allowed: PermissionSetting[];
}

export interface RolePermissions {
  role: LimitableAcademyRole;
  rows: RolePermissionRow[];
}

export interface RolePermissionsError {
  code: "blocked" | "forbidden" | "validation";
  message: string;
}

const FORBIDDEN: RolePermissionsError = {
  code: "forbidden",
  message: "Only the academy owner can change permissions.",
};

/** The limits stored for one role in one academy. */
export async function loadPermissionLimits(
  academyId: string,
  role: AcademyRole,
  executor: DbClient = db,
): Promise<PermissionLimits> {
  if (role === "academy_owner") return {};
  const rows = await executor
    .select({ action: academyRolePermissionLimits.action, level: academyRolePermissionLimits.level })
    .from(academyRolePermissionLimits)
    .where(and(eq(academyRolePermissionLimits.academyId, academyId), eq(academyRolePermissionLimits.role, role)));
  return Object.fromEntries(rows.map((row) => [row.action, row.level]));
}

/** Which settings a row offers, from the role's built-in level. */
export function allowedSettings(defaultLevel: AcademyPermissionLevel): PermissionSetting[] {
  if (defaultLevel === "none") return ["hidden"];
  if (defaultLevel === "view") return ["hidden", "view"];
  return ["hidden", "view", "manage"];
}

/** The setting the screen shows for a row. */
export function currentSetting(defaultLevel: AcademyPermissionLevel, limit: PermissionLimit | undefined): PermissionSetting {
  if (defaultLevel === "none" || limit === "hidden") return "hidden";
  if (defaultLevel === "view" || limit === "view") return "view";
  return "manage";
}

export type GetRolePermissionsResult =
  | { ok: true; roles: RolePermissions[] }
  | { ok: false; error: RolePermissionsError };

export async function getRolePermissions(actorContext: AuthContext): Promise<GetRolePermissionsResult> {
  const access = await checkAcademyAccessForContext(actorContext);
  if (access.level === "blocked") return { ok: false, error: { code: "blocked", message: access.message } };
  if (access.membershipRole !== "academy_owner") return { ok: false, error: FORBIDDEN };

  const stored = await db
    .select({
      role: academyRolePermissionLimits.role,
      action: academyRolePermissionLimits.action,
      level: academyRolePermissionLimits.level,
    })
    .from(academyRolePermissionLimits)
    .where(eq(academyRolePermissionLimits.academyId, access.academyId));

  const roles = LIMITABLE_ACADEMY_ROLES.map((role) => ({
    role,
    rows: PERMISSION_MODULES.map((module) => {
      const defaultLevel = getRoleDefaultPermissionLevel(role, module.action);
      const limit = stored.find((row) => row.role === role && row.action === module.action)?.level;
      return {
        ...module,
        setting: currentSetting(defaultLevel, limit),
        allowed: allowedSettings(defaultLevel),
      };
    }),
  }));
  return { ok: true, roles };
}

const setRolePermissionSchema = z.object({
  role: z.enum(LIMITABLE_ACADEMY_ROLES),
  action: z.string().refine((action) => PERMISSION_MODULE_ACTIONS.has(action), "Unknown permission."),
  setting: z.enum(["hidden", "view", "manage"]),
});

export type SetRolePermissionInput = z.input<typeof setRolePermissionSchema>;

export type SetRolePermissionResult =
  | { ok: true; setting: PermissionSetting }
  | { ok: false; error: RolePermissionsError };

export async function setRolePermission(
  actorContext: AuthContext,
  input: SetRolePermissionInput,
): Promise<SetRolePermissionResult> {
  const access = await checkAcademyAccessForContext(actorContext);
  if (access.level === "blocked") return { ok: false, error: { code: "blocked", message: access.message } };
  if (access.membershipRole !== "academy_owner") return { ok: false, error: FORBIDDEN };

  const parsed = setRolePermissionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: { code: "validation", message: parsed.error.issues[0]?.message ?? "Invalid input." } };
  }
  const { role, action, setting } = parsed.data;
  const defaultLevel = getRoleDefaultPermissionLevel(role, action);
  if (!allowedSettings(defaultLevel).includes(setting)) {
    return { ok: false, error: { code: "validation", message: "This role can't be given more access than it has by default." } };
  }

  // "manage" is the built-in access, which is no row at all. "view" on a
  // read-only row is also the built-in access.
  const limit: PermissionLimit | null =
    setting === "manage" || defaultLevel === "none" || (setting === "view" && defaultLevel === "view") ? null : setting;

  await db.transaction(async (tx) => {
    const where = and(
      eq(academyRolePermissionLimits.academyId, access.academyId),
      eq(academyRolePermissionLimits.role, role),
      eq(academyRolePermissionLimits.action, action),
    );
    const [before] = await tx.select({ level: academyRolePermissionLimits.level }).from(academyRolePermissionLimits).where(where).limit(1);
    if ((before?.level ?? null) === limit) return;

    if (limit === null) {
      await tx.delete(academyRolePermissionLimits).where(where);
    } else {
      await tx
        .insert(academyRolePermissionLimits)
        .values({ academyId: access.academyId, role, action, level: limit, updatedBy: actorContext.userId })
        .onConflictDoUpdate({
          target: [academyRolePermissionLimits.academyId, academyRolePermissionLimits.role, academyRolePermissionLimits.action],
          set: { level: limit, updatedBy: actorContext.userId, updatedAt: new Date() },
        });
    }

    await recordAudit(
      {
        actorUserId: actorContext.userId,
        actorRole: access.membershipRole,
        academyId: access.academyId,
        action: "setRolePermission",
        entityType: "academy_role_permission",
        entityId: access.academyId,
        before: { role, action, setting: currentSetting(defaultLevel, before?.level) },
        after: { role, action, setting },
      },
      tx,
    );
  });

  return { ok: true, setting };
}
