import { parseCalendar, completedYears, addDays, localToday } from "./dates.ts";
import { containsMetformin, genericDrugName } from "./drugs.ts";
import { shiftResearchRow, countResearch, isType2Diabetes, RESEARCH_QUESTION } from "./research.ts";
import { IDENTIFIER_COLUMNS, pseudonym, shiftDaysForPatient, hmacHex } from "./privacy.ts";
import { anyResult, decide, isShowable, type CohortQuery } from "./query.ts";
import { canonicalizeLab, modeUnit, parseNumeric, synonymUnit, HBA1C_LOINC } from "./units.ts";
import { K_ANONYMITY, type CleanCohort, type CohortMatrix, type MatrixRow, type PipelineInput, type PipelineOutput, type RawTable, type Rejection } from "./types.ts";
import { pick, type CsvRow } from "./csv.ts";

export { RESEARCH_QUESTION };

type PatientBuild = {
  pseudo: string;
  birth: string;
  death: string | null;
  shift: number;
  diabetes: boolean;
  metStarts: string[];
  hba1c: { date: string; value: number }[];
  dx: Map<string, string>;
  drugs: Set<string>;
  labs: Map<string, { name: string; unit: string; min: number; max: number }>;
};

const FUNNEL_COPY = [
  {
    id: "diabetes",
    label: "Type 2 diabetes",
    detail: "SNOMED 44054006 on any date. If that code is missing, the exact word Diabetes counts. A different code does not.",
  },
  {
    id: "metformin",
    label: "And they started metformin",
    detail: "The earliest start date on any metformin row. Only people from the step above are counted.",
  },
  {
    id: "adult",
    label: "And they were 18 or over that day",
    detail: "Age is completed years on the first metformin date. The 18th birthday counts.",
  },
  {
    id: "counted",
    label: "And a later HbA1c was above 5.7%",
    detail: "LOINC 4548-4, in percent, on a calendar day after the first metformin date. The same day does not count.",
  },
] as const;

