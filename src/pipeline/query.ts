import { K_ANONYMITY, type CohortMatrix, type MatrixRow } from "./types.ts";

export type LabPredicate = { code: string; op: "gt" | "gte" | "lt" | "lte"; value: number };

export type FacetQuery = {
  kind: "facet";
  diagnosis?: string;
  drug?: string;
  lab?: LabPredicate;
};

export type ResearchQuery = { kind: "research" };

export type CohortQuery = FacetQuery | ResearchQuery;

export type QueryDecision =
  | { status: "released"; count: number; population: number }
  | { status: "suppressed"; population: number; reason: SuppressReason };

export type SuppressReason =
  | "below_threshold"
  | "complement"
  | "differencing"
  | "already_shown"
  | "budget"
  | "no_such_measure"
  | "empty_query";

export type ReleasedCell = { key: string; count: number; members: number[] };

const BUDGET = 40;

export function queryKey(query: CohortQuery): string {
  if (query.kind === "research") return "research";
  const lab = query.lab ? `${query.lab.code}|${query.lab.op}|${query.lab.value}` : "";
  return `d:${(query.diagnosis ?? "").trim().toLowerCase()}|m:${(query.drug ?? "").trim().toLowerCase()}|l:${lab}`;
}

export function membersFor(matrix: CohortMatrix, query: CohortQuery): { members: number[]; unknownMeasure: boolean } {
  if (query.kind === "research") {
    const members: number[] = [];
    matrix.rows.forEach((row, index) => {
      if (row.dm === 1 && row.metAge != null && row.metAge >= 18 && row.a1cAfter != null && row.a1cAfter > 5.7) {
        members.push(index);
      }
    });
    return { members, unknownMeasure: false };
  }

  const diagnosis = (query.diagnosis ?? "").trim().toLowerCase();
  const drug = (query.drug ?? "").trim().toLowerCase();
  const lab = query.lab;
  if (!diagnosis && !drug && !lab) return { members: [], unknownMeasure: false };

  let diagnosisIndex = -1;
  if (diagnosis) {
    diagnosisIndex = matrix.diagnoses.findIndex(
      (item) => item.code.toLowerCase() === diagnosis || item.name.toLowerCase() === diagnosis,
    );
    if (diagnosisIndex < 0) return { members: [], unknownMeasure: false };
  }

  let drugIndex = -1;
  if (drug) {
    drugIndex = matrix.drugs.findIndex((name) => name.toLowerCase() === drug);
    if (drugIndex < 0) return { members: [], unknownMeasure: false };
  }

  let labIndex = -1;
  if (lab) {
    labIndex = matrix.labs.findIndex((item) => item.code.toLowerCase() === lab.code.trim().toLowerCase());
    if (labIndex < 0) return { members: [], unknownMeasure: true };
  }

  const members: number[] = [];
  matrix.rows.forEach((row, index) => {
    if (diagnosisIndex >= 0 && !row.d.includes(diagnosisIndex)) return;
    if (drugIndex >= 0 && !row.m.includes(drugIndex)) return;
    if (lab && labIndex >= 0 && !labMatches(row, labIndex, lab)) return;
    members.push(index);
  });
  return { members, unknownMeasure: false };
}

function labMatches(row: MatrixRow, labIndex: number, lab: LabPredicate): boolean {
  const point = row.l.find((item) => item[0] === labIndex);
  if (!point) return false;
  const max = point[1]!;
  const min = point[2]!;
  if (lab.op === "gt") return max > lab.value;
  if (lab.op === "gte") return max >= lab.value;
  if (lab.op === "lt") return min < lab.value;
  return min <= lab.value;
}

