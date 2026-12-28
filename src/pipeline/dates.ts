/** Calendar dates as written. Timestamps are cut at the date token — never shifted by timezone. */

const MIN_YEAR = 1800;
const MAX_YEAR = 2200;

export type ParsedDate = { ok: true; iso: string; truncatedTime: boolean } | { ok: false; reason: "blank" | "impossible" };

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isRealDate(year: number, month: number, day: number): boolean {
  if (year < MIN_YEAR || year > MAX_YEAR) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > daysInMonth(year, month)) return false;
  return true;
}

export function parseCalendar(raw: string | undefined | null): ParsedDate {
  const original = (raw ?? "").trim();
  if (!original) return { ok: false, reason: "blank" };

  let datePart = original;
  let truncatedTime = false;
  const t = datePart.indexOf("T");
  if (t > 0) {
    datePart = datePart.slice(0, t);
    truncatedTime = true;
  } else {
    const space = datePart.indexOf(" ");
    if (space > 0) {
      datePart = datePart.slice(0, space);
      truncatedTime = true;
    }
  }

  let year: number;
  let month: number;
  let day: number;

  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else if ((match = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(datePart))) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else if ((match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(datePart))) {
    // Synthea is US data. Slash dates are read as month/day/year.
    month = Number(match[1]);
    day = Number(match[2]);
    year = Number(match[3]);
  } else {
    return { ok: false, reason: "impossible" };
  }

  if (!isRealDate(year, month, day)) return { ok: false, reason: "impossible" };
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { ok: true, iso, truncatedTime };
}

/** Completed years of age on `on`. Feb 29 birthdays fall on Feb 28 in non-leap years. */
export function completedYears(birth: string, on: string): number {
  const by = Number(birth.slice(0, 4));
  const bm = Number(birth.slice(5, 7));
  const bd = Number(birth.slice(8, 10));
  const oy = Number(on.slice(0, 4));
  const om = Number(on.slice(5, 7));
  const od = Number(on.slice(8, 10));
  let years = oy - by;
  const anniversaryDay = Math.min(bd, daysInMonth(oy, bm));
  if (om < bm || (om === bm && od < anniversaryDay)) years -= 1;
  return years;
}

/** First day a person counts as 18, by the same rule as `completedYears`. */
export function eighteenthBirthday(birth: string): string {
  const year = Number(birth.slice(0, 4)) + 18;
  const month = Number(birth.slice(5, 7));
  const day = Math.min(Number(birth.slice(8, 10)), daysInMonth(year, month));
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Today's calendar day where the pipeline runs. */
export function localToday(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function addDays(iso: string, days: number): string {
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  const dt = new Date(Date.UTC(year, month - 1, day));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function compareIso(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
