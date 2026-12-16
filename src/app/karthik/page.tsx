import { Suspense } from "react";
import { connection } from "next/server";
import { getDashboardData, summarize, PILOT } from "@/lib/dashboard";
import { ist, signedUsd, tone, usd } from "@/lib/fmt";
import {
  CostList,
  DecisionFunnel,
  EmailLog,
  Foot,
  PortfolioPanel,
  RulesPanel,
  SampleNotice,
  Skeleton,
  SourceTrust,
  TradeLedger,
  TradeProgress,
} from "@/components/views";

async function Desk() {
  await connection();
  const d = await getDashboardData();
  const s = summarize(d);
  const invested = s.open.reduce((sum, t) => sum + (t.currentPrice ?? t.entryPrice ?? 0) * t.qty, 0);
  const unrealized = s.open.reduce((sum, t) => sum + (t.unrealizedPl ?? 0), 0);
  const systemEmail = process.env.GMAIL_USER ?? "";
  const today = d.costs.find((c) => c.date === new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));

  return (
    <main className="column" id="main">
      <SampleNotice d={d} />
      <div className="title-row">
        <div>
          <h1>Karthik&apos;s investment desk</h1>
          <p className="finding">
            <strong>
              {s.closed.length} of {PILOT.target} trades completed
            </strong>
            , {s.open.length} open. Today the system read {d.funnel.newsRead.toLocaleString("en-US")} news items, weighed{" "}
            {d.funnel.ideas} ideas and bought {d.funnel.traded}.
          </p>
        </div>
        <div className="title-actions">
          <span className="stamp">Updated {ist(d.updatedAt)}</span>
          <a
            className="btn btn-primary"
            href={`mailto:${systemEmail}?subject=${encodeURIComponent("Pilot rule change")}&body=${encodeURIComponent("From now on, ")}`}
          >
            Email a rule change
          </a>
        </div>
      </div>

      <div className="row row-2-1 row-stretch">
        <PortfolioPanel d={d} label="Portfolio value" chartLabel="Portfolio value against the S&P 500 since the pilot began" />
        <section className="panel" aria-labelledby="progress-h">
          <div className="panel-head">
            <h2 id="progress-h">Pilot progress</h2>
            <span className="meta">{PILOT.label}</span>
          </div>
          <p className="kpi-label">Completed trades</p>
          <p className="kpi-value num">
            {s.closed.length} <small>of {PILOT.target}</small>
          </p>
          <TradeProgress completed={s.closed.length} />
          <dl className="kv" style={{ marginTop: 18 }}>
            <div>
              <dt>Open positions</dt>
              <dd>
                {s.open.length} · {usd(invested, 0)}
              </dd>
            </div>
            <div>
              <dt>Open profit or loss</dt>
              <dd className={tone(unrealized)}>{s.open.length ? signedUsd(unrealized) : "—"}</dd>
            </div>
            <div>
              <dt>Booked profit or loss</dt>
              <dd className={tone(s.realized)}>{s.closed.length ? signedUsd(s.realized) : "$0.00"}</dd>
            </div>
            <div>
              <dt>Trades that made money</dt>
              <dd>{s.winRate === null ? "—" : `${s.wins} of ${s.closed.length}`}</dd>
            </div>
            <div>
              <dt>Cash</dt>
              <dd>
                {usd(d.cash)} · {((d.cash / d.equity) * 100).toFixed(0)}%
              </dd>
            </div>
            <div>
              <dt>Running cost today</dt>
              <dd>{usd(today?.costUsd ?? 0)}</dd>
            </div>
          </dl>
        </section>
      </div>

      <section className="panel panel-flush" aria-labelledby="trades-h" style={{ marginBottom: "var(--gap)" }}>
        <div className="panel-head">
          <h2 id="trades-h">Every trade and why it was made</h2>
          <span className="meta">
            {d.trades.length} trade{d.trades.length === 1 ? "" : "s"} · newest first
          </span>
        </div>
        <TradeLedger trades={d.trades} />
      </section>

      <div className="row row-stretch" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }} data-three>
        <section className="panel" aria-labelledby="funnel-h">
          <div className="panel-head">
            <h2 id="funnel-h">Today&apos;s decisions</h2>
            <span className="meta">New York {d.funnel.date.slice(5).replace("-", "/")}</span>
          </div>
          <DecisionFunnel f={d.funnel} />
        </section>
        <section className="panel" aria-labelledby="trust-h">
          <div className="panel-head">
            <h2 id="trust-h">Trust in each source</h2>
          </div>
          <p className="panel-intro">Rises when a source&apos;s trade beats the S&amp;P 500 and falls when it lags.</p>
          <SourceTrust sources={d.sources} />
        </section>
        <section className="panel" aria-labelledby="cost-h">
          <div className="panel-head">
            <h2 id="cost-h">Running cost</h2>
            <span className="meta">per day, IST</span>
          </div>
          <CostList costs={d.costs} byJob={d.costByJob} />
        </section>
      </div>

      <div className="row row-halves row-stretch">
        <section className="panel" aria-labelledby="rules-h">
          <div className="panel-head">
            <h2 id="rules-h">Rules in force</h2>
          </div>
          <RulesPanel d={d} />
        </section>
        <section className="panel" aria-labelledby="mail-h">
          <div className="panel-head">
            <h2 id="mail-h">Emails</h2>
            <span className="meta">{systemEmail}</span>
          </div>
          <EmailLog emails={d.emails} />
        </section>
      </div>
      <Foot d={d} />
    </main>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Skeleton title="Karthik’s investment desk" />}>
      <Desk />
    </Suspense>
  );
}
