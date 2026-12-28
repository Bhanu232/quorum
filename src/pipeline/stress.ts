import { runPipeline } from "./engine.ts";
import { decide, suppressionCopy, type CohortQuery } from "./query.ts";
import type { RawTable } from "./types.ts";

export type BreakCase = {
  id: string;
  title: string;
  setup: string;
  input: string;
  outcome: string;
};

function table(file: string, header: string[], records: string[][]): RawTable {
  return {
    file,
    emptyLines: 0,
    rows: records.map((cells, index) => {
      const record: Record<string, string> = {};
      header.forEach((key, cell) => {
        record[key] = cells[cell] ?? "";
      });
      return { line: index + 2, record };
    }),
  };
}

export async function runBreaks(): Promise<BreakCase[]> {
  const patients = table(
    "patients.csv",
    ["id", "birthdate", "deathdate", "ssn", "first", "last", "address"],
    Array.from({ length: 15 }, (_, index) => [
      `fix-${index + 1}`,
      "1970-01-01",
      "",
      "000-00-0000",
      "Fixture",
      "Person",
      "1 Example Street",
    ]),
  );

  const conditions = table(
    "conditions.csv",
    ["start", "stop", "patient", "code", "description"],
    [
      ["2010-01-01", "", "fix-1", "44054006", "Diabetes"],
      ["2010-01-01", "", "fix-1", "44054006", "Diabetes"],
      ["2019-02-30", "", "fix-2", "38341003", "Hypertension"],
      ["2010-01-01", "", "ghost-9", "44054006", "Diabetes"],
      ["2012-05-01", "2012-01-01", "fix-3", "38341003", "Hypertension"],
    ],
  );

  const medications = table(
    "medications.csv",
    ["start", "stop", "patient", "code", "description"],
    [
      ...Array.from({ length: 14 }, (_, index) => [
        "2015-04-01T09:00:00Z",
        "",
        `fix-${index + 1}`,
        "100000",
        "Sharedcillin 500 MG Oral Tablet",
      ]),
      ["2015-04-01T09:00:00Z", "", "fix-15", "100001", "Lonecillin 250 MG Oral Tablet"],
    ],
  );

  const observations = table(
    "observations.csv",
    ["date", "patient", "code", "description", "value", "units", "type"],
    [
      ["2016-06-01T08:00:00Z", "fix-1", "4548-4", "Hemoglobin A1c", "140", "mg/dL", "numeric"],
      ["2019-02-30T08:00:00Z", "fix-2", "4548-4", "Hemoglobin A1c", "7.4", "%", "numeric"],
      ["2016-06-02T08:00:00Z", "fix-3", "4548-4", "Hemoglobin A1c", "53", "mmol/mol", "numeric"],
      ["2016-07-01T08:00:00Z", "fix-4", "4548-4", "Hemoglobin A1c", "6.4", "%", "numeric"],
      ["2016-07-01T08:00:00Z", "fix-5", "4548-4", "Hemoglobin A1c", "6.1", "%", "numeric"],
    ],
  );

  const { report, matrix, rejections } = await runPipeline({
    patients,
    conditions,
    medications,
    observations,
    studyKey: "break-fixture",
    sourceLabel: "Built-in bad rows",
    sourceNote: "Synthetic rows invented to break the pipeline. Not from the study file.",
  });

  const find = (reason: string) => rejections.find((item) => item.reason === reason);

  const unit = find("incompatible_unit");
  const impossible = find("impossible_date");
  const unknown = find("unknown_patient");
  const duplicate = find("duplicate_row");
  const order = find("stop_before_start");

  const lone = ask(matrix, { kind: "facet", drug: "lonecillin" });
  const crowd = ask(matrix, { kind: "facet", drug: "sharedcillin" });
  const converted = report.rules.find((rule) => rule.id === "units");

  return [
    {
      id: "unit",
      title: "A lab in the wrong unit",
      setup: "HbA1c is defined as a percent. This row reports 140 with the unit mg/dL, which is a glucose unit, not an A1c unit.",
      input: "LOINC 4548-4, value 140, unit mg/dL, for a known fixture patient.",
      outcome: unit
        ? "Removed. Reason: the unit cannot be converted into percent, so the value is not quietly rescaled. It is listed in the rejection ledger."
        : "Expected a rejection and did not see one.",
    },
    {
      id: "date",
      title: "A date that never happened",
      setup: "30 February is not a day. The pipeline does not roll it forward to 1 March or 2 March.",
      input: "Condition start 2019-02-30, and a lab dated 2019-02-30.",
      outcome: impossible
        ? "Removed. Reason: impossible date. Both rows are in the rejection ledger. Nothing is imputed."
        : "Expected a rejection and did not see one.",
    },
    {
      id: "stranger",
      title: "A record for nobody we know",
      setup: "A diagnosis arrives with a patient id that is not in the patient file. It does not create a new person.",
      input: "Condition for patient ghost-9, SNOMED 44054006.",
      outcome: unknown
        ? "Removed. Reason: no matching patient. The name, the address, and the id number from the patient file are not in the output either \u2014 those fields were dropped for every fixture person."
        : "Expected a rejection and did not see one.",
    },
    {
      id: "repeat",
      title: "The same fact twice, and a stop before a start",
      setup: "One diagnosis is pasted twice. Another ends before it begins.",
      input: "Diabetes on fix-1, duplicated. Hypertension with stop 2012-01-01 and start 2012-05-01.",
      outcome:
        duplicate && order
          ? "The copy is removed as a repeated row. The backwards range is removed as stop-before-start. Both reasons are counted, not silently skipped."
          : "Expected both rejections and did not see them.",
    },
    {
      id: "singleton",
      title: "A query aimed at one person",
      setup: "Fourteen fixture patients share a drug. One person has a different drug that nobody else has.",
      input: "Count patients whose drug is lonecillin.",
      outcome: lone.decision.status === "suppressed"
        ? suppressionCopy(lone.decision.reason).detail
        : "Expected the count to be withheld.",
    },
    {
      id: "complement",
      title: "A large count that still points at one person",
      setup:
        "In a group this small, almost everyone shares a drug. Publishing the large number would identify whoever is left out. The threshold is 10 on both the count and the people left over.",
      input: "Count patients whose drug is sharedcillin.",
      outcome:
        crowd.decision.status === "suppressed"
          ? suppressionCopy(crowd.decision.reason).detail
          : "Expected the count to be withheld.",
    },
    {
      id: "convert",
      title: "A unit we do know how to convert",
      setup: "53 mmol/mol is a real HbA1c unit. It is about 7.0%. The row is kept, in percent, and the conversion is counted.",
      input: "LOINC 4548-4, value 53, unit mmol/mol.",
      outcome: converted && converted.affected > 0
        ? `Kept. ${converted.affected} lab row${converted.affected === 1 ? "" : "s"} had a unit filled in or converted on this fixture, including mmol/mol \u2192 %.`
        : "Expected a conversion and did not count one.",
    },
  ];
}

function ask(matrix: Awaited<ReturnType<typeof runPipeline>>["matrix"], query: CohortQuery) {
  return decide(matrix, query, [], 0);
}
