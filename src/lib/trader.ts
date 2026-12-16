import { z } from "zod";
import { sql } from "./db";
import {
  closePosition,
  getAccount,
  getCalendar,
  getOrder,
  getOrderByClientId,
  getPositions,
  getSnapshots,
  cancelOrder,
  submitBracketBuy,
  type Order,
} from "./alpaca";
import { generateStructured } from "./llm";
import { hm, nyParts } from "./time";
import type { Rules } from "./rules";

const DRY_RUN = process.env.DRY_RUN === "true";
const round2 = (n: number) => Math.round(n * 100) / 100;

async function spyPrice(): Promise<{ price: number | null; dayChangePct: number }> {
  const s = (await getSnapshots(["SPY"]).catch(() => ({}) as Awaited<ReturnType<typeof getSnapshots>>)).SPY;
  const p = s?.latestTrade?.p ?? s?.dailyBar?.c ?? null;
  const prev = s?.prevDailyBar?.c;
  return { price: p, dayChangePct: p && prev ? ((p - prev) / prev) * 100 : 0 };
}

/** The Nth trading day after `fromDate` (0 = same day), capped at the pilot end date. */
async function exitDate(fromDate: string, nDays: number, pilotEnd: string): Promise<string> {
  const end = new Date(Date.parse(fromDate) + 14 * 86400 * 1000).toISOString().slice(0, 10);
  const days = (await getCalendar(fromDate, end)).map((c) => c.date).filter((d) => d >= fromDate);
  const target = days[Math.min(nDays, days.length - 1)] ?? fromDate;
  return target > pilotEnd ? pilotEnd : target;
}

const VetoSchema = z.object({ allowed: z.boolean(), reason: z.string() });

/** Free-text committee constraints (from Karthik's emails) are checked by the model as a veto. */
async function constraintVeto(rules: Rules, ticker: string, reasoning: string) {
  if (!rules.custom_constraints.length) return { allowed: true, reason: "" };
  return generateStructured({
    job: "constraint-veto",
    tier: "fast",
    schema: VetoSchema,
    system:
      "You check a proposed stock purchase against the investment committee's current constraints. Be strict: if the trade plausibly violates any constraint, allowed=false.",
    prompt: `Constraints:\n- ${rules.custom_constraints.join("\n- ")}\n\nProposed trade: BUY ${ticker}. Thesis: ${reasoning}`,
  });
}

/**
 * Risk engine + execution. Deterministic code decides; the model only proposed the idea.
 * Returns a log of what happened to each approved signal.
 */
