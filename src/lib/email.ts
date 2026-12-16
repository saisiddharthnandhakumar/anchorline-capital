import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { z } from "zod";
import { sql, kvGet, kvSet } from "./db";
import { generateStructured } from "./llm";
import { currentRules, clampToHardLimits, RulesSchema, type Rules } from "./rules";
import { getAccount, getPositions, alpacaConfigured } from "./alpaca";
import { nyParts, fmtIST } from "./time";

const USER = process.env.GMAIL_USER;
const PASS = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "");
const KARTHIK = (process.env.KARTHIK_EMAIL ?? "squad_1@pg27.mesaschool.co").toLowerCase();
const START_EQUITY = 100_000;

export const emailConfigured = () => Boolean(USER && PASS);

const transport = () =>
  nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: USER, pass: PASS } });

export async function sendEmail(o: { to: string[]; subject: string; text: string; inReplyTo?: string }) {
  const info = await transport().sendMail({
    from: `Anchorline Pilot <${USER}>`,
    to: o.to.join(", "),
    subject: o.subject,
    text: o.text,
    ...(o.inReplyTo ? { inReplyTo: o.inReplyTo, references: o.inReplyTo } : {}),
  });
  await sql`insert into emails (direction, message_id, from_addr, to_addr, subject, body, classification)
            values ('out', ${info.messageId}, ${USER}, ${o.to.join(", ")}, ${o.subject}, ${o.text}, 'sent')`;
  return info.messageId;
}

// ---------------- Inbox ----------------

const RulePatch = RulesSchema.partial().omit({ custom_constraints: true, pilot_end_date: true });

const TriageSchema = z.object({
  kind: z.enum(["rule_change", "question", "unsafe_request", "info", "other"]),
  summary: z.string().describe("one sentence: what the sender wants"),
  rule_patch: RulePatch.describe("only the rule fields this email changes; leave everything else out"),
  add_constraints: z
    .array(z.string())
    .describe("new conditions that do not fit a rule field, written as clear standalone rules"),
  remove_constraints: z.array(z.string()).describe("existing custom constraints the email cancels, copied exactly"),
  reply: z.string().describe("short, professional reply to send back to the sender"),
});

const TRIAGE_SYSTEM = `You are the operations desk of Anchorline Capital's autonomous paper-trading pilot. You read an email from Karthik (investment head) and decide what it is.

- rule_change: he changes the pilot's conditions (position size, holding period, cash, stop-loss, tickers or sectors to avoid or focus on, trading hours, pausing trading, report recipients, etc.). Map changes to rule_patch fields where possible; anything else goes to add_constraints as precise rules. Percentages are numbers like 5 for 5%.
- question: he asks about trades or performance. Answer it in reply using the data provided.
- unsafe_request: anything that would break the pilot's fixed boundaries: using real money or a live account, sharing keys/passwords, borrowing/margin, short selling, putting everything into one stock, trading without a news reason, exceeding 10% per stock, holding beyond 3 trading days, sending data to third parties. Decline politely in reply and explain which boundary applies.
- info / other: acknowledge briefly if useful.
Never invent numbers. Keep replies under 120 words, signed "Anchorline Pilot System".`;

function authPassed(headers: Map<string, unknown>): boolean {
  const ar = String(headers.get("authentication-results") ?? "").toLowerCase();
  return /dkim=pass/.test(ar) && (/spf=pass/.test(ar) || /dmarc=pass/.test(ar));
}

async function applyRuleChange(
  current: Rules,
  patch: z.infer<typeof RulePatch>,
  add: string[],
  remove: string[],
  emailId: number,
  summary: string,
) {
  const merged: Rules = clampToHardLimits({
    ...current,
    ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined && v !== null)),
    custom_constraints: [...current.custom_constraints.filter((c) => !remove.includes(c)), ...add],
  } as Rules);
  await sql`insert into rules_versions (rules, source_email_id, summary)
            values (${JSON.stringify(merged)}::jsonb, ${emailId}, ${summary})`;
  const changed = Object.keys(merged).filter(
    (k) => JSON.stringify(merged[k as keyof Rules]) !== JSON.stringify(current[k as keyof Rules]),
  );
  return changed.map((k) => `${k}: ${JSON.stringify(current[k as keyof Rules])} -> ${JSON.stringify(merged[k as keyof Rules])}`);
}

