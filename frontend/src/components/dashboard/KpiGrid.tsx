import type { MetricValues } from "@/lib/api/types";
import { formatCount, formatMoney, formatPercent } from "@/lib/format";
import { useAppText } from "@/lib/i18n/app/useAppText";

function Kpi({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="border border-line bg-surface px-4 py-4">
      <dt className="text-small text-fg-mute">{label}</dt>
      <dd className="mt-2 font-display text-2xl font-semibold tabular-nums sm:text-3xl">{value}</dd>
      {note && <dd className="mt-1 text-small text-fg-mute">{note}</dd>}
    </div>
  );
}

/** Headline figures. Every value is a backend string, formatted for display only. */
export function KpiGrid({ summary }: { summary: MetricValues }) {
  const { t, locale } = useAppText();
  const s = t.sales;
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Kpi label={s.revenue} value={formatMoney(summary.revenue, locale)} />
      <Kpi label={s.grossProfit} value={formatMoney(summary.gross_profit, locale)} />
      <Kpi
        label={s.grossMargin}
        value={formatPercent(summary.gross_margin, locale)}
        note={summary.gross_margin === null ? s.marginUndefined : undefined}
      />
      <Kpi label={s.cost} value={formatMoney(summary.cost, locale)} />
      <Kpi label={s.orders} value={formatCount(summary.orders, locale)} />
      <Kpi label={s.lines} value={formatCount(summary.lines, locale)} />
      <Kpi label={s.units} value={formatCount(summary.units, locale)} />
    </dl>
  );
}
