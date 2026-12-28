import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { CohortMatrix } from "../pipeline/types.ts";

/** Written by `npm run pipeline`. It holds one row per patient, so git ignores it. */
export const DEFAULT_MATRIX_PATH = "src/data/matrix.json";

export type LoadedMatrix = { matrix: CohortMatrix; version: number };

let loaded: LoadedMatrix | null = null;

/** The current query data, or null before the pipeline has run. A new pipeline run is picked up without a restart. */
export function loadMatrix(): LoadedMatrix | null {
  const path = resolve(process.env.QUORUM_MATRIX || DEFAULT_MATRIX_PATH);
  let version: number;
  try {
    version = statSync(path).mtimeMs;
  } catch {
    return null;
  }
  if (loaded?.version !== version) {
    loaded = { matrix: JSON.parse(readFileSync(path, "utf8")) as CohortMatrix, version };
  }
  return loaded;
}
