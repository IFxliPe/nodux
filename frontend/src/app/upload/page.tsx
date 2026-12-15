import type { Metadata } from "next";

import { SiteFooter } from "@/components/layout/SiteFooter";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { UploadIntro } from "@/components/upload/UploadIntro";
import { UploadWorkspace } from "@/components/upload/UploadWorkspace";

export const metadata: Metadata = {
  title: "Upload data · Nodux Studio",
  description:
    "Open a synthetic sample or upload any table, a CSV or an Excel sheet: Nodux Studio cleans it, profiles every column and builds a dashboard you can filter.",
};

export default function UploadPage() {
  return (
    <div className="flex flex-1 flex-col">
      <SiteHeader />
      <main id="main" className="mx-auto w-full max-w-wide flex-1 px-gutter py-16">
        <UploadIntro />
        <div className="mt-10">
          <UploadWorkspace />
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
