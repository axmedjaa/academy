"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { deleteResourceAction, getResourcePreviewUrlAction } from "@/lib/academies/resources-actions";
import type { ResourceRecord } from "@/lib/academies/resources";
import { audienceLabel, formatFileSize, formatPageCount } from "@/lib/academies/resource-options";
import { formatDate } from "@/lib/ui/date";
import { NETWORK_ERROR_MESSAGE } from "@/lib/ui/guard-action";
import { showErrorToast, showSuccessToast } from "@/lib/ui/toast";
import { ConfirmButton } from "@/app/academy/_shell/confirm-dialog";
import { DesignDialog, DialogBody } from "@/app/academy/_shell/design-form";

/** Cover tints, repeated in card order (design `CV`). */
const COVERS = [
  { cover: "bg-brand-tint", ink: "bg-brand" },
  { cover: "bg-warning-bg", ink: "bg-[#C2760A]" },
  { cover: "bg-info-bg", ink: "bg-[#1D4ED8]" },
  { cover: "bg-success-bg", ink: "bg-[#15803D]" },
];

const FOOTER_BTN =
  "inline-flex h-11 items-center justify-center rounded-lg px-[18px] text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40";

const fileHref = (id: string) => `/resources/${id}`;
const downloadHref = (id: string) => `/resources/${id}?download=1`;

const sizeLine = (resource: ResourceRecord) =>
  [formatFileSize(resource.fileSizeBytes), resource.pageCount ? formatPageCount(resource.pageCount) : null]
    .filter(Boolean)
    .join(" · ");

export function ResourceGrid({ resources, canManage }: { resources: ResourceRecord[]; canManage: boolean }) {
  const router = useRouter();
  const [viewing, setViewing] = useState<ResourceRecord | null>(null);
  const [deleting, setDeleting] = useState<ResourceRecord | null>(null);

  return (
    <>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(280px,100%),1fr))] gap-4">
        {resources.map((resource, index) => (
          <li
            key={resource.id}
            className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-2.5 shadow-[0_4px_14px_rgba(17,24,39,0.06)] transition-shadow duration-150 hover:shadow-[0_8px_22px_rgba(17,24,39,0.12)]"
          >
            <Cover index={index} label={audienceLabel(resource.visibility, resource.staffAudience)} />
            <div className="flex min-h-[62px] flex-1 flex-col gap-0.5 px-1.5">
              <h2 className="text-[15px] font-bold leading-[1.3] text-ink [overflow-wrap:anywhere]">{resource.name}</h2>
              <p className="text-xs text-muted">
                {resource.programName ?? "General"} · {formatDate(resource.createdAt)} · {resource.createdByName}
              </p>
            </div>
            <div className="flex flex-wrap items-center border-t border-subtle px-1.5 pb-1 pt-2.5">
              <span className="flex flex-1 flex-col whitespace-nowrap text-xs leading-snug text-text3">
                <span>{formatFileSize(resource.fileSizeBytes)}</span>
                {resource.pageCount && <span>{formatPageCount(resource.pageCount)}</span>}
              </span>
              {canManage && (
                <button
                  type="button"
                  onClick={() => setDeleting(resource)}
                  aria-label={`Delete ${resource.name}`}
                  className="h-11 rounded-lg px-1.5 text-xs font-medium text-muted transition-colors duration-150 hover:text-danger"
                >
                  Delete
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewing(resource)}
                aria-label={`View ${resource.name}`}
                className="mr-1 h-11 whitespace-nowrap rounded-lg px-1.5 text-[13px] font-semibold text-brand-text hover:text-brand-hover"
              >
                View <span aria-hidden="true">→</span>
              </button>
              <a
                href={downloadHref(resource.id)}
                aria-label={`Download ${resource.name}`}
                className="inline-flex h-11 items-center rounded-full bg-[linear-gradient(135deg,#A9BF03,#D6E49A)] px-3.5 text-[13px] font-bold !text-night shadow-[0_4px_10px_rgba(110,140,2,0.35)] transition-[filter] duration-150 hover:no-underline hover:brightness-105"
              >
                Download
              </a>
            </div>
          </li>
        ))}
      </ul>

      <DesignDialog
        open={viewing !== null}
        onOpenChange={(open) => !open && setViewing(null)}
        title={viewing?.name ?? ""}
        description={viewing ? `${sizeLine(viewing)} · ${audienceLabel(viewing.visibility, viewing.staffAudience)}` : undefined}
        width={720}
      >
        {viewing && <ResourceViewer key={viewing.id} resource={viewing} onClose={() => setViewing(null)} />}
      </DesignDialog>

      {deleting && (
        <ConfirmButton
          label="Delete"
          variant="dangerSolid"
          open
          onOpenChange={(open) => !open && setDeleting(null)}
          title={`Delete "${deleting.name}"?`}
          description="The file is removed for everyone, and any link to it stops working. This cannot be undone."
          successMessage="Resource deleted."
          onConfirm={() => deleteResourceAction(deleting.id)}
          onSuccess={() => router.refresh()}
        />
      )}
    </>
  );
}

