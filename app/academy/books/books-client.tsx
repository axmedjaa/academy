"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { BookRecord } from "@/lib/academies/books";
import type { BookSaleListRow } from "@/lib/academies/book-sales";
import {
  MAX_STOCK_ADJUSTMENT,
  STOCK_IN_REASONS,
  STOCK_OUT_REASONS,
  STOCK_REASON_LABEL,
  getStockStatus,
  type StockDirection,
} from "@/lib/academies/book-stock";
import {
  adjustBookStockAction,
  confirmBookCoverUploadAction,
  createBookAction,
  removeBookCoverAction,
  requestBookCoverUploadUrlAction,
  requestNewBookCoverUploadUrlAction,
  updateBookAction,
} from "@/lib/academies/books-actions";
import { addBookSalePaymentAction, createBookSaleAction, refundBookSaleAction } from "@/lib/academies/book-sales-actions";
import { MAX_RASTER_IMAGE_SIZE_BYTES, RASTER_IMAGE_ACCEPT_ATTRIBUTE, isRasterImageContentType } from "@/lib/storage/upload-policy";
import { NETWORK_ERROR_MESSAGE } from "@/lib/ui/guard-action";
import { centsToDollars, dollarsToCents, formatMoney } from "@/lib/ui/money";
import { showErrorToast, showSuccessToast } from "@/lib/ui/toast";
import { Badge, Button } from "@/app/academy/_shell/ui";
import { ConfirmButton } from "@/app/academy/_shell/confirm-dialog";
import { Icon } from "@/app/academy/_shell/icons";
import { ROW_BTN, ROW_BTN_DANGER, ROW_BTN_PRIMARY } from "@/app/academy/_shell/page-blocks";
import { StudentPicker, type StudentPickerOption } from "@/app/academy/_shell/student-picker";
import {
  ActionDialog,
  ChoiceChips,
  DField,
  DesignDialog,
  DialogBody,
  DialogFooter,
  FieldGrid,
  FormErrorBanner,
  FormSummary,
  ReasonField,
  controlClass,
  invalidProps,
  onDesignSubmit,
  useDesignForm,
  type DesignFormRule,
} from "@/app/academy/_shell/design-form";

/**
 * Books client pieces (design A16). Every write is the existing books /
 * book-sales server action (permission, academy scope, stock and balance
 * rules, audit), so these only collect input and show the result.
 */

const BOOK_METHODS = [
  { value: "cash", label: "Cash", icon: "cash" },
  { value: "mobile_money", label: "Mobile money", icon: "phone" },
];

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

/** "now" for a datetime-local input, in the browser's own time zone. */
function localNow(): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

function uploadCoverFile(url: string, file: File): Promise<void> {
  return fetch(url, { method: "PUT", headers: { "Content-Type": file.type }, body: file }).then((response) => {
    if (!response.ok) throw new Error(`The cover upload was rejected by storage (HTTP ${response.status}).`);
  });
}

function coverProblem(file: File): string | null {
  if (!isRasterImageContentType(file.type)) return "The cover must be a JPEG, PNG, WebP or AVIF image.";
  if (file.size > MAX_RASTER_IMAGE_SIZE_BYTES) return "The cover must be 10 MB or smaller.";
  return null;
}

const STOCK_LABEL = { in_stock: "In stock", low_stock: "Low stock", out_of_stock: "Out of stock" } as const;
const STOCK_TONE = { in_stock: "green", low_stock: "amber", out_of_stock: "red" } as const;

export function StockBadge({ quantity, inactive }: { quantity: number; inactive?: boolean }) {
  if (inactive) return <Badge label="Inactive" tone="gray" />;
  const status = getStockStatus(quantity);
  return <Badge label={STOCK_LABEL[status]} tone={STOCK_TONE[status]} />;
}

/* ------------------------------------------------------------------ */
/* Add book                                                            */
/* ------------------------------------------------------------------ */

const amountRule = (name: string, label: string, allowZero = false): DesignFormRule => ({
  name,
  label,
  required: true,
  check: (value) => {
    const cents = dollarsToCents(value);
    return cents === null || (!allowZero && cents <= 0) ? `Enter ${label.toLowerCase().replace(/ \(usd\)/, "")}, for example 15.00.` : null;
  },
});

const BOOK_RULES: DesignFormRule[] = [
  { name: "name", label: "Title", required: true },
  amountRule("priceDollars", "Price (USD)", true),
  {
    name: "stockQuantity",
    label: "Opening stock",
    required: true,
    check: (value) => (/^\d+$/.test(value.trim()) ? null : "Enter a whole number of copies, for example 20."),
  },
];

export function AddBookButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-2">
        <Icon name="book" width={18} height={18} />
        Add book
      </Button>
      <DesignDialog open={open} onOpenChange={setOpen} title="Add book" description="A cover image is optional. Books without one show a placeholder.">
        {open && (
          <AddBookForm
            onCancel={() => setOpen(false)}
            onSaved={() => {
              setOpen(false);
              router.refresh();
            }}
          />
        )}
      </DesignDialog>
    </>
  );
}

/**
 * Stock adjustment (Books > Stock): "Add" for copies that arrived, "Remove"
 * for copies that left without a sale. A reason is always required ("Other"
 * also needs a note); a removal can't take more than is in stock. Money is
 * never touched, and each adjustment appears in the book's stock history.
 * Shown only to staff who can manage books; the server checks again.
 */
