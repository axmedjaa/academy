"use client";

import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createResourceAction, requestResourceUploadAction } from "@/lib/academies/resources-actions";
import {
  formatFileSize,
  GENERAL_PROGRAM,
  STAFF_AUDIENCES,
  STAFF_AUDIENCE_LABELS,
  type ResourceVisibility,
  type StaffAudience,
} from "@/lib/academies/resource-options";
import { PDF_CONTENT_TYPE, PDF_POLICY } from "@/lib/storage/upload-policy";
import { NETWORK_ERROR_MESSAGE } from "@/lib/ui/guard-action";
import { countPdfPages } from "@/lib/ui/pdf-page-count";
import { showSuccessToast } from "@/lib/ui/toast";
import { Button } from "@/app/academy/_shell/ui";
import { Icon } from "@/app/academy/_shell/icons";
import {
  controlClass,
  DesignDialog,
  DField,
  DialogBody,
  DialogFooter,
  FormErrorBanner,
  invalidProps,
} from "@/app/academy/_shell/design-form";

interface ProgramOption {
  id: string;
  name: string;
}

const VISIBILITY_CHOICES: { value: ResourceVisibility; label: string; description: string }[] = [
  { value: "public", label: "Public", description: "Everyone, including visitors and people without an account." },
  { value: "staff", label: "Staff only", description: "Choose which staff can see it." },
];

/** "Which staff" appears below the fold on short screens; bring it into view
 * when it does. Declared here so it runs once, not on every render. */
const revealOnMount = (element: HTMLElement | null) => element?.scrollIntoView({ block: "nearest" });

/** "Add resource" and its dialog (design B15). */
export function AddResourceButton({ programs }: { programs: ProgramOption[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // The dialog stays open while a file is on its way, so the upload can't be
  // lost to a stray click outside.
  const [busy, setBusy] = useState(false);
  const close = () => !busy && setOpen(false);

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)} className="h-11 gap-2">
        <Icon name="plus" width={18} height={18} />
        Add resource
      </Button>
      <DesignDialog
        open={open}
        onOpenChange={close}
        title="Add resource"
        description="Upload a PDF document and choose who can see it."
      >
        {open && (
          <AddResourceForm
            programs={programs}
            onBusyChange={setBusy}
            onCancel={close}
            onAdded={() => {
              setOpen(false);
              showSuccessToast("Resource added.");
              router.refresh();
            }}
          />
        )}
      </DesignDialog>
    </>
  );
}

/** Sends the file straight to storage. Resolves to false when it didn't get
 * there. XHR because fetch has no upload progress. */
function putFile(url: string, file: File, onProgress: (percent: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", PDF_CONTENT_TYPE);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
    xhr.onerror = () => resolve(false);
    xhr.send(file);
  });
}

