import type { GroupMetrics } from "@/lib/api/types";
import { formatCount, formatMoney, formatPercent } from "@/lib/format";
import { useAppText } from "@/lib/i18n/app/useAppText";

/** Table view of a breakdown: the accessible, exact alternative to each chart. */
export function GroupTable({
  caption,
  keyLabel,
  groups,
  formatKey = (key) => key,
}: {
  caption: string;
  keyLabel: string;
  groups: GroupMetrics[];
  formatKey?: (key: string) => string;
}) {
  const { t, locale } = useAppText();
  const s = t.sales;
  return (
    <details className="mt-4">
      <summary className="link-quiet inline-block cursor-pointer text-small">{s.showAsTable}</summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[36rem] text-left text-small tabular-nums">
          <caption className="sr-only">{caption}</caption>
          <thead className="text-fg-mute">
            <tr className="border-b border-line">
              <th scope="col" className="py-2 pr-4 font-normal">{keyLabel}</th>
              <th scope="col" className="py-2 pr-4 text-right font-normal">{s.revenue}</th>
              <th scope="col" className="py-2 pr-4 text-right font-normal">{s.cost}</th>
              <th scope="col" className="py-2 pr-4 text-right font-normal">{s.grossProfit}</th>
              <th scope="col" className="py-2 pr-4 text-right font-normal">{s.margin}</th>
              <th scope="col" className="py-2 text-right font-normal">{s.orders}</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <tr key={group.key} className="border-b border-line/60">
                <th scope="row" className="py-2 pr-4 font-normal text-fg">{formatKey(group.key)}</th>
                <td className="py-2 pr-4 text-right">{formatMoney(group.revenue, locale)}</td>
                <td className="py-2 pr-4 text-right">{formatMoney(group.cost, locale)}</td>
                <td className="py-2 pr-4 text-right">{formatMoney(group.gross_profit, locale)}</td>
                <td className="py-2 pr-4 text-right">{formatPercent(group.gross_margin, locale)}</td>
                <td className="py-2 text-right">{formatCount(group.orders, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
