import { randomUUID } from "node:crypto";

/**
 * Centralizes object-key construction so no other file scatters string
 * concatenation like `academies/${academyId}/logos/...` — this is the one
 * place that convention lives. Every key is namespaced under the
 * server-resolved `academyId` (never client-supplied — see the caller's own
 * doc comment, e.g. lib/academies/academy-logo.ts) and uses a fresh random
 * UUID as the filename, never the original filename or anything else a
 * client provided, so a key can never encode a path-traversal segment, a
 * user's name/email, or another academy's id.
 *
 * Only the logo entity is implemented in this task. Future entities will
 * add their own `getXKey`/`isXKey` pair here (students, staff, id-cards,
 * payment evidence — see this file's own future-prefixes note below) rather
 * than each reinventing key construction.
 */

const ACADEMY_LOGO_SEGMENT = "logos";
const BOOK_COVER_SEGMENT = "book-covers";
const STUDENT_PHOTO_SEGMENT = "student-photos";
const COURSE_IMAGE_SEGMENT = "course-images";
const RESOURCE_SEGMENT = "resources";

// Future entities (NOT implemented in this task — see lib/academies/academy-logo.ts's
// own module comment for the current task's scope): staff, id-cards,
// payment-evidence would each get their own `academies/{academyId}/{segment}/...`
// prefix here, following this exact same shape.

export interface AcademyLogoKeyInput {
  academyId: string;
  /** Server-derived from an allowlisted content-type map (see
   * RASTER_IMAGE_POLICY in lib/storage/upload-policy.ts) — never the
   * client's original filename/extension. */
  extension: string;
}

export function getAcademyLogoKey({ academyId, extension }: AcademyLogoKeyInput): string {
  return `academies/${academyId}/${ACADEMY_LOGO_SEGMENT}/${randomUUID()}.${extension}`;
}

const UUID_FILENAME_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$/i;

/**
 * The one gate every academy-logo confirm/remove/delete path must pass a
 * key through before trusting it belongs to this academy — never just a
 * string-prefix check. Requires the remainder after the expected
 * `academies/{academyId}/logos/` prefix to be EXACTLY `<uuid>.<ext>`, with
 * no further `/` segments — this is what actually rules out `../../` or a
 * smuggled nested path riding along after a legitimate-looking prefix.
 */
export function isAcademyLogoKey(key: string, academyId: string): boolean {
  const expectedPrefix = `academies/${academyId}/${ACADEMY_LOGO_SEGMENT}/`;
  if (!key.startsWith(expectedPrefix)) {
    return false;
  }
  const rest = key.slice(expectedPrefix.length);
  return UUID_FILENAME_PATTERN.test(rest);
}

export interface BookCoverKeyInput {
  academyId: string;
  /** Server-derived from an allowlisted content-type map — never the
   * client's original filename/extension. Same convention as
   * AcademyLogoKeyInput.extension. */
  extension: string;
}

export function getBookCoverKey({ academyId, extension }: BookCoverKeyInput): string {
  return `academies/${academyId}/${BOOK_COVER_SEGMENT}/${randomUUID()}.${extension}`;
}

/** Same exact-shape gate as isAcademyLogoKey — see its own doc comment. */
export function isBookCoverKey(key: string, academyId: string): boolean {
  const expectedPrefix = `academies/${academyId}/${BOOK_COVER_SEGMENT}/`;
  if (!key.startsWith(expectedPrefix)) {
    return false;
  }
  const rest = key.slice(expectedPrefix.length);
  return UUID_FILENAME_PATTERN.test(rest);
}

export interface StudentPhotoKeyInput {
  academyId: string;
  /** Server-derived from an allowlisted content-type map — never the
   * client's original filename/extension. Same convention as
   * AcademyLogoKeyInput.extension. */
  extension: string;
}

/**
 * Academy-scoped only (never studentId-scoped) — same deliberate choice as
 * `getBookCoverKey`: this lets a photo be generated and uploaded to BEFORE
 * the student row exists yet (the registration form's "new student"
 * flow), with the key then passed straight into `registerStudentSchema`'s
 * `profileImageRef` for `registerStudent` to verify and persist in one
 * step — see lib/academies/register-student.ts's own doc comment on that
 * field.
 */
export function getStudentPhotoKey({ academyId, extension }: StudentPhotoKeyInput): string {
  return `academies/${academyId}/${STUDENT_PHOTO_SEGMENT}/${randomUUID()}.${extension}`;
}

/** Same exact-shape gate as isAcademyLogoKey/isBookCoverKey — see their own doc comments. */
export function isStudentPhotoKey(key: string, academyId: string): boolean {
  const expectedPrefix = `academies/${academyId}/${STUDENT_PHOTO_SEGMENT}/`;
  if (!key.startsWith(expectedPrefix)) {
    return false;
  }
  const rest = key.slice(expectedPrefix.length);
  return UUID_FILENAME_PATTERN.test(rest);
}

export interface CourseImageKeyInput {
  academyId: string;
  /** Server-derived from an allowlisted content-type map — never the
   * client's original filename/extension. Same convention as
   * AcademyLogoKeyInput.extension. */
  extension: string;
}

/**
 * Academy-scoped only (never courseId-scoped) — same deliberate choice as
 * `getBookCoverKey`: this lets an image be generated and uploaded to BEFORE
 * the course row exists yet (the "Add course" form), with the key then
 * passed straight into `createCourseSchema.imageRef` for `createCourse` to
 * verify and persist in one step.
 */
export function getCourseImageKey({ academyId, extension }: CourseImageKeyInput): string {
  return `academies/${academyId}/${COURSE_IMAGE_SEGMENT}/${randomUUID()}.${extension}`;
}

/** Same exact-shape gate as isAcademyLogoKey/isBookCoverKey — see their own doc comments. */
export function isCourseImageKey(key: string, academyId: string): boolean {
  const expectedPrefix = `academies/${academyId}/${COURSE_IMAGE_SEGMENT}/`;
  if (!key.startsWith(expectedPrefix)) {
    return false;
  }
  const rest = key.slice(expectedPrefix.length);
  return UUID_FILENAME_PATTERN.test(rest);
}

/** A Resources document (always a PDF). Academy-scoped, uploaded before its
 * database row exists, same as the keys above. */
export function getResourceKey({ academyId }: { academyId: string }): string {
  return `academies/${academyId}/${RESOURCE_SEGMENT}/${randomUUID()}.pdf`;
}

/** Same exact-shape gate as isAcademyLogoKey — see its own doc comment. */
export function isResourceKey(key: string, academyId: string): boolean {
  const expectedPrefix = `academies/${academyId}/${RESOURCE_SEGMENT}/`;
  return key.startsWith(expectedPrefix) && UUID_FILENAME_PATTERN.test(key.slice(expectedPrefix.length));
}
