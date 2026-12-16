/**
 * LOCAL DESIGN REVIEW ONLY (DASHBOARD_SAMPLE=1). Never used in production.
 * A believable mid-pilot state; every total is computed from the rows below.
 */
import type { DashboardData, DashTrade } from "./dashboard";
import { START_EQUITY } from "./dashboard";

type Raw = Omit<DashTrade, "pnl" | "pnlPct" | "excessPct" | "id" | "createdAt"> & { spyPct?: number };

const raw: Raw[] = [
  {
    ticker: "MRVL", status: "closed", qty: 91, entryPrice: 76.18, exitPrice: 79.4, entryAt: "2026-12-14T14:52:00Z", exitAt: "2026-12-15T17:21:00Z",
    reason: "[Information Technology] Marvell raised its long-term revenue target by $2 billion on data-centre demand; a guidance raise of that size usually carries a multi-day drift.",
    headline: "Marvell lifts long-term revenue target by $2B on AI data-center demand", newsUrl: "https://www.benzinga.com/news/marvell-target",
    source: "alpaca-benzinga", eventType: "guidance_raise", exitReason: "take-profit hit", maxExitDate: "2026-12-16", stopPrice: 73.13, targetPrice: 81.51, currentPrice: null, unrealizedPl: null, spyPct: 0.41,
  },
  {
    ticker: "IRON", status: "closed", qty: 104, entryPrice: 66.9, exitPrice: 64.22, entryAt: "2026-12-14T15:10:00Z", exitAt: "2026-12-14T19:02:00Z",
    reason: "[Health Care] Disc Medicine's Phase 3 trial met all primary and secondary endpoints; late-stage success in a small-cap biotech is a strong catalyst.",
    headline: "Disc Medicine Phase 3 trial meets all primary and secondary endpoints", newsUrl: "https://www.globenewswire.com/news-release/disc-medicine-phase-3",
    source: "globenewswire", eventType: "clinical_trial_positive", exitReason: "stop-loss hit", maxExitDate: "2026-12-15", stopPrice: 64.22, targetPrice: 71.58, currentPrice: null, unrealizedPl: null, spyPct: 0.12,
  },
  {
    ticker: "JBL", status: "closed", qty: 29, entryPrice: 239.6, exitPrice: 246.85, entryAt: "2026-12-15T14:48:00Z", exitAt: "2026-12-15T20:41:00Z",
    reason: "[Information Technology] Jabil beat on revenue and earnings and raised full-year guidance; beat-and-raise is the event type with the best record of follow-through.",
    headline: "Jabil Q1 revenue $7.9B beats estimates; raises FY26 outlook", newsUrl: "https://www.sec.gov/Archives/edgar/data/898293/jabil-8k-index.htm",
    source: "sec-edgar", eventType: "earnings_beat_raise", exitReason: "maximum holding period reached", maxExitDate: "2026-12-15", stopPrice: 230.02, targetPrice: 256.37, currentPrice: null, unrealizedPl: null, spyPct: -0.18,
  },
  {
    ticker: "LEN", status: "closed", qty: 51, entryPrice: 136.4, exitPrice: 135.71, entryAt: "2026-12-15T15:30:00Z", exitAt: "2026-12-16T20:40:00Z",
    reason: "[Consumer Discretionary] Lennar's orders beat estimates and gross margin guidance came in above consensus despite rate pressure.",
    headline: "Lennar new orders up 9% as margin outlook tops estimates", newsUrl: "https://www.benzinga.com/news/lennar-orders",
    source: "alpaca-benzinga", eventType: "earnings_beat", exitReason: "maximum holding period reached", maxExitDate: "2026-12-16", stopPrice: 130.94, targetPrice: 143.22, currentPrice: null, unrealizedPl: null, spyPct: -0.22,
  },
  {
    ticker: "AXON", status: "open", qty: 11, entryPrice: 618.5, exitPrice: null, entryAt: "2026-12-16T15:02:00Z", exitAt: null,
    reason: "[Industrials] Axon won a $310 million multi-year contract with a named federal agency; a contract of this size and counterparty is material for the stock.",
    headline: "Axon awarded $310M multi-year federal body-camera contract", newsUrl: "https://www.prnewswire.com/news-releases/axon-federal-contract",
    source: "prnewswire", eventType: "contract_win", exitReason: null, maxExitDate: "2026-12-17", stopPrice: 593.76, targetPrice: 655.61, currentPrice: 627.9, unrealizedPl: 103.4,
  },
  {
    ticker: "CCL", status: "open", qty: 252, entryPrice: 27.42, exitPrice: null, entryAt: "2026-12-16T16:15:00Z", exitAt: null,
    reason: "[Consumer Discretionary] Carnival guided next year's yields above expectations and announced a debt paydown ahead of schedule.",
    headline: "Carnival guides 2027 yields above consensus, accelerates debt reduction", newsUrl: "https://www.benzinga.com/news/carnival-guidance",
    source: "alpaca-benzinga", eventType: "guidance_raise", exitReason: null, maxExitDate: "2026-12-18", stopPrice: 26.32, targetPrice: 29.34, currentPrice: 27.11, unrealizedPl: -78.12,
  },
];

