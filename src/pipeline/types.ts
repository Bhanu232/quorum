export const K_ANONYMITY = 10;

export type Rejection = { file: string; line: number; reason: string };

export type FileStat = { file: string; read: number; accepted: number; rejected: number; emptyLines: number };

/** `counts` says what `affected` is a number of: rows, dates, values, blanks or patients. */
export type RuleEffect = { id: string; title: string; detail: string; affected: number; counts: string };

export type WarningNote = { id: string; title: string; detail: string; count: number };

export type CatalogDiagnosis = { code: string; name: string; patients: number };
export type CatalogDrug = { name: string; patients: number };
export type CatalogLab = { code: string; name: string; unit: string; patients: number };

/** Anonymous row. Never includes a source id, name, address, or date. */
export type MatrixRow = {
  d: number[];
  m: number[];
  /** [labIndex, max, min] for numeric labs only. */
  l: number[][];
  dm: 0 | 1;
  /** Completed years at first metformin start. Null when the person never started it. */
  metAge: number | null;
  /** Highest HbA1c (%) strictly after the first metformin date. */
  a1cAfter: number | null;
};

export type CohortMatrix = {
  k: number;
  population: number;
  diagnoses: { code: string; name: string }[];
  drugs: string[];
  labs: { code: string; name: string; unit: string }[];
  rows: MatrixRow[];
};

export type StudioReport = {
  k: number;
  source: { label: string; note: string };
  files: FileStat[];
  rejections: { file: string; reason: string; count: number }[];
  rules: RuleEffect[];
  warnings: WarningNote[];
  population: number;
  kept: { conditions: number; medications: number; observations: number; textRedacted: number };
  research: {
    released: boolean;
    count: number | null;
    funnel: { id: string; label: string; detail: string; count: number | null; released: boolean }[];
    dateShift: {
      unchanged: boolean;
      policy: string;
      unshifted: number | null;
      shifted: number | null;
    };
  };
  catalog: {
    diagnoses: CatalogDiagnosis[];
    drugs: CatalogDrug[];
    labs: CatalogLab[];
  };
  differencingDemo: { code: string; name: string; first: number; second: number } | null;
};

export type RawTable = { file: string; rows: { line: number; record: Record<string, string> }[]; emptyLines: number };

export type PipelineInput = {
  patients: RawTable;
  conditions: RawTable;
  medications: RawTable;
  observations: RawTable;
  /** When set, each call reads the observation file again instead of using `observations.rows`. */
  observationWalk?: (onRow: (row: { line: number; record: Record<string, string> }) => void) => { emptyLines: number; rows: number };
  studyKey: string;
  /** Births, deaths, starts and labs dated after this day are removed. Defaults to the day the pipeline runs. */
  today?: string;
  sourceLabel: string;
  sourceNote: string;
  /** When true, also return a clean cohort: pseudonyms and shifted dates, no source ids. */
  includeCohort?: boolean;
};

/** Researcher file. Dates are already shifted. `id` is a pseudonym, never a source id. */
export type CleanCohort = {
  patients: { id: string; birthdate: string; deathdate: string }[];
  conditions: { patient: string; start: string; stop: string; code: string }[];
  medications: { patient: string; start: string; stop: string; drug: string }[];
  observations: { patient: string; date: string; code: string; value: string; unit: string }[];
};

export type PipelineOutput = {
  report: StudioReport;
  matrix: CohortMatrix;
  rejections: Rejection[];
  /** Written results that were counted but left out of the clean dataset. */
  withheld: Rejection[];
  cohort: CleanCohort | null;
};
