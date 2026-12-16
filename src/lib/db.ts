import { neon } from "@neondatabase/serverless";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");

/** Tagged-template SQL over HTTP. Each call is its own transaction. */
export const sql = neon(process.env.DATABASE_URL);

export async function kvGet(key: string): Promise<string | null> {
  const rows = await sql`select value from kv where key = ${key}`;
  return rows[0]?.value ?? null;
}

export async function kvSet(key: string, value: string) {
  await sql`insert into kv (key, value) values (${key}, ${value})
            on conflict (key) do update set value = excluded.value, updated_at = now()`;
}

/** Non-blocking lock so overlapping ticks (Vercel + GitHub backup) never run together. */
export async function tryLock(name: string, seconds: number): Promise<boolean> {
  const rows = await sql`
    update job_locks set locked_until = now() + make_interval(secs => ${seconds})
    where name = ${name} and locked_until < now()
    returning name`;
  return rows.length > 0;
}

export async function unlock(name: string) {
  await sql`update job_locks set locked_until = 'epoch' where name = ${name}`;
}
