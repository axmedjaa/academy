/**
 * Hand-rolled inline SVG icons for the academy shell's nav/topbar. The
 * Stitch mockups use Google's "Material Symbols Outlined" icon font loaded
 * from Google Fonts — not used here: this app currently makes zero external
 * network requests for styling/fonts (next/font/google self-hosts what it
 * loads), and pulling in an icon font would be the first CDN dependency in
 * the whole codebase. Same "no new dependency, inline SVG" precedent this
 * codebase already established for charts (app/academy/reports/page.tsx's
 * BarChart). Icon names below match the `icon` keys used in
 * lib/academies/nav-items.ts (Material Symbols' own naming, kept only as a
 * stable key — the actual glyphs are custom strokes, not that font).
 */
import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function Base({ children, ...props }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

const ICONS: Record<string, (props: IconProps) => React.ReactElement> = {
  dashboard: (props) => (
    <Base {...props}>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </Base>
  ),
  group: (props) => (
    <Base {...props}>
      <circle cx="9" cy="8" r="3" />
      <path d="M2 20c0-3.3 3.1-6 7-6s7 2.7 7 6" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M16 14.2c2.9.5 5 2.6 5 5.8" />
    </Base>
  ),
  badge: (props) => (
    <Base {...props}>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <circle cx="12" cy="11" r="2.5" />
      <path d="M8 20c0-2 1.8-3.5 4-3.5s4 1.5 4 3.5" />
      <path d="M9 5V3.5h6V5" />
    </Base>
  ),
  school: (props) => (
    <Base {...props}>
      <path d="M2 8l10-4 10 4-10 4-10-4z" />
      <path d="M6 10.5V16c0 1.4 2.7 3 6 3s6-1.6 6-3v-5.5" />
      <path d="M22 8v6" />
    </Base>
  ),
  fact_check: (props) => (
    <Base {...props}>
      <rect x="3" y="4" width="18" height="17" rx="2" />
      <path d="M7 9l1.5 1.5L11 8" />
      <path d="M13.5 9.5h5" />
      <path d="M7 15l1.5 1.5L11 14" />
      <path d="M13.5 15.5h5" />
    </Base>
  ),
  payments: (props) => (
    <Base {...props}>
      <rect x="2.5" y="6" width="19" height="13" rx="2" />
      <path d="M2.5 10.5h19" />
      <path d="M6 14.5h4" />
    </Base>
  ),
  menu_book: (props) => (
    <Base {...props}>
      <path d="M4 5.5c2-1 5-1 8 0v13c-3-1-6-1-8 0v-13z" />
      <path d="M20 5.5c-2-1-5-1-8 0v13c3-1 6-1 8 0v-13z" />
    </Base>
  ),
  workspace_premium: (props) => (
    <Base {...props}>
      <circle cx="12" cy="9" r="6" />
      <path d="M8.5 14 7 21l5-2.5L17 21l-1.5-7" />
    </Base>
  ),
  bar_chart: (props) => (
    <Base {...props}>
      <path d="M4 20V10" />
      <path d="M12 20V4" />
      <path d="M20 20v-7" />
      <path d="M2 20h20" />
    </Base>
  ),
  notifications: (props) => (
    <Base {...props}>
      <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6" />
      <path d="M10 20a2 2 0 0 0 4 0" />
    </Base>
  ),
  receipt_long: (props) => (
    <Base {...props}>
      <path d="M6 2h12v19l-3-2-2 2-2-2-2 2-3-2V2z" />
      <path d="M9 7h6M9 11h6M9 15h4" />
    </Base>
  ),
  settings: (props) => (
    <Base {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 13a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V19a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H4a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H10a1.6 1.6 0 0 0 1-1.5V4a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V10a1.6 1.6 0 0 0 1.5 1H20a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" />
    </Base>
  ),
  menu: (props) => (
    <Base {...props}>
      <path d="M3 6h18M3 12h18M3 18h18" />
    </Base>
  ),
  close: (props) => (
    <Base {...props}>
      <path d="M18 6 6 18M6 6l12 12" />
    </Base>
  ),
  expand_more: (props) => (
    <Base {...props}>
      <path d="m6 9 6 6 6-6" />
    </Base>
  ),
  print: (props) => (
    <Base {...props}>
      <path d="M6 9V3h12v6" />
      <rect x="4" y="9" width="16" height="8" rx="1.5" />
      <path d="M6 14h12v7H6z" />
    </Base>
  ),
  search: (props) => (
    <Base {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.3-4.3" />
    </Base>
  ),
  // Added for the Platform Owner console shell (app/platform/_shell) — same
  // "hand-rolled inline SVG, no icon font" convention as every icon above.
  apartment: (props) => (
    <Base {...props}>
      <rect x="4" y="3" width="16" height="18" rx="1" />
      <path d="M8 7h1M8 11h1M8 15h1M15 7h1M15 11h1M15 15h1" />
      <path d="M10.5 21v-3h3v3" />
    </Base>
  ),
  inventory_2: (props) => (
    <Base {...props}>
      <rect x="3" y="7" width="18" height="13" rx="1.5" />
      <path d="M3 11h18" />
      <path d="M9 11v3h6v-3" />
      <path d="M8 3.5h8L18 7H6l2-3.5z" />
    </Base>
  ),
  autorenew: (props) => (
    <Base {...props}>
      <path d="M3 12a9 9 0 0 1 15.3-6.4L21 8" />
      <path d="M21 4v4h-4" />
      <path d="M21 12a9 9 0 0 1-15.3 6.4L3 16" />
      <path d="M3 20v-4h4" />
    </Base>
  ),
  speed: (props) => (
    <Base {...props}>
      <path d="M4 15a8 8 0 1 1 16 0" />
      <path d="M12 15l4-5" />
      <circle cx="12" cy="15" r="1.2" fill="currentColor" stroke="none" />
    </Base>
  ),
  // Phase 2 addition — the shell's "Sign out" action previously reused the
  // "close" (X) glyph, which reads as "dismiss/cancel" rather than "sign
  // out." A real logout glyph (door frame + outward arrow) removes that
  // mismatch; same hand-rolled-SVG convention as every icon above.
  // Phase 6 addition — "more actions" trigger for a row-actions dropdown
  // menu (three vertical dots), same hand-rolled-SVG convention as every
  // icon above.
  more: (props) => (
    <Base {...props}>
      <circle cx="12" cy="5" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19" r="1.3" fill="currentColor" stroke="none" />
    </Base>
  ),
  logout: (props) => (
    <Base {...props}>
      <path d="M9 5H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3" />
      <path d="M20 12H10" />
      <path d="m15.5 8.5 3.5 3.5-3.5 3.5" />
    </Base>
  ),
  // Navigation-polish pass — "Audit Log" previously reused "receipt_long"
  // (a payment-receipt glyph), which reads as "receipt," not "history
  // trail." A clock with a counter-clockwise sweep arrow is the standard
  // "history/log" concept; same hand-rolled-SVG convention as every icon
  // above, not a new icon library.
  plus: (props) => (
    <Base {...props}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </Base>
  ),
  minus: (props) => (
    <Base {...props}>
      <path d="M5 12h14" />
    </Base>
  ),
  history: (props) => (
    <Base {...props}>
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v4.5h4.5" />
      <path d="M12 7.5V12l3.5 2" />
    </Base>
  ),
  // Dashboard-polish pass — DESIGN.md §1's accessibility floor ("every
  // status/state is color + icon + text label, never color alone") applied
  // to the dashboard's alert banners, which previously had no icon at all.
  // Same hand-rolled-SVG convention as every icon above, not a new icon
  // library.
  warning: (props) => (
    <Base {...props}>
      <path d="M12 3.5 2.5 20h19L12 3.5z" />
      <path d="M12 10v4" />
      <circle cx="12" cy="17" r="1" fill="currentColor" stroke="none" />
    </Base>
  ),
  // Badge-icon pass — DESIGN.md §1's accessibility floor ("every status/
  // state is color + icon + text label, never color alone") applied to the
  // shared Badge/StatusBadge component, which previously paired color with
  // text only. One glyph per status tone (app/academy/_shell/ui.tsx's
  // BADGE_TONES/BADGE_TONE_CLASS), same hand-rolled-SVG convention as every
  // icon above — rendered small (12px) inside a badge, so each shape is kept
  // simple enough to read at that size.
  check_circle: (props) => (
    <Base {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.5 2.5 2.5L16 9.5" />
    </Base>
  ),
  pending: (props) => (
    <Base {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5V12l3 2" />
    </Base>
  ),
  cancel: (props) => (
    <Base {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="m9.3 9.3 5.4 5.4M14.7 9.3l-5.4 5.4" />
    </Base>
  ),
  user_plus: (props) => (
    <Base {...props}>
      <circle cx="10" cy="8" r="3.5" />
      <path d="M3 20c0-3.6 3.1-6.2 7-6.2 1.3 0 2.5.3 3.5.8" />
      <path d="M18 14v6M15 17h6" />
    </Base>
  ),
  layers: (props) => (
    <Base {...props}>
      <path d="m12 3 9 5-9 5-9-5 9-5Z" />
      <path d="m3 12.5 9 5 9-5" />
      <path d="m3 17 9 5 9-5" />
    </Base>
  ),
  calendar: (props) => (
    <Base {...props}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </Base>
  ),
  sliders: (props) => (
    <Base {...props}>
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="18" cy="18" r="2" />
    </Base>
  ),
  clipboard: (props) => (
    <Base {...props}>
      <rect x="5" y="4.5" width="14" height="16.5" rx="2" />
      <rect x="9" y="2.5" width="6" height="4" rx="1" />
      <path d="M8.5 11h7M8.5 15h5" />
    </Base>
  ),
  book: (props) => (
    <Base {...props}>
      <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5v-15Z" />
      <path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3" />
    </Base>
  ),
  cash: (props) => (
    <Base {...props}>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M6 9.5v5M18 9.5v5" />
    </Base>
  ),
  phone: (props) => (
    <Base {...props}>
      <rect x="6.5" y="2.5" width="11" height="19" rx="2" />
      <path d="M11 18h2" />
    </Base>
  ),
  bank: (props) => (
    <Base {...props}>
      <path d="M3 9.5 12 4l9 5.5M4.5 20h15M6 10.5v7M10 10.5v7M14 10.5v7M18 10.5v7" />
    </Base>
  ),
  idcard: (props) => (
    <Base {...props}>
      <rect x="2.5" y="5" width="19" height="14" rx="2" />
      <circle cx="8.5" cy="11" r="2" />
      <path d="M5.5 16c.5-1.5 1.6-2.3 3-2.3s2.5.8 3 2.3M14 10h4.5M14 13.5h3" />
    </Base>
  ),
  send: (props) => (
    <Base {...props}>
      <path d="M21 3 10.5 13.5" />
      <path d="M21 3 14.5 21l-4-7.5L3 9.5 21 3Z" />
    </Base>
  ),
  upload: (props) => (
    <Base {...props}>
      <path d="M12 15V4" />
      <path d="m7.5 8.5 4.5-4.5 4.5 4.5" />
      <path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" />
    </Base>
  ),
  lock: (props) => (
    <Base {...props}>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
    </Base>
  ),
  info: (props) => (
    <Base {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <circle cx="12" cy="8" r="1" fill="currentColor" stroke="none" />
    </Base>
  ),
  archive: (props) => (
    <Base {...props}>
      <rect x="3.5" y="4.5" width="17" height="4.5" rx="1" />
      <path d="M5 9v9a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18V9" />
      <path d="M10 13h4" />
    </Base>
  ),
  circle: (props) => (
    <Base {...props}>
      <circle cx="12" cy="12" r="5" fill="currentColor" stroke="none" />
    </Base>
  ),
  chat: (props) => (
    <Base {...props}>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8A2.5 2.5 0 0 1 17.5 16H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5v-8Z" />
    </Base>
  ),
  // Public website (Visit website, Website settings).
  language: (props) => (
    <Base {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </Base>
  ),
  mail: (props) => (
    <Base {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </Base>
  ),
  trash: (props) => (
    <Base {...props}>
      <path d="M4 7h16M10 11v6M14 11v6" />
      <path d="M6 7l1 12.5A1.5 1.5 0 0 0 8.5 21h7a1.5 1.5 0 0 0 1.5-1.5L18 7" />
      <path d="M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7" />
    </Base>
  ),
};

export function Icon({ name, ...props }: { name: string } & IconProps) {
  const Render = ICONS[name] ?? ICONS.dashboard;
  return <Render {...props} />;
}

/** Hirgal brand images, trimmed from the supplied artwork (transparent
 * background, fixed colours), each with a white version for dark mode:
 * - "wordmark": `public/hirgal-logo.png` / `hirgal-logo-white.png`, the full
 *   "Hirgal" logo (716×262).
 * - "mark": `public/hirgal-mark.png` / `hirgal-mark-white.png`, the "Hi"
 *   monogram (234×201), for the collapsed sidebar rail and small tiles.
 * `size` is the rendered height in px. `alt` defaults to "" (decorative)
 * because every call site sits inside a labelled link or button.
 * `onLight` keeps the colour version in dark mode too, for a logo that sits
 * on a white plate. */
const BRAND_IMAGES = {
  wordmark: { src: "/hirgal-logo.png", darkSrc: "/hirgal-logo-white.png", ratio: 716 / 262 },
  mark: { src: "/hirgal-mark.png", darkSrc: "/hirgal-mark-white.png", ratio: 234 / 201 },
} as const;

export function BrandMark({
  size = 36,
  variant = "mark",
  alt = "",
  className,
  onLight = false,
}: {
  size?: number;
  variant?: keyof typeof BRAND_IMAGES;
  alt?: string;
  className?: string;
  onLight?: boolean;
}) {
  const { src, darkSrc, ratio } = BRAND_IMAGES[variant];
  const width = Math.round(size * ratio);
  if (onLight) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- this codebase renders every image via a plain <img> (see student-avatar.tsx), no next/image usage anywhere
      <img src={src} alt={alt} width={width} height={size} className={`block shrink-0 ${className ?? ""}`} />
    );
  }
  // Both versions in the markup; CSS (app/globals.css, .theme-img-*) shows
  // the one for the current theme, so there is no swap after hydration.
  // The wrapper carries `className`, so layout classes never fight the swap.
  return (
    <span className={`block shrink-0 ${className ?? ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- plain <img>, as above */}
      <img src={src} alt={alt} width={width} height={size} className="theme-img-light block" />
      {/* eslint-disable-next-line @next/next/no-img-element -- plain <img>, as above */}
      <img src={darkSrc} alt={alt} width={width} height={size} className="theme-img-dark" />
    </span>
  );
}
