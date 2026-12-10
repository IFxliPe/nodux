/**
 * One dashboard block as a PNG, drawn in the browser (html-to-image, loaded
 * only when asked). Nothing leaves the device. Menus and handles
 * (data-no-export) are left out; the background is the theme's page colour.
 */

export function slug(text: string): string {
  const folded = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return folded.slice(0, 60).replace(/-+$/, "") || "block";
}

/** "survey.csv" + "Germany is the most satisfied" -> "survey-germany-is-the-most-satisfied.png" */
export function pngFilename(file: string, title: string): string {
  const stem = file.replace(/\.[^.]+$/, "");
  return `${slug(stem)}-${slug(title)}.png`;
}

export async function downloadBlockPng(node: HTMLElement, filename: string): Promise<void> {
  const { toPng } = await import("html-to-image");
  const background = getComputedStyle(document.body).backgroundColor || "#ffffff";
  const url = await toPng(node, {
    pixelRatio: 2,
    backgroundColor: background,
    cacheBust: false,
    filter: (el) => !(el instanceof HTMLElement && el.dataset.noExport !== undefined),
  });
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
