/** Stable pseudonyms. The study key never leaves the pipeline process. */
import { addDays, eighteenthBirthday } from "./dates.ts";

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

/**
 * Same shift for every date belonging to one patient. Never zero, so a row is not "unshifted by accident".
 * Eighteen years hold four or five leap days, so about half of all shifts would move a person's 18th birthday
 * by a day. The research question turns on that day, so those shifts are passed over.
 */
export async function shiftDaysForPatient(studyKey: string, patientId: string, birth: string): Promise<number> {
  for (let attempt = 0; ; attempt += 1) {
    const hex = await hmacHex(studyKey, attempt === 0 ? `shift:${patientId}` : `shift:${patientId}:${attempt}`);
    const n = Number.parseInt(hex.slice(0, 8), 16);
    let shift = (n % 1460) - 730;
    if (shift >= 0) shift += 1;
    if (addDays(eighteenthBirthday(birth), shift) === eighteenthBirthday(addDays(birth, shift))) return shift;
  }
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
