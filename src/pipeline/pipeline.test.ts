import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseCsv } from "./csv.ts";
import { walkCsv } from "./csv-walk.ts";
import { cohortFiles } from "./cohort.ts";
import { addDays, completedYears, eighteenthBirthday, parseCalendar } from "./dates.ts";
import { containsMetformin, genericDrugName } from "./drugs.ts";
import { runPipeline } from "./engine.ts";
import { checkFolder } from "./inputs.ts";
import { shiftDaysForPatient } from "./privacy.ts";
import { decide } from "./query.ts";
import { countResearch, shiftResearchRow } from "./research.ts";
import { runBreaks } from "./stress.ts";
import type { PipelineInput } from "./types.ts";
import { canonicalizeLab } from "./units.ts";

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

test("brands, packs and salts that are the drug get a generic name", () => {
  const names: [string, string][] = [
    ["Yaz 28 Day Pack", "drospirenone / ethinyl estradiol"],
    ["Estrostep Fe 28 Day Pack", "ethinyl estradiol / norethindrone"],
    ["Pulmozyme (Dornase Alfa)", "dornase alfa"],
    ["Penicillin G 375 MG/ML Injectable Solution", "penicillin g"],
    ["Penicillin V Potassium 250 MG Oral Tablet", "penicillin v"],
    ["Levora 0.15/30 28 Day Pack", "ethinyl estradiol / levonorgestrel"],
    ["Norinyl 1+50 28 Day Pack", "mestranol / norethindrone"],
    ["NuvaRing 0.12/0.015 MG per 24HR 21 Day Vaginal Ring", "ethinyl estradiol / etonogestrel"],
    ["Mirena 52 MG Intrauterine System", "levonorgestrel"],
    ["Etonogestrel 68 MG Drug Implant", "etonogestrel"],
    ["sodium chloride 9 MG/ML Injectable Solution", "sodium chloride"],
    ["potassium chloride 10 MEQ Oral Tablet", "potassium chloride"],
    ["ferrous sulfate 325 MG Oral Tablet", "ferrous sulfate"],
    ["Calcium acetate 667 MG Oral Capsule", "calcium acetate"],
    ["Naproxen sodium 220 MG Oral Tablet", "naproxen"],
    ["Loratadine 5 MG Chewable Tablet", "loratadine"],
    ["Acetaminophen 160 MG Chewable Tablet", "acetaminophen"],
    ["0.3 ML EPINEPHrine 1 MG/ML Auto-Injector", "epinephrine"],
    ["Acetaminophen/HYDROcodone", "acetaminophen / hydrocodone"],
  ];
  for (const [description, expected] of names) assert.equal(genericDrugName(description, "1"), expected, description);
});

