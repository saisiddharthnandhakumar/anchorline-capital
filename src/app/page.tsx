import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { getDashboardData, summarize, PILOT } from "@/lib/dashboard";
import { signedPct, signedUsd, tone, usd, ist } from "@/lib/fmt";
import { Foot, PortfolioPanel, SampleNotice, Skeleton, TradeLedger, TradeProgress } from "@/components/views";

async function Summary() {
  await connection();
  const d = await getDashboardData();
  const s = summarize(d);
  const direction = s.ret >= 0 ? "up" : "down";
  return (
    <main className="column" id="main">
      <SampleNotice d={d} />
      <div className="title-row">
        <div>
          <h1>Portfolio summary for Mr Anand</h1>
          <p className="finding">
            The pilot portfolio is <strong>{direction} {signedPct(Math.abs(s.ret)).replace("+", "")}</strong> since 14 Dec
            {s.vsSpy !== null && (
              <>
                , <strong>{signedPct(s.vsSpy)}</strong> against the S&amp;P 500
              </>
            )}
            . {s.closed.length} of {PILOT.target} trades completed, {s.open.length} open.
          </p>
        </div>
        <div className="title-actions">
          <span className="stamp">Updated {ist(d.updatedAt)}</span>
        </div>
      </div>

      <div className="row row-2-1 row-stretch">
        <PortfolioPanel d={d} label="Portfolio value" chartLabel="Portfolio value against the S&P 500 since the pilot began" />
        <section className="panel" aria-labelledby="numbers-h">
          <div className="panel-head">
            <h2 id="numbers-h">The pilot in numbers</h2>
          </div>
          <p className="kpi-label">Completed trades</p>
          <p className="kpi-value num">
            {s.closed.length} <small>of {PILOT.target}</small>
          </p>
          <TradeProgress completed={s.closed.length} />
          <dl className="kv" style={{ marginTop: 18 }}>
            <div>
              <dt>Trades that made money</dt>
              <dd>{s.winRate === null ? "—" : `${s.wins} of ${s.closed.length}`}</dd>
            </div>
            <div>
              <dt>Best trade</dt>
              <dd>{s.best ? <span className={tone(s.best.pnl)}>{s.best.ticker} {signedUsd(s.best.pnl ?? 0)}</span> : "—"}</dd>
            </div>
            <div>
              <dt>Worst trade</dt>
              <dd>{s.worst ? <span className={tone(s.worst.pnl)}>{s.worst.ticker} {signedUsd(s.worst.pnl ?? 0)}</span> : "—"}</dd>
            </div>
            <div>
              <dt>Largest fall from a high</dt>
              <dd>{signedPct(s.maxDd)}</dd>
            </div>
            <div>
              <dt>Cash not invested</dt>
              <dd>{usd(d.cash)}</dd>
            </div>
            <div>
              <dt>Running cost so far</dt>
              <dd>{usd(s.costTotal)}</dd>
            </div>
          </dl>
        </section>
      </div>

      <section className="panel panel-flush" aria-labelledby="latest-h">
        <div className="panel-head">
          <h2 id="latest-h">Latest trades</h2>
          <Link className="meta" href="/karthik">
            All {d.trades.length} with full reasons
          </Link>
        </div>
        <TradeLedger trades={d.trades.slice(0, 5)} simple />
      </section>
      <Foot d={d} />
    </main>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Skeleton title="Portfolio summary for Mr Anand" />}>
      <Summary />
    </Suspense>
  );
}
