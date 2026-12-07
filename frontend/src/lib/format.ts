export const TZ = "Asia/Kolkata";
let tz = TZ;
export function setTimezone(t: string) {
  if (t) tz = t;
}

function d(v: string | Date | null | undefined) {
  if (!v) return null;
  const x = typeof v === "string" ? new Date(v) : v;
  return isNaN(x.getTime()) ? null : x;
}

export const fmtDateTime = (v?: string | Date | null) =>
  d(v)?.toLocaleString("en-IN", { timeZone: tz, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) ?? "—";
export const fmtDate = (v?: string | Date | null) => {
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, dd] = v.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString("en-IN", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" });
  }
  return d(v)?.toLocaleDateString("en-IN", { timeZone: tz, day: "2-digit", month: "short", year: "numeric" }) ?? "—";
};
export const fmtTime = (v?: string | Date | null) => d(v)?.toLocaleTimeString("en-IN", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }) ?? "—";
export const fmtShort = (v?: string | Date | null) =>
  d(v)?.toLocaleString("en-IN", { timeZone: tz, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }) ?? "—";

export function relTime(v?: string | null) {
  const x = d(v);
  if (!x) return "";
  const s = Math.round((Date.now() - x.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return fmtDate(x);
}

export function minutesLabel(m?: number | null) {
  if (m === null || m === undefined) return "—";
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

/** Parts of "now" in the app timezone, for defaulting date/time inputs. */
export function nowParts(offsetMin = 0) {
  const x = new Date(Date.now() + offsetMin * 60000);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(x);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${g("year")}-${g("month")}-${g("day")}`, time: `${g("hour") === "24" ? "00" : g("hour")}:${g("minute")}` };
}

/** Offset of the app timezone (e.g. "+05:30") for a given local date. */
function tzOffset(date: string) {
  const probe = new Date(`${date}T12:00:00Z`);
  const s = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" }).formatToParts(probe).find((p) => p.type === "timeZoneName")?.value ?? "GMT+05:30";
  const m = s.match(/GMT([+-]\d{2}):?(\d{2})?/);
  return m ? `${m[1]}:${m[2] ?? "00"}` : "+00:00";
}

/** Combine a local date + time (in the app timezone) into an ISO string with offset. */
export function toIso(date: string, time: string) {
  if (!date || !time) return "";
  return `${date}T${time}:00${tzOffset(date)}`;
}

export function isoToLocalParts(iso?: string | null) {
  const x = d(iso);
  if (!x) return { date: "", time: "" };
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(x);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${g("year")}-${g("month")}-${g("day")}`, time: `${g("hour") === "24" ? "00" : g("hour")}:${g("minute")}` };
}

export function durationBetween(sd: string, st: string, ed: string, et: string) {
  const a = toIso(sd, st), b = toIso(ed, et);
  if (!a || !b) return null;
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000);
}

export const num = (v: any, digits = 2) => (v === null || v === undefined || v === "" ? "—" : Number(v).toFixed(digits).replace(/\.?0+$/, ""));
