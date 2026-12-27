"use client";

import type { DashboardPack, KeyOption } from "@/lib/api/dashboardTypes";
import { currentKeys, roomFor } from "@/lib/dashboard/keys";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { ChoiceDialog } from "./ChoiceDialog";

export interface PackChoiceProps {
  pack: DashboardPack;
  busy: boolean;
  error: string | null;
  onApply(columns: string[] | null): void;
  onClose(): void;
  returnFocus(): HTMLElement | null;
}

/** Choose the columns the Dashboard compares (M18). */
export function DimensionsDialog({ pack, ...rest }: PackChoiceProps) {
  const { t } = useAppText();
  const d = t.dashboard;
  const kinds: Record<KeyOption["kind"], string> = {
    category: d.kindCategory,
    boolean: d.kindBoolean,
    scale: d.kindScale,
  };
  const room = roomFor(pack);
  return (
    <ChoiceDialog
      {...rest}
      title={d.dimensionsTitle}
      intro={fill(d.dimensionsIntro, { n: String(room) })}
      options={(pack.key_options ?? []).map(({ column, kind, weak }) => ({
        column,
        kind: kinds[kind],
        note: weak ? d.dimensionsWeak : null,
      }))}
      current={currentKeys(pack)}
      room={room}
      chosen={pack.keys_source === "user"}
    />
  );
}
