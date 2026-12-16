# Anchorline Capital: News-Driven Paper-Trading Pilot

An autonomous system that reads public company news and SEC filings, decides whether a news event is a real catalyst, and places rule-checked trades on an **Alpaca paper account** (no real money). It emails a daily report, follows rule changes emailed by the investment head, and learns which news sources to trust.

- Design and trading rulebook: [ARCHITECTURE.md](ARCHITECTURE.md)
- Stack: Next.js on Vercel, Vercel Schedules, Neon Postgres, Google Gemini (AI SDK), Alpaca paper API, Gmail SMTP/IMAP

## How it works
1. **Ingest:** Benzinga news (via Alpaca News API) and SEC EDGAR 8-K filings, every ~15 minutes.
2. **Screen:** only liquid, US-listed common stocks above $5.
3. **Analyze:** Gemini reads the news and proposes trade ideas with a written thesis and counter-argument.
4. **Risk engine (plain code, not AI):** position cap, cash floor, max holding period, daily loss limit, sector limits, committee constraints.
5. **Execute:** bracket orders (stop-loss + take-profit) on the paper account; time-based exits.
6. **Learn:** each closed trade updates the trust score of the source that triggered it.
7. **Report:** a daily email before the US open; rule-change emails are applied and acknowledged.

## Live links
- Mr Anand (overall summary): https://anchorline-capital-beta.vercel.app/
- Karthik (every trade, its reason and news link, daily running cost, rules, emails): https://anchorline-capital-beta.vercel.app/karthik
- One family's share (representative view; switch between Family 1–14): https://anchorline-capital-beta.vercel.app/family/1

The brief names no families and gives no ownership split, so the 14 families are shown as Family 1–14 with equal shares until Anchorline supplies the real ones (`families` table).

## How the brief's rules are enforced
| Brief | In the system |
| --- | --- |
| Runs on its own for the whole pilot | Vercel Schedule every 15 min plus a GitHub Actions backup every 10 min; one idempotent, locked "tick" decides what to do from New York time |
| Every position comes from a specific news event | Entries only from a stored signal tied to one news item; the written reason, counter-case, quote and link are saved with the trade |
| News link a reviewer can open | Only `https://` links are stored; the link is fetched again before buying and a dead link blocks the trade |
| Sold within three trading days | Exit date from Alpaca's market calendar; time exit from 15:00 ET on that day; recomputed if Karthik changes the holding period; everything sold from 14:45 ET on 18 Dec |
| No stock above 10% | Bought at 7%; sold if it grows past 9.5%; a lower cap set by email applies to positions already held |
| Never run out of cash | Margin multiplier 1 and shorting off on the account; 20% cash floor checked against cash, buying power and working orders; a raised floor sells the weakest holding |
| At least 20 trades, but no trade without a good reason | Up to 10 new trades a day across 3 sessions, but only ideas above a score threshold that pass every risk check |
| Learns which sources to trust | Each closed trade's result against the S&P 500 updates that source's (and source × event type's) trust, which scales future scores; stories are credited to their real publisher |
| Follows Karthik's emailed change from then on | Only mail from Karthik's address that passes DKIM and SPF/DMARC is acted on; the change is saved as a new rules version (or from the time he names), applied to positions already held, and confirmed by reply |
| Other emails may arrive | Logged and never acted on; real people get a fixed acknowledgement; automated mail is ignored; requests for keys, margin, shorting, live money or "all in on one stock" are declined |
| Daily email before the US open, quiet days too | 18:30–19:58 IST on each pilot trading day to squad_1@pg27.mesaschool.co, plus a final report after the last session |
| Paper account only | The code refuses to run unless the broker endpoint is `paper-api.alpaca.markets` |

Safety ceilings no email can pass: 20% in one stock, 5 trading days' hold, 5% cash floor (see `src/lib/rules.ts`). Report recipients stay inside the school's domain.

Run the guardrail checks (read-only, no orders or emails): `npx tsx scripts/edge-tests.ts`

## Local setup
```bash
npm install
cp .env.example .env.local   # fill in values
npx tsx scripts/migrate.ts   # create tables
npx tsx scripts/tick.ts      # run one cycle locally
```

Paper trading only. Nothing here is investment advice.