export async function enterApproved(rules: Rules) {
  const log: string[] = [];
  const now = nyParts();
  const isLastDay = now.date >= rules.pilot_end_date;
  const lastEntry = isLastDay ? hm(14, 30) : hm(15, 15);
  if (!rules.trading_enabled) return ["trading disabled by rules"];
  if (now.date > rules.pilot_end_date) return ["pilot has ended"];
  if (now.minutes < hm(9, 45) || now.minutes > lastEntry) return ["outside entry window"];

  const signals = await sql`
    select s.*, n.url, n.source_id, n.headline from signals s join news_items n on n.id = s.news_id
    where s.decision = 'approved'
      and not exists (select 1 from trades t where t.signal_id = s.id)
      and s.created_at > now() - interval '3 hours'
    order by s.score desc`;
  if (!signals.length) return ["no approved signals waiting"];

  const acct = await getAccount();
  const equity = Number(acct.equity);
  const lastEquity = Number(acct.last_equity);
  const dayPnlPct = ((equity - lastEquity) / lastEquity) * 100;
  if (dayPnlPct <= -rules.daily_loss_limit_pct) {
    return [`daily loss limit hit (${dayPnlPct.toFixed(2)}%), no new entries`];
  }
  const spy = await spyPrice();
  const regimeFactor = spy.dayChangePct < -2 ? 0.5 : 1;

  for (const s of signals) {
    const reject = async (why: string) => {
      await sql`update signals set decision = 'rejected', reject_reason = ${"risk: " + why} where id = ${s.id}`;
      log.push(`${s.ticker}: rejected (${why})`);
    };

    const open = await sql`select ticker, reason from trades where status in ('pending','open','closing')`;
    const todayCount = (
      await sql`select count(*)::int as c from trades
                where (created_at at time zone 'America/New_York')::date = ${now.date}::date`
    )[0].c as number;
    if (todayCount >= rules.max_new_trades_per_day) {
      await reject("max new trades per day reached");
      continue;
    }
    if (open.length >= rules.max_open_positions) {
      await reject("max open positions reached");
      continue;
    }
    if (open.some((o) => o.ticker === s.ticker)) {
      await reject("already holding this ticker");
      continue;
    }
    const sector = (String(s.reasoning).match(/^\[([^\]]+)\]/)?.[1] ?? "Unknown").toLowerCase();
    if (rules.banned_sectors.some((b) => sector.includes(b.toLowerCase()))) {
      await reject(`sector ${sector} is banned`);
      continue;
    }
    const sameSector = open.filter((o) => String(o.reason).toLowerCase().startsWith(`[${sector}]`)).length;
    if (sameSector >= rules.max_positions_per_sector) {
      await reject(`already ${sameSector} positions in ${sector}`);
      continue;
    }
    const veto = await constraintVeto(rules, s.ticker, s.reasoning);
    if (!veto.allowed) {
      await reject(`committee constraint: ${veto.reason}`);
      continue;
    }

    const snap = (await getSnapshots([s.ticker]))[s.ticker];
    const ask = snap?.latestQuote?.ap && snap.latestQuote.ap > 0 ? snap.latestQuote.ap : snap?.latestTrade?.p;
    if (!ask) {
      await reject("no live quote");
      continue;
    }
    // Re-check the gap at entry: pre-market ideas can gap far beyond the analysis price at the open.
    const prevClose = snap?.prevDailyBar?.c;
    const dayMove = prevClose ? ((ask - prevClose) / prevClose) * 100 : 0;
    if (dayMove > rules.max_gap_since_news_pct + 2) {
      await reject(`already up ${dayMove.toFixed(1)}% today, too late to chase`);
      continue;
    }
    const limit = round2(ask * 1.002);
    const stopPct = rules.stop_loss_pct;
    const tpPct = Math.max(3, Math.min(Number(s.expected_move_pct) || rules.take_profit_pct, rules.take_profit_pct * 1.5));
    const stop = round2(limit * (1 - stopPct / 100));
    const target = round2(limit * (1 + tpPct / 100));

    // Sizing: smaller of the position target and the per-trade risk budget, then regime adjustment.
    const byCap = (Math.min(rules.target_position_pct, rules.max_position_pct * 0.95) / 100) * equity;
    const byRisk = ((rules.risk_per_trade_pct / 100) * equity) / (stopPct / 100);
    let notional = Math.min(byCap, byRisk) * regimeFactor;

    // Cash floor: never let cash (after pending buys) fall below min_cash_pct of equity.
    const pending = (await sql`select coalesce(sum(qty * entry_limit),0)::float as p from trades where status = 'pending'`)[0]
      .p as number;
    const cashAvail = Number(acct.cash) - pending - (rules.min_cash_pct / 100) * equity;
    notional = Math.min(notional, cashAvail);
    const qty = Math.floor(notional / limit);
    if (qty < 1) {
      await reject(`not enough free cash above the ${rules.min_cash_pct}% floor`);
      continue;
    }

    const holdDays = Math.min(
      s.horizon === "intraday" ? 0 : s.horizon === "1d" ? 1 : 2,
      rules.default_hold_trading_days,
      rules.max_hold_trading_days,
    );
    const maxExit = await exitDate(now.date, holdDays, rules.pilot_end_date);
    const cid = `anchorline-sig-${s.id}`;
    const reason = `${s.reasoning} Counter-case considered: ${s.counter_argument} Evidence: "${s.key_quote}" (score ${Number(s.score).toFixed(2)}, source trust ${Number(s.source_trust).toFixed(2)}).`;

    let orderId: string | null = null;
    if (!DRY_RUN) {
      try {
        const o = await submitBracketBuy({ symbol: s.ticker, qty, limit, stop, target, clientOrderId: cid });
        orderId = o.id;
      } catch (e) {
        await reject(`broker rejected order: ${e instanceof Error ? e.message.slice(0, 200) : e}`);
        continue;
      }
    }
    await sql`
      insert into trades (signal_id, ticker, qty, status, entry_order_id, client_order_id, entry_limit, stop_price,
        target_price, max_exit_date, reason, news_url, source_id, event_type)
      values (${s.id}, ${s.ticker}, ${qty}, ${DRY_RUN ? "cancelled" : "pending"}, ${orderId}, ${cid}, ${limit}, ${stop},
        ${target}, ${maxExit}, ${reason}, ${s.url}, ${s.source_id}, ${s.event_type})`;
    log.push(`${s.ticker}: BUY ${qty} @ ≤$${limit} stop $${stop} target $${target} exit by ${maxExit}${DRY_RUN ? " (dry run)" : ""}`);
  }
  return log;
}

