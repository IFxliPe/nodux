"use client";

import { useAppText } from "@/lib/i18n/app/useAppText";

import { BackendStatus } from "./BackendStatus";

export function SiteFooter() {
  const { t } = useAppText();
  return (
    <footer className="mx-auto flex w-full max-w-wide flex-col gap-2 border-t border-line px-gutter py-8 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-small text-fg-mute">{t.footer.note}</p>
      <BackendStatus />
      <a href="https://github.com/IFxliPe/NEXUS-BI" className="link-quiet text-small">
        {t.footer.source}
      </a>
    </footer>
  );
}
