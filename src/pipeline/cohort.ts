import type { CleanCohort } from "./types.ts";

function cell(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function table(header: string[], rows: string[][]): string {
  const lines = [header.join(",")];
  for (const row of rows) lines.push(row.map(cell).join(","));
  return lines.join("\n") + "\n";
}

export function cohortFiles(cohort: CleanCohort): { name: string; body: string }[] {
  return [
    {
      name: "patients.csv",
      body: table(
        ["id", "birthdate", "deathdate"],
        cohort.patients.map((row) => [row.id, row.birthdate, row.deathdate]),
      ),
    },
    {
      name: "conditions.csv",
      body: table(
        ["patient", "start", "stop", "code"],
        cohort.conditions.map((row) => [row.patient, row.start, row.stop, row.code]),
      ),
    },
    {
      name: "medications.csv",
      body: table(
        ["patient", "start", "stop", "drug"],
        cohort.medications.map((row) => [row.patient, row.start, row.stop, row.drug]),
      ),
    },
    {
      name: "observations.csv",
      body: table(
        ["patient", "date", "code", "value", "unit"],
        cohort.observations.map((row) => [row.patient, row.date, row.code, row.value, row.unit]),
      ),
    },
    {
      name: "README.txt",
      body: [
        "Clean cohort. Synthetic stand-in only.",
        "id is a stable pseudonym. The source patient id, name, address, and other identifiers are not in these files.",
        "Every date for a person was moved by the same number of days. Do not treat a date as the original clinical day.",
        "Drug names are generic. Lab values are numeric and in one unit per code. Written results were left out.",
        "",
      ].join("\n"),
    },
  ];
}
