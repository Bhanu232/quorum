/** Discrete Laplace (two-sided geometric) noise for integer counts of sensitivity 1. */

export const NOISE_EPSILONS = [0.5, 1, 2] as const;
export type NoiseEpsilon = (typeof NOISE_EPSILONS)[number];
export const NOISE_BUDGET = 4;

export function isNoiseEpsilon(value: number): value is NoiseEpsilon {
  return (NOISE_EPSILONS as readonly number[]).includes(value);
}

/** Failures before the first success. Success probability is 1 − e^{−ε}. */
function geometric(epsilon: number, rng: () => number): number {
  const success = 1 - Math.exp(-epsilon);
  let failures = 0;
  while (rng() >= success) {
    failures += 1;
    if (failures > 1_000_000) break;
  }
  return failures;
}

/** Integer K with P(K = k) proportional to e^{−ε|k|}. Mean zero. */
export function discreteLaplace(epsilon: number, rng: () => number = Math.random): number {
  if (!(epsilon > 0) || !Number.isFinite(epsilon)) {
    throw new Error("Epsilon must be a positive finite number.");
  }
  return geometric(epsilon, rng) - geometric(epsilon, rng);
}

export function noisyCount(count: number, epsilon: number, rng?: () => number): number {
  return Math.max(0, count + discreteLaplace(epsilon, rng));
}
