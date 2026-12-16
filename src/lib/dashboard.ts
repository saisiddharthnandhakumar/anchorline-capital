import { sql } from "./db";
import { alpacaConfigured, getAccount, getPositions } from "./alpaca";
import { currentRules, type Rules } from "./rules";
import { nyParts } from "./time";

export const START_EQUITY = 100_000;
export const PILOT = {
  start: "2026-12-14",
  end: "2026-12-18",
  label: "14–18 Dec 2026",
  target: 20,
  /** The pilot's US trading days (no market holidays in the window). */
  days: ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"],
};

export type DashTrade = {
  id: number;
  ticker: string;
  status: "pending" | "open" | "closing" | "closed" | "cancelled";
  qty: number;
  entryPrice: number | null;
  exitPrice: number | null;
  entryAt: string | null;
  exitAt: string | null;
  createdAt: string;
  pnl: number | null;
  pnlPct: number | null;
  excessPct: number | null;
  reason: string;
  headline: string;
  newsUrl: string;
  source: string;
  eventType: string;
  exitReason: string | null;
  maxExitDate: string;
  stopPrice: number | null;
  targetPrice: number | null;
  currentPrice: number | null;
  unrealizedPl: number | null;
};

export type DashboardData = {
  sample: boolean;
  updatedAt: string;
  equity: number;
  cash: number;
  positionsValue: number;
  lastEquity: number;
  series: { t: string; equity: number; spy: number | null }[];
  trades: DashTrade[];
  funnel: { date: string; newsRead: number; ideas: number; approved: number; traded: number; rejections: { reason: string; count: number }[] };
  sources: { id: string; name: string; trust: number; wins: number; losses: number; trades: number }[];
  costs: { date: string; calls: number; costUsd: number }[];
  costByJob: { job: string; calls: number; costUsd: number }[];
  rules: Rules;
  ruleChanges: { at: string; summary: string }[];
  emails: { at: string; direction: string; from: string; subject: string; classification: string | null; action: string | null }[];
  lastRun: { at: string; status: string } | null;
  families: { id: number; name: string; ownershipPct: number }[];
};

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Drop the reason's leading "[Sector] " tag and keep the first sentence or two for display. */
export function sectorOf(reason: string) {
  return reason.match(/^\[([^\]]+)\]/)?.[1] ?? null;
}
export function cleanReason(reason: string) {
  return reason.replace(/^\[[^\]]+\]\s*/, "").split(" Counter-case considered:")[0].trim();
}