function Cover({ index, label }: { index: number; label: string }) {
  const { cover, ink } = COVERS[index % COVERS.length];
  return (
    <div className={`relative flex h-[132px] items-center justify-center overflow-hidden rounded-xl ${cover}`}>
      <span aria-hidden="true" className="absolute h-24 w-[74px] translate-x-[26px] rotate-[9deg] rounded-md bg-surface opacity-60" />
      <span
        aria-hidden="true"
        className="relative flex h-[100px] w-[78px] -rotate-[5deg] flex-col gap-[5px] rounded-md bg-surface px-[9px] py-2.5 shadow-[0_8px_18px_rgba(17,24,39,0.18)]"
      >
        <span className={`self-start rounded-[3px] px-[5px] py-px text-[9px] font-bold text-white ${ink}`}>PDF</span>
        {["w-full", "w-full", "w-[70%]", "w-full"].map((width, line) => (
          <span key={line} className={`h-[5px] rounded-[3px] opacity-35 ${width} ${ink}`} />
        ))}
      </span>
      <span className="absolute left-2.5 top-2.5 rounded-full bg-surface px-2.5 py-[3px] text-xs font-semibold text-ink">{label}</span>
    </div>
  );
}

/** The real PDF in the browser's own viewer. Phones often can't show a PDF
 * inside a page, so below 640px the dialog offers to open it instead. */
function ResourceViewer({ resource, onClose }: { resource: ResourceRecord; onClose: () => void }) {
  const [preview, setPreview] = useState<{ url?: string; error?: string }>({});

  useEffect(() => {
    let current = true;
    getResourcePreviewUrlAction(resource.id)
      .then((result) => current && setPreview(result.ok ? { url: result.url } : { error: result.error.message }))
      .catch(() => current && setPreview({ error: NETWORK_ERROR_MESSAGE }));
    return () => {
      current = false;
    };
  }, [resource.id]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(new URL(fileHref(resource.id), window.location.origin).href);
      showSuccessToast("Link copied.");
    } catch {
      showErrorToast("The link could not be copied.");
    }
  }

  return (
    <>
      <DialogBody>
        <div className="hidden h-[60dvh] items-center justify-center overflow-hidden rounded-xl bg-border sm:flex">
          {preview.url ? (
            <iframe src={preview.url} title={resource.name} className="h-full w-full border-0" />
          ) : (
            <p role={preview.error ? "alert" : "status"} className="px-6 text-center text-sm text-text3">
              {preview.error ?? "Opening document…"}
            </p>
          )}
        </div>
        <a
          href={fileHref(resource.id)}
          target="_blank"
          rel="noopener"
          className="flex min-h-11 items-center justify-center text-sm font-semibold !text-brand-text sm:mt-2 sm:text-[13px]"
        >
          Open in a new tab
        </a>
      </DialogBody>
      <div className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3">
        {resource.visibility === "public" && (
          <button type="button" onClick={copyLink} className={`${FOOTER_BTN} mr-auto text-brand-text hover:bg-brand-tint`}>
            Copy link
          </button>
        )}
        <button type="button" onClick={onClose} className={`${FOOTER_BTN} border border-border bg-surface text-ink hover:bg-app`}>
          Close
        </button>
        <a href={downloadHref(resource.id)} className={`${FOOTER_BTN} bg-brand !text-white hover:bg-brand-hover hover:no-underline`}>
          Download
        </a>
      </div>
    </>
  );
}
