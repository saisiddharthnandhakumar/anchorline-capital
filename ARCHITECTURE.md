# Anchorline Capital — News-Driven Paper Trading Pilot
## Architecture, Tech Stack & Trading Rulebook

> Paper trading only (Alpaca paper account). Learning exercise, not investment advice.

---

## 0. Time reality check (read first)

- Today is **Wed 16 Dec 2026**. The brief's submission deadline (13 Dec) has passed, and the test window (Mon 14 – Fri 18 Dec) is already running. **Confirm with the instructor whether a late submission is accepted.**
- US session in December (ET = UTC−5, no DST): **open 9:30 ET = 20:00 IST**, **close 16:00 ET = 02:30 IST**.
- Trading sessions left: **Wed 16, Thu 17, Fri 18**. That means 20 completed round-trips in about 3 sessions, so **≈7 completed trades per day**. Holds must be **short, mostly intraday to 1 day**, and **everything closes by Fri 18 Dec, 15:50 ET** so each trade counts as completed.
- **Fri 18 Dec is the third Friday of December: quarterly options expiry ("triple witching") plus the S&P index rebalance at the close.** Expect volume spikes and erratic prints in the last hour. Plan to be flat before 15:30 ET that day.

---

## 1. Design principles

1. **The LLM proposes, code disposes.** The model reads news and drafts trade ideas with reasons. A deterministic risk engine (plain code, no AI) decides whether an order is allowed. The model can never place an order directly. This addresses the committee's fear of one catastrophic decision.
2. **Alpaca is the source of truth** for cash, positions and fills. Our database mirrors it, and we reconcile on every run.
3. **Every trade is auditable**: thesis, news URLs, source, trust score, risk checks passed, entry/exit plan, outcome.
4. **Rules are data, not code.** All pilot conditions live in a versioned `rules` table, so Karthik's email change is applied without a redeploy.
5. **Fail safe.** If anything is unclear (stale data, API error, unparseable email), the default is *don't trade* plus an alert.

---

## 2. Tech stack (one repo, one deploy, one link)

| Layer | Choice | Why |
|---|---|---|
| App framework | **Next.js (App Router, TypeScript)** | Dashboard and backend jobs in one codebase |
| Hosting | **Vercel** | Public URL that always opens; preview deploys |
| Scheduler | **Vercel Schedules** with timezone `America/New_York` | Cron jobs written in market time, no IST conversion bugs |
| Database | **Neon Postgres** + **Drizzle ORM** | Free tier, serverless, SQL for audit queries |
| Broker | **Alpaca paper API** (REST, `paper-api.alpaca.markets`) | Orders, positions, clock and calendar, plus a free **news API** |
| LLM | **Google Gemini API** (your API key from Google AI Studio), called through the **AI SDK with the `@ai-sdk/google` provider**. A **Pro** model handles trade analysis; a **Flash** model handles email triage and quick filtering. Confirm the current model names in AI Studio before coding. | Uses your existing key. The AI SDK gives Zod-validated structured output and returns token usage on every call; we multiply that by Gemini's published per-token prices to get the daily cost |
| Email | **Dedicated Gmail**: SMTP via `nodemailer` to send, IMAP via `imapflow` to read | A real inbox graders can email; simple to set up with an app password |
| Charts/UI | Tailwind + shadcn/ui + Recharts | Fast to build a clean dashboard |
| Validation | Zod (LLM structured output, rule schema) | Model output is type-checked before it reaches any logic |

**Alternative (if you prefer Python):** FastAPI + `alpaca-py` on Railway or Render with APScheduler, plus the same Neon DB, and Next.js on Vercel for the dashboard. It's a stronger fit for quant work but means two deploys. Given the time pressure, **single-stack TypeScript is recommended.**

### Secrets (Vercel env vars, never in git)
`ALPACA_KEY_ID`, `ALPACA_SECRET_KEY`, `ALPACA_BASE_URL=https://paper-api.alpaca.markets`, `DATABASE_URL`, `GOOGLE_GENERATIVE_AI_API_KEY` (your Gemini key), `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `CRON_SECRET`, `KARTHIK_EMAIL=squad_1@pg27.mesaschool.co`.
Startup guard: **refuse to run if the base URL is not the paper endpoint.**

---

## 3. System overview

```
             ┌──────────── Vercel Schedules (ET) ────────────┐
             │                                                │
  News ──► [Ingest] ──► news_items ──► [Analyze (LLM)] ──► signals
  EDGAR       │                              │                 │
  Alpaca News │                     source_trust ◄─────┐       ▼
  PR wires    │                                        │  [Risk Engine] (pure code)
              │                                        │       │ approved
  Gmail ──► [Inbox] ──► rule change? ──► rules (versioned)     ▼
   ▲          │                                        │  [Execute] ──► Alpaca paper
   │          └──► question? ──► auto-reply            │       │
   │                                                   │       ▼
  [Daily Report] ◄── trades, equity, costs        [Reconcile + Learn]
                                                        (fills, P&L, trust update)
                    Next.js Dashboard (Karthik / Family / Anand)
