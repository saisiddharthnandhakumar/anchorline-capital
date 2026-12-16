/** Market-time helpers. All trading logic runs on New York time. */

const NY = "America/New_York";

export function nyParts(d = new Date()) {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: NY,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const hour = Number(p.hour) % 24;
  return {
    date: `${p.year}-${p.month}-${p.day}`, // YYYY-MM-DD in New York
    minutes: hour * 60 + Number(p.minute), // minutes since NY midnight
  };
}

export const hm = (h: number, m = 0) => h * 60 + m;

export function fmtIST(d: Date | string) {
  return new Date(d).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function fmtNY(d: Date | string) {
  return new Date(d).toLocaleString("en-US", {
    timeZone: NY,
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
