"use server";

import { revalidatePath } from "next/cache";
import { getAuthContext } from "@/lib/auth/auth-context";
import {
  createResource,
  deleteResource,
  getResourceFileUrl,
  requestResourceUpload,
  type CreateResourceInput,
  type CreateResourceResult,
  type DeleteResourceResult,
  type GetResourceFileUrlResult,
  type RequestResourceUploadResult,
} from "@/lib/academies/resources";

const UNAUTHENTICATED = { ok: false as const, error: { code: "forbidden" as const, message: "You must be signed in." } };

export async function requestResourceUploadAction(input: { fileSizeBytes: number }): Promise<RequestResourceUploadResult> {
  const context = await getAuthContext();
  return context ? requestResourceUpload(context, input) : UNAUTHENTICATED;
}

export async function createResourceAction(input: CreateResourceInput): Promise<CreateResourceResult> {
  const context = await getAuthContext();
  if (!context) return UNAUTHENTICATED;
  const result = await createResource(context, input);
  if (result.ok) revalidatePath("/academy/resources");
  return result;
}

export async function deleteResourceAction(resourceId: string): Promise<DeleteResourceResult> {
  const context = await getAuthContext();
  if (!context) return UNAUTHENTICATED;
  const result = await deleteResource(context, resourceId);
  if (result.ok) revalidatePath("/academy/resources");
  return result;
}

/** The link the View dialog shows the PDF from. */
export async function getResourcePreviewUrlAction(resourceId: string): Promise<GetResourceFileUrlResult> {
  const context = await getAuthContext();
  return context ? getResourceFileUrl(context, resourceId, "inline") : UNAUTHENTICATED;
}
