import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { discreteLaplace, noisyCount } from "./noise.ts";
import { answerQuery } from "../server/cohort.server.ts";

// A made-up cohort of 40 people, so these tests run without any data folder.
const fixture = join(mkdtempSync(join(tmpdir(), "quorum-")), "matrix.json");
writeFileSync(
  fixture,
  JSON.stringify({
    k: 10,
    population: 40,
    diagnoses: [],
    drugs: [],
    labs: [{ code: "4548-4", name: "HbA1c", unit: "%" }],
    rows: Array.from({ length: 40 }, () => ({ d: [], m: [], l: [[0, 8, 5]], dm: 1, metAge: 40, a1cAfter: 8 })),
  }),
);
process.env.QUORUM_MATRIX = fixture;

test("discrete Laplace is zero when the draw always succeeds immediately", () => {
  assert.equal(discreteLaplace(1, () => 0), 0);
});

test("a scripted draw moves the count by a known integer", () => {
  const draws = [0.9, 0.1, 0];
  let i = 0;
  const rng = () => draws[i++] ?? 0;
  // ε = 1, success ≈ 0.632. 0.9 fails once, 0.1 succeeds, then 0 succeeds. K = 1 − 0.
  assert.equal(discreteLaplace(1, rng), 1);
  assert.equal(noisyCount(25, 1, () => 0), 25);
});

test("a negative draw is clamped at zero and does not reveal the true count", () => {
  const draws = [0, 0.9, 0.9, 0.1];
  let i = 0;
  const rng = () => draws[i++] ?? 0;
  // U = 0, V = 2, K = −2. Count 1 clamps to 0.
  assert.equal(noisyCount(1, 1, rng), 0);
});

test("the same noisy question spends epsilon once and repeats the draw", () => {
  const sessionId = crypto.randomUUID();
  const first = answerQuery({
    sessionId,
    kind: "research",
    mode: "noisy",
    epsilon: 1,
    rng: () => 0,
  });
  const second = answerQuery({
    sessionId,
    kind: "research",
    mode: "noisy",
    epsilon: 1,
    rng: () => 0.99,
  });
  assert.equal(first.status, "released");
  assert.equal(second.count, first.count);
  assert.equal(second.epsilonSpent, 1);
  assert.equal(first.epsilonSpent, 1);
  assert.equal(JSON.stringify(first).includes("\"exact\""), false);
});

test("the noise budget refuses a new question instead of going negative", () => {
  const sessionId = crypto.randomUUID();
  for (let value = 1; value <= 4; value += 1) {
    const released = answerQuery({
      sessionId,
      kind: "facet",
      mode: "noisy",
      epsilon: 1,
      lab: { code: "4548-4", op: "gt", value },
      rng: () => 0,
    });
    assert.equal(released.status, "released");
  }
  const refused = answerQuery({
    sessionId,
    kind: "facet",
    mode: "noisy",
    epsilon: 1,
    lab: { code: "4548-4", op: "gt", value: 9 },
    rng: () => 0,
  });
  assert.equal(refused.status, "suppressed");
  assert.equal(refused.reason, "budget");
  assert.equal(refused.count, null);
  assert.equal(refused.epsilonSpent, 4);
});

test("before the pipeline has run, a query explains what to do", () => {
  process.env.QUORUM_MATRIX = join(tmpdir(), "quorum-no-such-file.json");
  try {
    const answer = answerQuery({ sessionId: crypto.randomUUID(), kind: "research" });
    assert.equal(answer.status, "error");
    assert.equal(answer.count, null);
    assert.match(answer.detail, /npm run pipeline/);
  } finally {
    process.env.QUORUM_MATRIX = fixture;
  }
});
