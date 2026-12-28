import { loadMatrix } from "../data/load-matrix.ts";
import { NOISE_BUDGET, isNoiseEpsilon, noisyCount } from "../pipeline/noise.ts";
import { decide, membersFor, queryKey, suppressionCopy, type CohortQuery, type ReleasedCell } from "../pipeline/query.ts";
import { K_ANONYMITY, type CohortMatrix } from "../pipeline/types.ts";

/** `count` is null when the question was refused, so asking again cannot draw a new number. */
type NoisyCell = { key: string; count: number | null; epsilon: number };

type Session = {
  prior: ReleasedCell[];
  used: number;
  touched: number;
  epsilonSpent: number;
  noisy: NoisyCell[];
};

const sessions = new Map<string, Session>();
const MAX_SESSIONS = 200;
let sessionsVersion: number | null = null;

export type QueryRequest = {
  sessionId: string;
  kind: "facet" | "research";
  diagnosis?: string;
  drug?: string;
  lab?: { code: string; op: "gt" | "gte" | "lt" | "lte"; value: number };
  mode?: "exact" | "noisy";
  epsilon?: number;
  rng?: () => number;
};

export type QueryResponse = {
  status: "released" | "empty" | "suppressed" | "error";
  count: number | null;
  population: number;
  title: string;
  detail: string;
  reason: string | null;
  mode: "exact" | "noisy";
  epsilon: number | null;
  epsilonSpent: number | null;
  epsilonBudget: number | null;
};

export function answerQuery(input: QueryRequest): QueryResponse {
  const loaded = loadMatrix();
  if (!loaded) {
    return exact({
      status: "error",
      count: null,
      population: 0,
      title: "No patient data on this copy",
      detail:
        "Patient-level data is never uploaded with Quorum, so this screen only answers on your own computer. Set it up there, run npm run pipeline -- --data path/to/folder, then ask again.",
      reason: "no_data",
    });
  }
  const { matrix, version } = loaded;
  if (version !== sessionsVersion) {
    // Sessions remember row numbers, which mean nothing once the data changes.
    sessions.clear();
    sessionsVersion = version;
  }
  const session = takeSession(input.sessionId);
  if (input.mode === "noisy") return answerNoisy(matrix, input, session);
  const query = toQuery(input);
  const { decision, release } = decide(matrix, query, session.prior, session.used);
  session.used += 1;
  session.touched = Date.now();
  if (release && !session.prior.some((item) => item.key === release.key)) {
    session.prior.push(release);
  }

  if (decision.status === "released") {
    return exact({
      status: "released",
      count: decision.count,
      population: decision.population,
      title: "Count released",
      detail: "At least 10 patients match, and the people left out are not a small group either.",
      reason: null,
    });
  }
  if (decision.status === "empty") {
    return exact({
      status: "empty",
      count: 0,
      population: decision.population,
      title: "No patients match",
      detail: "Zero is safe to say. It does not point at a person.",
      reason: null,
    });
  }
  const copy = suppressionCopy(decision.reason);
  return exact({
    status: "suppressed",
    count: null,
    population: decision.population,
    title: copy.title,
    detail: copy.detail,
    reason: decision.reason,
  });
}

