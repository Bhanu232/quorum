/** One unit per lab. Unknown conversions are rejected, not silently mixed. */

const SYNONYM: Record<string, string> = {
  "%": "%",
  percent: "%",
  pct: "%",
  "mm[hg]": "mmHg",
  mmhg: "mmHg",
  "mm hg": "mmHg",
  "mg/dl": "mg/dL",
  "mmol/l": "mmol/L",
  "mmol/mol": "mmol/mol",
  "umol/l": "umol/L",
  "µmol/l": "umol/L",
  "kg/m2": "kg/m2",
  "kg/m^2": "kg/m2",
  "/min": "/min",
  "/minute": "/min",
  "{beats}/min": "/min",
  cm: "cm",
  m: "m",
  in: "in",
  "[in_us]": "in",
  kg: "kg",
  lb: "lb",
  "[lb_av]": "lb",
  "{score}": "score",
  score: "score",
  cel: "Cel",
  c: "Cel",
  "[degc]": "Cel",
  "[degf]": "[degF]",
  f: "[degF]",
  "{nominal}": "nominal",
  a: "a",
  "null": "",
};

export const HBA1C_LOINC = "4548-4";

export function synonymUnit(raw: string | undefined | null): string {
  const text = (raw ?? "").trim();
  if (!text) return "";
  const key = text.toLowerCase();
  return SYNONYM[key] ?? text;
}

export function parseNumeric(raw: string | undefined | null): { value: number } | { blank: true } | { invalid: true } {
  const text = (raw ?? "").trim();
  if (!text) return { blank: true };
  const cleaned = text.replace(/,/g, "").replace(/%$/, "");
  if (!cleaned || cleaned.toLowerCase() === "nan") return { invalid: true };
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return { invalid: true };
  return { value };
}

type Convert = (value: number) => number;

const CONVERSIONS: Record<string, Convert> = {
  "mmol/mol>%": (value) => value / 10.929 + 2.15,
  "[degF]>Cel": (value) => ((value - 32) * 5) / 9,
  "mmol/L>mg/dL:glucose": (value) => value * 18.0182,
  "mmol/L>mg/dL:lipid": (value) => value * 38.67,
  "mmol/L>mg/dL:triglyceride": (value) => value * 88.57,
  "umol/L>mg/dL": (value) => value / 88.4,
  "lb>kg": (value) => value * 0.45359237,
  "in>cm": (value) => value * 2.54,
  "m>cm": (value) => value * 100,
};

const LOINC_FAMILY: Record<string, string> = {
  "2339-0": "glucose",
  "2345-7": "glucose",
  "1558-6": "glucose",
  "2093-3": "lipid",
  "2085-9": "lipid",
  "18262-6": "lipid",
  "2571-8": "triglyceride",
  "38483-4": "creatinine",
  "2160-0": "creatinine",
  "29463-7": "weight",
  "8302-2": "height",
  "8310-5": "temp",
  "8331-1": "temp",
  "33914-3": "egfr",
};

/** This LOINC code is defined per 1.73 m2, so the shorter label means the same measurement. */
const EGFR_LABELS = ["mL/min", "mL/min/{1.73_m2}"];

export type UnitResult =
  | { ok: true; value: number; unit: string; converted: boolean; assumed: boolean }
  | { ok: false; reason: "blank_value" | "non_numeric" | "incompatible_unit" | "impossible_value" };

export function canonicalizeLab(input: {
  code: string;
  valueRaw: string;
  unitRaw: string;
  canonicalUnit: string;
  numeric: boolean;
}): UnitResult {
  const parsed = parseNumeric(input.valueRaw);
  if ("blank" in parsed) return { ok: false, reason: "blank_value" };

  if (!input.numeric) {
    // Text results are retained only as "a result exists". The words are not copied out.
    return { ok: true, value: Number.NaN, unit: synonymUnit(input.unitRaw) || "nominal", converted: false, assumed: false };
  }

  if ("invalid" in parsed) return { ok: false, reason: "non_numeric" };
  let value = parsed.value;
  let unit = synonymUnit(input.unitRaw);
  let converted = false;
  let assumed = false;

  if (input.code === HBA1C_LOINC) {
    if (!unit) {
      if (value > 0 && value <= 25) {
        unit = "%";
        assumed = true;
      } else {
        return { ok: false, reason: "incompatible_unit" };
      }
    }
    if (unit === "mmol/mol") {
      value = round4(CONVERSIONS["mmol/mol>%"]!(value));
      unit = "%";
      converted = true;
    } else if (unit !== "%") {
      return { ok: false, reason: "incompatible_unit" };
    }
    if (!(value > 0 && value <= 25)) return { ok: false, reason: "impossible_value" };
    return { ok: true, value: round4(value), unit: "%", converted, assumed };
  }

  const target = input.canonicalUnit;
  if (!unit) {
    unit = target;
    assumed = true;
  }
  if (unit !== target) {
    const family = LOINC_FAMILY[input.code];
    const convertedValue = convert(value, unit, target, family);
    if (convertedValue == null) return { ok: false, reason: "incompatible_unit" };
    value = convertedValue;
    converted = true;
    unit = target;
  }
  if (value < 0 && !negativeIsMeaningful(target)) {
    return { ok: false, reason: "impossible_value" };
  }
  return { ok: true, value: round4(value), unit: target, converted, assumed };
}

function convert(value: number, from: string, to: string, family: string | undefined): number | null {
  if (family === "egfr" && EGFR_LABELS.includes(from) && EGFR_LABELS.includes(to)) return value;
  if (from === "[iU]/L" && to === "U/L") return value;
  if (from === "mmol/mol" && to === "%") return round4(CONVERSIONS["mmol/mol>%"]!(value));
  if (from === "[degF]" && to === "Cel") return round4(CONVERSIONS["[degF]>Cel"]!(value));
  if (from === "mmol/L" && to === "mg/dL" && family === "glucose") return round4(CONVERSIONS["mmol/L>mg/dL:glucose"]!(value));
  if (from === "mmol/L" && to === "mg/dL" && family === "lipid") return round4(CONVERSIONS["mmol/L>mg/dL:lipid"]!(value));
  if (from === "mmol/L" && to === "mg/dL" && family === "triglyceride") {
    return round4(CONVERSIONS["mmol/L>mg/dL:triglyceride"]!(value));
  }
  if (from === "umol/L" && to === "mg/dL" && (family === "creatinine" || family == null)) {
    return round4(CONVERSIONS["umol/L>mg/dL"]!(value));
  }
  if (from === "lb" && to === "kg") return round4(CONVERSIONS["lb>kg"]!(value));
  if (from === "in" && to === "cm") return round4(CONVERSIONS["in>cm"]!(value));
  if (from === "m" && to === "cm") return round4(CONVERSIONS["m>cm"]!(value));
  return null;
}

function negativeIsMeaningful(unit: string): boolean {
  if (unit === "Cel" || unit === "[degF]") return true;
  return /score|nominal|^a$|^\{/i.test(unit);
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function modeUnit(counts: Map<string, number>): string {
  let best = "";
  let n = -1;
  for (const [unit, count] of counts) {
    if (!unit) continue;
    if (count > n) {
      best = unit;
      n = count;
    }
  }
  return best;
}
