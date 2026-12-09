import type { Metadata } from "next";

import { SiteFooter } from "@/components/layout/SiteFooter";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { UploadWorkspace } from "@/components/upload/UploadWorkspace";

export const metadata: Metadata = {
  title: "Upload data · NEXUS BI",
  description:
    "Upload any table, a CSV or an Excel sheet: NEXUS BI profiles every column and builds an explorer you can filter.",
};

export default function UploadPage() {
  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader />
      <main id="main" className="mx-auto w-full max-w-wide flex-1 px-gutter py-16">
        <h1 className="font-display text-heading">Upload data</h1>
        <p className="mt-4 max-w-measure text-fg-soft">
          Upload any table: a CSV or an Excel sheet. NEXUS BI profiles every column, then builds an explorer you can filter. Sales files can also open the sales dashboard.
        </p>
        <div className="mt-10">
          <UploadWorkspace />
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