function answerNoisy(matrix: CohortMatrix, input: QueryRequest, session: Session): QueryResponse {
  const epsilon = input.epsilon ?? 1;
  const query = toQuery(input);
  session.touched = Date.now();
  if (!isNoiseEpsilon(epsilon)) {
    return noisyShell(session, epsilon, {
      status: "suppressed",
      count: null,
      population: matrix.population,
      title: "That privacy setting is not offered",
      detail: "Choose 0.5, 1, or 2. A smaller number is stricter and noisier.",
      reason: "budget",
    });
  }
  if (query.kind === "facet" && !query.diagnosis && !query.drug && !query.lab) {
    return noisyShell(session, epsilon, {
      status: "suppressed",
      count: null,
      population: matrix.population,
      title: "Choose a filter",
      detail: "A count needs a diagnosis, a drug, or a lab threshold. An empty question is not run.",
      reason: "empty_query",
    });
  }

  const key = `${queryKey(query)}|e:${epsilon}`;
  const cached = session.noisy.find((item) => item.key === key);
  if (cached) {
    if (cached.count === null) return noisyRefusal(matrix, session, epsilon);
    return noisyShell(session, epsilon, {
      status: "released",
      count: cached.count,
      population: matrix.population,
      title: "Noisy count",
      detail: `Same draw as the first time this question was asked at ε = ${epsilon}. Asking again did not spend more of the budget.`,
      reason: null,
    });
  }
  if (session.epsilonSpent + epsilon > NOISE_BUDGET) {
    return noisyShell(session, epsilon, {
      status: "suppressed",
      count: null,
      population: matrix.population,
      title: "Privacy budget used",
      detail: `This session has spent ε = ${session.epsilonSpent} of ${NOISE_BUDGET}. A new question would go past the budget, so it is refused. A real study would not reset this by starting over.`,
      reason: "budget",
    });
  }

  const { members } = membersFor(matrix, query);
  const noisy = noisyCount(members.length, epsilon, input.rng);
  // The minimum of 10 covers the real group, the people left out of it, and the number shown.
  const k = matrix.k || K_ANONYMITY;
  const leftOut = matrix.population - members.length;
  const count = members.length < k || (leftOut > 0 && leftOut < k) || noisy < k ? null : noisy;
  session.epsilonSpent += epsilon;
  session.noisy.push({ key, count, epsilon });
  if (count === null) return noisyRefusal(matrix, session, epsilon);
  return noisyShell(session, epsilon, {
    status: "released",
    count,
    population: matrix.population,
    title: "Noisy count",
    detail: `Discrete Laplace noise at ε = ${epsilon}. One patient changes the true count by at most 1, and the odds of this number move by at most a factor of about ${Math.exp(epsilon).toFixed(1)}. This is not the official research answer.`,
    reason: null,
  });
}

/** One message for every small group, so the refusal does not say which rule it met. */
function noisyRefusal(matrix: CohortMatrix, session: Session, epsilon: number): QueryResponse {
  return noisyShell(session, epsilon, {
    status: "suppressed",
    count: null,
    population: matrix.population,
    title: "Count withheld",
    detail: "Noise does not lift the minimum of 10. This group, or the people left out of it, may be smaller than that. The question still spends privacy budget the first time it is asked.",
    reason: "below_threshold",
  });
}

function exact(body: Omit<QueryResponse, "mode" | "epsilon" | "epsilonSpent" | "epsilonBudget">): QueryResponse {
  return { ...body, mode: "exact", epsilon: null, epsilonSpent: null, epsilonBudget: null };
}

function noisyShell(
  session: Session,
  epsilon: number,
  body: Omit<QueryResponse, "mode" | "epsilon" | "epsilonSpent" | "epsilonBudget">,
): QueryResponse {
  return {
    ...body,
    mode: "noisy",
    epsilon,
    epsilonSpent: session.epsilonSpent,
    epsilonBudget: NOISE_BUDGET,
  };
}

function toQuery(input: QueryRequest): CohortQuery {
  if (input.kind === "research") return { kind: "research" };
  const diagnosis = blank(input.diagnosis);
  const drug = blank(input.drug);
  const lab = input.lab && input.lab.code.trim() ? input.lab : undefined;
  return { kind: "facet", diagnosis, drug, lab };
}

function blank(value: string | undefined): string | undefined {
  const text = value?.trim();
  return text ? text : undefined;
}

function takeSession(id: string): Session {
  const existing = sessions.get(id);
  if (existing) return existing;
  if (sessions.size >= MAX_SESSIONS) {
    const oldest = [...sessions.entries()].sort((a, b) => a[1].touched - b[1].touched)[0];
    if (oldest) sessions.delete(oldest[0]);
  }
  const created: Session = { prior: [], used: 0, touched: Date.now(), epsilonSpent: 0, noisy: [] };
  sessions.set(id, created);
  return created;
}

export function describeKey(input: QueryRequest): string {
  return queryKey(toQuery(input));
}