function exitFromOrder(o: Order): { price: number; at: string } | null {
  if (o.status === "filled" && o.side === "sell" && o.filled_avg_price) {
    return { price: Number(o.filled_avg_price), at: o.filled_at ?? new Date().toISOString() };
  }
  return null;
}

async function markClosed(tradeId: number, exitPrice: number, exitAt: string, why: string, exitOrderId?: string) {
  const [t] = await sql`select * from trades where id = ${tradeId}`;
  const spy = await spyPrice();
  const pnl = (exitPrice - Number(t.entry_price)) * Number(t.qty);
  const pnlPct = ((exitPrice - Number(t.entry_price)) / Number(t.entry_price)) * 100;
  const spyPct = t.spy_entry && spy.price ? ((spy.price - Number(t.spy_entry)) / Number(t.spy_entry)) * 100 : 0;
  await sql`
    update trades set status = 'closed', exit_price = ${exitPrice}, exit_at = ${exitAt}, exit_reason = ${why},
      exit_order_id = coalesce(${exitOrderId ?? null}, exit_order_id), pnl = ${pnl}, pnl_pct = ${pnlPct},
      spy_exit = ${spy.price}, excess_pct = ${pnlPct - spyPct}
    where id = ${tradeId}`;
}

/** Reconcile every live trade with Alpaca and run time/concentration exits. */
export async function manageTrades(rules: Rules) {
  const log: string[] = [];
  const now = nyParts();
  const trades = await sql`select * from trades where status in ('pending','open','closing') order by id`;
  if (!trades.length) return ["no live trades"];
  const positions = await getPositions();
  const acct = await getAccount();
  const equity = Number(acct.equity);
  const spy = await spyPrice();

  for (const t of trades) {
    try {
      if (t.status === "pending") {
        const o = await getOrderByClientId(t.client_order_id);
        const filledQty = Number(o.filled_qty);
        const ageMin = (Date.now() - Date.parse(o.created_at)) / 60000;
        if (o.status === "filled" || (filledQty > 0 && ageMin > 30)) {
          if (o.status !== "filled") await cancelOrder(o.id).catch(() => {});
          await sql`update trades set status = 'open', qty = ${filledQty}, entry_price = ${Number(o.filled_avg_price)},
                    entry_at = ${o.filled_at ?? new Date().toISOString()}, spy_entry = ${spy.price} where id = ${t.id}`;
          log.push(`${t.ticker}: filled ${filledQty} @ $${o.filled_avg_price}`);
        } else if (["canceled", "expired", "rejected"].includes(o.status)) {
          await sql`update trades set status = 'cancelled', exit_reason = ${"entry " + o.status} where id = ${t.id}`;
          log.push(`${t.ticker}: entry ${o.status}`);
        } else if (ageMin > 30) {
          await cancelOrder(o.id).catch(() => {});
          await sql`update trades set status = 'cancelled', exit_reason = 'entry not filled within 30 min' where id = ${t.id}`;
          log.push(`${t.ticker}: unfilled entry cancelled`);
        }
        continue;
      }

      if (t.status === "closing") {
        const o = await getOrder(t.exit_order_id);
        const ex = exitFromOrder(o);
        if (ex) {
          await markClosed(t.id, ex.price, ex.at, t.exit_reason ?? "time exit");
          log.push(`${t.ticker}: closed @ $${ex.price}`);
        }
        continue;
      }

      // status === 'open'
      const pos = positions.find((p) => p.symbol === t.ticker);
      if (!pos) {
        // A bracket leg (take-profit or stop) closed it.
        const parent = await getOrder(t.entry_order_id);
        const leg = (parent.legs ?? []).map(exitFromOrder).find(Boolean);
        const legOrder = (parent.legs ?? []).find((l) => l.status === "filled");
        if (leg && legOrder) {
          const why = legOrder.type === "limit" ? "take-profit hit" : "stop-loss hit";
          await markClosed(t.id, leg.price, leg.at, why, legOrder.id);
          log.push(`${t.ticker}: ${why} @ $${leg.price}`);
        }
        continue;
      }

      const weight = (Number(pos.market_value) / equity) * 100;
      const timeUp = now.date >= String(t.max_exit_date).slice(0, 10) && now.minutes >= hm(15, 0);
      const pilotEnd = now.date >= rules.pilot_end_date && now.minutes >= hm(14, 45);
      const tooBig = weight > rules.max_position_pct * 0.95;
      if (timeUp || pilotEnd || tooBig) {
        const why = tooBig
          ? `position grew to ${weight.toFixed(1)}% of portfolio (cap ${rules.max_position_pct}%)`
          : pilotEnd
            ? "pilot ending: flatten all positions"
            : "maximum holding period reached";
        if (!DRY_RUN) {
          const o = await closePosition(t.ticker, `anchorline-exit-${t.id}`);
          if (o) {
            await sql`update trades set status = 'closing', exit_order_id = ${o.id}, exit_reason = ${why} where id = ${t.id}`;
            log.push(`${t.ticker}: closing (${why})`);
          }
        }
      }
    } catch (e) {
      log.push(`${t.ticker}: error ${e instanceof Error ? e.message.slice(0, 200) : e}`);
    }
  }
  return log;
}

