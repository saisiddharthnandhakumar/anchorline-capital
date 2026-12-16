import { config } from "dotenv";
config({ path: ".env.local" });

async function main() {
  const { runTick } = await import("../src/lib/tick");
  console.log(JSON.stringify(await runTick("local"), null, 2));
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
