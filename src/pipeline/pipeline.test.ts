import assert from "node:assert/strict";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import test from "node:test";
import { parseCsv } from "./csv.ts";
import { walkCsv } from "./csv-walk.ts";
import { cohortFiles } from "./cohort.ts";
import { addDays, completedYears, parseCalendar } from "./dates.ts";
import { containsMetformin, genericDrugName } from "./drugs.ts";
import { runPipeline } from "./engine.ts";
import { shiftDaysForPatient } from "./privacy.ts";
import { decide } from "./query.ts";
import { countResearch, shiftResearchRow } from "./research.ts";
import { runBreaks } from "./stress.ts";

test("calendar dates ignore the clock and the timezone", () => {
  const parsed = parseCalendar("2010-05-05T23:30:00-05:00");
  assert.equal(parsed.ok && parsed.iso, "2010-05-05");
  assert.equal(parseCalendar("2019-02-30").ok, false);
  assert.equal(parseCalendar("2019-02-29").ok, false);
  assert.equal(parseCalendar("2020-02-29").ok, true);
});

test("age 18 is the birthday, including a leap-day birth", () => {
  assert.equal(completedYears("2000-06-15", "2018-06-15"), 18);
  assert.equal(completedYears("2000-06-15", "2018-06-14"), 17);
  assert.equal(completedYears("2000-02-29", "2018-02-28"), 18);
  assert.equal(completedYears("2000-02-29", "2018-02-27"), 17);
});

test("metformin brand and salt collapse to one generic", () => {
  assert.equal(genericDrugName("24 HR Metformin hydrochloride 500 MG Extended Release Oral Tablet", "860975"), "metformin");
  assert.equal(genericDrugName("Glucophage 500 MG Oral Tablet", "1"), "metformin");
  assert.equal(
    genericDrugName("Atenolol 50 MG / Chlorthalidone 25 MG Oral Tablet", "1"),
    "atenolol / chlorthalidone",
  );
  assert.equal(genericDrugName("1 ML Epoetin Alfa 4000 UNT/ML Injection [Epogen]", "1"), "epoetin alfa");
  assert.equal(
    genericDrugName("120 ACTUAT Fluticasone propionate 0.044 MG/ACTUAT Metered Dose Inhaler", "1"),
    "fluticasone",
  );
  assert.equal(containsMetformin("metformin hydrochloride", "metformin"), true);
});

test("quoted csv fields stay intact", () => {
  const parsed = parseCsv('Id,ADDRESS\n"a,b","line"\n');
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0]!.record.id, "a,b");
  assert.equal(parsed.rows[0]!.record.address, "line");
});

test("a streamed CSV matches the in-memory parser", () => {
  const text = 'Id,ADDRESS\n"a,b","line"\n\n1,plain\n';
  const file = "/tmp/quorum-walk-csv.csv";
  writeFileSync(file, text);
  const parsed = parseCsv(text);
  const walked: { line: number; record: Record<string, string> }[] = [];
  const stats = walkCsv(file, (row) => walked.push(row));
  assert.equal(stats.rows, parsed.rows.length);
  assert.equal(stats.emptyLines, parsed.emptyLines);
  assert.deepEqual(walked, parsed.rows);
});

test("same-day HbA1c does not count, the next day does, and a shift does not change it", () => {
  const rows = [
    {
      birth: "1980-01-01",
      diabetes: true,
      metforminStart: "2010-06-01",
      hba1c: [{ date: "2010-06-01", value: 9 }],
    },
    {
      birth: "1980-01-01",
      diabetes: true,
      metforminStart: "2010-06-01",
      hba1c: [{ date: "2010-06-02", value: 5.8 }],
    },
    {
      birth: "2005-01-01",
      diabetes: true,
      metforminStart: "2020-01-01",
      hba1c: [{ date: "2021-01-01", value: 8 }],
    },
    {
      birth: "1980-01-01",
      diabetes: false,
      metforminStart: "2010-06-01",
      hba1c: [{ date: "2011-01-01", value: 9 }],
    },
  ];
  assert.equal(countResearch(rows).count, 1);
  assert.equal(countResearch(rows.map((row) => shiftResearchRow(row, 400))).count, 1);
  assert.equal(countResearch(rows.map((row) => shiftResearchRow(row, -200))).count, 1);
});

test("counts under 10 and complements and differences are refused", () => {
  const matrix = {
    k: 10,
    population: 30,
    diagnoses: [{ code: "1", name: "Common" }],
    drugs: ["shared", "rare"],
    labs: [{ code: "4548-4", name: "HbA1c", unit: "%" }],
    rows: Array.from({ length: 30 }, (_, index) => ({
      d: index < 12 ? [0] : [],
      m: index === 0 ? [1] : [0],
      l: [[0, index < 12 ? 8 : index === 12 ? 7.2 : 6, 5]],
      dm: 0 as const,
      metAge: null,
      a1cAfter: null,
    })),
  };
  const rare = decide(matrix, { kind: "facet", drug: "rare" }, [], 0);
  assert.equal(rare.decision.status, "suppressed");
  if (rare.decision.status === "suppressed") assert.equal(rare.decision.reason, "below_threshold");

  const common = decide(matrix, { kind: "facet", drug: "shared" }, [], 0);
  assert.equal(common.decision.status, "suppressed");
  if (common.decision.status === "suppressed") assert.equal(common.decision.reason, "complement");

  const wide = decide(matrix, { kind: "facet", lab: { code: "4548-4", op: "gt", value: 7 } }, [], 0);
  assert.equal(wide.decision.status, "released");
  const prior = wide.release ? [wide.release] : [];
  const narrow = decide(matrix, { kind: "facet", lab: { code: "4548-4", op: "gt", value: 7.5 } }, prior, 1);
  assert.equal(narrow.decision.status, "suppressed");
  if (narrow.decision.status === "suppressed") assert.equal(narrow.decision.reason, "differencing");
});

