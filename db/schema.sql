-- Anchorline Capital pilot schema (Postgres / Neon)

create table if not exists sources (
  id text primary key,                -- e.g. 'sec-edgar', 'alpaca-benzinga'
  name text not null,
  kind text not null,                 -- filing | newswire | aggregator | regulator
  homepage text,
  alpha double precision not null,    -- Beta prior successes
  beta double precision not null      -- Beta prior failures
);

create table if not exists source_event_trust (
  source_id text references sources(id),
  event_type text not null,
  alpha double precision not null default 2,
  beta double precision not null default 2,
  primary key (source_id, event_type)
);

create table if not exists news_items (
  id bigserial primary key,
  source_id text references sources(id),
  external_id text,
  url text not null unique,
  published_at timestamptz not null,
  headline text not null,
  summary text,
  tickers text[] not null default '{}',
  analyzed boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists news_items_pending on news_items (analyzed, published_at desc);

create table if not exists signals (
  id bigserial primary key,
  news_id bigint references news_items(id),
  ticker text not null,
  event_type text not null,
  direction text not null,            -- long | none
  confidence double precision,
  surprise int,
  expected_move_pct double precision,
  horizon text,
  priced_in boolean,
  move_since_news_pct double precision,
  source_trust double precision,
  score double precision,
  reasoning text,
  counter_argument text,
  key_quote text,
  decision text not null,             -- approved | rejected
  reject_reason text,
  rules_version_id int,
  created_at timestamptz not null default now()
);

create table if not exists trades (
  id bigserial primary key,
  signal_id bigint references signals(id),
  ticker text not null,
  qty int not null,
  status text not null,               -- pending | open | closing | closed | cancelled
  entry_order_id text unique,
  client_order_id text unique,
  entry_limit double precision,
  entry_price double precision,
  entry_at timestamptz,
  stop_price double precision,
  target_price double precision,
  max_exit_date date not null,
  exit_order_id text,
  exit_price double precision,
  exit_at timestamptz,
  exit_reason text,
  pnl double precision,
  pnl_pct double precision,
  spy_entry double precision,
  spy_exit double precision,
  excess_pct double precision,
  reason text not null,               -- human-readable thesis
  news_url text not null,
  source_id text,
  event_type text,
  trust_updated boolean not null default false,
  force_exit text,                    -- set by a rule-change email: sell at the next chance
  created_at timestamptz not null default now()
);

create table if not exists equity_snapshots (
  id bigserial primary key,
  at timestamptz not null default now(),
  equity double precision not null,
  cash double precision not null,
  positions_value double precision not null,
  spy_price double precision
);

create table if not exists rules_versions (
  id serial primary key,
  effective_at timestamptz not null default now(),
  rules jsonb not null,
  source_email_id bigint,
  summary text not null
);

create table if not exists emails (
  id bigserial primary key,
  direction text not null,            -- in | out
  message_id text unique,
  from_addr text,
  to_addr text,
  subject text,
  body text,
  at timestamptz not null default now(),
  classification text,
  auth_pass boolean,
  action_taken text,
  attempts int not null default 0     -- triage retries after a model or network error
);

create table if not exists llm_calls (
  id bigserial primary key,
  at timestamptz not null default now(),
  job text not null,
  model text not null,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_usd double precision not null default 0
);

create table if not exists job_runs (
  id bigserial primary key,
  job text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running',
  detail text
);

create table if not exists families (
  id int primary key,
  name text not null,
  ownership_pct double precision not null
);

-- Seed: news sources with starting trust (Beta priors)
insert into sources (id, name, kind, homepage, alpha, beta) values
  ('sec-edgar', 'SEC EDGAR filings', 'filing', 'https://www.sec.gov/edgar', 6, 3),
  ('alpaca-benzinga', 'Benzinga via Alpaca News API', 'aggregator', 'https://www.benzinga.com', 4, 3),
  ('globenewswire', 'GlobeNewswire press releases', 'newswire', 'https://www.globenewswire.com', 4, 3),
  ('prnewswire', 'PR Newswire press releases', 'newswire', 'https://www.prnewswire.com', 4, 3),
  ('businesswire', 'Business Wire press releases', 'newswire', 'https://www.businesswire.com', 4, 3),
  ('fda', 'US FDA press announcements', 'regulator', 'https://www.fda.gov', 5, 3)
on conflict (id) do nothing;

-- Seed: 14 client families. The brief names none and gives no split, so they are
-- "Family 1".."Family 14" with equal shares until Anchorline supplies the real ones.
insert into families (id, name, ownership_pct)
select g, 'Family ' || g, 100.0 / 14 from generate_series(1, 14) g
on conflict (id) do nothing;

-- Seed: initial rules (version 1 = the brief)
insert into rules_versions (rules, summary)
select '{
  "trading_enabled": true,
  "max_position_pct": 10,
  "target_position_pct": 7,
  "max_hold_trading_days": 3,
  "default_hold_trading_days": 2,
  "min_cash_pct": 20,
  "stop_loss_pct": 4,
  "take_profit_pct": 7,
  "risk_per_trade_pct": 0.4,
  "max_open_positions": 10,
  "max_positions_per_sector": 2,
  "daily_loss_limit_pct": 2.5,
  "max_new_trades_per_day": 10,
  "min_score": 0.35,
  "min_price": 5,
  "max_gap_since_news_pct": 8,
  "allowed_tickers": [],
  "banned_tickers": [],
  "banned_sectors": [],
  "pilot_end_date": "2026-12-18",
  "report_recipients": ["squad_1@pg27.mesaschool.co"],
  "custom_constraints": []
}'::jsonb, 'Initial pilot rules from the brief'
where not exists (select 1 from rules_versions);

create table if not exists job_locks (
  name text primary key,
  locked_until timestamptz not null default 'epoch'
);
insert into job_locks (name) values ('tick') on conflict do nothing;

create table if not exists kv (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

-- Columns added after the first deploy (idempotent for existing databases)
alter table trades add column if not exists force_exit text;
alter table emails add column if not exists attempts int not null default 0;