test("one measurement under two unit labels is kept, and a different unit is refused", () => {
  const lab = (code: string, unitRaw: string, canonicalUnit: string) =>
    canonicalizeLab({ code, valueRaw: "30", unitRaw, canonicalUnit, numeric: true });
  assert.deepEqual(lab("33914-3", "mL/min", "mL/min/{1.73_m2}"), { ok: true, value: 30, unit: "mL/min/{1.73_m2}", converted: true, assumed: false });
  assert.deepEqual(lab("1742-6", "[iU]/L", "U/L"), { ok: true, value: 30, unit: "U/L", converted: true, assumed: false });
  assert.deepEqual(lab("1751-7", "mg/L", "g/dL"), { ok: false, reason: "incompatible_unit" });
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

  const none = decide(matrix, { kind: "facet", lab: { code: "4548-4", op: "gt", value: 50 } }, [], 0);
  assert.equal(none.decision.status, "suppressed");
  if (none.decision.status === "suppressed") assert.equal(none.decision.reason, "below_threshold");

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
  const { cohort, rejections, withheld } = await runPipeline({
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
      [
        ["date", "2016-07-01"],
        ["patient", "SECRET-9"],
        ["code", "72166-2"],
        ["description", "Tobacco smoking status"],
        ["value", "lives at 1 Secret Street"],
        ["units", ""],
        ["type", "text"],
      ],
      [
        ["date", "2016-07-01"],
        ["patient", "SECRET-9"],
        ["code", "72166-2"],
        ["description", "Tobacco smoking status"],
        ["value", "a different answer"],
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
  const shift = await shiftDaysForPatient("cohort-test", "SECRET-9", "1980-01-01");
  assert.equal(person.birthdate, addDays("1980-01-01", shift));
  assert.equal(cohort.conditions[0]?.start, addDays("2010-01-01", shift));
  assert.equal(cohort.conditions[0]?.patient, person.id);
  assert.equal(cohort.medications[0]?.drug, "metformin");
  assert.equal(cohort.medications[0]?.start, addDays("2015-04-01", shift));
  assert.equal(cohort.observations.length, 1);
  // The same answer twice is a repeat. A different answer on the same day is not.
  assert.deepEqual(rejections, [{ file: "observations.csv", line: 4, reason: "duplicate_row" }]);
  assert.deepEqual(withheld.map((item) => item.line), [3, 5]);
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

/** A small study: unless healthy, a person has type 2 diabetes, takes metformin from 2015-04-01 and has one later HbA1c. */
function study(people: { birth?: string; hba1c?: string; labDate?: string; healthy?: boolean }[]): PipelineInput {
  const rows = (records: Record<string, string>[]) => records.map((record, index) => ({ line: index + 2, record }));
  const table = (file: string, records: Record<string, string>[]) => ({ file, rows: rows(records), emptyLines: 0 });
  const ids = people.map((person, index) => ({ ...person, patient: `p${index}` }));
  const treated = ids.filter((person) => !person.healthy);
  return {
    patients: table("patients.csv", ids.map(({ patient, birth }) => ({ id: patient, birthdate: birth ?? "1960-01-01" }))),
    conditions: table(
      "conditions.csv",
      treated.map(({ patient }) => ({ patient, start: "2010-01-01", code: "44054006", description: "Diabetes" })),
    ),
    medications: table(
      "medications.csv",
      treated.map(({ patient }) => ({ patient, start: "2015-04-01", code: "860975", description: "Metformin 500 MG Oral Tablet" })),
    ),
    observations: table(
      "observations.csv",
      ids.map(({ patient, hba1c, labDate }) => ({
        patient,
        date: labDate ?? "2016-01-01",
        code: "4548-4",
        description: "Hemoglobin A1c",
        value: hba1c ?? "7",
        units: "%",
        type: "numeric",
      })),
    ),
    studyKey: "test",
    today: "2026-12-28",
    sourceLabel: "test",
    sourceNote: "test",
  };
}

const many = <T>(count: number, item: T) => Array.from({ length: count }, () => item);

test("a date after the day the pipeline runs is removed and recorded", async () => {
  const { report, rejections } = await runPipeline(study([...many(12, {}), { labDate: "2150-01-01" }, ...many(20, { hba1c: "5" })]));
  assert.deepEqual(rejections, [{ file: "observations.csv", line: 14, reason: "future_date" }]);
  assert.equal(report.research.count, 12);
});

test("two steps fewer than 10 people apart are not both shown", async () => {
  // Of 100 people, 60 have diabetes and take metformin, 56 of those are adults, and 36 match.
  const { report } = await runPipeline(
    study([...many(36, {}), ...many(20, { hba1c: "5" }), ...many(4, { birth: "2005-01-01" }), ...many(40, { healthy: true })]),
  );
  const shown = Object.fromEntries(report.research.funnel.map((step) => [step.id, step.count]));
  assert.deepEqual(shown, { diabetes: 60, metformin: 60, adult: null, counted: 36 });
});

test("a count close to one already on screen is refused in a new session", () => {
  const person = (index: number) => ({
    d: index < 40 ? [0] : [],
    m: index < 36 ? [0] : [],
    l: [],
    dm: 0 as const,
    metAge: null,
    a1cAfter: null,
  });
  const matrix = {
    k: 10,
    population: 100,
    diagnoses: [{ code: "59621000", name: "Hypertension" }],
    drugs: ["lisinopril"],
    labs: [],
    rows: Array.from({ length: 100 }, (_, index) => person(index)),
  };
  const everyone = decide(matrix, { kind: "facet", diagnosis: "59621000" }, [], 0).decision;
  assert.equal(everyone.status === "released" && everyone.count, 40);
  const narrower = decide(matrix, { kind: "facet", diagnosis: "59621000", drug: "lisinopril" }, [], 0).decision;
  assert.equal(narrower.status === "suppressed" && narrower.reason, "already_shown");
});

test("a shift never moves an 18th birthday away from the other dates", async () => {
  for (const birth of ["1996-02-29", "1997-04-01", "1999-12-31", "2000-02-29", "2000-03-01", "2001-07-15"]) {
    for (let id = 0; id < 40; id += 1) {
      const shift = await shiftDaysForPatient("test", `p${id}`, birth);
      assert.ok(shift !== 0 && Math.abs(shift) <= 730);
      const start = eighteenthBirthday(birth);
      assert.equal(completedYears(birth, start), 18);
      assert.equal(completedYears(addDays(birth, shift), addDays(start, shift)), 18);
      assert.equal(completedYears(addDays(birth, shift), addDays(start, shift - 1)), 17);
    }
  }
  const { report } = await runPipeline(study([...many(20, { birth: "1997-04-01" }), ...many(20, { birth: "1997-04-02" })]));
  assert.equal(report.research.count, 20);
  assert.equal(report.research.dateShift.unchanged, true);
});

test("a missing file or a renamed column is named before the run", () => {
  const folder = mkdtempSync(join(tmpdir(), "quorum-inputs-"));
  writeFileSync(join(folder, "patients.csv"), "\uFEFFId,BIRTHDATE,DEATHDATE\n1,1960-01-01,\n");
  writeFileSync(join(folder, "conditions.csv"), "START,STOP,PATIENT,CODE,DESCRIPTION\n");
  writeFileSync(join(folder, "medications.csv"), "BEGIN,PATIENT,CODE,DESCRIPTION\n2015-04-01,1,860975,Metformin\n");
  const { problems, warnings } = checkFolder(folder);
  assert.deepEqual(problems, [
    "medications.csv has no START column. It has: BEGIN, PATIENT, CODE, DESCRIPTION.",
    `observations.csv is missing from ${folder}.`,
  ]);
  assert.deepEqual(warnings, ["medications.csv has no STOP column, so stop dates are treated as blank."]);
});
