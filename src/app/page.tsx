import { Suspense } from "react";
import { connection } from "next/server";
import { sql } from "@/lib/db";

async function Status() {
  await connection();
  const [run] = await sql`select job, finished_at, status from job_runs order by id desc limit 1`;
  const [trades] = await sql`select count(*)::int as total, count(*) filter (where status = 'closed')::int as closed from trades`;
  return (
    <dl className="mt-6 grid grid-cols-2 gap-2 text-sm">
      <dt>Last system run</dt>
      <dd>{run ? `${new Date(run.finished_at ?? Date.now()).toUTCString()} (${run.status})` : "not yet"}</dd>
      <dt>Trades placed / completed</dt>
      <dd>
        {trades.total} / {trades.closed}
      </dd>
    </dl>
  );
}

export default function Home() {
  return (
    <main className="mx-auto max-w-2xl p-10 font-sans">
      <h1 className="text-2xl font-semibold">Anchorline Capital: news-driven paper-trading pilot</h1>
      <p className="mt-2 text-sm text-neutral-600">Autonomous system, Alpaca paper account. Dashboard views are coming next.</p>
      <Suspense fallback={<p className="mt-6 text-sm">Loading status…</p>}>
        <Status />
      </Suspense>
    </main>
  );
}