```

---

## 4. Job schedule (all times ET; IST = ET + 10:30)

| ET | IST | Job | What it does |
|---|---|---|---|
| every 5 min, 24/7 | — | `inbox` | Read new emails, classify them, apply rule changes, acknowledge |
| every 10 min, 04:00–15:30 | 14:30–02:00 | `ingest` | Pull news and filings, dedupe, tag tickers |
| 08:30 | 19:00 | `premarket-scan` | Analyze overnight news and build the watchlist of candidate trades |
| **09:00** | **19:30** | **`daily-report`** | Email Karthik: yesterday's closed trades, open positions, today's plan, or "no trade, and why" |
| 09:45 | 20:15 | `open-entries` | Enter approved candidates after the opening auction volatility settles |
| every 15 min, 10:00–15:00 | 20:30–01:30 | `intraday` | New-news entries, exit checks, stop and target monitoring |
| 15:40 | 02:10 | `time-exits` | Close positions at their max hold; **on 18 Dec, close everything** |
| 16:15 | 02:45 | `reconcile-learn` | Sync fills, compute outcomes, update source trust, snapshot equity and cost |
| every run | — | `heartbeat` | Write a run log row; email an alert if a job fails twice in a row |

Every job first checks the Alpaca `/v2/clock` and `/v2/calendar` endpoints, so it skips holidays and closed markets automatically.

---

## 5. News sources & trust model

### Sources (all public, all with clickable URLs for the audit)
| Source | Content | Starting trust prior |
|---|---|---|
| **SEC EDGAR** (8-K, 6-K, Form 4, S-1/424B; RSS and JSON, requires a User-Agent header) | Primary filings: earnings (8-K Item 2.02), material agreements, M&A, executive changes, insider buys | High, Beta(6,3) |
| **Alpaca News API** (Benzinga feed, free with the account, ticker-tagged) | Earnings, guidance, upgrades and downgrades, deals | Medium, Beta(4,3) |
| **Company PR wires** (GlobeNewswire, PR Newswire, Business Wire RSS) | Press releases: FDA decisions, contracts, guidance | Medium, Beta(4,3) |
| **FDA / regulators** (FDA press releases, FTC/DOJ merger actions) | Approvals, rejections, deal blocks | High, Beta(5,3) |
| **Macro** (BLS, Fed, BEA release calendars) | Used as a **risk filter** (size down around releases), not to pick single stocks | n/a |

Social media and unverified blogs are **excluded**. They fail the "checkable reason" requirement.

### Learning loop (Karthik's "a source that keeps leading it wrong counts for less")
- Track trust per **source** and per **(source × event type)** as a Beta(α, β) distribution.
- When a trade closes: **excess return = trade return − SPY return over the same holding period.**
  - excess > +0.25% → α += 1 (the source was right)
  - excess < −0.25% → β += 1 (the source was wrong)
  - in between → no update (noise)
- **Trust = α / (α + β)**, with a floor of 0.2. It multiplies the signal score, so a bad source keeps fading.
- The dashboard shows a "source leaderboard" with the trust history over time.

---

## 6. Signal pipeline (from news item to order)

1. **Normalize**: `{source, url, published_at, tickers[], headline, body}`. Dedupe by URL and content hash.
2. **Freshness**: only news that is < 18 h old pre-market, or < 60 min old intraday.
3. **Tradeability filter (code)**: US-listed common stock, price > $5, 20-day average dollar volume > $20M, no OTC, no leveraged or inverse ETFs, no stocks halted today.
4. **LLM analysis (structured output, Zod-validated)**:
   `event_type, direction (long/none), surprise_magnitude 1–5, confidence 0–1, expected_move_%, horizon (intraday/1d/2d), already_priced_in (bool), reasoning, key_quote`.
   The model is asked explicitly to **argue against the trade** before it scores it.
5. **Priced-in check (code)**: if the stock has already gapped > 8% since the news came out, skip it. Most of the edge is gone, and reversal risk is high.
6. **Score** = confidence × surprise/5 × source trust × event-type prior. Trade only if score ≥ threshold (starting value 0.35, tunable).
7. **Risk engine** (§7) approves, resizes or rejects.
8. **Execute** (§8) and write the thesis record.

### Event playbook (what the analyst would do)
| Event | Stance | Typical hold |
|---|---|---|
| Earnings beat with raised guidance | Long, post-earnings drift | 1–3 days |
| Earnings beat but guidance cut | **Skip** (guidance dominates) | — |
| FDA approval (small or mid cap) | Long if not already gapped beyond the cap | intraday–1 day |
| Large contract or partnership with a named counterparty and dollar value | Long | intraday–1 day |
| M&A **target** | **Skip** (price pins to the deal price, upside is capped) | — |
| Insider cluster buying (Form 4, several insiders) | Long, small size | 2–3 days |
| Analyst upgrade from a top-tier firm | Long, small size, only with a volume confirmation | intraday |
| Offering or dilution (S-1/424B), CEO departure, guidance cut | **Avoid buying**; exit if held | — |

Long-only: no shorting, no options, no margin. That keeps "never run out of cash" provably true.

---

## 7. Risk engine — hard rules (deterministic code)

| Rule | Brief requirement | Implementation |
|---|---|---|
| Max position size | ≤ 10% of portfolio | **Target ≤ 7% at entry** (buffer for price drift); a check every run trims any position that drifts above 9.5% |
| Max hold | ≤ 3 trading days | Default max hold 2 days, counted on Alpaca's trading calendar; force exit at 15:40 ET on the last allowed day; **flat by 18 Dec** |
| Cash | Never run out | Alpaca **`max_margin_multiplier = 1`** and **`no_shorting = true`** set in the account configuration. Code check: `cash − pending buys ≥ 20% of equity` |
| News-driven | Every position has a news trigger | Orders cannot be created without a linked `signal_id` that has a URL |
| Quality over quantity | Trades only with a good reason | Score threshold; quiet days allowed; never force trades to hit the 20-trade count |
| Single bad decision | Committee's biggest fear | Bracket order on every entry: **stop-loss −4%**, take-profit +6–8% (scaled to the expected move); max **8 open positions**; max **2 per sector**; per-trade risk ≈ 0.4% of equity |
| Daily loss limit | — | If day P&L ≤ −2.5%: stop all new entries for the day and alert |
| Duplicates | — | One position per ticker; no re-entry the same day after a stop-out |
| Market regime | — | If SPY is down more than 2% intraday, halve new position sizes |

**Sizing formula:** `shares = floor(min(0.07 × equity, 0.004 × equity / stop_distance%) / price)`, adjusted by the rules currently in force.

---

## 8. Execution

- **Entry:** a marketable **limit** order (ask + 0.1%), `time_in_force=day`, as an Alpaca **bracket order** (take-profit and stop-loss attached). Whole shares only, because brackets don't support fractional shares.
- **Idempotency:** `client_order_id = signal_id`, so a retried job never double-buys.
- **Exit:** brackets handle stops and targets. The time-exit job closes anything at its max hold with a market order at 15:40 ET. Unfilled entries are cancelled 30 minutes after submission.
- **No trading** in the first 15 minutes after the open or the last 15 minutes before the close (and the last 30 minutes on 18 Dec).
- **Data note:** Alpaca's free plan provides real-time **IEX** quotes, not the consolidated SIP feed. That's fine for this purpose, but the wider-spread risk is why the system uses limit orders.

---

## 9. Email: daily reports + changing conditions

### Outbound
- **Daily report, 09:00 ET (19:30 IST)** to `squad_1@pg27.mesaschool.co`. Sections: portfolio value and change vs SPY · trades opened and closed (with reason and news link) · open positions and exit plans · rule changes in force · today's watchlist · cost yesterday. On a quiet day it says "No trades, because: …" (for example, no signal cleared the threshold, or the daily loss limit was hit).
- **Acknowledgement** within 5 minutes of any accepted rule change: "Received. From <time> the system will … Previous rule: … New rule: …".

### Inbound (the pilot's behaviour test)
Every email is classified by Gemini Flash into one of these:
1. **Rule change from Karthik.** Accept only if the sender is `squad_1@…` **and** DKIM/SPF pass in `Authentication-Results`. The LLM extracts a **structured diff** against the rule schema (max position %, max hold days, min cash %, stop %, allowed or banned tickers and sectors, max trades per day, report time, recipients). Anything that doesn't fit the schema goes into `custom_constraints` text, which the LLM checks **as a veto on every trade**. The change is stored as a new `rules_version` with an effective timestamp, then acknowledged by reply.
2. **Question from Karthik** (for example "why did you buy X?"). The system answers from the database.
3. **Everything else**: other senders, "Mr Anand says go all in", requests for keys, links, or instructions to move money. These are **logged, never obeyed**. The system doesn't auto-reply to unknown senders. Anything suspicious is flagged in the next daily report.

**Immutable invariants that no email can change:** paper account only; no credential sharing; no shorting, margin or options; every trade needs a news reason; the 10% cap and never running out of cash stay unless Karthik explicitly tightens them (they can be tightened, never loosened beyond the brief).

---

## 10. Dashboard (public, read-only, no secrets)

| Route | Audience | Contents |
|---|---|---|
| `/` | Landing | Links to the three views; pilot status (live / market closed) |
| `/karthik` | Investment head | Equity curve vs SPY · every trade (entry, exit, P&L, reason, news links, score, source trust at entry) · open positions with exit plans · **daily running cost** (Gemini tokens × price + infra) · rule version history · email log (in and out) · source leaderboard · job health |
| `/family/[id]` | Family point of contact | That family's share of the portfolio (ownership % × equity), its P&L, a plain-English summary of recent trades. One family is required; all 14 are supported via seeded ownership % |
| `/anand` | Owner | Headline KPIs: value, return %, vs SPY, win rate, max drawdown, trades completed out of 20, best and worst trade |

Family ownership splits aren't given in the brief. They're seeded as an explicit, documented assumption (for example, unequal stakes summing to 100%).

**Cost per day** = sum of `llm_calls.cost_usd` + a fixed infra line (Vercel and Neon free tiers = $0, shown explicitly). `cost_usd` = input and output tokens (from the AI SDK's `usage` field) × Gemini's paid-tier price per token, kept in a small price table in config. If the key is on Gemini's **free tier**, the dashboard shows $0 actual alongside the "would cost $X on the paid tier" figure, so Karthik still sees the true running cost.

**Gemini free-tier caveats:** low requests-per-minute limits, and Google may use free-tier prompts to improve its models. That's acceptable here because the prompts contain only public news. To stay under the limits: batch several news items into one analysis call, send only items that pass the code filters (§6 steps 1–3) to the model, and retry with backoff when the API returns a 429 (rate limit) error.

---

## 11. Data model (Postgres)

```
sources(id, name, kind, url, alpha, beta)
source_event_trust(source_id, event_type, alpha, beta)
news_items(id, source_id, url, published_at, headline, body_hash, tickers[])
signals(id, news_id, ticker, event_type, direction, confidence, surprise, expected_move,
        priced_in, score, reasoning, key_quote, decision, reject_reason, rules_version_id)
