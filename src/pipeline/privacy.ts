/** Stable pseudonyms. The study key never leaves the pipeline process. */

export async function hmacHex(key: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function pseudonym(studyKey: string, patientId: string): Promise<string> {
  const hex = await hmacHex(studyKey, `id:${patientId}`);
  return `q-${hex.slice(0, 16)}`;
}

/** Same shift for every date belonging to one patient. Never zero, so a row is not "unshifted by accident". */
export async function shiftDaysForPatient(studyKey: string, patientId: string): Promise<number> {
  const hex = await hmacHex(studyKey, `shift:${patientId}`);
  const n = Number.parseInt(hex.slice(0, 8), 16);
  let shift = (n % 1460) - 730;
  if (shift >= 0) shift += 1;
  return shift;
}

export const IDENTIFIER_COLUMNS = [
  "ssn",
  "drivers",
  "passport",
  "prefix",
  "first",
  "last",
  "suffix",
  "maiden",
  "birthplace",
  "address",
  "city",
  "county",
  "zip",
  "lat",
  "lon",
  "state",
] as const;
