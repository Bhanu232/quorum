import { closeSync, existsSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { parseCsv } from "./csv.ts";

/** Each inner list holds the names the engine accepts for one column. */
type FileColumns = {
  file: string;
  /** Without one of these the answer would be wrong, so the run stops. */
  needed: string[][];
  /** Without one of these the run goes on, and says what it did instead. */
  useful: { names: string[]; without: string }[];
};

const INPUT_FILES: FileColumns[] = [
  {
    file: "patients.csv",
    needed: [["id", "patient_id", "patient"], ["birthdate", "birth_date", "dob"]],
    useful: [{ names: ["deathdate", "death_date"], without: "nobody is treated as having died" }],
  },
  {
    file: "conditions.csv",
    needed: [["patient", "patient_id"], ["code", "snomed"]],
    useful: [
      { names: ["start", "start_date", "date"], without: "start dates are treated as blank" },
      { names: ["stop", "stop_date", "end"], without: "stop dates are treated as blank" },
    ],
  },
  {
    file: "medications.csv",
    needed: [["patient", "patient_id"], ["start", "start_date", "date"], ["description", "desc", "drug"]],
    useful: [{ names: ["stop", "stop_date", "end"], without: "stop dates are treated as blank" }],
  },
  {
    file: "observations.csv",
    needed: [["patient", "patient_id"], ["date", "datetime", "timestamp"], ["code", "loinc"], ["value", "val"]],
    useful: [{ names: ["units", "unit"], without: "every result is assumed to be in the usual unit for its test" }],
  },
];

/** Looks at the four files before the run, so a missing file or a renamed column is named instead of guessed around. */
export function checkFolder(folder: string): { problems: string[]; warnings: string[] } {
  const problems: string[] = [];
  const warnings: string[] = [];
  for (const { file, needed, useful } of INPUT_FILES) {
    const path = join(folder, file);
    if (!existsSync(path)) {
      problems.push(`${file} is missing from ${folder}.`);
      continue;
    }
    const header = readHeader(path);
    if (header.length === 0) {
      problems.push(`${file} is empty.`);
      continue;
    }
    const lacks = (names: string[]) => !names.some((name) => header.includes(name));
    const missing = needed.filter(lacks).map((names) => names[0]!.toUpperCase());
    if (missing.length > 0) {
      problems.push(`${file} has no ${missing.join(" or ")} column. It has: ${header.join(", ").toUpperCase()}.`);
    }
    for (const { names, without } of useful) {
      if (lacks(names)) warnings.push(`${file} has no ${names[0]!.toUpperCase()} column, so ${without}.`);
    }
  }
  return { problems, warnings };
}

/** Column names from the start of the file. The observations file is far too big to read twice for this. */
function readHeader(path: string): string[] {
  const fd = openSync(path, "r");
  try {
    const start = Buffer.alloc(64 * 1024);
    const text = start.toString("utf8", 0, readSync(fd, start, 0, start.length, 0));
    // The extra line gives a file with only a header one row to hang its column names on.
    return Object.keys(parseCsv(`${text}\n-`).rows[0]?.record ?? {});
  } finally {
    closeSync(fd);
  }
}
