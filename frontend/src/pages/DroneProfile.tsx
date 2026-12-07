import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CalendarPlus, ClipboardCheck, Pencil, PlaneTakeoff, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Attachments, DRONE_STATUS, DroneForm, StatusChange } from "@/components/forms";
import { ChangeHistory, ConditionSummary, Timeline } from "@/components/shared";
import { Badge, Button, Card, CardHeader, ErrorBox, KV, Notice, Spinner, Stat } from "@/components/ui";
import { IssueInspectionForm } from "@/pages/DroneUpdates";
import { get } from "@/lib/api";
import { fmtDate, fmtShort } from "@/lib/format";

export default function DroneProfile() {
  const { id } = useParams();
  const { data, isLoading, error } = useQuery({ queryKey: ["drone-profile", id], queryFn: () => get<any>(`/drones/${id}/profile`) });
  const [edit, setEdit] = useState(false);
  const [status, setStatus] = useState(false);
  const [report, setReport] = useState<"" | "issue" | "inspection" | "maintenance">("");
  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  const d = data.drone, u = data.usage;

  return (
    <div className="space-y-4">
      <Link to="/assets" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" />Assets</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold">{d.drone_id}</h1><span className="text-[18px] text-muted">{d.name}</span>
            <Badge status={data.live.state} label={data.live.label} />
            {d.status !== "available" && d.status_reason && <span className="text-[12.5px] text-muted">({d.status_reason})</span>}
          </div>
          <div className="text-[13px] text-muted">{d.category_name} · {[d.manufacturer, d.model].filter(Boolean).join(" ") || "Manufacturer/model not recorded"}{d.serial_number && ` · S/N ${d.serial_number}`}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" to={`/bookings/new?drone=${d.id}&category=${d.category}`} variant="primary" disabled={data.blockers.length > 0}><CalendarPlus className="h-4 w-4" />Book</Button>
          <Button size="sm" to={`/updates?new=flight&drone=${d.id}`}><PlaneTakeoff className="h-4 w-4" />Flight report</Button>
          <Button size="sm" onClick={() => setReport("issue")}><ShieldAlert className="h-4 w-4" />Report issue</Button>
          <Button size="sm" onClick={() => setReport("inspection")}><ClipboardCheck className="h-4 w-4" />Inspection</Button>
          <Button size="sm" onClick={() => setStatus(true)}>Change status</Button>
          <Button size="sm" variant="ghost" onClick={() => setEdit(true)}><Pencil className="h-4 w-4" />Edit</Button>
        </div>
      </div>
      {data.blockers.length > 0 && <Notice tone="danger">Cannot be booked: {data.blockers.join("; ")}.</Notice>}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
        <Stat label="Total flights" value={u.total_flights} />
        <Stat label="Total flying hours" value={u.total_hours} />
        <Stat label="Average flight" value={u.average_minutes ? `${u.average_minutes} min` : "—"} />
        <Stat label="Last 7 days" value={`${u.last_7d.flights} flights`} sub={`${u.last_7d.hours} h`} />
        <Stat label="Last 30 days" value={`${u.last_30d.flights} flights`} sub={`${u.last_30d.hours} h`} />
        <Stat label="Last 90 days" value={`${u.last_90d.flights} flights`} sub={`${u.last_90d.hours} h`} />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card><CardHeader title="Latest operational condition" /><div className="p-4"><ConditionSummary c={data.condition} /></div></Card>
          <Card><CardHeader title="History" sub="Flights, personnel, batteries, issues, inspections and corrective actions" /><div className="p-4"><Timeline items={data.timeline} /></div></Card>
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Basic information" />
            <div className="p-4">
              <KV cols={1} items={[["Registered", `${fmtDate(d.registration_date)} by ${d.registered_by?.full_name ?? "—"}`], ["Initial condition", d.initial_condition.replace(/_/g, " ")],
                ["Next inspection due", fmtDate(d.next_inspection_due)], ["Remarks", d.remarks]]} />
              {Object.keys(d.specifications ?? {}).length > 0 && (
                <div className="mt-3 border-t border-line pt-3">
                  <div className="mb-1.5 text-[12px] font-medium uppercase tracking-wide text-muted">Specifications</div>
                  <KV cols={1} items={Object.entries(d.specifications) as [string, string][]} />
                </div>
              )}
            </div>
          </Card>
          <Card>
            <CardHeader title="Upcoming bookings" />
            <div className="divide-y divide-line">
              {data.upcoming_bookings.length === 0 && <p className="px-4 py-3 text-[13px] text-muted">No upcoming bookings.</p>}
              {data.upcoming_bookings.map((b: any) => (
                <Link key={b.id} to={`/bookings/${b.id}`} className="flex items-center justify-between gap-2 px-4 py-2 hover:bg-canvas">
                  <div><div className="text-[13.5px] font-medium">{fmtShort(b.start_at)} – {fmtShort(b.end_at)}</div><div className="text-[12px] text-muted">{b.booking_code} · {b.responsible}</div></div>
                  <Badge status={b.status} label={b.status_label} />
                </Link>
              ))}
            </div>
          </Card>
          <Card>
            <CardHeader title="Batteries" />
            <div className="space-y-3 p-4 text-[13px]">
              <div>
                <div className="mb-1 text-[12px] font-medium uppercase tracking-wide text-muted">Compatible types</div>
                {data.compatible_profiles.length === 0 ? <Notice tone="warning">No compatible battery types recorded. Edit the drone to add them.</Notice> :
                  data.compatible_profiles.map((p: any) => <div key={p.id}><b className="font-medium">{p.name}</b>: {p.batteries.join(", ") || "no batteries registered"}</div>)}
              </div>
              <div>
                <div className="mb-1 text-[12px] font-medium uppercase tracking-wide text-muted">Previously used</div>
                {data.batteries_used.length === 0 ? <span className="text-muted">No flights recorded with batteries.</span> : (
                  <div className="flex flex-wrap gap-1.5">{data.batteries_used.map((b: any) => <Link key={b.id} to={`/assets/batteries/${b.id}`} className="rounded border border-line px-2 py-0.5 hover:border-accent">{b.battery_id} · {b.flights}×</Link>)}</div>
                )}
              </div>
            </div>
          </Card>
          <Card><CardHeader title="Documents" /><div className="p-4"><Attachments entityType="drone" entityId={d.id} /></div></Card>
        </div>
      </div>
      <ChangeHistory entityType="drone" entityId={d.id} />
      {edit && <DroneForm open drone={d} onClose={() => setEdit(false)} />}
      {status && <StatusChange open onClose={() => setStatus(false)} path={`/drones/${d.id}/status`} current={d.status} options={DRONE_STATUS} title={`Status of ${d.drone_id}`} />}
      {report && <IssueInspectionForm open kind={report} droneId={d.id} onClose={() => setReport("")} />}
    </div>
  );
}
