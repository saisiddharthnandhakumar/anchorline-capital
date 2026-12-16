import { XMLParser } from "fast-xml-parser";
import { sql, kvGet, kvSet } from "./db";
import { getNews } from "./alpaca";

const SEC_UA = process.env.SEC_USER_AGENT ?? "AnchorlinePilot/1.0 research-bot (student paper-trading project)";

/** 8-K items worth reading. Pure governance items (5.07 votes, 9.01 exhibits) are skipped. */
const MATERIAL_ITEMS: Record<string, string> = {
  "1.01": "Material definitive agreement",
  "2.01": "Completion of acquisition or disposition",
  "2.02": "Results of operations (earnings)",
  "2.05": "Exit or restructuring costs",
  "2.06": "Material impairments",
  "3.01": "Delisting notice",
  "4.02": "Non-reliance on prior financials",
  "5.02": "Executive / director change",
  "7.01": "Regulation FD disclosure",
  "8.01": "Other material events",
};

function stripHtml(s: string) {
  return s
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;|&rsquo;/g, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/g, '"')
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function insertNews(n: {
  source: string;
  externalId: string;
  url: string;
  publishedAt: string;
  headline: string;
  summary: string;
  tickers: string[];
}) {
  const rows = await sql`
    insert into news_items (source_id, external_id, url, published_at, headline, summary, tickers)
    values (${n.source}, ${n.externalId}, ${n.url}, ${n.publishedAt}, ${n.headline}, ${n.summary}, ${n.tickers})
    on conflict (url) do nothing returning id`;
  return rows.length;
}

/** Credit a story to the publisher it really comes from, so trust is learned per source. */
function sourceFor(url: string): string {
  const host = (() => {
    try {
      return new URL(url).host.toLowerCase();
    } catch {
      return "";
    }
  })();
  if (host.endsWith("globenewswire.com")) return "globenewswire";
  if (host.endsWith("prnewswire.com") || host.endsWith("newswire.ca")) return "prnewswire";
  if (host.endsWith("businesswire.com")) return "businesswire";
  if (host.endsWith("fda.gov")) return "fda";
  if (host.endsWith("sec.gov")) return "sec-edgar";
  return "alpaca-benzinga";
}

/** Benzinga news via Alpaca's free news API (ticker-tagged). */
async function ingestAlpaca(): Promise<number> {
  const last = await kvGet("ingest:alpaca:last");
  const start = last ?? new Date(Date.now() - 18 * 3600 * 1000).toISOString();
  const items = await getNews(start);
  let n = 0;
  let newest = start;
  for (const it of items) {
    if (it.created_at > newest) newest = it.created_at;
    const tickers = (it.symbols ?? []).filter((s) => /^[A-Z]{1,5}$/.test(s));
    if (!tickers.length || tickers.length > 4) continue; // skip untagged or market-wide roundups
    if (!/^https:\/\//.test(it.url ?? "")) continue; // every trade must cite a link a reviewer can open
    n += await insertNews({
      source: sourceFor(it.url),
      externalId: String(it.id),
      url: it.url,
      publishedAt: it.created_at,
      headline: it.headline,
      summary: stripHtml(it.summary ?? "").slice(0, 1500),
      tickers,
    });
  }
  await kvSet("ingest:alpaca:last", newest);
  return n;
}

let tickerMap: Map<number, string> | null = null;
async function cikToTicker(): Promise<Map<number, string>> {
  if (tickerMap) return tickerMap;
  const res = await fetch("https://www.sec.gov/files/company_tickers.json", {
    headers: { "User-Agent": SEC_UA },
    next: { revalidate: 86400 },
  });
  const data = (await res.json()) as Record<string, { cik_str: number; ticker: string }>;
  tickerMap = new Map();
  for (const v of Object.values(data)) if (!tickerMap.has(v.cik_str)) tickerMap.set(v.cik_str, v.ticker);
  return tickerMap;
}

/** Pull the press-release exhibit (EX-99.x) text from a filing index page, if present. */
async function fetchExhibitText(indexUrl: string): Promise<string> {
  try {
    const html = await (await fetch(indexUrl, { headers: { "User-Agent": SEC_UA } })).text();
    const links = [...html.matchAll(/href="(\/Archives\/edgar\/data\/[^"]+\.htm)"/gi)].map((m) => m[1]);
    const ex = links.find((l) => /ex-?99|ex99|dex99/i.test(l)) ?? links.find((l) => !/index/i.test(l));
    if (!ex) return "";
    const doc = await (await fetch("https://www.sec.gov" + ex, { headers: { "User-Agent": SEC_UA } })).text();
    return stripHtml(doc).slice(0, 3000);
  } catch {
    return "";
  }
}

/** SEC EDGAR "current filings" 8-K feed: primary-source company disclosures. */
async function ingestEdgar(): Promise<number> {
  const res = await fetch(
    "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&count=100&output=atom",
    { headers: { "User-Agent": SEC_UA }, cache: "no-store" },
  );
  const xml = await res.text();
  const feed = new XMLParser({ ignoreAttributes: false }).parse(xml);
  const entries = [feed?.feed?.entry ?? []].flat();
  const map = await cikToTicker();
  let n = 0;
  let exhibitsFetched = 0;
  for (const e of entries) {
    const title: string = e.title ?? "";
    const m = title.match(/^(8-K(?:\/A)?) - (.+?) \((\d{10})\)/);
    if (!m) continue;
    const ticker = map.get(Number(m[3]));
    if (!ticker) continue; // no listed ticker
    const summary = stripHtml(String(e.summary?.["#text"] ?? e.summary ?? ""));
    const items = [...summary.matchAll(/Item (\d\.\d\d)/g)].map((x) => x[1]);
    const material = items.filter((i) => MATERIAL_ITEMS[i]);
    if (!material.length) continue;
    const href: string = e.link?.["@_href"] ?? "";
    const url = href.startsWith("/") ? `https://www.sec.gov${href}` : href;
    if (!/^https:\/\//.test(url)) continue;
    const exists = await sql`select 1 from news_items where url = ${url}`;
    if (exists.length) continue;
    let body = "";
    if (exhibitsFetched < 8 && material.some((i) => ["2.02", "1.01", "7.01", "8.01", "2.01"].includes(i))) {
      body = await fetchExhibitText(url);
      exhibitsFetched++;
    }
    n += await insertNews({
      source: "sec-edgar",
      externalId: String(e.id ?? url),
      url,
      publishedAt: new Date(e.updated).toISOString(),
      headline: `${m[1]} filed by ${m[2]} (${ticker}): ${material.map((i) => `Item ${i} ${MATERIAL_ITEMS[i]}`).join("; ")}`,
      summary: body,
      tickers: [ticker],
    });
  }
  return n;
}

export async function ingestAll() {
  const result: Record<string, number | string> = {};
  for (const [name, fn] of [
    ["alpaca", ingestAlpaca],
    ["edgar", ingestEdgar],
  ] as const) {
    try {
      result[name] = await fn();
    } catch (e) {
      result[name] = `error: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  return result;
}
