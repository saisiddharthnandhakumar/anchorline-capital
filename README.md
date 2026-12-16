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

## Local setup
```bash
npm install
cp .env.example .env.local   # fill in values
npx tsx scripts/migrate.ts   # create tables
npx tsx scripts/tick.ts      # run one cycle locally
```

Paper trading only. Nothing here is investment advice.
