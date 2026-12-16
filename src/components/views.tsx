import { LineChart } from "./LineChart";
import { cleanReason, PILOT, START_EQUITY, type DashboardData, type DashTrade } from "@/lib/dashboard";
import { day, EVENT_LABEL, ist, qty, signedPct, signedUsd, SOURCE_LABEL, tone, usd } from "@/lib/fmt";

/* ---------------- portfolio card: the headline figure and its chart ---------------- */

export function PortfolioPanel({
  d,
  scale = 1,
  label,
  chartLabel,
}: {
  d: DashboardData;
  scale?: number;
  label: string;
  chartLabel: string;
}) {
  const value = d.equity * scale;
  const start = START_EQUITY * scale;
  const change = value - start;
  const ret = (change / start) * 100;
  const spyLast = [...d.series].reverse().find((p) => p.spy !== null)?.spy ?? null;
  const spyRet = spyLast !== null ? ((spyLast - START_EQUITY) / START_EQUITY) * 100 : null;
  const gap = spyRet !== null ? ret - spyRet : null;
  const hasChart = d.series.length >= 2;

  return (
    <section className="panel" aria-labelledby="portfolio-h">
      <div className="panel-head">
        <h2 id="portfolio-h" className="lead-label">
          {label}
        </h2>
        {hasChart && (
          <div className="legend" aria-hidden="true">
            <span>
              <i className="l-hue" /> Portfolio
            </span>
            <span>
              <i className="l-grey" /> S&amp;P 500, same start
            </span>
            <span>
              <i className="l-ref" /> Start {usd(start, 0)}
            </span>
          </div>
        )}
      </div>
      <p className="lead-value figure">{usd(value)}</p>
      <p className="lead-sub num">
        <b className={tone(change)}>{signedUsd(change)} ({signedPct(ret)})</b> since the {usd(start, 0)} start
        {gap !== null && (
          <>
            {" · "}
            <b className={tone(gap)}>{signedPct(gap)}</b> against the S&amp;P 500 ({signedPct(spyRet!)})
          </>
        )}
      </p>
      {hasChart ? (
        <LineChart
          label={chartLabel}
          series={[
            { name: "Portfolio", tone: "hue", points: d.series.map((p) => ({ t: p.t, v: p.equity * scale })) },
            { name: "S&P 500", tone: "grey", points: d.series.map((p) => ({ t: p.t, v: p.spy === null ? null : p.spy * scale })) },
          ]}
          reference={{ value: start, label: `Start ${usd(start, 0)}` }}
          days={PILOT.days}
        />
      ) : (
        <p className="empty" style={{ marginTop: 16 }}>
          The value line starts with the first market session the system trades. It records the portfolio every run.
        </p>
      )}
    </section>
  );
}

/* ---------------- progress toward the committee's 20 completed trades ---------------- */

