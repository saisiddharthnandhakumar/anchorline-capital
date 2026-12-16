import { sql, tryLock, unlock, kvGet, kvSet } from "./db";
import { alpacaConfigured, getClock, hardenAccount } from "./alpaca";
import { ingestAll } from "./ingest";
import { analyzeNews } from "./analyze";
import { enterApproved, manageTrades, snapshotEquity, updateTrust } from "./trader";
import { currentRules } from "./rules";
import { hm, nyParts } from "./time";
import { processInbox, maybeSendDailyReport, maybeSendFinalReport, emailConfigured } from "./email";

/**
 * One idempotent "tick" decides what to do from the current New York time.
 * Triggered every ~15 min by Vercel Schedules (Hobby plan has 15-min jitter) and a GitHub Actions backup.
 */
export async function runTick(trigger: string) {
  if (!(await tryLock("tick", 280))) return { skipped: "another tick is running" };
  const [run] = await sql`insert into job_runs (job) values (${"tick:" + trigger}) returning id`;
  const out: Record<string, unknown> = {};
  try {
    const now = nyParts();
    out.ny = now;

    // 1. Email: read Karthik's messages first so rule changes apply to this tick.
    if (emailConfigured()) out.inbox = await step(() => processInbox());

    if (!alpacaConfigured()) {
      out.note = "Alpaca keys not configured yet";
      return out;
    }
    if (!(await kvGet("account:hardened"))) {
      out.harden = await step(async () => {
        await hardenAccount();
        await kvSet("account:hardened", new Date().toISOString());
        return "margin off, shorting off";
      });
    }

    const { id: rulesId, rules } = await currentRules();
    const clock = await getClock();
    out.marketOpen = clock.is_open;

    // 2. Trading first, so exits (holding period, pilot end, rule changes) are never delayed by slow analysis.
    if (clock.is_open || now.minutes >= hm(16)) {
      out.manage = await step(() => manageTrades(rules, clock.is_open));
    }

    // 3. News ingestion, 04:00–16:00 ET
    if (now.minutes >= hm(4) && now.minutes <= hm(16)) out.ingest = await step(() => ingestAll());

    // 4. Daily report on pilot trading days, 08:00–09:28 ET (18:30–19:58 IST), before the open, once per day
    if (emailConfigured() && now.minutes >= hm(8) && now.minutes <= hm(9, 28) && now.date <= rules.pilot_end_date) {
      out.report = await step(() => maybeSendDailyReport());
    }
    // ...and one final report once the last session has closed.
    if (emailConfigured() && (now.date > rules.pilot_end_date || (now.date === rules.pilot_end_date && now.minutes >= hm(16, 10)))) {
      out.finalReport = await step(() => maybeSendFinalReport());
    }

    // 5. Analysis: pre-market and during the session
    if (now.minutes >= hm(8) && now.minutes <= hm(15, 15) && now.date <= rules.pilot_end_date && rules.trading_enabled) {
      out.analyze = await step(() => analyzeNews(rules, rulesId));
    }

    // 6. New entries
    if (clock.is_open) out.enter = await step(() => enterApproved(rules));

    out.learn = await step(() => updateTrust());
    out.snapshot = await step(() => snapshotEquity());
    return out;
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
    throw e;
  } finally {
    await sql`update job_runs set finished_at = now(), status = ${out.error ? "error" : "ok"},
              detail = ${JSON.stringify(out).slice(0, 8000)} where id = ${run.id}`;
    await unlock("tick");
  }
}

async function step<T>(fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    return { error: e instanceof Error ? e.message.slice(0, 500) : String(e) };
  }
}
