import { z } from "zod";
import { sql } from "./db";

export const RulesSchema = z.object({
  trading_enabled: z.boolean(),
  max_position_pct: z.number(),
  target_position_pct: z.number(),
  max_hold_trading_days: z.number(),
  default_hold_trading_days: z.number(),
  min_cash_pct: z.number(),
  stop_loss_pct: z.number(),
  take_profit_pct: z.number(),
  risk_per_trade_pct: z.number(),
  max_open_positions: z.number(),
  max_positions_per_sector: z.number(),
  daily_loss_limit_pct: z.number(),
  max_new_trades_per_day: z.number(),
  min_score: z.number(),
  min_price: z.number(),
  max_gap_since_news_pct: z.number(),
  allowed_tickers: z.array(z.string()),
  banned_tickers: z.array(z.string()),
  banned_sectors: z.array(z.string()),
  pilot_end_date: z.string(),
  report_recipients: z.array(z.string()),
  custom_constraints: z.array(z.string()),
});
export type Rules = z.infer<typeof RulesSchema>;

/**
 * Limits the brief sets. An email may tighten them, never loosen them.
 * (Paper-only, long-only and news-only are enforced in code and are not rule fields.)
 */
export const HARD_LIMITS = { max_position_pct: 10, max_hold_trading_days: 3, min_cash_pct_floor: 0 };

export function clampToHardLimits(r: Rules): Rules {
  return {
    ...r,
    max_position_pct: Math.min(r.max_position_pct, HARD_LIMITS.max_position_pct),
    target_position_pct: Math.min(r.target_position_pct, r.max_position_pct, HARD_LIMITS.max_position_pct),
    max_hold_trading_days: Math.min(r.max_hold_trading_days, HARD_LIMITS.max_hold_trading_days),
    default_hold_trading_days: Math.min(r.default_hold_trading_days, r.max_hold_trading_days),
    min_cash_pct: Math.max(r.min_cash_pct, HARD_LIMITS.min_cash_pct_floor),
  };
}

export async function currentRules(): Promise<{ id: number; rules: Rules }> {
  const rows = await sql`select id, rules from rules_versions where effective_at <= now()
                         order by effective_at desc, id desc limit 1`;
  if (!rows[0]) throw new Error("No rules configured");
  return { id: rows[0].id, rules: clampToHardLimits(RulesSchema.parse(rows[0].rules)) };
}