test("clean cohort keeps a pseudonym and one shift, and drops the source id", async () => {
  const header = (file: string, rows: [string, string][][]) => ({
    file,
    emptyLines: 0,
    rows: rows.map((record, index) => ({
      line: index + 2,
      record: Object.fromEntries(record),
    })),
  });
  const { cohort } = await runPipeline({
    patients: header("patients.csv", [
      [
        ["id", "SECRET-9"],
        ["birthdate", "1980-01-01"],
        ["deathdate", ""],
        ["first", "Hidden"],
        ["last", "Person"],
        ["ssn", "123-45-6789"],
        ["address", "1 Secret Street"],
      ],
    ]),
    conditions: header("conditions.csv", [
      [
        ["start", "2010-01-01"],
        ["stop", ""],
        ["patient", "SECRET-9"],
        ["code", "44054006"],
        ["description", "Diabetes"],
      ],
    ]),
    medications: header("medications.csv", [
      [
        ["start", "2015-04-01T09:00:00Z"],
        ["stop", ""],
        ["patient", "SECRET-9"],
        ["code", "860975"],
        ["description", "Glucophage 500 MG Oral Tablet"],
      ],
    ]),
    observations: header("observations.csv", [
      [
        ["date", "2016-06-02T08:00:00Z"],
        ["patient", "SECRET-9"],
        ["code", "4548-4"],
        ["description", "Hemoglobin A1c"],
        ["value", "7.1"],
        ["units", "%"],
        ["type", "numeric"],
      ],
      [
        ["date", "2016-07-01"],
        ["patient", "SECRET-9"],
        ["code", "72166-2"],
        ["description", "Tobacco smoking status"],
        ["value", "lives at 1 Secret Street"],
        ["units", ""],
        ["type", "text"],
      ],
    ]),
    studyKey: "cohort-test",
    sourceLabel: "fixture",
    sourceNote: "fixture",
    includeCohort: true,
  });
  assert.ok(cohort);
  const dumped = JSON.stringify(cohort) + cohortFiles(cohort).map((file) => file.body).join("\n");
  assert.equal(dumped.includes("SECRET-9"), false);
  assert.equal(dumped.includes("Hidden"), false);
  assert.equal(dumped.includes("123-45-6789"), false);
  assert.equal(dumped.includes("Secret Street"), false);
  const person = cohort.patients[0];
  assert.ok(person);
  assert.match(person.id, /^q-[0-9a-f]{16}$/);
  const shift = await shiftDaysForPatient("cohort-test", "SECRET-9");
  assert.equal(person.birthdate, addDays("1980-01-01", shift));
  assert.equal(cohort.conditions[0]?.start, addDays("2010-01-01", shift));
  assert.equal(cohort.conditions[0]?.patient, person.id);
  assert.equal(cohort.medications[0]?.drug, "metformin");
  assert.equal(cohort.medications[0]?.start, addDays("2015-04-01", shift));
  assert.equal(cohort.observations.length, 1);
  assert.equal(cohort.observations[0]?.date, addDays("2016-06-02", shift));
  assert.equal(cohort.observations[0]?.unit, "%");
});

test("break fixtures are actually rejected", async () => {
  const cases = await runBreaks();
  assert.equal(cases.length >= 6, true);
  for (const item of cases) {
    assert.equal(item.outcome.includes("Expected"), false, item.id + " " + item.outcome);
  }
});

test("sample cohort, when present, keeps the research count stable under a date shift", async () => {
  const root = "data/synthea-sample/csv";
  if (!existsSync(`${root}/patients.csv`)) return;
  const load = (name: string) => {
    const parsed = parseCsv(readFileSync(`${root}/${name}`, "utf8"));
    return { file: name, rows: parsed.rows, emptyLines: parsed.emptyLines };
  };
  const { report } = await runPipeline({
    patients: load("patients.csv"),
    conditions: load("conditions.csv"),
    medications: load("medications.csv"),
    observations: load("observations.csv"),
    studyKey: "test-key",
    sourceLabel: "sample",
    sourceNote: "sample",
  });
  assert.equal(report.research.dateShift.unchanged, true);
  assert.equal(report.research.released, true);
  assert.ok((report.research.count ?? 0) >= 10);
  assert.equal(report.files.find((file) => file.file === "patients.csv")?.rejected, 0);
});
