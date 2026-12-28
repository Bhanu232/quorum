import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseCsv } from "../src/pipeline/csv.ts";
import { walkCsv } from "../src/pipeline/csv-walk.ts";
import { cohortFiles } from "../src/pipeline/cohort.ts";
import { RESEARCH_QUESTION, REASON_LABEL, runPipeline } from "../src/pipeline/engine.ts";
import type { RawTable } from "../src/pipeline/types.ts";

const args = process.argv.slice(2);

function option(name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  return args[index + 1];
}

const dataDir = option("--data");
if (!dataDir) {
  console.error("Usage: npm run pipeline -- --data <folder> [--out <dir>] [--studio <report.json>] [--matrix <matrix.json>] [--key <study-key>]");
  process.exit(1);
}

const folder = resolveFolder(resolve(dataDir));
const studyKey = option("--key") || process.env.QUORUM_STUDY_KEY || "quorum-public-demo";

const patients = loadTable(folder, "patients.csv");
const conditions = loadTable(folder, "conditions.csv");
const medications = loadTable(folder, "medications.csv");
const observations = { file: "observations.csv", rows: [], emptyLines: 0 };
const out = option("--out");

const { report, matrix, rejections, cohort } = await runPipeline({
  patients,
  conditions,
  medications,
  observations,
  observationWalk: (onRow) => walkCsv(join(folder, "observations.csv"), onRow),
  studyKey,
  sourceLabel: option("--label") || `Folder ${folder}`,
  sourceNote: option("--note") || "Loaded from the folder passed to the pipeline. No patient id or answer is hard-coded.",
  includeCohort: Boolean(out),
});

const answer = report.research.released ? String(report.research.count) : "withheld (under the threshold of 10, or too close to another published step)";
console.log(RESEARCH_QUESTION);
console.log(`Answer: ${answer}`);
console.log(`Date shift leaves the answer unchanged: ${report.research.dateShift.unchanged ? "yes" : "NO"}`);
console.log("");
for (const file of report.files) {
  console.log(`${file.file}: read ${file.read}, kept ${file.accepted}, removed ${file.rejected}`);
}
console.log("");
console.log("Removals:");
for (const item of report.rejections) {
  console.log(`  ${item.count}\t${item.file}\t${REASON_LABEL[item.reason] ?? item.reason}`);
}

if (out) {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "summary.json"), JSON.stringify(report, null, 2));
  const lines = rejections.map((item) => JSON.stringify({ file: item.file, line: item.line, reason: item.reason }));
  writeFileSync(join(out, "rejections.jsonl"), lines.join("\n") + (lines.length ? "\n" : ""));
  if (cohort) {
    const cohortDir = join(out, "cohort");
    mkdirSync(cohortDir, { recursive: true });
    for (const file of cohortFiles(cohort)) {
      writeFileSync(join(cohortDir, file.name), file.body);
    }
    console.log(`Wrote clean cohort (${cohort.patients.length} people) to ${cohortDir}`);
  }
  console.log(`\nWrote ${join(out, "summary.json")} and rejections.jsonl (${rejections.length} rows).`);
}

const studio = option("--studio");
if (studio) {
  mkdirSync(dirname(studio), { recursive: true });
  writeFileSync(studio, JSON.stringify(report));
  console.log(`Wrote ${studio}`);
}
const matrixPath = option("--matrix");
if (matrixPath) {
  mkdirSync(dirname(matrixPath), { recursive: true });
  writeFileSync(matrixPath, JSON.stringify(matrix));
  console.log(`Wrote ${matrixPath} (${matrix.population} anonymous rows).`);
}

function loadTable(folderPath: string, name: string): RawTable {
  const text = readFileSync(join(folderPath, name), "utf8");
  const parsed = parseCsv(text);
  return { file: name, rows: parsed.rows, emptyLines: parsed.emptyLines };
}

function resolveFolder(input: string): string {
  const candidates = [input, join(input, "csv"), join(input, "coherent-clinical-data-csv")];
  for (const candidate of candidates) {
    try {
      readFileSync(join(candidate, "patients.csv"));
      return candidate;
    } catch {
      continue;
    }
  }
  throw new Error(`No patients.csv in ${input}. Expected the four CSVs in that folder, or in a csv/ subfolder.`);
}
