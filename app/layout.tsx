import type { Metadata } from "next";
import { Alexandria, JetBrains_Mono } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { SITE_URL } from "@/lib/marketing/seo";
import { THEME_SCRIPT } from "@/lib/ui/theme-preference";
import "./globals.css";

const alexandria = Alexandria({
  variable: "--font-alexandria",
  subsets: ["latin"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Hirgal",
  description: "Hirgal — multi-tenant academy management platform.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-theme="light"
      data-scroll-behavior="smooth"
      className={`${alexandria.variable} ${jetbrainsMono.variable}`}
      // The inline theme script below may switch data-theme before hydration.
      suppressHydrationWarning
    >
      <head>
        {/* Sets data-theme from the saved preference before the first paint. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        {children}
        <Toaster position="top-right" richColors closeButton />
      </body>
    </html>
  );
}