export async function runPipeline(input: PipelineInput): Promise<PipelineOutput> {
  const rejections: Rejection[] = [];
  const withheld: Rejection[] = [];
  const reject = (file: string, line: number, reason: string) => {
    rejections.push({ file, line, reason });
  };

  let timestampsTruncated = 0;
  let drugsRewritten = 0;
  let unitsConverted = 0;
  let unitsAssumed = 0;
  let blanksKept = 0;
  let identifiersDropped = 0;
  let textRedacted = 0;
  let hba1cWarned = 0;
  let stopsClamped = 0;
  const removed = (...reasons: string[]) => rejections.filter((item) => reasons.includes(item.reason)).length;

  const includeCohort = input.includeCohort === true;
  const today = input.today ?? localToday();
  const clean: CleanCohort = { patients: [], conditions: [], medications: [], observations: [] };

  const patients = new Map<string, PatientBuild>();
  const seenPatient = new Set<string>();

  for (const { line, record } of input.patients.rows) {
    const id = pick(record, ["id", "patient_id", "patient"]);
    if (!id) {
      reject(input.patients.file, line, "missing_id");
      continue;
    }
    if (seenPatient.has(id)) {
      reject(input.patients.file, line, "duplicate_patient");
      continue;
    }
    const birthParsed = parseCalendar(pick(record, ["birthdate", "birth_date", "dob"]));
    if (!birthParsed.ok) {
      reject(input.patients.file, line, birthParsed.reason === "blank" ? "missing_birthdate" : "impossible_date");
      continue;
    }
    if (birthParsed.iso > today) {
      reject(input.patients.file, line, "future_date");
      continue;
    }
    if (birthParsed.truncatedTime) timestampsTruncated += 1;

    let death: string | null = null;
    const deathRaw = pick(record, ["deathdate", "death_date"]);
    if (!deathRaw) blanksKept += 1;
    else {
      const deathParsed = parseCalendar(deathRaw);
      if (!deathParsed.ok) {
        reject(input.patients.file, line, "impossible_date");
        continue;
      }
      if (deathParsed.iso > today) {
        reject(input.patients.file, line, "future_date");
        continue;
      }
      if (deathParsed.truncatedTime) timestampsTruncated += 1;
      if (deathParsed.iso < birthParsed.iso) {
        reject(input.patients.file, line, "impossible_date");
        continue;
      }
      death = deathParsed.iso;
    }

    for (const column of IDENTIFIER_COLUMNS) {
      if ((record[column] ?? "").trim()) identifiersDropped += 1;
    }

    seenPatient.add(id);
    const pseudo = await pseudonym(input.studyKey, id);
    if (!pseudo.startsWith("q-") || pseudo.length < 10) {
      throw new Error("Pseudonym generator returned an unexpected id.");
    }
    const shift = await shiftDaysForPatient(input.studyKey, id, birthParsed.iso);
    patients.set(id, {
      pseudo,
      birth: birthParsed.iso,
      death,
      shift,
      diabetes: false,
      metStarts: [],
      hba1c: [],
      dx: new Map(),
      drugs: new Set(),
      labs: new Map(),
    });
    if (includeCohort) {
      clean.patients.push({
        id: pseudo,
        birthdate: addDays(birthParsed.iso, shift),
        deathdate: death ? addDays(death, shift) : "",
      });
    }
  }

  const conditionSeen = new Set<string>();
  let conditionsKept = 0;
  for (const { line, record } of input.conditions.rows) {
    const patientId = pick(record, ["patient", "patient_id"]);
    const code = pick(record, ["code", "snomed"]);
    const description = pick(record, ["description", "desc"]);
    if (!patientId) {
      reject(input.conditions.file, line, "missing_patient");
      continue;
    }
    const patient = patients.get(patientId);
    if (!patient) {
      reject(input.conditions.file, line, "unknown_patient");
      continue;
    }
    if (!code && !description) {
      reject(input.conditions.file, line, "missing_code");
      continue;
    }
    const startRaw = pick(record, ["start", "start_date", "date"]);
    const stopRaw = pick(record, ["stop", "stop_date", "end"]);
    const start = parseOptionalDate(startRaw, true);
    if (!start.ok) {
      reject(input.conditions.file, line, "impossible_date");
      continue;
    }
    if (start.iso && start.iso > today) {
      reject(input.conditions.file, line, "future_date");
      continue;
    }
    if (start.truncated) timestampsTruncated += 1;
    if (!startRaw) blanksKept += 1;
    const stop = parseOptionalDate(stopRaw, true);
    if (!stop.ok) {
      reject(input.conditions.file, line, "impossible_date");
      continue;
    }
    if (stop.truncated) timestampsTruncated += 1;
    if (!stopRaw) blanksKept += 1;
    if (start.iso && stop.iso && stop.iso < start.iso) {
      reject(input.conditions.file, line, "stop_before_start");
      continue;
    }
    const anchor = start.iso ?? stop.iso;
    if (anchor && anchor < patient.birth) {
      reject(input.conditions.file, line, "before_birth");
      continue;
    }
    if (patient.death && anchor && anchor > patient.death) {
      reject(input.conditions.file, line, "after_death");
      continue;
    }
    const key = `${patientId}|${code}|${start.iso ?? ""}|${stop.iso ?? ""}|${description.toLowerCase()}`;
    if (conditionSeen.has(key)) {
      reject(input.conditions.file, line, "duplicate_row");
      continue;
    }
    conditionSeen.add(key);
    conditionsKept += 1;
    if (code) {
      const name = description || code;
      if (!patient.dx.has(code)) patient.dx.set(code, name);
    }
    if (isType2Diabetes(code, description)) patient.diabetes = true;
    if (includeCohort && code) {
      clean.conditions.push({
        patient: patient.pseudo,
        start: start.iso ? addDays(start.iso, patient.shift) : "",
        stop: stop.iso ? addDays(stop.iso, patient.shift) : "",
        code,
      });
    }
  }

  const medSeen = new Set<string>();
  let medicationsKept = 0;
  for (const { line, record } of input.medications.rows) {
    const patientId = pick(record, ["patient", "patient_id"]);
    const code = pick(record, ["code", "rxnorm"]);
    const description = pick(record, ["description", "desc", "drug"]);
    if (!patientId) {
      reject(input.medications.file, line, "missing_patient");
      continue;
    }
    const patient = patients.get(patientId);
    if (!patient) {
      reject(input.medications.file, line, "unknown_patient");
      continue;
    }
    if (!code && !description) {
      reject(input.medications.file, line, "missing_code");
      continue;
    }
    const generic = genericDrugName(description, code);
    if (!generic) {
      reject(input.medications.file, line, "blank_drug");
      continue;
    }
    if (generic.toLowerCase() !== description.trim().toLowerCase()) drugsRewritten += 1;
    const startRaw = pick(record, ["start", "start_date", "date"]);
    const start = parseOptionalDate(startRaw, false);
    if (!start.ok || !start.iso) {
      reject(input.medications.file, line, !start.ok && start.missing ? "missing_start" : "impossible_date");
      continue;
    }
    // Only the start has to be in the past. A prescription can have a stop date that is still to come.
    if (start.iso > today) {
      reject(input.medications.file, line, "future_date");
      continue;
    }
    if (start.truncated) timestampsTruncated += 1;
    let stop = parseOptionalDate(pick(record, ["stop", "stop_date", "end"]), true);
    if (!stop.ok) {
      reject(input.medications.file, line, "impossible_date");
      continue;
    }
    if (stop.truncated) timestampsTruncated += 1;
    if (!pick(record, ["stop", "stop_date", "end"])) blanksKept += 1;
    if (start.iso < patient.birth) {
      reject(input.medications.file, line, "before_birth");
      continue;
    }
    if (patient.death && start.iso > patient.death) {
      reject(input.medications.file, line, "after_death");
      continue;
    }
    if (stop.iso && patient.death && stop.iso > patient.death) {
      stop = { ...stop, iso: patient.death };
      stopsClamped += 1;
    }
    if (stop.iso && stop.iso < start.iso) {
      reject(input.medications.file, line, "stop_before_start");
      continue;
    }
    const key = `${patientId}|${code}|${start.iso}|${stop.iso ?? ""}|${description.toLowerCase()}`;
    if (medSeen.has(key)) {
      reject(input.medications.file, line, "duplicate_row");
      continue;
    }
    medSeen.add(key);
    medicationsKept += 1;
    patient.drugs.add(generic);
    if (containsMetformin(description, generic)) patient.metStarts.push(start.iso);
    if (includeCohort) {
      clean.medications.push({
        patient: patient.pseudo,
        start: addDays(start.iso, patient.shift),
        stop: stop.iso ? addDays(stop.iso, patient.shift) : "",
        drug: generic,
      });
    }
  }

  const patientRead = input.patients.rows.length;
  const patientEmpty = input.patients.emptyLines;
  const conditionRead = input.conditions.rows.length;
  const conditionEmpty = input.conditions.emptyLines;
  const medicationRead = input.medications.rows.length;
  const medicationEmpty = input.medications.emptyLines;
  input.patients.rows = [];
  input.conditions.rows = [];
  input.medications.rows = [];

  let observationRows = input.observations.rows.length;
  let observationEmpty = input.observations.emptyLines;
  const eachObservation = (onRow: (row: CsvRow) => void) => {
    if (!input.observationWalk) {
      for (const row of input.observations.rows) onRow(row);
      return;
    }
    const walked = input.observationWalk(onRow);
    observationRows = walked.rows;
    observationEmpty = walked.emptyLines;
  };

  const unitCounts = new Map<string, Map<string, number>>();
  eachObservation(({ record }) => {
    const code = pick(record, ["code", "loinc"]);
    if (!code) return;
    const type = pick(record, ["type"]);
    const value = pick(record, ["value", "val"]);
    if (!isNumericType(type, value)) return;
    const unit = synonymUnit(pick(record, ["units", "unit"]));
    if (!unit) return;
    let bucket = unitCounts.get(code);
    if (!bucket) {
      bucket = new Map();
      unitCounts.set(code, bucket);
    }
    bucket.set(unit, (bucket.get(unit) ?? 0) + 1);
  });
  const canonical = new Map<string, string>();
  for (const [code, counts] of unitCounts) {
    canonical.set(code, code === HBA1C_LOINC ? "%" : modeUnit(counts));
  }

  const obsSeen = new Set<string>();
  let observationsKept = 0;
  eachObservation(({ line, record }) => {
    const patientId = pick(record, ["patient", "patient_id"]);
    const code = pick(record, ["code", "loinc"]);
    const description = pick(record, ["description", "desc"]);
    const valueRaw = pick(record, ["value", "val"]);
    const unitRaw = pick(record, ["units", "unit"]);
    const type = pick(record, ["type"]);
    if (!patientId) {
      reject(input.observations.file, line, "missing_patient");
      return;
    }
    const patient = patients.get(patientId);
    if (!patient) {
      reject(input.observations.file, line, "unknown_patient");
      return;
    }
    if (!code) {
      reject(input.observations.file, line, "missing_code");
      return;
    }
    const dateRaw = pick(record, ["date", "datetime", "timestamp"]);
    const date = parseOptionalDate(dateRaw, false);
    if (!date.ok || !date.iso) {
      reject(input.observations.file, line, !date.ok && date.missing ? "missing_date" : "impossible_date");
      return;
    }
    if (date.iso > today) {
      reject(input.observations.file, line, "future_date");
      return;
    }
    if (date.truncated) timestampsTruncated += 1;
    if (date.iso < patient.birth) {
      reject(input.observations.file, line, "before_birth");
      return;
    }
    if (patient.death && date.iso > patient.death) {
      reject(input.observations.file, line, "after_death");
      return;
    }

    const numeric = isNumericType(type, valueRaw);
    if (!numeric) {
      if (!valueRaw.trim()) {
        reject(input.observations.file, line, "missing_value");
        return;
      }
      const key = `${patientId}|${code}|${date.iso}|text|${valueRaw.trim().toLowerCase()}`;
      if (obsSeen.has(key)) {
        reject(input.observations.file, line, "duplicate_row");
        return;
      }
      obsSeen.add(key);
      observationsKept += 1;
      textRedacted += 1;
      withheld.push({ file: input.observations.file, line, reason: "written_result" });
      return;
    }

    const unitResult = canonicalizeLab({
      code,
      valueRaw,
      unitRaw,
      canonicalUnit: canonical.get(code) || synonymUnit(unitRaw) || "unit",
      numeric: true,
    });
    if (!unitResult.ok) {
      reject(input.observations.file, line, unitResult.reason === "blank_value" ? "missing_value" : unitResult.reason);
      return;
    }
    if (unitResult.converted) unitsConverted += 1;
    if (unitResult.assumed) unitsAssumed += 1;

    const key = `${patientId}|${code}|${date.iso}|${unitResult.value}|${unitResult.unit}`;
    if (obsSeen.has(key)) {
      reject(input.observations.file, line, "duplicate_row");
      return;
    }
    obsSeen.add(key);
    observationsKept += 1;

    const existing = patient.labs.get(code);
    if (!existing) {
      patient.labs.set(code, {
        name: description || code,
        unit: unitResult.unit,
        min: unitResult.value,
        max: unitResult.value,
      });
    } else {
      existing.min = Math.min(existing.min, unitResult.value);
      existing.max = Math.max(existing.max, unitResult.value);
      if (!existing.name && description) existing.name = description;
    }

    if (code === HBA1C_LOINC) {
      patient.hba1c.push({ date: date.iso, value: unitResult.value });
      if (unitResult.value < 3 || unitResult.value > 14) hba1cWarned += 1;
    }
    if (includeCohort) {
      clean.observations.push({
        patient: patient.pseudo,
        date: addDays(date.iso, patient.shift),
        code,
        value: String(unitResult.value),
        unit: unitResult.unit,
      });
    }
  });

  const researchRows = [...patients.values()].map((patient) => ({
    birth: patient.birth,
    diabetes: patient.diabetes,
    metforminStart: patient.metStarts.length ? patient.metStarts.reduce((a, b) => (a < b ? a : b)) : null,
    hba1c: patient.hba1c,
    shift: patient.shift,
  }));

  const unshifted = countResearch(researchRows);
  const shifted = countResearch(
    researchRows.map((row) => shiftResearchRow(row, row.shift)),
  );

  const diagnosisIndex = new Map<string, { name: string; index: number }>();
  const drugIndex = new Map<string, number>();
  const labIndex = new Map<string, { name: string; unit: string; index: number }>();

  for (const patient of patients.values()) {
    for (const [code, name] of patient.dx) {
      if (!diagnosisIndex.has(code)) diagnosisIndex.set(code, { name, index: diagnosisIndex.size });
    }
    for (const drug of patient.drugs) {
      if (!drugIndex.has(drug)) drugIndex.set(drug, drugIndex.size);
    }
    for (const [code, lab] of patient.labs) {
      if (!labIndex.has(code)) {
        labIndex.set(code, { name: lab.name, unit: lab.unit, index: labIndex.size });
      }
    }
  }

  const seedHex = await hmacHex(input.studyKey, "shuffle");
  const random = mulberry32(Number.parseInt(seedHex.slice(0, 8), 16));
  const order = [...patients.values()];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const swap = order[i]!;
    order[i] = order[j]!;
    order[j] = swap;
  }

  const rows: MatrixRow[] = order.map((patient) => {
    const start = patient.metStarts.length ? patient.metStarts.reduce((a, b) => (a < b ? a : b)) : null;
    let a1cAfter: number | null = null;
    if (start) {
      for (const point of patient.hba1c) {
        if (point.date > start && (a1cAfter == null || point.value > a1cAfter)) a1cAfter = point.value;
      }
    }
    const labs: number[][] = [];
    for (const [code, lab] of patient.labs) {
      const meta = labIndex.get(code);
      if (!meta) continue;
      labs.push([meta.index, lab.max, lab.min]);
    }
    return {
      d: [...patient.dx.keys()].map((code) => diagnosisIndex.get(code)!.index).sort((a, b) => a - b),
      m: [...patient.drugs].map((name) => drugIndex.get(name)!).sort((a, b) => a - b),
      l: labs.sort((a, b) => a[0]! - b[0]!),
      dm: patient.diabetes ? 1 : 0,
      metAge: start ? completedYears(patient.birth, start) : null,
      a1cAfter,
    };
  });

  const diagnoses = [...diagnosisIndex.entries()]
    .sort((a, b) => a[1].index - b[1].index)
    .map(([code, meta]) => ({ code, name: meta.name }));
  const drugs = [...drugIndex.entries()].sort((a, b) => a[1] - b[1]).map(([name]) => name);
  const labs = [...labIndex.entries()]
    .sort((a, b) => a[1].index - b[1].index)
    .map(([code, meta]) => ({ code, name: meta.name, unit: meta.unit }));

  const matrix: CohortMatrix = {
    k: K_ANONYMITY,
    population: rows.length,
    diagnoses,
    drugs,
    labs,
    rows,
  };

  const population = rows.length;
  // A name is listed with its count only when the Query screen would answer that same question.
  const listed = <T extends { name: string }>(items: T[], ask: (item: T) => CohortQuery) =>
    items
      .flatMap((item) => {
        const { decision } = decide(matrix, ask(item), [], 0);
        return decision.status === "released" ? [{ ...item, patients: decision.count }] : [];
      })
      .sort((a, b) => b.patients - a.patients || a.name.localeCompare(b.name));
  const catalog = {
    diagnoses: listed(diagnoses, (item) => ({ kind: "facet", diagnosis: item.code })),
    drugs: listed(drugs.map((name) => ({ name })), (item) => ({ kind: "facet", drug: item.name })),
    labs: listed(labs, (item) => anyResult(item.code)),
  };

  const hba1cValues: number[] = [];
  const hba1cMeta = labs.findIndex((lab) => lab.code === HBA1C_LOINC);
  if (hba1cMeta >= 0) {
    for (const row of rows) {
      const point = row.l.find((item) => item[0] === hba1cMeta);
      if (point) hba1cValues.push(point[1]!);
    }
  }
  const pair = findDifferencingPair(hba1cValues);
  const hba1cName = hba1cMeta >= 0 ? labs[hba1cMeta]!.name : "HbA1c";

  // Each step sits inside the one before, so two counts 1 to 9 apart would point at the few people between them.
  // The answer comes first, and a step too close to a count already shown is withheld.
  const showStep = (count: number, shown: (number | null)[]) => {
    const clear = shown.every((other) => other === null || other === count || Math.abs(other - count) >= K_ANONYMITY);
    return clear && isShowable(count, population) ? count : null;
  };
  const allMetformin = catalog.drugs.find((item) => item.name === "metformin")?.patients ?? null;
  const counted = showStep(unshifted.count, []);
  const diabetes = showStep(unshifted.funnel.diabetes, [counted]);
  const metformin = showStep(unshifted.funnel.metformin, [counted, diabetes, allMetformin]);
  const adult = showStep(unshifted.funnel.adult, [counted, diabetes, allMetformin, metformin]);
  const steps = { diabetes, metformin, adult, counted };
  const funnel = FUNNEL_COPY.map((step) => ({ ...step, count: steps[step.id], released: steps[step.id] !== null }));
  const shiftUnchanged = unshifted.count === shifted.count;

  const files = [
    fileStat(input.patients, rejections, patientRead, patientEmpty),
    fileStat(input.conditions, rejections, conditionRead, conditionEmpty),
    fileStat(input.medications, rejections, medicationRead, medicationEmpty),
    fileStat(input.observations, rejections, observationRows, observationEmpty),
  ];

  const rejectionCounts = new Map<string, number>();
  for (const item of rejections) {
    const key = `${item.file}||${item.reason}`;
    rejectionCounts.set(key, (rejectionCounts.get(key) ?? 0) + 1);
  }

  const report = {
    k: K_ANONYMITY,
    source: { label: input.sourceLabel, note: input.sourceNote },
    files,
    rejections: [...rejectionCounts.entries()]
      .map(([key, count]) => {
        const [file, reason] = key.split("||");
        return { file: file!, reason: reason!, count };
      })
      .sort((a, b) => b.count - a.count || a.file.localeCompare(b.file)),
    rules: [
      {
        id: "calendar",
        title: "One calendar date, taken as written",
        detail:
          "Dates and timestamps become YYYY-MM-DD. The date token in the file is kept as-is. A timestamp is not converted to UTC, so a late evening does not roll onto the next day.",
        affected: timestampsTruncated,
        counts: "dates",
      },
      {
        id: "impossible",
        title: "Impossible dates removed",
        detail:
          "A date that is not a real calendar day (for example 30 February), a death date before birth, or a birth, death, start or lab dated after the day the pipeline runs, is removed and recorded.",
        affected: removed("impossible_date", "future_date"),
        counts: "rows",
      },
      {
        id: "drugs",
        title: "Generic drug names",
        detail:
          "Strength, form, and salt are stripped. A drug that is itself a salt, such as sodium chloride, keeps its whole name. Brand names we know (Glucophage and the other metformin brands among them) map to the ingredient. Combination products stay combinations, joined with “ / ”. This is a heuristic, not a full RxNorm ingredient file.",
        affected: drugsRewritten,
        counts: "rows",
      },
      {
        id: "units",
        title: "One unit per lab",
        detail: `${unitsConverted.toLocaleString()} rows were converted into the usual unit for that test. ${unitsAssumed.toLocaleString()} had no unit and took that usual unit. ${rejections.filter((item) => item.reason === "incompatible_unit").length.toLocaleString()} were removed because the unit could not be converted. HbA1c is always percent.`,
        affected: unitsConverted + unitsAssumed + rejections.filter((item) => item.reason === "incompatible_unit").length,
        counts: "rows",
      },
      {
        id: "duplicates",
        title: "Repeated rows collapsed",
        detail:
          "The second copy of the same patient, or the same clinical fact (person, code, date, value), is removed. Encounter and payer ids are not part of the key, because those identifiers are dropped.",
        affected: rejections.filter((item) => item.reason === "duplicate_row" || item.reason === "duplicate_patient").length,
        counts: "rows",
      },
      {
        id: "blanks",
        title: "Blank values",
        detail:
          "A blank death date or stop date means the fact is ongoing, and the row is kept. A blank patient, birth date, drug start, lab date, or lab value removes the row.",
        affected: blanksKept,
        counts: "blanks kept",
      },
      {
        id: "owners",
        title: "Every fact belongs to a known patient",
        detail: "A condition, drug, or lab whose patient id is not in the accepted patient file is removed. It is not given a new person.",
        affected: rejections.filter((item) => item.reason === "unknown_patient").length,
        counts: "rows",
      },
      {
        id: "timeline",
        title: "Dates that cannot be in that order",
        detail: `${removed("before_birth", "after_death").toLocaleString()} rows start before birth or after death and were removed. ${removed("stop_before_start").toLocaleString()} rows stop before they start and were removed. ${stopsClamped.toLocaleString()} drug stop dates fall after death. Those rows were kept, and the stop was moved back to the death date.`,
        affected: removed("before_birth", "after_death", "stop_before_start") + stopsClamped,
        counts: "rows",
      },
      {
        id: "text",
        title: "Text results are not copied out",
        detail:
          "HIV status, housing, smoking, and other written results stay out of the clean store. The words are not written anywhere you can read. Each one is logged in withheld.jsonl with its file and line.",
        affected: textRedacted,
        counts: "rows",
      },
      {
        id: "identifiers",
        title: "Names, addresses, and id numbers dropped",
        detail:
          "Name, maiden name, address, birthplace, SSN, driver license, passport, ZIP, and coordinates are discarded. A stable pseudonym replaces the source id in the clean cohort. The query store used by the studio has no id at all, because a count does not need one. The study key is not written out.",
        affected: identifiersDropped,
        counts: "values",
      },
      {
        id: "shift",
        title: "Every date for a person moves by the same amount",
        detail:
          "Each person is shifted by a stable offset of 1 to 730 days, forward or back, on every date. Birth, death, drugs, and labs move together. The research question is asked twice, and the count has to match. The clean cohort contains only the shifted dates. The studio answers with counts and does not show dates.",
        affected: patients.size,
        counts: "patients",
      },
    ],
    warnings: [
      {
        id: "hba1c-range",
        title: "HbA1c values outside 3–14% were kept",
        detail: `${hba1cWarned.toLocaleString()} HbA1c results sit outside 3–14%. They were kept. The question is about values above 5.7%, and dropping the lows would be a silent clinical judgment.`,
        count: hba1cWarned,
      },
    ],
    population,
    kept: { conditions: conditionsKept, medications: medicationsKept, observations: observationsKept, textRedacted },
    research: {
      released: counted !== null,
      count: counted,
      funnel,
      dateShift: {
        unchanged: shiftUnchanged,
        policy:
          "Each patient is shifted by the same stable offset on every date in all four files. The research count is computed twice, once on the dates as written and once after the shift.",
        unshifted: counted,
        shifted: shiftUnchanged ? counted : null,
      },
    },
    catalog,
    differencingDemo: pair
      ? { code: HBA1C_LOINC, name: hba1cName, first: pair.first, second: pair.second }
      : null,
  };

  return { report, matrix, rejections, withheld, cohort: includeCohort ? clean : null };
}