export async function getDashboardData(): Promise<DashboardData> {
  if (process.env.DASHBOARD_SAMPLE === "1") {
    const { sampleData } = await import("./sample");
    return sampleData();
  }

  const today = nyParts().date;
  const [acct, positions] = alpacaConfigured()
    ? await Promise.all([getAccount().catch(() => null), getPositions().catch(() => [])])
    : [null, []];

  const snaps = await sql`
    select at, equity, spy_price from (
      select distinct on (date_trunc('hour', at) + floor(extract(minute from at) / 30) * interval '30 min')
        at, equity, spy_price from equity_snapshots order by date_trunc('hour', at) + floor(extract(minute from at) / 30) * interval '30 min', at desc
    ) s order by at`;
  const firstSpy = snaps.find((s) => s.spy_price)?.spy_price as number | undefined;
  const series = snaps.map((s) => ({
    t: new Date(s.at).toISOString(),
    equity: Number(s.equity),
    spy: firstSpy && s.spy_price ? (Number(s.spy_price) / firstSpy) * START_EQUITY : null,
  }));

  const rows = await sql`
    select t.*, n.headline from trades t
    left join signals s on s.id = t.signal_id
    left join news_items n on n.id = s.news_id
    where t.status <> 'cancelled' order by coalesce(t.entry_at, t.created_at) desc`;
  const trades: DashTrade[] = rows.map((t) => {
    const p = positions.find((x) => x.symbol === t.ticker);
    const live = t.status === "open" || t.status === "closing";
    return {
      id: Number(t.id),
      ticker: t.ticker,
      status: t.status,
      qty: Number(t.qty),
      entryPrice: n(t.entry_price),
      exitPrice: n(t.exit_price),
      entryAt: t.entry_at ? new Date(t.entry_at).toISOString() : null,
      exitAt: t.exit_at ? new Date(t.exit_at).toISOString() : null,
      createdAt: new Date(t.created_at).toISOString(),
      pnl: n(t.pnl),
      pnlPct: n(t.pnl_pct),
      excessPct: n(t.excess_pct),
      reason: t.reason,
      headline: t.headline ?? "",
      newsUrl: t.news_url,
      source: t.source_id ?? "",
      eventType: t.event_type ?? "",
      exitReason: t.exit_reason,
      maxExitDate: String(t.max_exit_date).slice(0, 10),
      stopPrice: n(t.stop_price),
      targetPrice: n(t.target_price),
      currentPrice: live && p ? Number(p.current_price) : null,
      unrealizedPl: live && p ? Number(p.unrealized_pl) : null,
    };
  });

  const [f] = await sql`
    select
      (select count(*)::int from news_items where (created_at at time zone 'America/New_York')::date = ${today}::date) as news,
      (select count(*)::int from signals where (created_at at time zone 'America/New_York')::date = ${today}::date) as ideas,
      (select count(*)::int from signals where decision = 'approved' and (created_at at time zone 'America/New_York')::date = ${today}::date) as approved,
      (select count(*)::int from trades where status <> 'cancelled' and (created_at at time zone 'America/New_York')::date = ${today}::date) as traded`;
  const rej = await sql`
    select reject_reason as reason, count(*)::int as count from signals
    where decision = 'rejected' and (created_at at time zone 'America/New_York')::date = ${today}::date
    group by 1 order by 2 desc limit 4`;

  const src = await sql`
    select s.id, s.name, s.alpha, s.beta,
      count(t.id) filter (where t.status = 'closed' and t.excess_pct > 0.25)::int as wins,
      count(t.id) filter (where t.status = 'closed' and t.excess_pct < -0.25)::int as losses,
      count(t.id) filter (where t.status <> 'cancelled')::int as trades
    from sources s left join trades t on t.source_id = s.id
    group by s.id order by s.alpha / (s.alpha + s.beta) desc`;

  const costs = await sql`
    select (at at time zone 'Asia/Kolkata')::date::text as date, count(*)::int as calls, sum(cost_usd)::float as cost
    from llm_calls group by 1 order by 1 desc limit 10`;

  const byJob = await sql`
    select job, count(*)::int as calls, sum(cost_usd)::float as cost from llm_calls
    group by 1 order by 3 desc`;
  const { rules } = await currentRules();
  const ruleChanges = await sql`select effective_at, summary from rules_versions where id > 1 order by effective_at desc limit 6`;
  const emails = await sql`
    select at, direction, from_addr, subject, classification, action_taken from emails
    where coalesce(classification, '') <> 'automated'
    order by at desc limit 8`;
  const [run] = await sql`select finished_at, status from job_runs where finished_at is not null order by id desc limit 1`;
  const families = await sql`select id, name, ownership_pct from families order by id`;

  const equity = acct ? Number(acct.equity) : (series.at(-1)?.equity ?? START_EQUITY);
  return {
    sample: false,
    updatedAt: run ? new Date(run.finished_at).toISOString() : new Date().toISOString(),
    equity,
    cash: acct ? Number(acct.cash) : equity,
    positionsValue: acct ? Number(acct.long_market_value) : 0,
    lastEquity: acct ? Number(acct.last_equity) : equity,
    series,
    trades,
    funnel: {
      date: today,
      newsRead: f.news,
      ideas: f.ideas,
      approved: f.approved,
      traded: f.traded,
      rejections: rej.map((r) => ({ reason: String(r.reason ?? ""), count: r.count })),
    },
    sources: src.map((s) => ({
      id: s.id,
      name: s.name,
      trust: Number(s.alpha) / (Number(s.alpha) + Number(s.beta)),
      wins: s.wins,
      losses: s.losses,
      trades: s.trades,
    })),
    costs: costs.map((c) => ({ date: c.date, calls: c.calls, costUsd: Number(c.cost) })),
    costByJob: byJob.map((c) => ({ job: c.job, calls: c.calls, costUsd: Number(c.cost) })),
    rules,
    ruleChanges: ruleChanges.map((r) => ({ at: new Date(r.effective_at).toISOString(), summary: r.summary })),
    emails: emails.map((e) => ({
      at: new Date(e.at).toISOString(),
      direction: e.direction,
      from: e.from_addr ?? "",
      subject: e.subject ?? "",
      classification: e.classification,
      action: e.action_taken,
    })),
    lastRun: run ? { at: new Date(run.finished_at).toISOString(), status: run.status } : null,
    families: families.map((r) => ({ id: r.id, name: r.name, ownershipPct: Number(r.ownership_pct) })),
  };
}

// ---------- derived figures (one source of truth for every view) ----------

export function summarize(d: DashboardData) {
  const closed = d.trades.filter((t) => t.status === "closed");
  const open = d.trades.filter((t) => t.status === "open" || t.status === "closing" || t.status === "pending");
  const realized = closed.reduce((s, t) => s + (t.pnl ?? 0), 0);
  const wins = closed.filter((t) => (t.pnl ?? 0) > 0).length;
  const ret = ((d.equity - START_EQUITY) / START_EQUITY) * 100;
  const spyLast = [...d.series].reverse().find((p) => p.spy !== null)?.spy ?? null;
  const spyRet = spyLast !== null ? ((spyLast - START_EQUITY) / START_EQUITY) * 100 : null;
  let peak = START_EQUITY;
  let maxDd = 0;
  for (const p of d.series) {
    peak = Math.max(peak, p.equity);
    maxDd = Math.min(maxDd, ((p.equity - peak) / peak) * 100);
  }
  const best = closed.reduce<DashTrade | null>((b, t) => (b === null || (t.pnl ?? 0) > (b.pnl ?? 0) ? t : b), null);
  const worst = closed.reduce<DashTrade | null>((b, t) => (b === null || (t.pnl ?? 0) < (b.pnl ?? 0) ? t : b), null);
  const costTotal = d.costs.reduce((s, c) => s + c.costUsd, 0);
  return {
    closed,
    open,
    realized,
    wins,
    winRate: closed.length ? (wins / closed.length) * 100 : null,
    ret,
    spyRet,
    vsSpy: spyRet !== null ? ret - spyRet : null,
    maxDd,
    best,
    worst,
    costTotal,
    dayChange: d.equity - d.lastEquity,
  };
}
