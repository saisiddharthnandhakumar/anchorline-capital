import { z } from "zod";
import { sql } from "./db";
import { generateStructured } from "./llm";
import { getAsset, getAvgDollarVolume, getPriceAt, getSnapshots, type Snapshot } from "./alpaca";
import type { Rules } from "./rules";

export const EVENT_TYPES = [
  "earnings_beat_raise",
  "earnings_beat",
  "earnings_miss",
  "guidance_raise",
  "guidance_cut",
  "fda_approval",
  "fda_rejection",
  "clinical_trial_positive",
  "clinical_trial_negative",
  "contract_win",
  "partnership",
  "acquisition_target",
  "acquirer",
  "insider_buying",
  "analyst_upgrade",
  "analyst_downgrade",
  "offering_dilution",
  "buyback",
  "exec_change",
  "legal_regulatory",
  "other",
] as const;

/** Analyst prior: how reliably each event type produces a tradable long move. 0 = never buy on it. */
const EVENT_PRIOR: Record<(typeof EVENT_TYPES)[number], number> = {
  earnings_beat_raise: 1.0,
  guidance_raise: 0.95,
  fda_approval: 0.9,
  clinical_trial_positive: 0.8,
  contract_win: 0.8,
  earnings_beat: 0.7,
  insider_buying: 0.7,
  partnership: 0.65,
  buyback: 0.6,
  analyst_upgrade: 0.55,
  acquirer: 0.3,
  other: 0.4,
  exec_change: 0.3,
  legal_regulatory: 0.3,
  acquisition_target: 0, // price pins to deal price; capped upside
  offering_dilution: 0,
  earnings_miss: 0,
  guidance_cut: 0,
  fda_rejection: 0,
  clinical_trial_negative: 0,
  analyst_downgrade: 0,
};

const AnalysisSchema = z.object({
  ideas: z.array(
    z.object({
      ticker: z.string(),
      news_ids: z.array(z.number()).describe("ids of the news items this idea is based on, most important first"),
      event_type: z.enum(EVENT_TYPES),
      direction: z.enum(["long", "none"]),
      confidence: z.number().min(0).max(1),
      surprise: z.number().int().min(1).max(5).describe("1 = expected/routine, 5 = major surprise"),
      expected_move_pct: z.number().describe("expected % move over the holding horizon"),
      horizon: z.enum(["intraday", "1d", "2d"]),
      priced_in: z.boolean(),
      sector: z.string(),
      counter_argument: z.string().describe("the strongest case AGAINST buying"),
      reasoning: z.string().describe("2-3 sentences a reviewer can check: what happened, why it should move the stock"),
      key_quote: z.string().describe("a short factual phrase from the news supporting the thesis"),
    }),
  ),
});

const SYSTEM = `You are the event-driven equity analyst for a family office's US stock pilot (paper trading, long-only, holds of at most 2-3 days).
For each ticker you are given recent news and price context. Decide whether the news is a specific, material, NEW catalyst that should push the stock UP over the next hours to 2 days.

Rules of thumb you follow:
- Guidance dominates: a beat with a guidance cut is NOT a buy.
- Acquisition targets are not buys (price pins to the deal). Offerings/dilution, misses, downgrades, rejections are never buys.
- Routine items (conference attendance, dividend declarations, minor personnel moves, shareholder votes, generic PR) are "none".
- If the stock has already moved a lot on this news, it is likely priced in.
- Analyst opinion pieces, "stocks to watch" lists and market recaps are not catalysts.
- Be skeptical. Most news is not tradable. A good trade needs a clear reason a reviewer can verify from the cited news.
Always state the strongest counter-argument before giving confidence. Use direction "none" whenever in doubt.
Return exactly one idea per ticker provided.`;

type Liquidity = { ok: boolean; reason?: string; snap?: Snapshot };

/** Cheap pre-filter: obvious noise never reaches the model; likely catalysts go first. */
const NOISE =
  /form 144|insider sell|sells? \$|sold \$|award|named .* of the year|to present at|to participate in|conference call (schedule|to discuss)|webcast|dividend|annual meeting|shareholder vote|item 5\.07|price target (cut|lowered)|stocks? (to watch|moving)|market (wrap|recap)|why .* (shares|stock) (are|is) (trading|moving)|top (gainers|losers)|options activity|unusual options|whale/i;
const CATALYST =
  /earnings|results|revenue|eps|beats?|raises? (guidance|outlook|forecast)|guidance|fda|approv|clearance|phase [123]|trial|topline|contract|awarded|order|partnership|agreement|acquire|acquisition|buyback|repurchase|upgrade|initiates? .* buy|record|item 2\.02|item 1\.01|item 8\.01/i;

