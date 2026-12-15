"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NoduxLogo } from "@/components/brand/NoduxLogo";
import { useLocale } from "@/lib/i18n/useLocale";
import { LanguageMenu } from "./LanguageMenu";
import { ThemeToggle } from "./ThemeToggle";

type Props = {
  /**
   * "page": a normal bar at the top of a page (e.g. /upload).
   * "stage": fixed over the landing; the scroll engine sets `data-onphoto`
   * through `ref` while a photo is behind it.
   */
  variant?: "page" | "stage";
  ref?: React.Ref<HTMLElement>;
};

export function SiteHeader({ variant = "page", ref }: Props) {
  const { t } = useLocale();
  const onHome = usePathname() === "/";
  const anchor = (id: string) => (onHome ? `#${id}` : `/#${id}`);

  return (
    <header ref={ref} className="site-header" data-variant={variant}>
      <Link href="/" className="site-header__wordmark">
        <NoduxLogo size={30} />
        {/* Phones show the mark only (the name stays for screen readers): the
            French header no longer fits 390 px with the name next to it. */}
        <span className="max-[420px]:sr-only">
          Nodux <span className="site-header__suffix">Studio</span>
        </span>
      </Link>

      <nav className="site-header__nav glass" aria-label={t.header.nav}>
        <a href={anchor("act-ask")}>{t.header.product}</a>
        <a href={anchor("act-layers")}>{t.header.howItWorks}</a>
        <a href={anchor("act-start")}>{t.header.getStarted}</a>
      </nav>

      <div className="site-header__actions">
        <LanguageMenu />
        <ThemeToggle labels={{ toLight: t.header.themeToLight, toDark: t.header.themeToDark }} />
      </div>
    </header>
  );
}
