"use client";

import { useAppText } from "@/lib/i18n/app/useAppText";

/** Page title and intro of /upload, in the chosen language. */
export function UploadIntro() {
  const { t } = useAppText();
  return (
    <>
      <h1 className="font-display text-heading">{t.uploadPage.title}</h1>
      <p className="mt-4 max-w-measure text-fg-soft">{t.uploadPage.intro}</p>
    </>
  );
}
