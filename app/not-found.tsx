import type { Metadata } from "next";
import Link from "next/link";
import { BrandMark } from "@/app/academy/_shell/icons";

export const metadata: Metadata = {
  title: "Page not found — Hirgal",
};

/**
 * The 404 page: unknown URLs anywhere in the app and every `notFound()`.
 * A Server Component on purpose (Next ships the root not-found with every
 * route). Colours are theme tokens, so it follows light and dark mode set
 * by the inline theme script in app/layout.tsx. The brand stripe and lime
 * needle are fixed brand colours that read on both.
 */
export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-app text-ink">
      <div aria-hidden="true" className="h-[3px] bg-[linear-gradient(90deg,#3D5901_0%,#3D5901_70%,#A9BF03_70%,#A9BF03_100%)]" />
      <header className="mx-auto flex w-full max-w-[1120px] items-center px-6 py-5">
        <Link href="/" aria-label="Hirgal home" className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-text">
          <BrandMark variant="wordmark" size={34} />
        </Link>
      </header>

      <main className="mx-auto grid w-full max-w-[1120px] flex-1 content-center items-center gap-10 px-6 pb-20 pt-4 md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] md:gap-16">
        <div className="max-w-[34rem]">
          <h1 className="text-balance text-[clamp(2rem,4.4vw,3.25rem)] font-bold leading-[1.08] tracking-[-0.025em]">
            We couldn&rsquo;t find that page
          </h1>
          <p className="mt-5 max-w-[46ch] text-pretty text-[17px] leading-[1.6] text-text2">
            The link may be mistyped or out of date, or the page may have moved. Check the address, or go back to a page you know.
          </p>

          <div className="mt-9 flex flex-wrap items-center gap-3">
            <Link
              href="/"
              className="inline-flex h-12 items-center rounded-lg bg-brand px-6 text-[15px] font-semibold !text-white no-underline shadow-[0_6px_16px_-6px_rgba(61,89,1,0.45)] transition-[background-color,transform] duration-200 hover:bg-brand-hover active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-text"
            >
              Go to the home page
            </Link>
            <Link
              href="/login"
              className="inline-flex h-12 items-center rounded-lg border border-border-strong bg-surface px-6 text-[15px] font-semibold !text-ink no-underline transition-colors duration-200 hover:bg-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-text"
            >
              Sign in
            </Link>
          </div>

          <p className="mt-10 border-t border-border pt-5 text-sm leading-relaxed text-muted">
            Followed a link from Hirgal and still see this?{" "}
            <Link href="/#contact" className="font-semibold !text-brand-text underline decoration-brand-line underline-offset-4 hover:decoration-brand-text">
              Let us know
            </Link>
            . <span className="tabular-nums">Error 404</span>
          </p>
        </div>

        <LostCompass />
      </main>
    </div>
  );
}

/** "4 ◎ 4": the zero is a compass whose needle swings in and settles off
 * north. Decorative; the heading carries the message. */
function LostCompass() {
  return (
    <svg
      viewBox="0 0 380 180"
      aria-hidden="true"
      className="order-first mx-auto w-full max-w-[300px] md:order-none md:max-w-[440px]"
      style={{ fontFamily: "var(--font-sans)" }}
    >
      <text x="6" y="150" fontSize="168" fontWeight="700" letterSpacing="-6" className="fill-brand-text">
        4
      </text>
      <text x="270" y="150" fontSize="168" fontWeight="700" letterSpacing="-6" className="fill-brand-text">
        4
      </text>

      {/* Compass ring, standing in for the 0. */}
      <circle cx="190" cy="92" r="62" className="fill-surface stroke-brand-text" strokeWidth="14" />
      <circle cx="190" cy="92" r="44" fill="none" className="stroke-border-strong" strokeWidth="1.5" strokeDasharray="2 7" />
      {[0, 90, 180, 270].map((angle) => (
        <line
          key={angle}
          x1="190"
          y1="38"
          x2="190"
          y2="47"
          strokeWidth="3"
          strokeLinecap="round"
          className="stroke-muted"
          transform={`rotate(${angle} 190 92)`}
        />
      ))}
      <text x="190" y="64" textAnchor="middle" fontSize="11" fontWeight="700" letterSpacing="1" className="fill-muted">
        N
      </text>

      {/* Needle: lime tip, muted tail; settles off north. */}
      <g className="nf-needle">
        <path d="M190 52 L199 92 L190 98 L181 92 Z" fill="#A9BF03" />
        <path d="M190 132 L199 92 L190 86 L181 92 Z" className="fill-border-strong" />
      </g>
      <circle cx="190" cy="92" r="5" className="fill-surface stroke-brand-text" strokeWidth="2.5" />
    </svg>
  );
}