/** One half of the compact Add / Remove control in a stock row (a joined
 * pair inside one bordered group; see the Stock tab). */
const STOCK_SEGMENT =
  "inline-flex h-9 items-center gap-1.5 whitespace-nowrap px-3 text-[13px] font-semibold transition-colors duration-150 focus-visible:relative focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40 disabled:cursor-not-allowed disabled:text-muted disabled:opacity-60 disabled:hover:bg-transparent";

export function StockAdjustButton({
  book,
  direction,
  segment = false,
}: {
  book: Pick<BookRecord, "id" | "name" | "stockQuantity">;
  direction: StockDirection;
  /** Render as one half of the joined Add / Remove control. */
  segment?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const adding = direction === "in";
  const reasons = (adding ? STOCK_IN_REASONS : STOCK_OUT_REASONS).map((value) => ({ value, label: STOCK_REASON_LABEL[value] }));
  const disabled = !adding && book.stockQuantity <= 0;
  return (
    <>
      <button
        type="button"
        className={
          segment
            ? `${STOCK_SEGMENT} ${adding ? "text-brand-text hover:bg-brand-tint" : "text-ink hover:bg-app"}`
            : adding
              ? ROW_BTN_PRIMARY
              : ROW_BTN
        }
        onClick={() => setOpen(true)}
        disabled={disabled}
        title={disabled ? "No copies in stock to remove." : undefined}
        aria-label={`${adding ? "Add stock to" : "Remove stock from"} ${book.name}`}
      >
        {segment && <Icon name={adding ? "plus" : "minus"} width={16} height={16} strokeWidth={2.2} />}
        {adding ? "Add" : "Remove"}
      </button>
      <ActionDialog
        open={open}
        onOpenChange={setOpen}
        title={adding ? "Add stock" : "Remove stock"}
        description={
          adding
            ? "Record copies that arrived. Stock goes up by the number you enter."
            : "Record copies that left without a sale, such as damaged or lost books. Sales and income are not changed."
        }
        summary={[
          { label: "Book", value: book.name },
          { label: "In stock now", value: book.stockQuantity },
        ]}
        submitLabel={adding ? "Add stock" : "Remove stock"}
        pendingLabel={adding ? "Adding…" : "Removing…"}
        danger={!adding}
        rules={[
          {
            name: "quantity",
            label: "Copies",
            required: true,
            check: (value) => {
              const v = value.trim();
              if (!/^\d+$/.test(v) || Number(v) < 1) return "Enter a whole number of copies, at least 1.";
              if (Number(v) > MAX_STOCK_ADJUSTMENT) return `Enter at most ${MAX_STOCK_ADJUSTMENT.toLocaleString("en-US")} copies.`;
              if (!adding && Number(v) > book.stockQuantity) return `Only ${book.stockQuantity} in stock.`;
              return null;
            },
          },
        ]}
        run={async (data) => {
          const reason = String(data.get("reason") ?? "");
          const note = String(data.get("note") ?? "").trim();
          if (reason === "other" && !note) return "Add a note explaining the change.";
          try {
            const quantity = Number(String(data.get("quantity") ?? "").trim());
            const result = await adjustBookStockAction(book.id, { direction, quantity, reason, note: note || undefined });
            if (!result.ok) return result.error?.message ?? "The stock couldn't be changed.";
            const copies = `${quantity} ${quantity === 1 ? "copy" : "copies"}`;
            showSuccessToast(`${copies} ${adding ? "added" : "removed"}. ${result.stockQuantity ?? ""} in stock now.`.trim());
            setOpen(false);
            router.refresh();
            return null;
          } catch {
            return NETWORK_ERROR_MESSAGE;
          }
        }}
        onDone={() => undefined}
      >
        {({ errors, blur }) => (
          <>
            <DField
              label={adding ? "Copies to add" : "Copies to remove"}
              name="quantity"
              required
              error={errors.quantity}
              hint={adding ? undefined : `${book.stockQuantity} in stock.`}
            >
              <input
                type="text"
                inputMode="numeric"
                name="quantity"
                autoFocus
                onBlur={blur("quantity")}
                className={controlClass(Boolean(errors.quantity))}
                {...invalidProps("quantity", errors.quantity)}
              />
            </DField>
            <DField label="Reason" name="reason" group required>
              <ChoiceChips name="reason" defaultValue={reasons[0].value} options={reasons} />
            </DField>
            <DField label="Note" name="note" hint="Required when the reason is Other. For example: supplier invoice 1042.">
              <input type="text" name="note" maxLength={300} className={controlClass(false)} />
            </DField>
          </>
        )}
      </ActionDialog>
    </>
  );
}

export interface BookSuggestions {
  subjects: string[];
  classes: string[];
}

/** Subject and class are free text (no fixed list exists in the product);
 * values already used in the catalogue are offered as suggestions. */
function SubjectClassFields({ suggestions, subject, classLevel }: { suggestions?: BookSuggestions; subject?: string | null; classLevel?: string | null }) {
  return (
    <>
      <DField label="Subject" name="subject" hint="Optional. For example English.">
        <input type="text" name="subject" maxLength={100} list="book-subjects" defaultValue={subject ?? ""} className={controlClass(false)} />
        <datalist id="book-subjects">
          {suggestions?.subjects.map((value) => <option key={value} value={value} />)}
        </datalist>
      </DField>
      <DField label="Class" name="classLevel" hint="Optional. For example Class 3.">
        <input type="text" name="classLevel" maxLength={100} list="book-classes" defaultValue={classLevel ?? ""} className={controlClass(false)} />
        <datalist id="book-classes">
          {suggestions?.classes.map((value) => <option key={value} value={value} />)}
        </datalist>
      </DField>
    </>
  );
}

export function AddBookForm({ onCancel, onSaved, suggestions }: { onCancel: () => void; onSaved: () => void; suggestions?: BookSuggestions }) {
  const { formRef, errors, banner, validate, blur, showServerError } = useDesignForm(BOOK_RULES);
  const [pending, startTransition] = useTransition();
  // The cover is optional. When chosen it goes to storage straight away
  // (before the book row exists; see requestNewBookCoverUploadUrl), and the
  // server verifies it on create. Create waits while an upload is running.
  const [coverKey, setCoverKey] = useState<string | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [coverUploading, setCoverUploading] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);

  async function chooseCover(file: File | undefined) {
    if (!file) return;
    const problem = coverProblem(file);
    setCoverError(problem);
    if (problem) return;
    setCoverUploading(true);
    setCoverKey(null);
    try {
      const requested = await requestNewBookCoverUploadUrlAction({ contentType: file.type, fileSizeBytes: file.size });
      if (!requested.ok || !requested.uploadUrl || !requested.key) {
        setCoverError(requested.error?.message ?? "The cover upload couldn't start.");
        return;
      }
      await uploadCoverFile(requested.uploadUrl, file);
      setCoverKey(requested.key);
      if (coverPreview) URL.revokeObjectURL(coverPreview);
      setCoverPreview(URL.createObjectURL(file));
    } catch (err) {
      setCoverError(err instanceof Error && !/fetch/i.test(err.message) ? err.message : NETWORK_ERROR_MESSAGE);
    } finally {
      setCoverUploading(false);
    }
  }

  // Drop the chosen cover before saving; the book is then created without one.
  function removeChosenCover() {
    if (coverPreview) URL.revokeObjectURL(coverPreview);
    setCoverKey(null);
    setCoverPreview(null);
    setCoverError(null);
  }

  return (
    <form
      ref={formRef}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={onDesignSubmit(
        (data) => {
          if (coverUploading) {
            setCoverError("Wait for the cover to finish uploading.");
            return false;
          }
          return validate(data);
        },
        (data) =>
          startTransition(async () => {
            const text = (name: string) => String(data.get(name) ?? "").trim() || undefined;
            try {
              const result = await createBookAction({
                name: String(data.get("name") ?? "").trim(),
                author: text("author"),
                isbn: text("isbn"),
                category: text("category"),
                description: text("description"),
                subject: text("subject"),
                classLevel: text("classLevel"),
                priceCents: dollarsToCents(String(data.get("priceDollars") ?? ""))!,
                stockQuantity: Number(data.get("stockQuantity")),
                coverRef: coverKey ?? undefined,
              });
              if (!result.ok) {
                showServerError(result.error?.message ?? "The book couldn't be added.", [
                  [/name|title/i, "name"],
                  [/price/i, "priceDollars"],
                  [/stock/i, "stockQuantity"],
                  [/isbn/i, "isbn"],
                ]);
                return;
              }
              showSuccessToast("Book added.");
              onSaved();
            } catch {
              showServerError(NETWORK_ERROR_MESSAGE, []);
            }
          }),
      )}
    >
      <DialogBody>
        <FieldGrid>
          <DField label="Cover image (optional)" name="coverKey" error={coverError ?? undefined} full>
            <input type="hidden" name="coverKey" value={coverKey ?? ""} />
            <span className="flex items-center gap-3.5">
              <span className="flex h-[88px] w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br from-brand-tint to-brand-tint-deep text-xs font-semibold text-brand-text">
                {coverPreview ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local object URL preview of the chosen file.
                  <img src={coverPreview} alt="Cover preview" className="h-full w-full object-cover" />
                ) : (
                  "Cover"
                )}
              </span>
              <span className="flex min-w-0 flex-col gap-1.5">
                <span className="relative inline-flex h-11 w-fit cursor-pointer items-center gap-2 rounded-lg border border-dashed border-brand px-3.5 text-sm font-semibold text-brand-text hover:bg-brand-tint">
                  <Icon name="upload" width={16} height={16} />
                  {coverUploading ? "Uploading…" : coverKey ? "Change image" : "Choose image"}
                  <input
                    type="file"
                    accept={RASTER_IMAGE_ACCEPT_ATTRIBUTE}
                    disabled={coverUploading}
                    onChange={(event) => chooseCover(event.target.files?.[0])}
                    className="absolute inset-0 cursor-pointer opacity-0"
                    {...invalidProps("coverKey", coverError ?? undefined)}
                  />
                </span>
                {coverKey && !coverUploading && (
                  <button
                    type="button"
                    onClick={removeChosenCover}
                    className="w-fit text-sm font-semibold text-danger hover:underline"
                  >
                    Remove image
                  </button>
                )}
                <span className="text-xs font-normal text-muted">JPEG, PNG, WebP or AVIF, up to 10 MB.</span>
              </span>
            </span>
          </DField>
          <DField label="Title" name="name" required error={errors.name} full>
            <input
              type="text"
              name="name"
              maxLength={300}
              placeholder="Introduction to Web Development"
              onBlur={blur("name")}
              className={controlClass(Boolean(errors.name))}
              {...invalidProps("name", errors.name)}
            />
          </DField>
          <DField label="Author" name="author" hint="Optional.">
            <input type="text" name="author" maxLength={200} className={controlClass(false)} />
          </DField>
          <SubjectClassFields suggestions={suggestions} />
          <DField label="ISBN" name="isbn" error={errors.isbn} hint="Optional.">
            <input type="text" name="isbn" maxLength={50} placeholder="978-0-00-000000-0" className={controlClass(Boolean(errors.isbn))} />
          </DField>
          <DField label="Price (USD)" name="priceDollars" required error={errors.priceDollars}>
            <input
              type="text"
              inputMode="decimal"
              name="priceDollars"
              placeholder="0.00"
              onBlur={blur("priceDollars")}
              className={controlClass(Boolean(errors.priceDollars))}
              {...invalidProps("priceDollars", errors.priceDollars)}
            />
          </DField>
          <DField label="Opening stock" name="stockQuantity" required error={errors.stockQuantity}>
            <input
              type="text"
              inputMode="numeric"
              name="stockQuantity"
              placeholder="20"
              onBlur={blur("stockQuantity")}
              className={controlClass(Boolean(errors.stockQuantity))}
              {...invalidProps("stockQuantity", errors.stockQuantity)}
            />
          </DField>
          <DField label="Category" name="category" hint="Optional.">
            <input type="text" name="category" maxLength={100} placeholder="Textbook" className={controlClass(false)} />
          </DField>
          <DField label="Description" name="description" hint="Optional." full>
            <textarea name="description" rows={2} maxLength={2000} className={controlClass(false, true)} />
          </DField>
        </FieldGrid>
        <FormErrorBanner message={banner} />
      </DialogBody>
      <DialogFooter onCancel={onCancel} submitLabel="Add book" pendingLabel="Adding…" pending={pending} disabled={coverUploading} />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Edit book                                                           */
/* ------------------------------------------------------------------ */

const EDIT_RULES: DesignFormRule[] = [
  { name: "name", label: "Title", required: true },
  amountRule("priceDollars", "Selling price (USD)", true),
];

/**
 * Edit a book's details (design B01 "Book details"). The price change
 * applies to new sales and new pre-orders only: every saved sale and order
 * line keeps its own price snapshot. Stock is not edited here; it changes
 * through sales and refunds. The cover is replaced through the same
 * verified upload flow as before.
 */
export function EditBookForm({
  book,
  coverUrl,
  suggestions,
  onCancel,
  onSaved,
}: {
  book: BookRecord;
  coverUrl: string | null;
  suggestions?: BookSuggestions;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const router = useRouter();
  const { formRef, errors, banner, validate, blur, showServerError } = useDesignForm(EDIT_RULES);
  const [pending, startTransition] = useTransition();
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<string | null>(coverUrl);
  const fileRef = useRef<HTMLInputElement>(null);

  async function changeCover(file: File | undefined) {
    if (!file) return;
    const problem = coverProblem(file);
    if (problem) return showErrorToast(problem);
    setUploading(true);
    try {
      const requested = await requestBookCoverUploadUrlAction(book.id, { contentType: file.type, fileSizeBytes: file.size });
      if (!requested.ok || !requested.uploadUrl || !requested.key) {
        showErrorToast(requested.error?.message ?? "The cover upload couldn't start.");
        return;
      }
      await uploadCoverFile(requested.uploadUrl, file);
      const confirmed = await confirmBookCoverUploadAction(book.id, requested.key);
      if (!confirmed.ok) {
        showErrorToast(confirmed.error?.message ?? "The cover couldn't be verified.");
        return;
      }
      setPreview(URL.createObjectURL(file));
      showSuccessToast("Cover updated.");
      router.refresh();
    } catch (err) {
      showErrorToast(err instanceof Error && !/fetch/i.test(err.message) ? err.message : NETWORK_ERROR_MESSAGE);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <form
      ref={formRef}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={onDesignSubmit(validate, (data) =>
        startTransition(async () => {
          const text = (name: string) => String(data.get(name) ?? "").trim();
          try {
            const result = await updateBookAction(book.id, {
              name: text("name"),
              author: text("author"),
              subject: text("subject"),
              classLevel: text("classLevel"),
              priceCents: dollarsToCents(text("priceDollars"))!,
            });
            if (!result.ok) {
              showServerError(result.error?.message ?? "The book couldn't be saved.", [
                [/name|title/i, "name"],
                [/price/i, "priceDollars"],
              ]);
              return;
            }
            showSuccessToast(`Book saved: ${text("name")}`);
            onSaved();
          } catch {
            showServerError(NETWORK_ERROR_MESSAGE, []);
          }
        }),
      )}
    >
      <DialogBody>
        <FieldGrid>
          <DField label="Title" name="name" required error={errors.name} full>
            <input
              type="text"
              name="name"
              maxLength={300}
              defaultValue={book.name}
              onBlur={blur("name")}
              className={controlClass(Boolean(errors.name))}
              {...invalidProps("name", errors.name)}
            />
          </DField>
          <DField label="Author" name="author" hint="Optional.">
            <input type="text" name="author" maxLength={200} defaultValue={book.author ?? ""} className={controlClass(false)} />
          </DField>
          <DField label={`Selling price (${book.currency})`} name="priceDollars" required error={errors.priceDollars} hint="Saved sales and orders keep their own price.">
            <input
              type="text"
              inputMode="decimal"
              name="priceDollars"
              defaultValue={centsToDollars(book.priceCents)}
              onBlur={blur("priceDollars")}
              className={controlClass(Boolean(errors.priceDollars))}
              {...invalidProps("priceDollars", errors.priceDollars)}
            />
          </DField>
          <SubjectClassFields suggestions={suggestions} subject={book.subject} classLevel={book.classLevel} />
          <DField label="Cover image" name="cover" group full>
            <span className="flex items-center gap-3.5">
              <span className="flex h-[88px] w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br from-brand-tint to-brand-tint-deep text-sm font-bold text-brand-text">
                {preview ? (
                  // eslint-disable-next-line @next/next/no-img-element -- signed storage URL or local preview.
                  <img src={preview} alt="" className="h-full w-full object-cover" />
                ) : (
                  initials(book.name)
                )}
              </span>
              <span className="flex min-w-0 flex-col gap-1.5">
                <span className="relative inline-flex h-11 w-fit cursor-pointer items-center gap-2 rounded-lg border border-dashed border-brand px-3.5 text-sm font-semibold text-brand-text hover:bg-brand-tint">
                  <Icon name="upload" width={16} height={16} />
                  {uploading ? "Uploading…" : preview ? "Change cover" : "Upload cover"}
                  <input
                    ref={fileRef}
                    type="file"
                    accept={RASTER_IMAGE_ACCEPT_ATTRIBUTE}
                    disabled={uploading}
                    onChange={(event) => changeCover(event.target.files?.[0])}
                    className="absolute inset-0 cursor-pointer opacity-0"
                    aria-label={`Change the cover of ${book.name}`}
                  />
                </span>
                {preview && !uploading && (
                  <ConfirmButton
                    label="Remove cover"
                    variant="danger"
                    title="Remove this book's cover?"
                    description={<>{book.name} will show a placeholder instead. You can upload a new cover at any time.</>}
                    confirmLabel="Remove cover"
                    className="w-fit"
                    successMessage="Cover removed."
                    onConfirm={() => removeBookCoverAction(book.id)}
                    onSuccess={() => {
                      setPreview(null);
                      router.refresh();
                    }}
                  />
                )}
                <span className="text-xs font-normal text-muted">
                  Optional. A new or removed cover is saved straight away. JPEG, PNG, WebP or AVIF, up to 10 MB.
                </span>
              </span>
            </span>
          </DField>
        </FieldGrid>
        <FormErrorBanner message={banner} />
      </DialogBody>
      <DialogFooter onCancel={onCancel} submitLabel="Save book" pendingLabel="Saving…" pending={pending} disabled={uploading} />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Sell                                                                */
/* ------------------------------------------------------------------ */

export function SellForm({
  book,
  studentOptions,
  branchOptions = [],
  onCancel,
  onDone,
}: {
  book: BookRecord;
  studentOptions: StudentPickerOption[];
  /** The caller's active branches. A student sale uses the student's branch;
   * another buyer's sale needs one, asked for only when there are several. */
  branchOptions?: { id: string; name: string }[];
  onCancel: () => void;
  onDone: () => void;
}) {
  const [buyerType, setBuyerType] = useState<"student" | "other_person">("student");
  const [branchId, setBranchId] = useState(branchOptions.length === 1 ? branchOptions[0].id : "");
  const [studentId, setStudentId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [discountType, setDiscountType] = useState<"none" | "fixed" | "percentage">("none");
  const [discountValue, setDiscountValue] = useState("");
  const [paid, setPaid] = useState("");
  const [paidAt] = useState(localNow);
  const [saleId, setSaleId] = useState<string | null>(null);
  // SEC-M-06: one key for this sale, resent on every retry (double click,
  // network error). After a success the form is replaced by the receipt view.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [pending, startTransition] = useTransition();

  const qty = /^\d+$/.test(quantity.trim()) ? Number(quantity) : 0;
  const subtotal = book.priceCents * qty;
  const discount =
    discountType === "fixed"
      ? Math.min(dollarsToCents(discountValue) ?? 0, subtotal)
      : discountType === "percentage"
        ? Math.round((subtotal * Math.min(100, Number(discountValue) || 0)) / 100)
        : 0;
  const total = Math.max(0, subtotal - discount);

  const rules: DesignFormRule[] = [
    ...(buyerType === "student"
      ? [{ name: "studentId", label: "Student", required: true, kind: "select" as const }]
      : [
          { name: "otherBuyerName", label: "Buyer name", required: true },
          ...(branchOptions.length > 1 ? [{ name: "branchId", label: "Branch", required: true, kind: "select" as const }] : []),
        ]),
    {
      name: "quantity",
      label: "Quantity",
      required: true,
      check: (value) => {
        const n = /^\d+$/.test(value.trim()) ? Number(value) : 0;
        return n < 1 ? "Enter at least 1 copy." : n > book.stockQuantity ? `Only ${book.stockQuantity} in stock.` : null;
      },
    },
    ...(discountType === "none"
      ? []
      : [
          {
            name: "discountValue",
            label: "Discount",
            required: true,
            check: (value: string) =>
              discountType === "percentage"
                ? Number(value) >= 0 && Number(value) <= 100 && value.trim() !== ""
                  ? null
                  : "Enter a percentage from 0 to 100."
                : dollarsToCents(value) === null
                  ? "Enter the discount, for example 2.00."
                  : null,
          },
        ]),
    {
      name: "paidDollars",
      label: "Paid now",
      check: (value) => {
        if (value.trim() === "") return null;
        const cents = dollarsToCents(value);
        return cents === null ? "Enter the amount paid, for example 15.00." : cents > total ? "Paid now can't be more than the total." : null;
      },
    },
  ];
  const { formRef, errors, banner, validate, blur, showServerError } = useDesignForm(rules);

  if (saleId) {
    return (
      <>
        <DialogBody>
          <div className="flex items-start gap-3 rounded-xl border border-success-line bg-success-bg p-4 text-sm text-success-strong">
            <Icon name="check_circle" className="mt-0.5 shrink-0" />
            <div>
              <p className="font-semibold">Sale recorded.</p>
              <p className="mt-1">The receipt is ready to print.</p>
            </div>
          </div>
        </DialogBody>
        <div className="flex flex-wrap justify-end gap-3 border-t border-border bg-subtle-soft px-6 py-4">
          <Link href={`/academy/books/sales/${saleId}/receipt`} target="_blank" className={`${ROW_BTN} h-11`}>
            <Icon name="receipt_long" width={16} height={16} />
            View receipt
          </Link>
          <button type="button" onClick={onDone} className="h-11 min-w-[120px] rounded-lg bg-brand px-5 font-semibold text-white hover:bg-brand-hover">
            Done
          </button>
        </div>
      </>
    );
  }

  return (
    <form
      ref={formRef}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={onDesignSubmit(validate, (data) =>
        startTransition(async () => {
          const paidCents = String(data.get("paidDollars") ?? "").trim() === "" ? 0 : dollarsToCents(String(data.get("paidDollars")))!;
          const text = (name: string) => String(data.get(name) ?? "").trim() || undefined;
          try {
            const result = await createBookSaleAction({
              idempotencyKey,
              bookId: book.id,
              buyerType,
              studentId: buyerType === "student" ? studentId : undefined,
              otherBuyerName: buyerType === "other_person" ? text("otherBuyerName") : undefined,
              otherBuyerPhone: buyerType === "other_person" ? text("otherBuyerPhone") : undefined,
              branchId: buyerType === "other_person" && branchId ? branchId : undefined,
              quantity: qty,
              discountType,
              discountValue:
                discountType === "none" ? 0 : discountType === "percentage" ? Number(discountValue) || 0 : (dollarsToCents(discountValue) ?? 0),
              amountPaidCents: paidCents,
              method: paidCents > 0 ? (String(data.get("method")) as "cash" | "mobile_money") : undefined,
              reference: text("reference"),
              paidAt: paidCents > 0 && data.get("paidAt") ? new Date(String(data.get("paidAt"))) : undefined,
            });
            if (!result.ok) {
              showServerError(result.error?.message ?? "The sale couldn't be recorded.", [
                [/student/i, "studentId"],
                [/buyer name/i, "otherBuyerName"],
                [/stock|quantity/i, "quantity"],
                [/discount|percentage/i, "discountValue"],
                [/amount|paid|method/i, "paidDollars"],
              ]);
              return;
            }
            showSuccessToast("Sale recorded.");
            if (result.saleId) setSaleId(result.saleId);
            else onDone();
          } catch {
            showServerError(NETWORK_ERROR_MESSAGE, []);
          }
        }),
      )}
    >
      <DialogBody>
        <FormSummary
          items={[
            { label: "Book", value: book.name },
            { label: "Unit price", value: formatMoney(book.priceCents, book.currency) },
            { label: "In stock", value: book.stockQuantity },
            { label: "Total", value: formatMoney(total, book.currency) },
          ]}
        />
        <FieldGrid>
          <DField label="Buyer" name="buyerType" group full>
            <ChoiceChips
              name="buyerType"
              defaultValue="student"
              onChange={(value) => setBuyerType(value as "student" | "other_person")}
              options={[
                { value: "student", label: "Student", icon: "group" },
                { value: "other_person", label: "Other person", icon: "user_plus" },
              ]}
            />
          </DField>
          {buyerType === "student" ? (
            <DField label="Student" name="studentId" required error={errors.studentId} full>
              <StudentPicker name="studentId" options={studentOptions} value={studentId} onChange={setStudentId} required />
            </DField>
          ) : (
            <>
              <DField label="Buyer name" name="otherBuyerName" required error={errors.otherBuyerName}>
                <input
                  type="text"
                  name="otherBuyerName"
                  maxLength={200}
                  onBlur={blur("otherBuyerName")}
                  className={controlClass(Boolean(errors.otherBuyerName))}
                  {...invalidProps("otherBuyerName", errors.otherBuyerName)}
                />
              </DField>
              <DField label="Buyer phone" name="otherBuyerPhone" hint="Optional.">
                <input type="tel" name="otherBuyerPhone" maxLength={40} placeholder="+252 63 400 0000" className={controlClass(false)} />
              </DField>
              {branchOptions.length > 1 && (
                <DField label="Branch" name="branchId" required error={errors.branchId} hint="The branch this sale belongs to." full>
                  <select
                    name="branchId"
                    value={branchId}
                    onChange={(event) => setBranchId(event.target.value)}
                    onBlur={blur("branchId")}
                    className={controlClass(Boolean(errors.branchId))}
                    {...invalidProps("branchId", errors.branchId)}
                  >
                    <option value="">Choose a branch</option>
                    {branchOptions.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </select>
                </DField>
              )}
            </>
          )}
          <DField label="Quantity" name="quantity" required error={errors.quantity} hint={`${book.stockQuantity} in stock.`}>
            <input
              type="text"
              inputMode="numeric"
              name="quantity"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              onBlur={blur("quantity")}
              className={controlClass(Boolean(errors.quantity))}
              {...invalidProps("quantity", errors.quantity)}
            />
          </DField>
          <DField label="Discount" name="discountType">
            <select
              name="discountType"
              value={discountType}
              onChange={(event) => setDiscountType(event.target.value as typeof discountType)}
              className={controlClass(false)}
            >
              <option value="none">No discount</option>
              <option value="fixed">Fixed amount (USD)</option>
              <option value="percentage">Percentage</option>
            </select>
          </DField>
          {discountType !== "none" && (
            <DField label={discountType === "fixed" ? "Discount (USD)" : "Discount (%)"} name="discountValue" required error={errors.discountValue}>
              <input
                type="text"
                inputMode="decimal"
                name="discountValue"
                value={discountValue}
                onChange={(event) => setDiscountValue(event.target.value)}
                onBlur={blur("discountValue")}
                placeholder={discountType === "fixed" ? "0.00" : "10"}
                className={controlClass(Boolean(errors.discountValue))}
                {...invalidProps("discountValue", errors.discountValue)}
              />
            </DField>
          )}
          <DField label="Paid now (USD)" name="paidDollars" error={errors.paidDollars} hint="Leave empty for an unpaid sale.">
            <span className="flex gap-2">
              <input
                type="text"
                inputMode="decimal"
                name="paidDollars"
                value={paid}
                onChange={(event) => setPaid(event.target.value)}
                onBlur={blur("paidDollars")}
                placeholder="0.00"
                className={controlClass(Boolean(errors.paidDollars))}
                {...invalidProps("paidDollars", errors.paidDollars)}
              />
              <button
                type="button"
                onClick={() => setPaid(centsToDollars(total))}
                className="h-11 shrink-0 rounded-lg border border-border-strong bg-surface px-3 text-[13px] font-semibold text-ink hover:bg-app"
              >
                Full
              </button>
            </span>
          </DField>
          <DField label="Payment date" name="paidAt">
            <input type="datetime-local" name="paidAt" defaultValue={paidAt} className={controlClass(false)} />
          </DField>
          <DField label="Paid by" name="method" group>
            <ChoiceChips name="method" defaultValue="cash" options={BOOK_METHODS} />
          </DField>
          <DField label="Reference" name="reference" hint="Optional.">
            <input type="text" name="reference" maxLength={200} placeholder="Transaction number" className={controlClass(false)} />
          </DField>
        </FieldGrid>
        <FormErrorBanner message={banner} />
      </DialogBody>
      <DialogFooter onCancel={onCancel} submitLabel="Record sale" pendingLabel="Recording…" pending={pending} />
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Sale actions                                                        */
/* ------------------------------------------------------------------ */

export function SaleActions({ sale, canManage }: { sale: BookSaleListRow; canManage: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<"payment" | "refund" | null>(null);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const money = (cents: number) => formatMoney(cents, sale.currency);
  const buyer = sale.buyerType === "student" ? (sale.studentName ?? "Student") : (sale.otherBuyerName ?? "Other person");
  const close = () => {
    setMode(null);
    setPaymentId(null);
  };

  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      {canManage && sale.remainingCents > 0 && (
        <button type="button" className={ROW_BTN_PRIMARY} onClick={() => setMode("payment")}>
          <Icon name="cash" width={16} height={16} />
          Record payment
        </button>
      )}
      {canManage && sale.netPaidCents > 0 && (
        <button type="button" className={ROW_BTN_DANGER} onClick={() => setMode("refund")}>
          <Icon name="autorenew" width={16} height={16} />
          Refund
        </button>
      )}
      <Link href={`/academy/books/sales/${sale.id}/receipt`} target="_blank" className={ROW_BTN}>
        <Icon name="receipt_long" width={16} height={16} />
        Receipt
      </Link>

      <ActionDialog
        open={mode === "payment" && !paymentId}
        onOpenChange={(open) => !open && close()}
        title="Record sale payment"
        description="Book sale payments are cash or mobile money."
        summary={[
          { label: "Sale", value: `${sale.bookName} × ${sale.quantity}` },
          { label: "Buyer", value: buyer },
          { label: "Balance", value: money(sale.remainingCents) },
        ]}
        submitLabel="Record payment"
        pendingLabel="Recording…"
        rules={[
          {
            name: "amountDollars",
            label: "Amount (USD)",
            required: true,
            check: (value) => {
              const cents = dollarsToCents(value);
              return cents === null || cents <= 0
                ? "Enter an amount above zero."
                : cents > sale.remainingCents
                  ? `The balance is ${money(sale.remainingCents)}.`
                  : null;
            },
          },
        ]}
        run={async (data) => {
          try {
            const result = await addBookSalePaymentAction({
              bookSaleId: sale.id,
              amountCents: dollarsToCents(String(data.get("amountDollars") ?? ""))!,
              method: String(data.get("method")) as "cash" | "mobile_money",
              reference: String(data.get("reference") ?? "").trim() || undefined,
              paidAt: data.get("paidAt") ? new Date(String(data.get("paidAt"))) : undefined,
            });
            if (!result.ok) return result.error?.message ?? "The payment couldn't be recorded.";
            showSuccessToast("Payment recorded.");
            if (result.paymentId) setPaymentId(result.paymentId);
            else close();
            router.refresh();
            return null;
          } catch {
            return NETWORK_ERROR_MESSAGE;
          }
        }}
        onDone={() => undefined}
      >
        {({ errors, blur }) => (
          <>
            <DField label="Amount (USD)" name="amountDollars" required error={errors.amountDollars}>
              <input
                type="text"
                inputMode="decimal"
                name="amountDollars"
                defaultValue={centsToDollars(sale.remainingCents)}
                onBlur={blur("amountDollars")}
                className={controlClass(Boolean(errors.amountDollars))}
                {...invalidProps("amountDollars", errors.amountDollars)}
              />
            </DField>
            <DField label="Payment date" name="paidAt">
              <input type="datetime-local" name="paidAt" defaultValue={localNow()} className={controlClass(false)} />
            </DField>
            <DField label="Paid by" name="method" group>
              <ChoiceChips name="method" defaultValue="cash" options={BOOK_METHODS} />
            </DField>
            <DField label="Reference" name="reference" hint="Optional.">
              <input type="text" name="reference" maxLength={200} className={controlClass(false)} />
            </DField>
          </>
        )}
      </ActionDialog>

      <DesignDialog open={paymentId !== null} onOpenChange={(open) => !open && close()} title="Payment recorded">
        <DialogBody>
          <p className="text-sm text-ink">This payment has its own receipt, separate from the sale&apos;s overall receipt.</p>
        </DialogBody>
        <div className="flex flex-wrap justify-end gap-3 border-t border-border bg-subtle-soft px-6 py-4">
          {paymentId && (
            <Link href={`/academy/books/sales/${sale.id}/payments/${paymentId}/receipt`} target="_blank" className={`${ROW_BTN} h-11`}>
              <Icon name="receipt_long" width={16} height={16} />
              Payment receipt
            </Link>
          )}
          <button type="button" onClick={close} className="h-11 min-w-[120px] rounded-lg bg-brand px-5 font-semibold text-white hover:bg-brand-hover">
            Done
          </button>
        </div>
      </DesignDialog>

      <ActionDialog
        open={mode === "refund"}
        onOpenChange={(open) => !open && close()}
        title="Refund sale"
        description="Money and returned copies are independent. A reason is required."
        summary={[
          { label: "Sale", value: `${sale.bookName} × ${sale.quantity}` },
          { label: "Buyer", value: buyer },
          { label: "Paid (net of refunds)", value: money(sale.netPaidCents) },
        ]}
        submitLabel="Confirm refund"
        pendingLabel="Refunding…"
        danger
        rules={[
          {
            name: "amountDollars",
            label: "Refund amount (USD)",
            required: true,
            check: (value) => {
              const cents = dollarsToCents(value);
              return cents === null || cents <= 0
                ? "Enter an amount above zero."
                : cents > sale.netPaidCents
                  ? `At most ${money(sale.netPaidCents)} can be refunded.`
                  : null;
            },
          },
          {
            name: "returnedQuantity",
            label: "Copies returned",
            check: (value) => {
              const n = value.trim() === "" ? 0 : /^\d+$/.test(value.trim()) ? Number(value) : -1;
              return n < 0 || n > sale.quantity ? `Enter 0 to ${sale.quantity}.` : null;
            },
          },
          { name: "reason", label: "Reason", required: true },
        ]}
        run={async (data) => {
          try {
            const result = await refundBookSaleAction({
              bookSaleId: sale.id,
              amountCents: dollarsToCents(String(data.get("amountDollars") ?? ""))!,
              returnedQuantity: Number(String(data.get("returnedQuantity") ?? "").trim() || 0),
              reason: String(data.get("reason") ?? "").trim(),
            });
            return result.ok ? null : (result.error?.message ?? "The refund couldn't be recorded.");
          } catch {
            return NETWORK_ERROR_MESSAGE;
          }
        }}
        onDone={() => {
          showSuccessToast("Refund recorded.");
          close();
          router.refresh();
        }}
      >
        {({ errors, blur }) => (
          <>
            <DField label="Refund amount (USD)" name="amountDollars" required error={errors.amountDollars}>
              <input
                type="text"
                inputMode="decimal"
                name="amountDollars"
                defaultValue={centsToDollars(sale.netPaidCents)}
                onBlur={blur("amountDollars")}
                className={controlClass(Boolean(errors.amountDollars))}
                {...invalidProps("amountDollars", errors.amountDollars)}
              />
            </DField>
            <DField label="Copies returned" name="returnedQuantity" error={errors.returnedQuantity} hint="Returned copies go back into stock.">
              <input
                type="text"
                inputMode="numeric"
                name="returnedQuantity"
                defaultValue="0"
                onBlur={blur("returnedQuantity")}
                className={controlClass(Boolean(errors.returnedQuantity))}
                {...invalidProps("returnedQuantity", errors.returnedQuantity)}
              />
            </DField>
            <ReasonField errors={errors} blur={blur} placeholder="Wrong edition sold" />
          </>
        )}
      </ActionDialog>
    </span>
  );
}