const trades: DashTrade[] = raw.map((r, i) => {
  const closed = r.status === "closed" && r.exitPrice !== null && r.entryPrice !== null;
  const pnl = closed ? Math.round(r.qty * (r.exitPrice! - r.entryPrice!) * 100) / 100 : null;
  const pnlPct = closed ? ((r.exitPrice! - r.entryPrice!) / r.entryPrice!) * 100 : null;
  const { spyPct, ...rest } = r;
  return { ...rest, id: i + 1, createdAt: r.entryAt!, pnl, pnlPct, excessPct: pnlPct !== null ? pnlPct - (spyPct ?? 0) : null };
}).reverse();

export function sampleData(): DashboardData {
  const realized = trades.reduce((s, t) => s + (t.pnl ?? 0), 0);
  const unrealized = trades.reduce((s, t) => s + (t.unrealizedPl ?? 0), 0);
  const equity = Math.round((START_EQUITY + realized + unrealized) * 100) / 100;
  const positionsValue = trades.reduce((s, t) => s + (t.currentPrice ? t.currentPrice * t.qty : 0), 0);

  // Half-hourly session points 14–16 Dec, ending exactly on today's equity.
  const series: DashboardData["series"] = [];
  const days = ["2026-12-14", "2026-12-15", "2026-12-16"];
  const pts: string[] = [];
  for (const d of days) for (let m = 14 * 60 + 30; m <= 21 * 60; m += 30) pts.push(`${d}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00Z`);
  const spyEnd = START_EQUITY * 1.0031;
  pts.forEach((t, i) => {
    const k = i / (pts.length - 1);
    const wobble = Math.sin(i * 0.9) * 140 * Math.sin(Math.PI * k);
    series.push({
      t,
      equity: Math.round((START_EQUITY + (equity - START_EQUITY) * k + wobble) * 100) / 100,
      spy: Math.round((START_EQUITY + (spyEnd - START_EQUITY) * k + Math.cos(i * 0.7) * 110 * Math.sin(Math.PI * k)) * 100) / 100,
    });
  });

  return {
    sample: true,
    updatedAt: "2026-12-16T20:45:00Z",
    equity,
    cash: Math.round((equity - positionsValue) * 100) / 100,
    positionsValue,
    lastEquity: series[series.length - 15].equity,
    series,
    trades,
    funnel: {
      date: "2026-12-16", newsRead: 412, ideas: 38, approved: 4, traded: 2,
      rejections: [
        { reason: "analyst view: not a long catalyst", count: 27 },
        { reason: "already moved 11.4% since news", count: 4 },
        { reason: "score 0.28 below threshold 0.35", count: 2 },
        { reason: "risk: already 2 positions in consumer discretionary", count: 1 },
      ],
    },
    sources: [
      { id: "sec-edgar", name: "SEC EDGAR filings", trust: 7 / 10, wins: 1, losses: 0, trades: 1 },
      { id: "prnewswire", name: "PR Newswire press releases", trust: 4 / 7, wins: 0, losses: 0, trades: 1 },
      { id: "alpaca-benzinga", name: "Benzinga via Alpaca News API", trust: 5 / 9, wins: 1, losses: 1, trades: 3 },
      { id: "fda", name: "US FDA press announcements", trust: 5 / 8, wins: 0, losses: 0, trades: 0 },
      { id: "globenewswire", name: "GlobeNewswire press releases", trust: 4 / 8, wins: 0, losses: 1, trades: 1 },
    ].sort((a, b) => b.trust - a.trust),
    costs: [
      { date: "2026-12-16", calls: 61, costUsd: 0.84 },
      { date: "2026-12-15", calls: 74, costUsd: 1.02 },
      { date: "2026-12-14", calls: 58, costUsd: 0.79 },
    ],
    costByJob: [
      { job: "analyze", calls: 118, costUsd: 2.31 },
      { job: "inbox", calls: 9, costUsd: 0.03 },
      { job: "constraint-veto", calls: 66, costUsd: 0.31 },
    ],
    rules: {
      trading_enabled: true, max_position_pct: 10, target_position_pct: 7, max_hold_trading_days: 3, default_hold_trading_days: 2,
      min_cash_pct: 20, stop_loss_pct: 4, take_profit_pct: 7, risk_per_trade_pct: 0.4, max_open_positions: 10,
      max_positions_per_sector: 2, daily_loss_limit_pct: 2.5, max_new_trades_per_day: 10, min_score: 0.35, min_price: 5,
      max_gap_since_news_pct: 8, allowed_tickers: [], banned_tickers: [], banned_sectors: ["Crypto"], pilot_end_date: "2026-12-18",
      report_recipients: ["squad_1@pg27.mesaschool.co"], custom_constraints: ["No investment in crypto-related companies"],
    },
    ruleChanges: [{ at: "2026-12-15T09:12:00Z", summary: "No crypto-related companies from now on" }],
    emails: [
      { at: "2026-12-16T13:31:00Z", direction: "out", from: "system@anchorline.example", subject: "Anchorline pilot report: 2026-12-16", classification: "sent", action: null },
      { at: "2026-12-15T09:13:00Z", direction: "out", from: "system@anchorline.example", subject: "Re: Pilot change", classification: "sent", action: null },
      { at: "2026-12-15T09:10:00Z", direction: "in", from: "squad_1@pg27.mesaschool.co", subject: "Pilot change", classification: "rule_change", action: "rule change applied" },
      { at: "2026-12-15T06:02:00Z", direction: "in", from: "promo@brokernews.example", subject: "Hot tip: 10x this week", classification: "untrusted_sender", action: "logged only, not acted on" },
      { at: "2026-12-14T13:34:00Z", direction: "out", from: "system@anchorline.example", subject: "Anchorline pilot report: 2026-12-15", classification: "sent", action: null },
      { at: "2026-12-13T13:32:00Z", direction: "out", from: "system@anchorline.example", subject: "Anchorline pilot report: 2026-12-14", classification: "sent", action: null },
    ],
    lastRun: { at: "2026-12-16T20:45:00Z", status: "ok" },
    families: [
      ["Ramasamy", 12], ["Palanisamy", 10], ["Subramaniam", 9], ["Krishnan", 8.5], ["Natarajan", 8], ["Venkatesan", 7.5], ["Shanmugam", 7],
      ["Sundaram", 6.5], ["Rajendran", 6], ["Balasubramanian", 5.5], ["Chandrasekar", 5], ["Govindarajan", 5], ["Murugesan", 5], ["Annamalai", 5],
    ].map(([name, pct], i) => ({ id: i + 1, name: String(name), ownershipPct: Number(pct) })),
  };
}

// Consistency checks (design data must reconcile like real data).
const fam = sampleData().families.reduce((s, f) => s + f.ownershipPct, 0);
console.assert(Math.abs(fam - 100) < 1e-9, "family shares must sum to 100%");
