export const usd = (v: number, digits = 2) =>
  `${v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

export const signedUsd = (v: number) => (v === 0 ? "$0.00" : `${v > 0 ? "+" : "−"}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

export const pct = (v: number, digits = 2) => `${v.toFixed(digits)}%`;

export const signedPct = (v: number, digits = 2) => {
  const r = Number(v.toFixed(digits));
  if (r === 0) return `${(0).toFixed(digits)}%`;
  return `${r > 0 ? "+" : "−"}${Math.abs(r).toFixed(digits)}%`;
};

/** "+" good, "−" bad, 0 neutral. Colour says good or bad; for money, up is good. */
export const tone = (v: number | null | undefined) => (v === null || v === undefined || Math.abs(v) < 0.005 ? "flat" : v > 0 ? "up" : "down");

export const ist = (iso: string, withDay = true) =>
  new Date(iso).toLocaleString("en-GB", {
    timeZone: "Asia/Kolkata",
    ...(withDay ? { day: "numeric", month: "short" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }) + " IST";

export const day = (isoDate: string) =>
  new Date(isoDate + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", weekday: "short", timeZone: "UTC" });

export const qty = (v: number) => v.toLocaleString("en-US");

export const EVENT_LABEL: Record<string, string> = {
  earnings_beat_raise: "Beat and raised guidance",
  earnings_beat: "Earnings beat",
  guidance_raise: "Raised guidance",
  fda_approval: "FDA approval",
  clinical_trial_positive: "Positive trial result",
  contract_win: "Contract win",
  partnership: "Partnership",
  insider_buying: "Insider buying",
  analyst_upgrade: "Analyst upgrade",
  buyback: "Buyback",
  acquirer: "Acquisition",
  other: "Other news",
};

export const SOURCE_LABEL: Record<string, string> = {
  "sec-edgar": "SEC filing",
  "alpaca-benzinga": "Benzinga",
  globenewswire: "GlobeNewswire",
  prnewswire: "PR Newswire",
  businesswire: "Business Wire",
  fda: "FDA",
};
