/** Synthetic sample files served from /public/samples. */
export const SAMPLES = [
  { id: "sales", label: "Retail sales", url: "/samples/nodux-retail-sample-synthetic.csv" },
  { id: "survey", label: "Customer survey", url: "/samples/nodux-survey-sample-synthetic.csv" },
  { id: "messy", label: "Messy Excel", url: "/samples/nodux-messy-sample-synthetic.xlsx" },
] as const;

export type SampleId = (typeof SAMPLES)[number]["id"];

/** Fetch a sample and wrap it as a File, as if the user had picked it. */
export async function loadSample(url: string): Promise<File> {
  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) throw new Error(`Sample not found (${response.status}).`);
  const blob = await response.blob();
  const name = url.split("/").pop() ?? "sample.csv";
  const type = name.endsWith(".xlsx")
    ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    : "text/csv";
  return new File([blob], name, { type });
}

/** The sample named by `?sample=<id>`, or null for a missing or unknown id. */
export function sampleFromSearch(search: string): SampleId | null {
  const value = new URLSearchParams(search).get("sample");
  return SAMPLES.find((sample) => sample.id === value)?.id ?? null;
}

/** Link that opens a sample straight on its Dashboard. */
export function sampleHref(id: SampleId): string {
  return `/upload?sample=${id}`;
}
