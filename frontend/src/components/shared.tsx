import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ClipboardCheck, History, PlaneTakeoff, Wrench } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { get } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { Badge, Card, CardHeader, Empty, humanize, Notice, Segmented, Spinner } from "./ui";

/** Drone condition summary. Never shows "No issues" when nothing has been recorded. */
export function ConditionSummary({ c, droneId, compact }: { c: any; droneId?: number; compact?: boolean }) {
  const noRecords = !c.latest_flight && !c.latest_inspection;
  return (
    <div className="space-y-3">
      <Notice tone={c.grounded ? "danger" : c.unresolved_issues.length ? "warning" : noRecords ? "info" : "success"}>
        <span className="font-medium">{c.headline}</span>
      </Notice>
      {c.unresolved_issues.length > 0 && (
        <div>
          <div className="mb-1 text-[12px] font-medium uppercase tracking-wide text-muted">Unresolved issues</div>
          <div className="space-y-1.5">
            {c.unresolved_issues.map((i: any) => (
              <div key={i.id} className="rounded-md border border-red-200 bg-red-50/50 px-3 py-2">
                <div className="flex flex-wrap items-center gap-1.5"><Badge status={i.severity} label={humanize(i.severity)} /><Badge status={i.status} label={i.status_label} />{i.grounding && <Badge status="restricted" label="Grounding" />}
                  <span className="text-[12px] text-muted">{fmtDateTime(i.observed_at)} · {i.reported_by}</span></div>
                <p className="mt-1 text-[13.5px]">{i.description}</p>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className={cn("grid gap-3", compact ? "sm:grid-cols-2" : "sm:grid-cols-3")}>
        <MiniRecord icon={<PlaneTakeoff className="h-4 w-4" />} title="Latest flight report" empty="No recent report recorded"
          body={c.latest_flight && <><div>{fmtDateTime(c.latest_flight.end_at)} · {c.latest_flight.duration_minutes} min · <Badge status={c.latest_flight.outcome} label={c.latest_flight.outcome === "issue" ? "Issue reported" : "Normal"} /></div>
            {c.latest_flight.remarks && <div className="mt-0.5 text-muted">“{c.latest_flight.remarks}”</div>}<div className="text-[12px] text-muted">by {c.latest_flight.reported_by}</div></>} />
        <MiniRecord icon={<ClipboardCheck className="h-4 w-4" />} title="Last inspection" empty="No inspection recorded"
          body={c.latest_inspection && <><div>{fmtDateTime(c.latest_inspection.inspected_at)} · <Badge status={c.latest_inspection.outcome} label={c.latest_inspection.outcome_label} /></div>
            <div className="mt-0.5 text-muted">{c.latest_inspection.observations}</div><div className="text-[12px] text-muted">by {c.latest_inspection.inspected_by}</div></>} />
        <MiniRecord icon={<Wrench className="h-4 w-4" />} title="Last maintenance" empty="No maintenance recorded"
          body={c.latest_maintenance && <><div>{c.latest_maintenance.title}</div><div className="text-[12px] text-muted">{humanize(c.latest_maintenance.status)} · {fmtDate(c.latest_maintenance.completed_at ?? c.latest_maintenance.created_at)}</div></>} />
      </div>
      <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-muted">
        <span>Inspection status: <b className={cn("font-medium", c.inspection_status === "overdue" ? "text-red-700" : "text-ink")}>{humanize(c.inspection_status)}</b>{c.next_inspection_due && ` (due ${fmtDate(c.next_inspection_due)})`}</span>
        {c.resolved_issues.length > 0 && <span>{c.resolved_issues.length} previously resolved issue(s)</span>}
        {droneId && <Link className="font-medium text-accent hover:underline" to={`/assets/drones/${droneId}`}>View full history →</Link>}
      </div>
      {!compact && c.resolved_issues.length > 0 && (
        <div className="space-y-1">
          {c.resolved_issues.map((i: any) => (
            <div key={i.id} className="flex items-start gap-2 text-[13px]"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span><span className="text-muted">{fmtDate(i.observed_at)}:</span> {i.description} {i.resolution_notes && <span className="text-muted">— {i.resolution_notes.split("\n").pop()}</span>}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}

function MiniRecord({ icon, title, body, empty }: { icon: React.ReactNode; title: string; body: React.ReactNode; empty: string }) {
  return (
    <div className="rounded-md border border-line bg-white px-3 py-2.5 text-[13px]">
      <div className="mb-1 flex items-center gap-1.5 text-[12px] font-medium uppercase tracking-wide text-muted">{icon}{title}</div>
      {body || <div className="text-muted">{empty}</div>}
    </div>
  );
}

const TL_ICON: Record<string, React.ReactNode> = {
  flight: <PlaneTakeoff className="h-4 w-4 text-accent" />, issue: <AlertTriangle className="h-4 w-4 text-red-600" />,
  inspection: <ClipboardCheck className="h-4 w-4 text-emerald-700" />, maintenance: <Wrench className="h-4 w-4 text-amber-700" />,
};

export function Timeline({ items }: { items: any[] }) {
  const [filter, setFilter] = useState<string>("all");
  const shown = filter === "all" ? items : items.filter((i) => i.type === filter);
  return (
    <div>
      <Segmented className="mb-3" value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "flight", label: "Flights" }, { value: "issue", label: "Issues" }, { value: "inspection", label: "Inspections" }, { value: "maintenance", label: "Maintenance" }]} />
      {shown.length === 0 && <Empty title="No records" sub="Nothing has been recorded in this category yet." />}
      <ol className="relative space-y-3 border-l border-line pl-5">
        {shown.map((e, i) => (
          <li key={`${e.type}-${e.id}-${i}`} className="relative">
            <span className="absolute -left-[29px] top-0.5 flex h-6 w-6 items-center justify-center rounded-full border border-line bg-white">{TL_ICON[e.type]}</span>
            <div className="text-[12px] text-muted">{fmtDateTime(e.at)} · {e.by}</div>
            <div className="text-[13.5px] font-medium">
              {e.type === "flight" ? <Link className="hover:underline" to={`/updates/flights/${e.id}`}>{e.title}</Link> : e.title}
              {e.outcome === "issue" && <Badge className="ml-2" status="issue" label="Issue reported" />}
            </div>
            {e.detail && <p className="text-[13px] text-ink/80">{e.detail}</p>}
            {e.action && <p className="text-[12.5px] text-muted">Action: {e.action}</p>}
            {e.resolution && <p className="whitespace-pre-line text-[12.5px] text-muted">Resolution: {e.resolution}</p>}
            {e.crew?.length > 0 && <p className="text-[12.5px] text-muted">Crew: {e.crew.map((c: any) => `${c.name} (${c.role})`).join(", ")}</p>}
            {e.batteries?.length > 0 && <p className="text-[12.5px] text-muted">Batteries: {e.batteries.join(", ")}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Readable audit trail for one record (who changed what, before → after, why). */
export function ChangeHistory({ entityType, entityId }: { entityType: string; entityId: number | string }) {
  const { data, isLoading } = useQuery({ queryKey: ["audit", entityType, entityId], queryFn: () => get<any>(`/audit?entity_type=${entityType}&entity_id=${entityId}&limit=100`) });
  return (
    <Card>
      <CardHeader title="Change history" icon={<History className="h-4 w-4 text-muted" />} sub="Every creation, correction and status change, with the officer responsible" />
      <div className="p-4">
        {isLoading ? <Spinner /> : (data?.results ?? []).length === 0 ? <p className="text-[13px] text-muted">No changes recorded.</p> : (
          <ol className="space-y-2.5">
            {data.results.map((a: any) => (
              <li key={a.id} className="text-[13px]">
                <div><span className="font-medium">{a.actor?.full_name ?? "System"}</span> <span className="text-muted">· {humanize(a.action)} · {fmtDateTime(a.at)}</span></div>
                <div>{a.summary}</div>
                {a.reason && <div className="text-muted">Reason: {a.reason}</div>}
                {a.changes && Object.keys(a.changes).length > 0 && (
                  <div className="mt-1 rounded bg-canvas px-2 py-1 text-[12px]">
                    {Object.entries(a.changes).map(([k, v]: any) => <div key={k}><span className="text-muted">{humanize(k)}:</span> {fmtVal(v[0])} → <b>{fmtVal(v[1])}</b></div>)}
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </Card>
  );
}
const fmtVal = (v: any) => (v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));
