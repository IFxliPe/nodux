import type { Metadata } from "next";
import { Big_Shoulders, Inter_Tight } from "next/font/google";
import { LANDING_MODE_SCRIPT } from "@/lib/landingMode";
import { BOOT_SCRIPT } from "@/lib/theme";
import "./globals.css";

// Interface and body font. Variable weight axis, normal style, latin only.
const interTight = Inter_Tight({
  variable: "--font-inter-tight",
  subsets: ["latin"],
  display: "swap",
});

// Only for the word NODUX on the landing. The optical-size axis lets the
// browser pick the Display cut at large sizes. `block` avoids measuring the
// mask with a fallback font.
const bigShoulders = Big_Shoulders({
  variable: "--font-big-shoulders",
  subsets: ["latin"],
  axes: ["opsz"],
  display: "block",
});

// Next.js resolves the share image against VERCEL_PROJECT_PRODUCTION_URL on
// Vercel (and localhost in development), so no metadataBase is hard-coded.
export const metadata: Metadata = {
  title: "Nodux Studio",
  description:
    "Nodux Studio, where your data ties together. Open a sample or a CSV or Excel file and get a dashboard of findings: every number is computed in Python.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-theme="dark"
      suppressHydrationWarning
      className={`${interTight.variable} ${bigShoulders.variable} h-full antialiased`}
    >
      <head>
        {/* Sets data-theme and lang before the first paint (no flash). */}
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: LANDING_MODE_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
