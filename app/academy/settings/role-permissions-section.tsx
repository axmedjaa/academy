"use client";

import { useState, useTransition } from "react";
import { setRolePermissionAction } from "@/lib/academies/role-permissions-actions";
import type { PermissionSetting, RolePermissions } from "@/lib/academies/role-permissions";
import { ACADEMY_ROLE_LABELS } from "@/lib/auth/role-labels";
import { ErrorMessage } from "@/app/academy/_shell/ui";

const SETTINGS: { value: PermissionSetting; label: string }[] = [
  { value: "hidden", label: "Hidden" },
  { value: "view", label: "View" },
  { value: "manage", label: "Manage" },
];

/**
 * Settings > Permissions (owner only): per role, each section can be
 * Hidden, View (read-only) or Manage (the role's normal access). Options
 * above a role's normal access are disabled: this can only take access
 * away. Each click saves straight away, like the notification toggles.
 */
export function RolePermissionsSection({ roles }: { roles: RolePermissions[] }) {
  const [activeRole, setActiveRole] = useState(roles[0]?.role);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Optimistic settings keyed by "role|action"; the next page load reads
  // the saved values again.
  const [local, setLocal] = useState<Record<string, PermissionSetting>>({});

  const current = roles.find((r) => r.role === activeRole) ?? roles[0];
  if (!current) return null;

  function choose(action: string, previous: PermissionSetting, next: PermissionSetting) {
    if (previous === next) return;
    const key = `${current.role}|${action}`;
    setError(null);
    setLocal((prev) => ({ ...prev, [key]: next }));
    startTransition(async () => {
      const result = await setRolePermissionAction({ role: current.role, action, setting: next });
      if (!result.ok) {
        setLocal((prev) => ({ ...prev, [key]: previous }));
        setError(result.error.message);
      }
    });
  }

  return (
    <section className="mb-8 rounded-card border border-border bg-surface p-5 shadow-card" aria-labelledby="permissions-title">
      <h2 id="permissions-title" className="text-[15px] font-semibold text-ink">
        Permissions
      </h2>
      <p className="mt-0.5 text-[13px] text-muted">
        Choose what each staff role can do. You, the owner, always have full access. Changes save immediately.
      </p>

      <div role="tablist" aria-label="Role" className="mt-4 inline-flex flex-wrap rounded-lg border border-border bg-app p-1">
        {roles.map((r) => {
          const selected = r.role === current.role;
          return (
            <button
              key={r.role}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveRole(r.role)}
              className={`min-h-9 rounded-md px-3 text-[13px] font-semibold transition-colors duration-150 ${
                selected ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink"
              }`}
            >
              {ACADEMY_ROLE_LABELS[r.role]}
            </button>
          );
        })}
      </div>

      <p className="mt-3 text-xs text-muted">
        <span className="font-semibold text-ink">Hidden</span>: not shown. <span className="font-semibold text-ink">View</span>: can see
        only. <span className="font-semibold text-ink">Manage</span>: can add and edit, as normal for this role.
      </p>

      {error && (
        <div className="mt-3">
          <ErrorMessage message={error} />
        </div>
      )}

      <ul role="list" className="mt-2 divide-y divide-border">
        {current.rows.map((row) => {
          const setting = local[`${current.role}|${row.action}`] ?? row.setting;
          const locked = row.allowed.length === 1;
          return (
            <li key={row.action} className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
              <span className="min-w-0 text-sm text-ink">
                {row.label}
                <span className="block text-xs text-muted">
                  {locked ? `${ACADEMY_ROLE_LABELS[current.role]}s never have access to this.` : row.description}
                </span>
              </span>
              <div role="radiogroup" aria-label={`${row.label} for ${ACADEMY_ROLE_LABELS[current.role]}`} className="inline-flex shrink-0 overflow-hidden rounded-lg border border-border">
                {SETTINGS.map((option) => {
                  const checked = setting === option.value;
                  const allowed = row.allowed.includes(option.value);
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      disabled={!allowed || isPending}
                      title={allowed ? undefined : "More than this role's normal access"}
                      onClick={() => choose(row.action, setting, option.value)}
                      className={`min-h-9 min-w-[4.5rem] border-l border-border px-3 text-[13px] font-semibold transition-colors duration-150 first:border-l-0 disabled:cursor-not-allowed ${
                        checked ? "bg-ink text-surface" : allowed ? "bg-surface text-text2 hover:bg-app" : "bg-surface text-border-strong"
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
