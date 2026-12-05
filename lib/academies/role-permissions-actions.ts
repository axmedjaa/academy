"use server";

import { revalidatePath } from "next/cache";
import { getAuthContext } from "@/lib/auth/auth-context";
import { setRolePermission, type SetRolePermissionInput, type SetRolePermissionResult } from "@/lib/academies/role-permissions";

export async function setRolePermissionAction(input: SetRolePermissionInput): Promise<SetRolePermissionResult> {
  const context = await getAuthContext();
  if (!context) return { ok: false, error: { code: "forbidden", message: "You must be signed in." } };
  const result = await setRolePermission(context, input);
  // Every academy page reads the limits, so refresh them all.
  if (result.ok) revalidatePath("/academy", "layout");
  return result;
}
