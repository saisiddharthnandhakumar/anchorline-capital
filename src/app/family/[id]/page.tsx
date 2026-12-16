import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDashboardData, summarize, START_EQUITY } from "@/lib/dashboard";
import { ist, signedPct, signedUsd, tone, usd } from "@/lib/fmt";
import { Foot, PortfolioPanel, SampleNotice, Skeleton, TradeLedger } from "@/components/views";
import { FamilySelect } from "@/components/FamilySelect";

const pctLabel = (p: number) => `${Number.isInteger(p) ? p : p.toFixed(2)}%`;

async function Family({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const d = await getDashboardData();
  const fam = d.families.find((f) => f.id === Number(id));
  if (!fam) notFound();
  const s = summarize(d);
  const share = fam.ownershipPct / 100;
  const value = d.equity * share;
  const change = value - START_EQUITY * share;
  const inStocks = d.positionsValue * share;

  return (
    <main className="column" id="main">
      <SampleNotice d={d} />
      <div className="title-row">
        <div>
          <h1>{fam.name}: your share of the pilot</h1>
          <p className="finding">
            Your family owns <strong>{pctLabel(fam.ownershipPct)}</strong> of the pilot portfolio. Your share is worth{" "}
            <strong>{usd(value)}</strong>, <span className={tone(change)}>{signedUsd(change)}</span> since 14 Dec.
          </p>
        </div>
        <div className="title-actions">
          <FamilySelect families={d.families} current={fam.id} />
        </div>
      </div>

      <div className="row row-2-1 row-stretch">
        <PortfolioPanel
          d={d}
          scale={share}
          label="Your family's share"
          chartLabel={`The ${fam.name} family's share of the portfolio against the S&P 500 since the pilot began`}
        />
        <section className="panel" aria-labelledby="where-h">
          <div className="panel-head">
            <h2 id="where-h">Where your share is now</h2>
          </div>
          <dl className="kv">
            <div>
              <dt>Your stake</dt>
              <dd>
                {pctLabel(fam.ownershipPct)} of {usd(d.equity)}
              </dd>
            </div>
            <div>
              <dt>Invested in stocks</dt>
              <dd>{usd(inStocks)}</dd>
            </div>
            <div>
              <dt>Held as cash</dt>
              <dd>{usd(value - inStocks)}</dd>
            </div>
            <div>
              <dt>Your share of booked profit</dt>
              <dd className={tone(s.realized)}>{signedUsd(s.realized * share)}</dd>
            </div>
            <div>
              <dt>Return so far</dt>
              <dd className={tone(s.ret)}>{signedPct(s.ret)}</dd>
            </div>
            <div>
              <dt>S&amp;P 500 over the same days</dt>
              <dd>{s.spyRet === null ? "—" : signedPct(s.spyRet)}</dd>
            </div>
            <div>
              <dt>Your share of running cost</dt>
              <dd>{usd(s.costTotal * share)}</dd>
            </div>
          </dl>
          <p className="panel-foot pin-foot" style={{ lineHeight: "20px" }}>
            Every family holds the same stocks in proportion to its stake. No single stock may exceed {d.rules.max_position_pct}% of
            the portfolio, and every position is sold within {d.rules.max_hold_trading_days} trading days. Stakes are shown as equal fourteenths until Anchorline confirms each family&apos;s actual split.
          </p>
        </section>
      </div>

      <section className="panel panel-flush" aria-labelledby="did-h">
        <div className="panel-head">
          <h2 id="did-h">What the system did with your money</h2>
          <span className="meta">Updated {ist(d.updatedAt)}</span>
        </div>
        <TradeLedger trades={d.trades} simple scale={share} resultLabel="Your share of the result" />
      </section>
      <Foot d={d} />
    </main>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Skeleton title="Family view" />}>
      <Family params={params} />
    </Suspense>
  );
}