function parseOptionalDate(
  raw: string,
  optional: boolean,
): { ok: true; iso: string | null; truncated: boolean } | { ok: false; missing: boolean } {
  if (!raw.trim()) {
    if (optional) return { ok: true, iso: null, truncated: false };
    return { ok: false, missing: true };
  }
  const parsed = parseCalendar(raw);
  if (!parsed.ok) return { ok: false, missing: false };
  return { ok: true, iso: parsed.iso, truncated: parsed.truncatedTime };
}

function isNumericType(type: string, value: string): boolean {
  const kind = type.trim().toLowerCase();
  if (kind === "text") return false;
  if (kind === "numeric") return true;
  const parsed = parseNumeric(value);
  return "value" in parsed;
}

function fileStat(table: RawTable, rejections: Rejection[], read = table.rows.length, emptyLines = table.emptyLines) {
  const rejected = rejections.filter((item) => item.file === table.file).length;
  return {
    file: table.file,
    read,
    accepted: read - rejected,
    rejected,
    emptyLines,
  };
}

function findDifferencingPair(values: number[]): { first: number; second: number } | null {
  if (values.length < 20) return null;
  const thresholds: number[] = [];
  for (let step = 30; step <= 140; step += 1) thresholds.push(step / 10);
  const counts = thresholds.map((threshold) => values.reduce((n, value) => n + (value > threshold ? 1 : 0), 0));
  let best: { first: number; second: number; width: number; dist: number } | null = null;
  for (let i = 0; i < thresholds.length; i += 1) {
    for (let j = i + 1; j < thresholds.length; j += 1) {
      const left = counts[i]!;
      const right = counts[j]!;
      if (left < K_ANONYMITY || right < K_ANONYMITY) continue;
      const gap = Math.abs(left - right);
      if (gap < 1 || gap >= K_ANONYMITY) continue;
      const width = Math.abs(thresholds[j]! - thresholds[i]!);
      const dist = Math.abs((thresholds[i]! + thresholds[j]!) / 2 - 6.5);
      if (!best || width < best.width || (width === best.width && dist < best.dist)) {
        best = { first: thresholds[i]!, second: thresholds[j]!, width, dist };
      }
    }
  }
  if (!best) return null;
  return { first: best.first, second: best.second };
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const REASON_LABEL: Record<string, string> = {
  missing_id: "Missing patient id",
  duplicate_patient: "Repeated patient id",
  missing_birthdate: "Missing birth date",
  impossible_date: "Impossible date",
  future_date: "Dated in the future",
  missing_patient: "Missing patient id on the row",
  unknown_patient: "No matching patient",
  missing_code: "Missing code",
  missing_start: "Missing drug start",
  missing_date: "Missing lab date",
  missing_value: "Blank lab value",
  duplicate_row: "Repeated row",
  stop_before_start: "Stop date before start",
  before_birth: "Dated before birth",
  after_death: "Dated after death",
  incompatible_unit: "Unit cannot be converted",
  non_numeric: "Lab value is not a number",
  impossible_value: "Value cannot occur in this unit",
  blank_drug: "Drug name and code both blank",
};