/** Learning loop: a source that leads us wrong counts for less next time. */
export async function updateTrust() {
  const closed = await sql`select * from trades where status = 'closed' and not trust_updated and source_id is not null`;
  for (const t of closed) {
    const ex = Number(t.excess_pct ?? 0);
    const win = ex > 0.25 ? 1 : 0;
    const loss = ex < -0.25 ? 1 : 0;
    if (win || loss) {
      await sql`update sources set alpha = alpha + ${win}, beta = beta + ${loss} where id = ${t.source_id}`;
      await sql`insert into source_event_trust (source_id, event_type, alpha, beta)
                values (${t.source_id}, ${t.event_type ?? "other"}, ${2 + win}, ${2 + loss})
                on conflict (source_id, event_type) do update
                set alpha = source_event_trust.alpha + ${win}, beta = source_event_trust.beta + ${loss}`;
    }
    await sql`update trades set trust_updated = true where id = ${t.id}`;
  }
  return closed.length;
}

export async function snapshotEquity() {
  const acct = await getAccount();
  const spy = await spyPrice();
  await sql`insert into equity_snapshots (equity, cash, positions_value, spy_price)
            values (${Number(acct.equity)}, ${Number(acct.cash)}, ${Number(acct.long_market_value)}, ${spy.price})`;
}
