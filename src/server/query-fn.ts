import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const QueryInput = z.object({
  sessionId: z.string().regex(/^[0-9a-f-]{36}$/i),
  kind: z.enum(["facet", "research"]),
  diagnosis: z.string().max(80).optional(),
  drug: z.string().max(160).optional(),
  mode: z.enum(["exact", "noisy"]).optional(),
  epsilon: z.union([z.literal(0.5), z.literal(1), z.literal(2)]).optional(),
  lab: z
    .object({
      code: z.string().max(40),
      op: z.enum(["gt", "gte", "lt", "lte"]),
      value: z.number().finite().min(-1000).max(100000),
    })
    .optional(),
});

export type AskResult = {
  status: "released" | "empty" | "suppressed" | "error";
  count: number | null;
  population: number;
  title: string;
  detail: string;
  reason: string | null;
  mode?: "exact" | "noisy";
  epsilon?: number | null;
  epsilonSpent?: number | null;
  epsilonBudget?: number | null;
};

export const askQuorum = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const parsed = QueryInput.safeParse(input);
    if (!parsed.success) {
      throw new Error("Check the diagnosis, the drug, and the threshold.");
    }
    return parsed.data;
  })
  .handler(async ({ data }): Promise<AskResult> => {
    const { answerQuery } = await import("./cohort.server.ts");
    return answerQuery(data);
  });
