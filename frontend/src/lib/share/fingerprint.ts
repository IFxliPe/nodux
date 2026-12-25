/**
 * The fingerprint the server puts in `pack.facts.fingerprint`, computed in
 * the browser: a shared link is checked against a file before any request.
 * Mirrors `_fingerprint` in backend/app/services/dashboard_pack.py.
 */
export async function tableFingerprint(bytes: ArrayBuffer, sheet: string | null): Promise<string> {
  const name = new TextEncoder().encode(sheet ?? "");
  // the zero byte between the file and the sheet name is already there
  const all = new Uint8Array(bytes.byteLength + 1 + name.length);
  all.set(new Uint8Array(bytes));
  all.set(name, bytes.byteLength + 1);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", all));
  return [...digest.subarray(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