export function TradeProgress({ completed }: { completed: number }) {
  const ratio = Math.min(1, completed / PILOT.target);
  return (
    <div className="progress" role="img" aria-label={`${completed} of ${PILOT.target} completed trades`}>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${ratio * 100}%` }} />
      </div>
      <div className="progress-ends num">
        <span>0</span>
        <span>{PILOT.target} needed by 18 Dec</span>
      </div>
    </div>
  );
}

/* ---------------- the trade ledger with its evidence trail ---------------- */

function statusPill(t: DashTrade) {
  if (t.status === "closed") {
    if (t.exitReason?.startsWith("take-profit")) return <span className="pill pill-pos">Target hit</span>;
    if (t.exitReason?.startsWith("stop-loss")) return <span className="pill pill-neg">Stopped out</span>;
    return <span className="pill">Sold on schedule</span>;
  }
  if (t.status === "pending") return <span className="pill pill-warn">Order working</span>;
  if (t.status === "closing") return <span className="pill pill-warn">Selling</span>;
  return <span className="pill">Holding</span>;
}

export function TradeLedger({ trades, simple = false, scale = 1, resultLabel = "Result" }: { trades: DashTrade[]; simple?: boolean; scale?: number; resultLabel?: string }) {
  if (!trades.length) {
    return (
      <p className="empty" style={{ margin: "0 var(--card-pad) var(--card-pad)" }}>
        No trades yet. Each trade appears here with the news it came from, the price paid and how it ended.
      </p>
    );
  }
  return (
    <div className="table-wrap">
      <table className="ledger">
        <thead>
          <tr>
            <th scope="col">Stock</th>
            <th scope="col">Why it was bought</th>
            {!simple && <th scope="col" className="num">Shares</th>}
            <th scope="col" className="num">Bought</th>
            <th scope="col" className="num">Sold / now</th>
            <th scope="col" className="num">{resultLabel}</th>
          </tr>
        </thead>
        <tbody>
          {trades.map((t) => {
            const live = t.status !== "closed";
            const raw = live ? t.unrealizedPl : t.pnl;
            const result = raw === null ? null : raw * scale;
            const resultPct =
              live && t.currentPrice && t.entryPrice ? ((t.currentPrice - t.entryPrice) / t.entryPrice) * 100 : t.pnlPct;
            return (
              <tr key={t.id}>
                <td>
                  <span className="ticker">{t.ticker}</span>
                  <span className="cell-sub">{statusPill(t)}</span>
                </td>
                <td className="m-full">
                  <p className="reason">{cleanReason(t.reason)}</p>
                  <p className="evidence">
                    <span>
                      {EVENT_LABEL[t.eventType] ?? "News"} · {SOURCE_LABEL[t.source] ?? t.source} ·{" "}
                      <a href={t.newsUrl} target="_blank" rel="noopener noreferrer">
                        {simple ? "Read the news" : t.headline ? `“${t.headline}”` : "Source"}
                      </a>
                    </span>
                  </p>
                </td>
                {!simple && (
                  <td className="num m-hide">
                    {qty(t.qty)}
                    <span className="cell-sub">{t.entryPrice ? usd(t.qty * t.entryPrice, 0) : "—"}</span>
                  </td>
                )}
                <td className="num m-hide">
                  {t.entryPrice !== null ? usd(t.entryPrice) : "—"}
                  <span className="cell-sub">{t.entryAt ? ist(t.entryAt) : "waiting to fill"}</span>
                </td>
                <td className="num m-hide">
                  {t.exitPrice !== null ? usd(t.exitPrice) : t.currentPrice !== null ? usd(t.currentPrice) : "—"}
                  <span className="cell-sub">
                    {t.exitAt ? ist(t.exitAt) : `sell by ${day(t.maxExitDate)}`}
                  </span>
                </td>
                <td className="num">
                  <span className={tone(result)}>{result !== null ? signedUsd(result) : "—"}</span>
                  <span className="cell-sub">{resultPct !== null ? signedPct(resultPct) : "—"}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------- today's decisions: news read -> ideas -> approved -> traded ---------------- */

export function DecisionFunnel({ f }: { f: DashboardData["funnel"] }) {
  const rows = [
    { label: "News read", v: f.newsRead },
    { label: "Ideas weighed", v: f.ideas },
    { label: "Passed checks", v: f.approved },
    { label: "Bought", v: f.traded },
  ];
  const max = Math.max(1, f.newsRead);
  return (
    <>
      <div className="funnel">
        {rows.map((r) => (
          <div className="funnel-row" key={r.label}>
            <span className="label">{r.label}</span>
            <div className="funnel-bar" aria-hidden="true">
              <span style={{ width: `${(r.v / max) * 100}%` }} />
            </div>
            <span className="num">{r.v.toLocaleString("en-US")}</span>
          </div>
        ))}
      </div>
      {f.rejections.length > 0 ? (
        <>
          <p className="panel-foot" style={{ marginTop: 18 }}>
            Most common reasons an idea was turned down
          </p>
          <ul className="reasons">
            {f.rejections.map((r) => (
              <li key={r.reason}>
                <span title={r.reason}>{r.reason.replace(/^risk: /, "")}</span>
                <span className="num">{r.count}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="panel-foot" style={{ marginTop: 18 }}>
          No ideas have been turned down yet today.
        </p>
      )}
    </>
  );
}

/* ---------------- source trust (the learning loop) ---------------- */

export function SourceTrust({ sources }: { sources: DashboardData["sources"] }) {
  return (
    <ul className="trust">
      {sources.map((s) => (
        <li key={s.id}>
          <div className="name">
            <span>{SOURCE_LABEL[s.id] ?? s.name}</span>
            <span className="cell-sub">
              {s.trades === 0
                ? "No trades yet"
                : `${s.trades} trade${s.trades === 1 ? "" : "s"}: ${s.wins} ahead, ${s.losses} behind`}
            </span>
          </div>
          <div className="trust-bar" aria-hidden="true">
            <span style={{ width: `${s.trust * 100}%` }} />
          </div>
          <span className="num">{Math.round(s.trust * 100)}%</span>
        </li>
      ))}
    </ul>
  );
}

/* ---------------- running cost per day ---------------- */

const JOB_LABEL: Record<string, string> = {
  analyze: "Reading news and weighing ideas",
  inbox: "Reading Karthik's emails",
  "constraint-veto": "Checking trades against added rules",
  test: "Testing the guardrails",
};

export function CostList({ costs, byJob }: { costs: DashboardData["costs"]; byJob: DashboardData["costByJob"] }) {
  if (!costs.length) return <p className="empty">No AI calls recorded yet.</p>;
  const total = costs.reduce((s, c) => s + c.costUsd, 0);
  return (
    <>
      <ul className="list">
        {costs.slice(0, 5).map((c) => (
          <li key={c.date}>
            <span>
              {day(c.date)}
              <span className="cell-sub">{c.calls} AI calls · hosting $0.00</span>
            </span>
            <span className="num">{usd(c.costUsd)}</span>
          </li>
        ))}
      </ul>
      {byJob.length > 0 && (
        <>
          <p className="panel-foot" style={{ marginTop: 16 }}>
            Spent on
          </p>
          <ul className="reasons">
            {byJob.slice(0, 3).map((j) => (
              <li key={j.job}>
                <span>{JOB_LABEL[j.job] ?? j.job}</span>
                <span className="num">{usd(j.costUsd)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="panel-foot pin-foot num">
        {usd(total)} in total. Gemini tokens at paid-tier prices; Vercel, Neon, Alpaca and Gmail run on free plans.
      </p>
    </>
  );
}

/* ---------------- rules in force and how they changed ---------------- */

export function RulesPanel({ d }: { d: DashboardData }) {
  const r = d.rules;
  const items: [string, string][] = [
    ["Largest single stock", `${r.max_position_pct}% of portfolio (buys at ${Math.min(r.target_position_pct, r.max_position_pct)}%)`],
    ["Longest hold", `${r.max_hold_trading_days} trading days`],
    ["Cash kept aside", `${r.min_cash_pct}% or more`],
    ["Stop-loss on every trade", `${r.stop_loss_pct}% below the price paid`],
    ["New buys stop after a day's loss of", `${r.daily_loss_limit_pct}%`],
    ["Trading", r.trading_enabled ? "On" : "Paused by email"],
  ];
  return (
    <>
      <dl className="kv">
        {items.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {(r.custom_constraints.length > 0 || r.banned_sectors.length > 0 || r.banned_tickers.length > 0) && (
        <>
          <p className="panel-foot" style={{ marginTop: 16 }}>
            Added by Karthik
          </p>
          <ul className="list" style={{ marginTop: 8 }}>
            {r.custom_constraints.map((c) => (
              <li key={c}>
                <span>{c}</span>
              </li>
            ))}
            {r.banned_tickers.length > 0 && (
              <li>
                <span>Not to buy: {r.banned_tickers.join(", ")}</span>
              </li>
            )}
          </ul>
        </>
      )}
      <p className="panel-foot">
        {d.ruleChanges.length
          ? `Last changed ${ist(d.ruleChanges[0].at)}: ${d.ruleChanges[0].summary}`
          : "These are the brief's rules. No change has been emailed yet."}
      </p>
    </>
  );
}

/* ---------------- emails in and out ---------------- */

const EMAIL_KIND: Record<string, { text: string; cls: string }> = {
  rule_change: { text: "Rule change applied", cls: "pill pill-pos" },
  question: { text: "Answered", cls: "pill" },
  unsafe_request: { text: "Declined", cls: "pill pill-neg" },
  untrusted_sender: { text: "Not acted on", cls: "pill pill-warn" },
  info: { text: "Noted", cls: "pill" },
  other: { text: "Noted", cls: "pill" },
  sent: { text: "Sent", cls: "pill" },
};

export function EmailLog({ emails }: { emails: DashboardData["emails"] }) {
  if (!emails.length) return <p className="empty">No emails yet. The daily report goes out before each US open.</p>;
  return (
    <ul className="list">
      {emails.slice(0, 7).map((e, i) => {
        const k = EMAIL_KIND[e.classification ?? "other"] ?? EMAIL_KIND.other;
        return (
          <li key={i}>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {e.subject.replace(/\p{Extended_Pictographic}\uFE0F?\s*/gu, "").trim() || "(no subject)"}
              </span>
              <span className="cell-sub">
                {e.direction === "in" ? `From ${e.from}` : "Sent by the system"} · {ist(e.at)}
              </span>
            </span>
            <span className={k.cls}>{e.direction === "out" ? "Sent" : k.text}</span>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------------- footer and helpers ---------------- */

export function Foot({ d }: { d: DashboardData }) {
  return (
    <footer className="foot">
      <span>
        Paper trading on Alpaca at real market prices; no real money is involved. Nothing here is investment advice.
      </span>
      <span className="num">
        {d.lastRun ? `System last ran ${ist(d.lastRun.at)}` : "The system has not run yet"}
      </span>
    </footer>
  );
}

export function SampleNotice({ d }: { d: DashboardData }) {
  return d.sample ? <p className="notice">Sample data for design review. This banner never appears on the live site.</p> : null;
}

export function Skeleton({ title }: { title: string }) {
  return (
    <main className="column" id="main" aria-busy="true">
      <div className="title-row">
        <div>
          <h1>{title}</h1>
          <p className="finding">
            <span className="sk">Loading the latest figures from the account</span>
          </p>
        </div>
      </div>
      <div className="row row-2-1">
        <section className="panel">
          <p className="lead-label">Loading…</p>
          <p className="lead-value">
            <span className="sk">$100,000.00</span>
          </p>
          <div className="sk" style={{ height: 220, marginTop: 16 }} />
        </section>
        <section className="panel">
          <div className="sk" style={{ height: 120 }} />
        </section>
      </div>
    </main>
  );
}