function priority(n: { headline: string; summary: string | null; source_id: string }) {
  const text = `${n.headline} ${n.summary ?? ""}`;
  if (NOISE.test(n.headline)) return -1;
  let p = 0;
  if (CATALYST.test(text)) p += 2;
  if (n.source_id === "sec-edgar" && n.summary) p += 1; // filing with the press-release text attached
  return p;
}

async function screenTickers(tickers: string[], rules: Rules): Promise<Record<string, Liquidity>> {
  const out: Record<string, Liquidity> = {};
  const snaps = await getSnapshots(tickers).catch(() => ({}) as Record<string, Snapshot>);
  const adv = await getAvgDollarVolume(tickers).catch(() => ({}) as Record<string, number>);
  for (const t of tickers) {
    if (rules.banned_tickers.includes(t)) {
      out[t] = { ok: false, reason: "banned ticker" };
      continue;
    }
    if (rules.allowed_tickers.length && !rules.allowed_tickers.includes(t)) {
      out[t] = { ok: false, reason: "not in allowed ticker list" };
      continue;
    }
    const s = snaps[t];
    const price = s?.latestTrade?.p ?? s?.dailyBar?.c ?? s?.prevDailyBar?.c;
    if (!price) {
      out[t] = { ok: false, reason: "no price data" };
      continue;
    }
    if (price < rules.min_price) {
      out[t] = { ok: false, reason: `price $${price} below $${rules.min_price}` };
      continue;
    }
    if ((adv[t] ?? 0) < 20_000_000) {
      out[t] = { ok: false, reason: `avg dollar volume $${Math.round((adv[t] ?? 0) / 1e6)}M below $20M` };
      continue;
    }
    try {
      const a = await getAsset(t);
      if (!a.tradable || a.status !== "active" || a.class !== "us_equity") {
        out[t] = { ok: false, reason: "not tradable" };
        continue;
      }
      if (/ETF|ProShares|Direxion|2X|3X|Leveraged|Inverse/i.test(a.name)) {
        out[t] = { ok: false, reason: "ETF / leveraged product" };
        continue;
      }
    } catch {
      out[t] = { ok: false, reason: "asset lookup failed" };
      continue;
    }
    out[t] = { ok: true, snap: s };
  }
  return out;
}

async function trustFor(source: string, eventType: string): Promise<number> {
  const ev = await sql`select alpha, beta from source_event_trust where source_id=${source} and event_type=${eventType}`;
  const src = await sql`select alpha, beta from sources where id=${source}`;
  const a = (src[0]?.alpha ?? 2) + ((ev[0]?.alpha ?? 2) - 2);
  const b = (src[0]?.beta ?? 2) + ((ev[0]?.beta ?? 2) - 2);
  return Math.max(0.2, a / (a + b));
}