function AddResourceForm({
  programs,
  onBusyChange,
  onCancel,
  onAdded,
}: {
  programs: ProgramOption[];
  onBusyChange: (busy: boolean) => void;
  onCancel: () => void;
  onAdded: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [program, setProgram] = useState(GENERAL_PROGRAM);
  const [visibility, setVisibility] = useState<ResourceVisibility>("public");
  const [staffAudience, setStaffAudience] = useState<StaffAudience>("all");
  const [errors, setErrors] = useState<{ file?: string; name?: string; form?: string }>({});
  const [dragging, setDragging] = useState(false);
  /** What the submit button says while working; null when idle. */
  const [progress, setProgress] = useState<string | null>(null);
  const busy = progress !== null;

  function pick(next: File | undefined) {
    if (!next || busy) return;
    let problem: string | undefined;
    if (next.type !== PDF_CONTENT_TYPE && !/\.pdf$/i.test(next.name)) problem = "Only PDF files can be added.";
    else if (next.size > PDF_POLICY.maxSizeBytes) problem = "This file is larger than 20 MB.";
    else if (next.size === 0) problem = "That file is empty.";
    if (problem) {
      setErrors({ ...errors, file: problem });
      return;
    }
    setFile(next);
    if (!name.trim()) setName(next.name.replace(/\.pdf$/i, "").slice(0, 200));
    setErrors({});
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    pick(event.dataTransfer.files[0]);
  }

  /** Resolves to an error message, or null when the document was added. */
  async function upload(selected: File): Promise<string | null> {
    const requested = await requestResourceUploadAction({ fileSizeBytes: selected.size });
    if (!requested.ok) return requested.error.message;
    const pageCount = await countPdfPages(selected);
    const sent = await putFile(requested.uploadUrl, selected, (percent) => setProgress(`Uploading… ${percent}%`));
    if (!sent) return "The file could not be uploaded. Check your connection and try again.";
    setProgress("Checking…");
    const created = await createResourceAction({
      key: requested.key,
      name,
      program,
      visibility,
      staffAudience: visibility === "staff" ? staffAudience : null,
      pageCount,
    });
    return created.ok ? null : created.error.message;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const nameError = name.trim() ? undefined : "Enter a name for this document.";
    setErrors({ file: file ? undefined : "Choose a PDF file.", name: nameError });
    if (!file || nameError) {
      (file ? nameRef : fileRef).current?.focus();
      return;
    }

    setProgress("Uploading…");
    onBusyChange(true);
    const problem = await upload(file).catch(() => NETWORK_ERROR_MESSAGE);
    onBusyChange(false);
    setProgress(null);
    if (problem) setErrors({ form: problem });
    else onAdded();
  }

  const dropZoneTone = dragging
    ? "border-brand bg-brand-tint"
    : errors.file
      ? "border-danger bg-app"
      : "border-border-strong bg-app hover:border-brand";

  return (
    <form noValidate onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogBody>
        <div className="flex flex-col gap-4">
          <DField label="PDF file" name="file" required error={errors.file}>
            <span
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={drop}
              className={`relative flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-[22px] text-center transition-colors duration-150 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 ${dropZoneTone}`}
            >
              <input
                ref={fileRef}
                type="file"
                accept={PDF_POLICY.acceptAttribute}
                disabled={busy}
                onChange={(event) => {
                  pick(event.target.files?.[0]);
                  // Lets the same file be chosen again after an error.
                  event.target.value = "";
                }}
                className="sr-only"
                {...invalidProps("file", errors.file)}
              />
              {file ? (
                <>
                  <span
                    aria-hidden="true"
                    className="flex h-11 w-9 items-end justify-center rounded-[5px] border border-danger-line bg-danger-bg pb-1 text-[10px] font-bold text-danger"
                  >
                    PDF
                  </span>
                  <span className="text-sm font-semibold [overflow-wrap:anywhere]">{file.name}</span>
                  <span className="text-xs font-normal text-muted">{formatFileSize(file.size)} · Click to change</span>
                </>
              ) : (
                <>
                  <span className="text-sm font-semibold text-brand-text">Choose a PDF</span>
                  <span className="text-xs font-normal text-muted">or drop it here. PDF only, up to 20 MB.</span>
                </>
              )}
            </span>
          </DField>

          <DField label="Name" name="name" required error={errors.name}>
            <input
              ref={nameRef}
              type="text"
              value={name}
              maxLength={200}
              disabled={busy}
              placeholder="e.g. Student Handbook 2026"
              onChange={(event) => {
                setName(event.target.value);
                setErrors({ ...errors, name: undefined });
              }}
              className={controlClass(Boolean(errors.name))}
              {...invalidProps("name", errors.name)}
            />
          </DField>

          <DField label="Program" name="program">
            <select
              value={program}
              disabled={busy}
              onChange={(event) => setProgram(event.target.value)}
              className={controlClass(false)}
            >
              {programs.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
              <option value={GENERAL_PROGRAM}>General</option>
            </select>
          </DField>

          <DField label="Who can see it" name="visibility" group>
            <span className="flex flex-col gap-2">
              {VISIBILITY_CHOICES.map((choice) => (
                <label
                  key={choice.value}
                  className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface px-3.5 py-3 transition-colors duration-150 has-[:checked]:border-brand has-[:checked]:bg-brand-tint has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/30"
                >
                  <input
                    type="radio"
                    name="visibility"
                    value={choice.value}
                    checked={visibility === choice.value}
                    disabled={busy}
                    onChange={() => setVisibility(choice.value)}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className="mt-0.5 h-[18px] w-[18px] shrink-0 rounded-full border-2 border-brand bg-surface shadow-[inset_0_0_0_3px_var(--color-surface)] peer-checked:bg-brand"
                  />
                  <span className="flex flex-col">
                    <span className="text-sm font-bold">{choice.label}</span>
                    <span className="text-[13px] font-normal text-text3">{choice.description}</span>
                  </span>
                </label>
              ))}
            </span>
          </DField>

          {visibility === "staff" && (
            <DField
              label="Which staff"
              name="staffAudience"
              hint="Owners, administrators and managers always see every document."
            >
              <select
                ref={revealOnMount}
                value={staffAudience}
                disabled={busy}
                onChange={(event) => setStaffAudience(event.target.value as StaffAudience)}
                className={controlClass(false)}
              >
                {STAFF_AUDIENCES.map((audience) => (
                  <option key={audience} value={audience}>
                    {STAFF_AUDIENCE_LABELS[audience]}
                  </option>
                ))}
              </select>
            </DField>
          )}
        </div>
        <FormErrorBanner message={errors.form} />
      </DialogBody>
      <DialogFooter onCancel={onCancel} submitLabel="Upload resource" pending={busy} pendingLabel={progress ?? undefined} />
    </form>
  );
}
