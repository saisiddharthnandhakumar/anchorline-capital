import { google } from "@ai-sdk/google";
import { generateText, Output } from "ai";
import type { z } from "zod";
import { sql } from "./db";

/** Model choices. "-latest" aliases track Google's current Pro / Flash releases. */
export const MODELS = {
  analysis: process.env.GEMINI_ANALYSIS_MODEL ?? "gemini-pro-latest",
  fast: process.env.GEMINI_FAST_MODEL ?? "gemini-flash-latest",
};

/**
 * USD per 1M tokens (paid tier). Verify at https://ai.google.dev/gemini-api/docs/pricing.
 * Used only to report the daily running cost on the dashboard.
 */
const PRICES: Record<string, { in: number; out: number }> = {
  pro: { in: 2.0, out: 12.0 },
  flash: { in: 0.5, out: 3.0 },
};
const priceFor = (model: string) => (model.includes("pro") ? PRICES.pro : PRICES.flash);

async function logUsage(job: string, model: string, input: number, output: number) {
  const p = priceFor(model);
  const cost = (input * p.in + output * p.out) / 1_000_000;
  await sql`insert into llm_calls (job, model, input_tokens, output_tokens, cost_usd)
            values (${job}, ${model}, ${input}, ${output}, ${cost})`;
}

/** Structured generation with Zod validation, cost logging, and a Pro -> Flash fallback on rate limits. */
export async function generateStructured<S extends z.ZodType>(opts: {
  job: string;
  tier: "analysis" | "fast";
  schema: S;
  system: string;
  prompt: string;
}): Promise<z.infer<S>> {
  const models = opts.tier === "analysis" ? [MODELS.analysis, MODELS.fast] : [MODELS.fast];
  let lastErr: unknown;
  for (const model of models) {
    try {
      const res = await generateText({
        model: google(model),
        output: Output.object({ schema: opts.schema }),
        system: opts.system,
        prompt: opts.prompt,
        maxRetries: 2,
      });
      await logUsage(opts.job, model, res.totalUsage.inputTokens ?? 0, res.totalUsage.outputTokens ?? 0);
      return res.output as z.infer<S>;
    } catch (e) {
      lastErr = e;
      console.error(`[llm] ${model} failed, trying fallback`, e instanceof Error ? e.message : e);
    }
  }
  throw lastErr;
}
