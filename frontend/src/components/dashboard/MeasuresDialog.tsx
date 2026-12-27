"use client";

import type { MeasureOption } from "@/lib/api/dashboardTypes";
import { MAX_MEASURES, packMeasures } from "@/lib/dashboard/keys";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { ChoiceDialog } from "./ChoiceDialog";
import type { PackChoiceProps } from "./DimensionsDialog";

/** Choose the number columns the Dashboard measures (M21). */
export function MeasuresDialog({ pack, ...rest }: PackChoiceProps) {
  const { t } = useAppText();
  const d = t.dashboard;
  const kinds: Record<MeasureOption["kind"], string> = { number: d.kindNumber, integer: d.kindInteger };
  return (
    <ChoiceDialog
      {...rest}
      title={d.measuresTitle}
      intro={fill(d.measuresIntro, { n: String(MAX_MEASURES) })}
      options={(pack.measure_options ?? []).map(({ column, kind, weak }) => ({
        column,
        kind: kinds[kind],
        note: weak ? d.measuresWeak : null,
      }))}
      current={packMeasures(pack)}
      room={MAX_MEASURES}
      chosen={pack.measures_source === "user"}
    />
  );
}
