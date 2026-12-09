import type { ReactNode } from "react";

/** "Show as table": the exact, accessible alternative to each chart (M5 idiom). */
export function TableView({
  caption,
  headers,
  rows,
}: {
  caption: string;
  headers: string[];
  rows: { key: string; cells: ReactNode[] }[];
}) {
  return (
    <details className="mt-3">
      <summary className="link-quiet inline-block cursor-pointer text-small">Show as table</summary>
      <div className="mt-2 max-h-80 overflow-auto" tabIndex={0} role="region" aria-label={`${caption}, table`}>
        <table className="w-full text-left text-small tabular-nums">
          <caption className="sr-only">{caption}</caption>
          <thead className="text-fg-mute">
            <tr className="border-b border-line">
              {headers.map((h, i) => (
                <th key={h} scope="col" className={`py-2 pr-4 font-normal ${i > 0 ? "text-right" : ""}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-b border-line/60">
                {row.cells.map((cell, i) =>
                  i === 0 ? (
                    <th key={i} scope="row" className="py-2 pr-4 font-normal text-fg break-all">
                      {cell}
                    </th>
                  ) : (
                    <td key={i} className="py-2 pr-4 text-right">
                      {cell}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
