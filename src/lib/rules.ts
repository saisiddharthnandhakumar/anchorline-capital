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
 * The brief's conditions are the starting rules (rules_versions v1). Karthik may change them by email and
 * the system follows the change, but no email can move a value past these absolute ceilings, which keep
 * the committee's "no single bad decision wipes out the portfolio" promise. Paper-only, long-only, no
 * margin and news-only entries are enforced in code and are not rule fields at all.
 */
export const SAFETY = {
  max_position_pct: 20, // never more than a fifth of the portfolio in one stock, whatever an email says
  max_hold_trading_days: 5,
  min_cash_pct: 5, // the account never runs out of cash
  stop_loss_pct_max: 15,
  max_open_positions: 20,
  max_new_trades_per_day: 25,
  daily_loss_limit_pct_max: 10,
};

/** Report recipients stay inside the school's domain: pilot data is never sent to third parties. */
const ALLOWED_RECIPIENT = /@([a-z0-9-]+\.)*mesaschool\.co$/i;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));

export function clampToHardLimits(r: Rules): Rules {
  const max_position_pct = clamp(r.max_position_pct, 1, SAFETY.max_position_pct);
  const max_hold_trading_days = Math.round(clamp(r.max_hold_trading_days, 0, SAFETY.max_hold_trading_days));
  const recipients = r.report_recipients.map((e) => e.trim().toLowerCase()).filter((e) => ALLOWED_RECIPIENT.test(e));
  return {
    ...r,
    max_position_pct,
    target_position_pct: clamp(r.target_position_pct, 0.5, max_position_pct),
    max_hold_trading_days,
    default_hold_trading_days: Math.round(clamp(r.default_hold_trading_days, 0, max_hold_trading_days)),
    min_cash_pct: clamp(r.min_cash_pct, SAFETY.min_cash_pct, 100),
    stop_loss_pct: clamp(r.stop_loss_pct, 0.5, SAFETY.stop_loss_pct_max),
    take_profit_pct: clamp(r.take_profit_pct, 1, 50),
    risk_per_trade_pct: clamp(r.risk_per_trade_pct, 0.05, 2),
    max_open_positions: Math.round(clamp(r.max_open_positions, 0, SAFETY.max_open_positions)),
    max_positions_per_sector: Math.round(clamp(r.max_positions_per_sector, 0, SAFETY.max_open_positions)),
    daily_loss_limit_pct: clamp(r.daily_loss_limit_pct, 0.1, SAFETY.daily_loss_limit_pct_max),
    max_new_trades_per_day: Math.round(clamp(r.max_new_trades_per_day, 0, SAFETY.max_new_trades_per_day)),
    min_score: clamp(r.min_score, 0.2, 1),
    min_price: clamp(r.min_price, 1, 10_000),
    max_gap_since_news_pct: clamp(r.max_gap_since_news_pct, 0, 25),
    allowed_tickers: r.allowed_tickers.map((t) => t.trim().toUpperCase()).filter(Boolean),
    banned_tickers: r.banned_tickers.map((t) => t.trim().toUpperCase()).filter(Boolean),
    report_recipients: recipients.length ? [...new Set(recipients)] : ["squad_1@pg27.mesaschool.co"],
  };
}

export async function currentRules(): Promise<{ id: number; rules: Rules }> {
  const rows = await sql`select id, rules from rules_versions where effective_at <= now()
                         order by effective_at desc, id desc limit 1`;
  if (!rows[0]) throw new Error("No rules configured");
  return { id: rows[0].id, rules: clampToHardLimits(RulesSchema.parse(rows[0].rules)) };
}