export function decide(
  matrix: CohortMatrix,
  query: CohortQuery,
  prior: ReleasedCell[],
  queriesUsed: number,
): { decision: QueryDecision; release?: ReleasedCell } {
  const population = matrix.population;
  if (queriesUsed >= BUDGET) {
    return { decision: { status: "suppressed", population, reason: "budget" } };
  }
  if (query.kind === "facet" && !query.diagnosis && !query.drug && !query.lab) {
    return { decision: { status: "suppressed", population, reason: "empty_query" } };
  }

  const { members, unknownMeasure } = membersFor(matrix, query);
  if (unknownMeasure) {
    return { decision: { status: "suppressed", population, reason: "no_such_measure" } };
  }
  const count = members.length;

  const k = matrix.k || K_ANONYMITY;
  if (count < k) return { decision: { status: "suppressed", population, reason: "below_threshold" } };
  if (count < population && population - count < k) {
    return { decision: { status: "suppressed", population, reason: "complement" } };
  }

  const key = queryKey(query);
  for (const earlier of prior) {
    if (earlier.key === key) {
      return { decision: { status: "released", count: earlier.count, population }, release: earlier };
    }
    const { onlyA, onlyB } = symmetric(earlier.members, members);
    if ((onlyA > 0 && onlyA < k) || (onlyB > 0 && onlyB < k)) {
      return { decision: { status: "suppressed", population, reason: "differencing" } };
    }
  }

  for (const group of shownGroups(matrix, query)) {
    const { onlyA, onlyB } = symmetric(group, members);
    // Taking one count from the other only gives people away when one group sits inside the other.
    const gap = onlyB === 0 ? onlyA : onlyA === 0 ? onlyB : 0;
    if (gap > 0 && gap < k) {
      return { decision: { status: "suppressed", population, reason: "already_shown" } };
    }
  }

  const release = { key, count, members };
  return { decision: { status: "released", count, population }, release };
}

/** Whether a group this size can be counted out loud: neither it nor the people left out of it are a small group. */
export function isShowable(count: number, population: number, k = K_ANONYMITY): boolean {
  return count >= k && (count === population || population - count >= k);
}

/**
 * Groups whose size is on screen before anyone asks: the research answer, and everyone with the diagnosis, the drug or
 * the lab that this question narrows. Hypertension shows 1,126, so 1,120 for hypertension and a drug would point at 6.
 */
function shownGroups(matrix: CohortMatrix, query: CohortQuery): number[][] {
  if (query.kind === "research") return [];
  const { diagnosis, drug, lab } = query;
  const shown: CohortQuery[] = [{ kind: "research" }];
  if (diagnosis) shown.push({ kind: "facet", diagnosis });
  if (drug) shown.push({ kind: "facet", drug });
  if (lab) shown.push(anyResult(lab.code));
  return shown
    .map((item) => membersFor(matrix, item).members)
    .filter((members) => isShowable(members.length, matrix.population, matrix.k));
}

/** Everyone with a numeric result for this lab, whatever the value. */
export function anyResult(code: string): FacetQuery {
  return { kind: "facet", lab: { code, op: "gte", value: Number.NEGATIVE_INFINITY } };
}

function symmetric(a: number[], b: number[]): { onlyA: number; onlyB: number } {
  const setB = new Set(b);
  let onlyA = 0;
  for (const value of a) if (!setB.has(value)) onlyA += 1;
  const setA = new Set(a);
  let onlyB = 0;
  for (const value of b) if (!setA.has(value)) onlyB += 1;
  return { onlyA, onlyB };
}

export function suppressionCopy(reason: SuppressReason): { title: string; detail: string } {
  switch (reason) {
    case "below_threshold":
      return {
        title: "Count withheld",
        detail: "Fewer than 10 patients match. The number stays hidden so a small group cannot be picked out.",
      };
    case "complement":
      return {
        title: "Count withheld",
        detail:
          "The people who do not match are fewer than 10. Publishing the large count would point at that small group, so both stay hidden.",
      };
    case "differencing":
      return {
        title: "Count withheld",
        detail:
          "This result sits within 10 patients of a count already released in this session. The gap between them could name someone, so this one is refused.",
      };
    case "already_shown":
      return {
        title: "Count withheld",
        detail:
          "This result sits within 10 patients of a count the app already shows. The gap between them could name someone, so this one is refused.",
      };
    case "budget":
      return {
        title: "Session budget used",
        detail: "This session has asked 40 questions. Starting a new session clears that limit here. A real study would not offer the reset.",
      };
    case "no_such_measure":
      return {
        title: "Not a released measure",
        detail:
          "That lab is not in the numeric catalog. It may be absent, a text result we do not keep, or too rare to query by value.",
      };
    case "empty_query":
      return {
        title: "Choose a filter",
        detail: "A count needs a diagnosis, a drug, or a lab threshold. An empty question is not run.",
      };
  }
}
