import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseCsv } from "../src/pipeline/csv.ts";
import { walkCsv } from "../src/pipeline/csv-walk.ts";
import { cohortFiles } from "../src/pipeline/cohort.ts";
import { RESEARCH_QUESTION, REASON_LABEL, runPipeline } from "../src/pipeline/engine.ts";
import { checkFolder } from "../src/pipeline/inputs.ts";
import { DEFAULT_MATRIX_PATH } from "../src/data/load-matrix.ts";
import type { RawTable, Rejection } from "../src/pipeline/types.ts";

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
const { problems, warnings } = checkFolder(folder);
if (problems.length > 0) {
  console.error(`The pipeline did not run, and nothing was changed.\n${problems.map((item) => `  ${item}`).join("\n")}`);
  process.exit(1);
}
for (const item of warnings) console.warn(`Warning: ${item}`);

const studyKey = option("--key") || process.env.QUORUM_STUDY_KEY || "quorum-public-demo";

const patients = loadTable(folder, "patients.csv");
const conditions = loadTable(folder, "conditions.csv");
const medications = loadTable(folder, "medications.csv");
const observations = { file: "observations.csv", rows: [], emptyLines: 0 };
const out = option("--out") || "reports";

const { report, matrix, rejections, withheld, cohort } = await runPipeline({
  patients,
  conditions,
  medications,
  observations,
  observationWalk: (onRow) => walkCsv(join(folder, "observations.csv"), onRow),
  studyKey,
  sourceLabel: option("--label") || `${basename(folder)}, ${patients.rows.length.toLocaleString("en-GB")} patients`,
  sourceNote: option("--note") || "Loaded from the folder passed to the pipeline. No patient id or answer is hard-coded.",
  includeCohort: true,
});

const answer = report.research.released ? String(report.research.count) : "withheld (fewer than 10 patients match, or fewer than 10 are left out)";
console.log(RESEARCH_QUESTION);
console.log(`Answer: ${answer}`);
console.log(`Date shift leaves the answer unchanged: ${report.research.dateShift.unchanged ? "yes" : "NO"}`);
console.log("");
for (const file of report.files) {
  console.log(`${file.file}: read ${file.read}, kept ${file.accepted}, removed ${file.rejected}`);
}
for (const file of report.files) {
  if (file.read > 0 && file.accepted === 0) console.warn(`Warning: every row of ${file.file} was removed. The reasons are below.`);
}
console.log("");
console.log("Removals:");
for (const item of report.rejections) {
  console.log(`  ${item.count}\t${item.file}\t${REASON_LABEL[item.reason] ?? item.reason}`);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, "summary.json"), JSON.stringify(report, null, 2));
writeLedger("rejections.jsonl", rejections);
writeLedger("withheld.jsonl", withheld);
if (cohort) {
  const cohortDir = join(out, "cohort");
  mkdirSync(cohortDir, { recursive: true });
  for (const file of cohortFiles(cohort)) {
    writeFileSync(join(cohortDir, file.name), file.body);
  }
}
console.log(`\nWrote summary.json, rejections.jsonl (${rejections.length} rows), withheld.jsonl (${withheld.length} written results) and the clean cohort to ${out}`);

// The two files the app reads: released totals for the screens, and anonymous rows for the Query screen.
const studio = option("--studio") || "src/data/studio-report.json";
mkdirSync(dirname(studio), { recursive: true });
writeFileSync(studio, JSON.stringify(report));
const matrixPath = option("--matrix") || DEFAULT_MATRIX_PATH;
mkdirSync(dirname(matrixPath), { recursive: true });
writeFileSync(matrixPath, JSON.stringify(matrix));
console.log("The app now shows this data. Start it with: npm run dev");

/** One line per row: file, line number and reason. No ids and no values. */
function writeLedger(name: string, items: Rejection[]): void {
  const lines = items.map((item) => JSON.stringify({ file: item.file, line: item.line, reason: item.reason }));
  writeFileSync(join(out, name), lines.join("\n") + (lines.length ? "\n" : ""));
}

function loadTable(folderPath: string, name: string): RawTable {
  const text = readFileSync(join(folderPath, name), "utf8");
  const parsed = parseCsv(text);
  return { file: name, rows: parsed.rows, emptyLines: parsed.emptyLines };
}

/** The folder itself, or the csv folder inside it that the download unpacks to. */
function resolveFolder(input: string): string {
  const candidates = [input, join(input, "csv"), join(input, "coherent-clinical-data-csv")];
  return candidates.find((candidate) => existsSync(join(candidate, "patients.csv"))) ?? input;
}
