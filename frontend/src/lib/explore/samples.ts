/** Synthetic sample files served from /public/samples. */
export const SAMPLES = [
  { id: "sales", label: "Retail sales", url: "/samples/nexus-retail-sample-synthetic.csv" },
  { id: "survey", label: "Customer survey", url: "/samples/nexus-survey-sample-synthetic.csv" },
] as const;

/** Fetch a sample and wrap it as a File, as if the user had picked it. */
export async function loadSample(url: string): Promise<File> {
  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) throw new Error(`Sample not found (${response.status}).`);
  const blob = await response.blob();
  const name = url.split("/").pop() ?? "sample.csv";
  return new File([blob], name, { type: "text/csv" });
}