/** Read unanalyzed news, screen tickers, ask Gemini for trade ideas, score them, store signals. */
export async function analyzeNews(rules: Rules, rulesVersionId: number) {
  const raw = await sql`
    select id, source_id, url, published_at, headline, summary, tickers from news_items
    where not analyzed and published_at > now() - interval '18 hours'
    order by published_at desc limit 400`;
  // anything older is stale: mark analyzed so it is never traded
  await sql`update news_items set analyzed = true where not analyzed and published_at <= now() - interval '18 hours'`;
  const noiseIds = raw.filter((n) => priority(n as never) < 0).map((n) => Number(n.id));
  if (noiseIds.length) await sql`update news_items set analyzed = true where id = any(${noiseIds})`;
  const news = raw
    .filter((n) => priority(n as never) >= 0)
    .sort(
      (a, b) =>
        priority(b as never) - priority(a as never) || Date.parse(b.published_at) - Date.parse(a.published_at),
    )
    .slice(0, 100);
  if (!news.length) return { analyzed: noiseIds.length, approved: 0, note: "only noise" };

  const allTickers = [...new Set(news.flatMap((n) => n.tickers as string[]))].slice(0, 60);
  const screen = await screenTickers(allTickers, rules);

  // group usable news by ticker (max 3 most recent items each, max 12 tickers per run)
  const byTicker = new Map<string, typeof news>();
  for (const n of news) {
    for (const t of n.tickers as string[]) {
      if (!screen[t]?.ok) continue;
      const arr = byTicker.get(t) ?? [];
      if (arr.length < 3) arr.push(n);
      byTicker.set(t, arr);
    }
  }
  const held = new Set(
    (await sql`select ticker from trades where status in ('pending','open','closing')`).map((r) => r.ticker),
  );
  const tradedToday = new Set(
    (await sql`select ticker from trades where created_at > now() - interval '20 hours'`).map((r) => r.ticker),
  );
  const tickers = [...byTicker.keys()].filter((t) => !held.has(t) && !tradedToday.has(t)).slice(0, 15);

  // Only mark as analyzed what was screened out or actually sent to the model; the rest waits for the next tick.
  const analyzedIds = new Set<number>(
    news
      .filter((n) => (n.tickers as string[]).every((t) => screen[t] && !screen[t].ok) ||(n.tickers as string[]).some((t) => tickers.includes(t)))
      .map((n) => Number(n.id)),
  );
  if (!tickers.length) {
    await sql`update news_items set analyzed = true where id = any(${[...analyzedIds]})`;
    return { analyzed: news.length, approved: 0, note: "no tickers passed screening" };
  }

  const blocks = tickers.map((t) => {
    const s = screen[t].snap!;
    const last = s.latestTrade?.p ?? s.dailyBar?.c;
    const prev = s.prevDailyBar?.c;
    const chg = last && prev ? (((last - prev) / prev) * 100).toFixed(2) : "n/a";
    const items = byTicker
      .get(t)!
      .map(
        (n) =>
          `  [news_id ${n.id}] (${n.source_id}, ${new Date(n.published_at).toISOString()}) ${n.headline}\n    ${String(n.summary ?? "").slice(0, 1200)}`,
      )
      .join("\n");
    return `TICKER ${t}: last $${last}, prev close $${prev}, change today ${chg}%\n${items}`;
  });

  const constraints = rules.custom_constraints.length
    ? `\nCurrent committee constraints you must respect (mark direction "none" if an idea violates them):\n- ${rules.custom_constraints.join("\n- ")}\n`
    : "";

  const { ideas } = await generateStructured({
    job: "analyze",
    tier: "analysis",
    schema: AnalysisSchema,
    system: SYSTEM + constraints,
    prompt: `Current time (UTC): ${new Date().toISOString()}\n\n${blocks.join("\n\n")}`,
  });

  let approved = 0;
  for (const idea of ideas) {
    if (!tickers.includes(idea.ticker)) continue;
    const items = byTicker.get(idea.ticker)!;
    const primary = items.find((n) => idea.news_ids.includes(Number(n.id))) ?? items[0];
    const trust = await trustFor(primary.source_id, idea.event_type);
    const prior = EVENT_PRIOR[idea.event_type];

    // How far has the stock already moved since the news?
    const snap = screen[idea.ticker].snap!;
    const last = snap.latestTrade?.p ?? snap.dailyBar?.c ?? 0;
    let ref: number | null = null;
    const pub = new Date(primary.published_at);
    if (Date.now() - pub.getTime() < 6.5 * 3600 * 1000) ref = await getPriceAt(idea.ticker, pub).catch(() => null);
    ref = ref ?? snap.prevDailyBar?.c ?? null;
    const move = ref && last ? ((last - ref) / ref) * 100 : 0;

    const score = idea.confidence * (0.5 + idea.surprise / 10) * trust * prior;
    let reject: string | null = null;
    if (idea.direction !== "long") reject = "analyst view: not a long catalyst";
    else if (prior === 0) reject = `event type ${idea.event_type} is never bought`;
    else if (idea.priced_in) reject = "analyst view: already priced in";
    else if (move > rules.max_gap_since_news_pct) reject = `already moved ${move.toFixed(1)}% since news`;
    else if (move < -3) reject = `stock falling ${move.toFixed(1)}% despite news (market disagrees)`;
    else if (score < rules.min_score) reject = `score ${score.toFixed(2)} below threshold ${rules.min_score}`;
    if (!reject) approved++;

    await sql`
      insert into signals (news_id, ticker, event_type, direction, confidence, surprise, expected_move_pct, horizon,
        priced_in, move_since_news_pct, source_trust, score, reasoning, counter_argument, key_quote, decision,
        reject_reason, rules_version_id)
      values (${primary.id}, ${idea.ticker}, ${idea.event_type}, ${idea.direction}, ${idea.confidence}, ${idea.surprise},
        ${idea.expected_move_pct}, ${idea.horizon}, ${idea.priced_in}, ${move}, ${trust}, ${score},
        ${`[${idea.sector}] ${idea.reasoning}`}, ${idea.counter_argument}, ${idea.key_quote},
        ${reject ? "rejected" : "approved"}, ${reject}, ${rulesVersionId})`;
  }
  await sql`update news_items set analyzed = true where id = any(${[...analyzedIds]})`;
  return { analyzed: news.length, tickers: tickers.length, ideas: ideas.length, approved };
}
