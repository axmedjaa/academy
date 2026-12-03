import { getAuthContext } from "@/lib/auth/auth-context";
import { getResourceFileUrl } from "@/lib/academies/resources";

/**
 * `GET /resources/[resourceId]` — the lasting link to a Resources document,
 * outside /academy so a public document opens without an account. Access is
 * decided in `getResourceFileUrl` on every request; this only redirects to
 * the short-lived storage link. `?download=1` saves the file instead of
 * showing it.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ resourceId: string }> },
): Promise<Response> {
  const { resourceId } = await params;
  const download = new URL(request.url).searchParams.get("download") === "1";
  const result = await getResourceFileUrl(await getAuthContext(), resourceId, download ? "attachment" : "inline");

  const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };
  if (!result.ok) {
    const notFound = result.error.code === "not_found";
    return new Response(
      notFound ? "This document was not found. If it is for staff, sign in and try again." : result.error.message,
      { status: notFound ? 404 : 503, headers },
    );
  }
  return new Response(null, { status: 302, headers: { ...headers, Location: result.url } });
}