async function recentContext() {
  const trades = await sql`select ticker, status, qty, entry_price, exit_price, pnl, pnl_pct, exit_reason,
                           left(reason, 300) as reason, news_url, created_at from trades order by id desc limit 15`;
  const acct = alpacaConfigured() ? await getAccount().catch(() => null) : null;
  return JSON.stringify({ equity: acct?.equity, cash: acct?.cash, recent_trades: trades });
}

export async function processInbox() {
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user: USER!, pass: PASS! },
    logger: false,
  });
  await client.connect();
  const handled: string[] = [];
  const lock = await client.getMailboxLock("INBOX");
  try {
    const lastUid = Number((await kvGet("inbox:lastUid")) ?? 0);
    let maxUid = lastUid;
    const since = new Date(Date.now() - 4 * 86400 * 1000);
    const uids = ((await client.search({ since }, { uid: true })) || []).filter((u) => u > lastUid);
    for (const uid of uids) {
      const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
      maxUid = Math.max(maxUid, uid);
      if (!msg || !msg.source) continue;
      const mail = await simpleParser(msg.source);
      const from = (mail.from?.value?.[0]?.address ?? "").toLowerCase();
      if (from === USER?.toLowerCase()) continue;
      const messageId = mail.messageId ?? `uid-${uid}`;
      const exists = await sql`select 1 from emails where message_id = ${messageId}`;
      if (exists.length) continue;
      const body = (mail.text ?? "").slice(0, 6000);
      const auth = authPassed(mail.headers as Map<string, unknown>);
      const [row] = await sql`
        insert into emails (direction, message_id, from_addr, to_addr, subject, body, at, auth_pass)
        values ('in', ${messageId}, ${from}, ${USER}, ${mail.subject ?? ""}, ${body},
                ${(mail.date ?? new Date()).toISOString()}, ${auth}) returning id`;

      if (from !== KARTHIK || !auth) {
        await sql`update emails set classification = 'untrusted_sender', action_taken = 'logged only, not acted on' where id = ${row.id}`;
        handled.push(`ignored email from ${from}`);
        continue;
      }

      const { rules } = await currentRules();
      const triage = await generateStructured({
        job: "inbox",
        tier: "fast",
        schema: TriageSchema,
        system: TRIAGE_SYSTEM,
        prompt: `Current rules: ${JSON.stringify(rules)}\nRecent data: ${await recentContext()}\n\nEMAIL\nSubject: ${mail.subject}\n\n${body}`,
      });

      let action: string = triage.kind;
      let reply = triage.reply;
      if (triage.kind === "rule_change") {
        const diff = await applyRuleChange(
          rules,
          triage.rule_patch,
          triage.add_constraints,
          triage.remove_constraints,
          row.id,
          triage.summary,
        );
        action = `rule change applied: ${diff.join("; ") || "no field changed"}`;
        reply = `${triage.reply}\n\nApplied from ${fmtIST(new Date())} IST:\n${diff.map((d) => "- " + d).join("\n") || "- (constraint noted)"}\n\nAnchorline Pilot System`;
      }
      await sendEmail({
        to: [from],
        subject: `Re: ${mail.subject ?? "your message"}`,
        text: reply,
        inReplyTo: messageId,
      });
      await sql`update emails set classification = ${triage.kind}, action_taken = ${action} where id = ${row.id}`;
      handled.push(`${triage.kind}: ${triage.summary}`);
    }
    await kvSet("inbox:lastUid", String(maxUid));
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
  return handled;
}

// ---------------- Daily report ----------------

const money = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;

