import { config } from "dotenv";
import { readFileSync } from "node:fs";
import { Pool } from "@neondatabase/serverless";

config({ path: ".env.local" });

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const sql = readFileSync("db/schema.sql", "utf8");
  await pool.query(sql);
  const { rows } = await pool.query(
    "select table_name from information_schema.tables where table_schema='public' order by 1",
  );
  console.log("tables:", rows.map((r) => r.table_name).join(", "));
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
