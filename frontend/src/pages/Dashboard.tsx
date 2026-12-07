import { useQuery } from "@tanstack/react-query";
import { AlertOctagon, AlertTriangle, BatteryCharging, CalendarClock, Info, Package, Plane, PlaneTakeoff, UserCheck, Zap } from "lucide-react";
import { Link } from "react-router-dom";
import { Badge, Button, Card, CardHeader, Empty, ErrorBox, PageHeader, Spinner, Stat } from "@/components/ui";
import { get } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { fmtDateTime, fmtTime, minutesLabel } from "@/lib/format";

const STATE_ORDER = ["available", "booked", "in_use", "charging", "under_maintenance", "under_inspection", "restricted"];
const STATE_LABEL: Record<string, string> = { available: "Available", booked: "Booked", in_use: "In use", charging: "Charging", under_maintenance: "Maintenance", under_inspection: "Inspection", restricted: "Restricted" };
const STATE_DOT: Record<string, string> = { available: "bg-emerald-500", booked: "bg-blue-500", in_use: "bg-violet-500", charging: "bg-amber-400", under_maintenance: "bg-amber-500", under_inspection: "bg-amber-500", restricted: "bg-red-500" };

export default function Dashboard() {
  const me = useMe();
  const { data, isLoading, error } = useQuery({ queryKey: ["dashboard"], queryFn: () => get<any>("/dashboard"), refetchInterval: 60_000 });
  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  const s = data.stats, a = data.activity, b = data.bookings;

  return (
    <div className="space-y-4">
      <PageHeader title={`Good ${greeting()}, ${me.full_name.split(" ")[0]}`} sub={`Fleet status as of ${fmtDateTime(data.generated_at)}`}
        actions={<>
          <Button to="/updates?new=flight" variant="secondary" size="sm"><PlaneTakeoff className="h-4 w-4" />Flight report</Button>
          <Button to="/charging?new=1" variant="secondary" size="sm"><Zap className="h-4 w-4" />Charging entry</Button>
          <Button to="/bookings/new" variant="primary" size="sm"><CalendarClock className="h-4 w-4" />New booking</Button>
        </>} />

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-7">
        <Stat label="Registered drones" value={s.drones_total} to="/assets" />
        <Stat label="Drones available" value={s.drones_available} tone="good" to="/assets?state=available" />
        <Stat label="Drones booked / in use" value={s.drones_booked} to="/assets?state=booked,in_use" />
        <Stat label="Under maintenance" value={s.drones_maintenance} tone={s.drones_maintenance ? "warn" : "default"} to="/assets?status=under_maintenance" />
        <Stat label="Flights today" value={s.flights_today} sub={`${s.flight_hours_today} h flown`} to="/updates?date=today" />
        <Stat label="Pending bookings" value={s.pending_bookings} tone={s.pending_bookings ? "warn" : "default"} to="/bookings?tab=queue" />
        <Stat label="Pending reports" value={s.pending_reports} sub="unverified / missing" tone={s.pending_reports ? "warn" : "default"} to="/updates?verification=submitted" />
        <Stat label="Registered batteries" value={s.batteries_total} to="/assets?section=batteries" />
        <Stat label="Batteries ready" value={s.batteries_ready} tone="good" to="/assets?section=batteries&state=available" />
        <Stat label="Batteries charging" value={s.batteries_charging} to="/charging" />
        <Stat label="Batteries reserved" value={s.batteries_reserved} to="/assets?section=batteries&state=booked,in_use" />
        <Stat label="Need inspection" value={s.batteries_inspection} tone={s.batteries_inspection ? "danger" : "default"} to="/charging?tab=inspections" />
        <Stat label="Flying hours today" value={s.flight_hours_today} to="/reports" />
        <Stat label="Unresolved issues" value={a.unresolved_issues} tone={a.unresolved_issues ? "danger" : "default"} to="/updates?tab=issues" />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Bookings" icon={<CalendarClock className="h-4 w-4 text-muted" />} sub={`${a.bookings_today} today · ${b.pending_count} pending`} actions={<Button size="sm" variant="ghost" to="/bookings?tab=calendar">Calendar</Button>} />
          <div className="grid divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
            <BookingList title="Today's schedule" rows={b.today} empty="No bookings today" />
            <BookingList title="Tomorrow (confirmed)" rows={b.tomorrow_confirmed} empty="No confirmed bookings tomorrow" />
          </div>
          <div className="grid divide-y divide-line border-t border-line md:grid-cols-2 md:divide-x md:divide-y-0">
            <BookingList title="Awaiting reviewer assignment" rows={b.awaiting_assignment} empty="None" showReviewer />
            <BookingList title="Awaiting approval" rows={b.awaiting_approval} empty="None" showReviewer />
          </div>
        </Card>

        <Card>
          <CardHeader title="Alerts" icon={<AlertTriangle className="h-4 w-4 text-muted" />} sub={`${data.alerts.length} item(s) need attention`} />
          <div className="max-h-[420px] divide-y divide-line overflow-y-auto">
            {data.alerts.length === 0 && <Empty title="No alerts" sub="Nothing needs attention right now." />}
            {data.alerts.map((al: any, i: number) => (
              <Link key={i} to={al.link} className="flex items-start gap-2.5 px-4 py-2.5 hover:bg-canvas">
                <AlertIcon level={al.level} />
                <span className="text-[13px] leading-snug">{al.text}</span>
              </Link>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card>
          <CardHeader title="Today's activity" icon={<UserCheck className="h-4 w-4 text-muted" />} />
          <div className="grid grid-cols-2 gap-px bg-line">
            {[
              ["Bookings today", a.bookings_today, "/bookings?tab=calendar"], ["Flights completed", a.flights_completed, "/updates?date=today"],
              ["Drones used", a.drones_used, "/updates?date=today"], ["Batteries used", a.batteries_used, "/updates?date=today"],
              ["Charging sessions", a.charging_sessions, "/charging"], ["Total flight time", minutesLabel(a.flight_minutes), "/updates?date=today"],
              ["Unresolved issues", a.unresolved_issues, "/updates?tab=issues"], ["Pending reports", a.pending_reports, "/updates?verification=submitted"],
            ].map(([k, v, to]) => (
              <Link key={k as string} to={to as string} className="bg-white px-4 py-3 hover:bg-canvas">
                <div className="text-[12px] text-muted">{k}</div><div className="text-[17px] font-semibold">{v}</div>
              </Link>
            ))}
          </div>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Fleet availability" icon={<Package className="h-4 w-4 text-muted" />} sub="Live state: recorded condition status and booking availability are tracked separately" actions={<Button size="sm" variant="ghost" to="/assets">View fleet</Button>} />
          <div className="space-y-4 p-4">
            <FleetStrip title="Drones" icon={<Plane className="h-4 w-4" />} items={data.fleet.drones} base="/assets/drones" />
            <FleetStrip title="Batteries" icon={<BatteryCharging className="h-4 w-4" />} items={data.fleet.batteries} base="/assets/batteries" />
            <div className="flex flex-wrap gap-3 text-[12px] text-muted">
              {STATE_ORDER.map((k) => <span key={k} className="flex items-center gap-1.5"><span className={cn("h-2.5 w-2.5 rounded-sm", STATE_DOT[k])} />{STATE_LABEL[k]}</span>)}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}

function AlertIcon({ level }: { level: string }) {
  if (level === "critical") return <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />;
  if (level === "action") return <UserCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" />;
  if (level === "warning") return <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />;
  return <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />;
}

function BookingList({ title, rows, empty, showReviewer }: { title: string; rows: any[]; empty: string; showReviewer?: boolean }) {
  return (
    <div className="p-3">
      <div className="mb-1.5 px-1 text-[12px] font-medium uppercase tracking-wide text-muted">{title}</div>
      {rows.length === 0 && <div className="px-1 py-2 text-[13px] text-muted">{empty}</div>}
      <div className="space-y-1">
        {rows.map((r) => (
          <Link key={r.id} to={`/bookings/${r.id}`} className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-canvas">
            <div className="min-w-0">
              <div className="truncate text-[13.5px] font-medium">{fmtTime(r.start_at)}–{fmtTime(r.end_at)} · {r.drone}</div>
              <div className="truncate text-[12px] text-muted">{r.booking_code} · {r.responsible}{showReviewer ? ` · reviewer: ${r.reviewer ?? "unassigned"}` : ""}</div>
            </div>
            <Badge status={r.status} label={r.status_label} />
          </Link>
        ))}
      </div>
    </div>
  );
}

function FleetStrip({ title, icon, items, base }: { title: string; icon: React.ReactNode; items: any[]; base: string }) {
  const counts = items.reduce((m: Record<string, number>, i) => ({ ...m, [i.state]: (m[i.state] ?? 0) + 1 }), {});
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-2 text-[13px] font-medium">{icon}{title}<span className="text-muted">· {items.length}</span>
        <span className="ml-auto hidden gap-2 text-[12px] font-normal text-muted sm:flex">
          {Object.entries(counts).map(([k, v]) => <span key={k}>{STATE_LABEL[k] ?? k}: {v as number}</span>)}
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {items.map((i) => (
          <Link key={i.id} to={`${base}/${i.id}`} title={`${i.code} ${i.name ?? ""} – ${i.label}${i.booking ? ` (${i.booking})` : ""}`}
            className="flex items-center gap-1.5 rounded border border-line bg-white px-2 py-1 text-[12px] hover:border-accent">
            <span className={cn("h-2 w-2 rounded-full", STATE_DOT[i.state] ?? "bg-slate-400")} />{i.code}
          </Link>
        ))}
      </div>
    </div>
  );
}