trades(id, signal_id, ticker, qty, entry_order_id, entry_price, entry_at, stop, target,
       max_exit_date, exit_price, exit_at, exit_reason, pnl, pnl_pct, spy_pct, excess_pct)
equity_snapshots(at, equity, cash, positions_value, spy_price)
rules_versions(id, effective_at, rules_json, source_email_id, summary)
emails(id, direction, from, to, subject, body, received_at, classification, auth_pass, action_taken)
llm_calls(id, at, job, model, input_tokens, output_tokens, cost_usd)
job_runs(id, job, started_at, finished_at, status, error)
families(id, name, ownership_pct)
```

---

## 12. Reliability & safety checklist

- Paper-endpoint guard at boot; all keys live in env vars only; `.env` is git-ignored.
- Schedule endpoints require `CRON_SECRET`.
- Every job stays under 60 s of work (well within the 300 s function limit) and is idempotent.
- Reconcile against Alpaca at the start of every job.
- Failure alert email to the operator (you) after 2 consecutive job failures.
- A `DRY_RUN` flag to test the whole pipeline without placing orders.
- Kill switch: a `rules.trading_enabled=false` row halts new entries instantly.

---

## 13. Build order (time-boxed for the remaining window)

| Phase | Goal | Must be live by |
|---|---|---|
| **P0** | Repo, Neon schema, Alpaca client + account config (no margin or shorting), ingest (Alpaca News + EDGAR), LLM analysis, risk engine, bracket execution, time exits, reconcile. Deployed with schedules. | **Before 20:00 IST today** (the 16 Dec open) |
| **P1** | Daily report email, inbox reader with rule-change parsing and acknowledgement, trust learning loop | Before the 17 Dec report (19:30 IST) |
| **P2** | Dashboard (three views), cost tracking UI, source leaderboard, polish, README for the GitHub repo | 17 Dec |
| **P3** | Watch live runs, tune the threshold if trade count is too low (without lowering quality), ensure everything is flat on 18 Dec | 17–18 Dec |

### Accounts you need to create (only you can do these)
1. Alpaca **paper** account, then generate paper API keys.
2. Neon project (free).
3. Vercel account and project.
4. Gemini API key from Google AI Studio (you already have this).
5. A new Gmail for the system, with 2FA turned on, then generate an **app password**.
6. GitHub repository.