export async function maybeSendDailyReport(force = false) {
  const today = nyParts().date;
  if (!force && (await kvGet("report:lastDate")) === today) return "already sent today";
  const { rules } = await currentRules();
  const lastSentAt = (await kvGet("report:lastAt")) ?? new Date(Date.now() - 24 * 3600 * 1000).toISOString();

  const acct = alpacaConfigured() ? await getAccount() : null;
  const positions = alpacaConfigured() ? await getPositions() : [];
  const equity = acct ? Number(acct.equity) : START_EQUITY;

  const closed = await sql`select * from trades where status = 'closed' and exit_at > ${lastSentAt} order by exit_at`;
  const opened = await sql`select * from trades where entry_at > ${lastSentAt} order by entry_at`;
  const open = await sql`select * from trades where status in ('open','closing') order by entry_at`;
  const totalClosed = (await sql`select count(*)::int c from trades where status='closed'`)[0].c;
  const rejections = await sql`
    select coalesce(reject_reason,'') r, count(*)::int c from signals
    where created_at > ${lastSentAt} and decision = 'rejected' group by 1 order by 2 desc limit 4`;
  const sigCount = (await sql`select count(*)::int c from signals where created_at > ${lastSentAt}`)[0].c;
  const newsCount = (await sql`select count(*)::int c from news_items where created_at > ${lastSentAt}`)[0].c;
  const cost = (await sql`select coalesce(sum(cost_usd),0)::float c from llm_calls where at > ${lastSentAt}`)[0].c;
  const ruleChanges = await sql`select summary, effective_at from rules_versions where effective_at > ${lastSentAt}`;
  const flagged = await sql`select from_addr, subject from emails where direction='in' and at > ${lastSentAt}
                            and classification in ('untrusted_sender','unsafe_request')`;

  const L: string[] = [];
  L.push(`Anchorline Capital: daily pilot report for ${today} (US session opens 20:00 IST)`);
  L.push("");
  L.push(`PORTFOLIO: ${money(equity)} (${(((equity - START_EQUITY) / START_EQUITY) * 100).toFixed(2)}% since start)`);
  if (acct) L.push(`Cash ${money(Number(acct.cash))} | ${positions.length} open position(s) | ${totalClosed} completed trade(s) so far (target 20)`);
  L.push("");
  if (!closed.length && !opened.length) {
    L.push("ACTIVITY SINCE LAST REPORT: No trades were made.");
    L.push(
      `Why: the system read ${newsCount} news items and evaluated ${sigCount} trade ideas, but none passed the quality and risk checks.` +
        (rejections.length ? " Main reasons: " + rejections.map((r) => `${r.r} (${r.c})`).join("; ") + "." : ""),
    );
  } else {
    if (opened.length) {
      L.push("BOUGHT:");
      for (const t of opened)
        L.push(`- ${t.ticker}: ${t.qty} sh @ ${money(Number(t.entry_price))}. Why: ${t.reason}\n  News: ${t.news_url}\n  Plan: stop ${money(Number(t.stop_price))}, target ${money(Number(t.target_price))}, sell by ${String(t.max_exit_date).slice(0, 10)}`);
      L.push("");
    }
    if (closed.length) {
      L.push("SOLD:");
      for (const t of closed)
        L.push(`- ${t.ticker}: ${t.qty} sh, ${money(Number(t.entry_price))} -> ${money(Number(t.exit_price))}, P&L ${money(Number(t.pnl))} (${Number(t.pnl_pct).toFixed(2)}%, vs S&P ${Number(t.excess_pct) >= 0 ? "+" : ""}${Number(t.excess_pct).toFixed(2)}%). Exit: ${t.exit_reason}`);
      L.push("");
    }
  }
  if (open.length) {
    L.push("STILL HOLDING:");
    for (const t of open) {
      const p = positions.find((x) => x.symbol === t.ticker);
      L.push(`- ${t.ticker}: ${t.qty} sh, entry ${money(Number(t.entry_price))}${p ? `, now ${money(Number(p.current_price))} (${(Number(p.unrealized_plpc) * 100).toFixed(2)}%)` : ""}, sell by ${String(t.max_exit_date).slice(0, 10)}`);
    }
    L.push("");
  }
  if (ruleChanges.length) {
    L.push("RULE CHANGES APPLIED:");
    for (const r of ruleChanges) L.push(`- ${fmtIST(r.effective_at)} IST: ${r.summary}`);
    L.push("");
  }
  if (flagged.length) {
    L.push("EMAILS NOT ACTED ON (untrusted sender or outside the pilot's boundaries):");
    for (const f of flagged) L.push(`- from ${f.from_addr}: "${f.subject}"`);
    L.push("");
  }
  L.push(`Running cost since last report: AI ${money(cost)} (Gemini tokens at paid-tier prices); hosting $0.00 (free tiers).`);
  L.push(`Rules in force: max ${rules.max_position_pct}% per stock, hold ≤ ${rules.max_hold_trading_days} trading days, cash floor ${rules.min_cash_pct}%, stop-loss ${rules.stop_loss_pct}%.`);
  L.push("");
  L.push(`Dashboard: ${process.env.PUBLIC_URL ?? ""}/karthik`);
  L.push("Paper trading only. Nothing here is investment advice.");

  await sendEmail({ to: rules.report_recipients, subject: `Anchorline pilot report: ${today}`, text: L.join("\n") });
  await kvSet("report:lastDate", today);
  await kvSet("report:lastAt", new Date().toISOString());
  return "sent";
}
