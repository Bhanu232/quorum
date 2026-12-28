import { addDays, completedYears } from "./dates.ts";

export const RESEARCH_QUESTION =
  "How many patients aged 18 or over when they started metformin, with type 2 diabetes, had at least one HbA1c above 5.7% after their first metformin date?";

export type HbaPoint = { date: string; value: number };

export type ResearchRow = {
  birth: string;
  diabetes: boolean;
  metforminStart: string | null;
  hba1c: HbaPoint[];
};

type Funnel = { diabetes: number; metformin: number; adult: number; counted: number };

export function countResearch(rows: ResearchRow[]): { count: number; funnel: Funnel } {
  let diabetes = 0;
  let metformin = 0;
  let adult = 0;
  let counted = 0;
  for (const row of rows) {
    if (!row.diabetes) continue;
    diabetes += 1;
    if (!row.metforminStart) continue;
    metformin += 1;
    if (completedYears(row.birth, row.metforminStart) < 18) continue;
    adult += 1;
    const start = row.metforminStart;
    if (row.hba1c.some((point) => point.date > start && point.value > 5.7)) counted += 1;
  }
  return { count: counted, funnel: { diabetes, metformin, adult, counted } };
}

export function shiftResearchRow(row: ResearchRow, days: number): ResearchRow {
  return {
    birth: addDays(row.birth, days),
    diabetes: row.diabetes,
    metforminStart: row.metforminStart ? addDays(row.metforminStart, days) : null,
    hba1c: row.hba1c.map((point) => ({ date: addDays(point.date, days), value: point.value })),
  };
}

export function isType2Diabetes(code: string, description: string): boolean {
  if (code.trim() === "44054006") return true;
  // Only when the code itself is missing. A different code is a different condition
  // (prediabetes, type 1) even if the words look similar.
  if (!code.trim() && description.trim().toLowerCase() === "diabetes") return true;
  return false;
}
