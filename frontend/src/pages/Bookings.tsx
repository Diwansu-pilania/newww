import { useQuery } from "@tanstack/react-query";
import { CalendarClock, ChevronLeft, ChevronRight, Inbox, Plus, UserPlus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { OfficerSelect } from "@/components/pickers";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, Notice, PageHeader, SectionTabs, Segmented, Select, Spinner, Table, Td, useToast } from "@/components/ui";
import { get, post, qs } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { fmtShort, fmtTime, nowParts, relTime } from "@/lib/format";
import { useCategories, useSave } from "@/lib/hooks";
import { NewBookingWizard } from "./NewBooking";

export default function Bookings() {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") ?? "queue";
  return (
    <div>
      <PageHeader title="Bookings & Requests" sub="Book equipment, review shared requests and check availability"
        actions={tab !== "new" && <Button variant="primary" onClick={() => setSp({ tab: "new" })}><Plus className="h-4 w-4" />New booking</Button>} />
      <SectionTabs value={tab} onChange={(v) => setSp({ tab: v }, { replace: true })}
        tabs={[{ value: "new", label: "New Booking" }, { value: "queue", label: "Shared Requests" }, { value: "calendar", label: "Calendar & Availability" }]} />
      {tab === "new" && <NewBookingWizard />}
      {tab === "queue" && <Queue />}
      {tab === "calendar" && <CalendarView />}
    </div>
  );
}

const SCOPES = [
  { value: "queue", label: "All pending" },
  { value: "needs_reviewer", label: "Needs reviewer" },
  { value: "review", label: "Awaiting my approval" },
  { value: "mine", label: "My bookings" },
  { value: "active", label: "Approved / active" },
  { value: "all", label: "All bookings" },
];

function Queue() {
  const me = useMe();
  const [scope, setScope] = useState("queue");
  const [q, setQ] = useState("");
  const params = scope === "needs_reviewer" ? qs({ scope: "queue", status: "awaiting_assignment", q }) : qs({ scope, q, limit: 200 });
  const { data, isLoading, error } = useQuery({ queryKey: ["bookings", scope, q], queryFn: () => get<any[]>(`/bookings${params}`) });
  const review = useQuery({ queryKey: ["bookings", "review-count"], queryFn: () => get<any[]>("/bookings?scope=review") });
  const [assign, setAssign] = useState<any>(null);
  return (
    <>
      <Notice className="mb-3">Every officer sees the same request queue. Any officer can assign a reviewer; only the assigned reviewer can approve or reject, and nobody reviews their own request.</Notice>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5">
          {SCOPES.map((s) => (
            <button key={s.value} onClick={() => setScope(s.value)} className={cn("rounded-full border px-3 py-1 text-[13px]", scope === s.value ? "border-navy-900 bg-navy-900 text-white" : "border-line bg-white text-muted hover:text-ink")}>
              {s.label}{s.value === "review" && (review.data?.length ?? 0) > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 text-[11px] text-white">{review.data!.length}</span>}
            </button>
          ))}
        </div>
        <Input className="ml-auto w-full sm:w-56" placeholder="Search code, drone, requester…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <Card>
        {isLoading ? <Spinner /> : error ? <ErrorBox error={error} /> : data!.length === 0 ? <Empty icon={<Inbox className="h-8 w-8" />} title="No booking requests here" /> : (
          <Table head={["Booking", "Drone & batteries", "When", "Requester / responsible", "Reviewer", "Status", ""]}>
            {data!.map((b) => (
              <tr key={b.id} className={cn("hover:bg-canvas", b.awaiting_me && "bg-accent-50/40")}>
                <Td><Link className="font-medium text-accent hover:underline" to={`/bookings/${b.id}`}>{b.booking_code}</Link><div className="text-[11.5px] text-muted">{b.purpose_category} · {relTime(b.created_at)}</div></Td>
                <Td><div className="font-medium">{b.drone.drone_id} <span className="font-normal text-muted">{b.drone.name}</span></div><div className="text-[12px] text-muted">{b.batteries.map((x: any) => x.battery_id).join(", ")}</div>
                  {b.condition_headline && b.condition_headline.toLowerCase().includes("issue") && <div className="text-[11.5px] text-amber-700">{b.condition_headline}</div>}</Td>
                <Td className="whitespace-nowrap">{fmtShort(b.start_at)}<div className="text-[12px] text-muted">to {fmtShort(b.end_at)}</div></Td>
                <Td>{b.requester.full_name}<div className="text-[12px] text-muted">resp. {b.responsible_officer.full_name}</div></Td>
                <Td>{b.reviewer?.full_name ?? <span className="text-amber-700">Unassigned</span>}</Td>
                <Td><Badge status={b.status} label={b.status_label} />{b.is_overdue && <Badge className="ml-1" status="restricted" label="Overdue" />}</Td>
                <Td className="whitespace-nowrap">
                  {["awaiting_assignment", "awaiting_approval", "requested"].includes(b.status) && (
                    <Button size="sm" variant="ghost" onClick={() => setAssign(b)}><UserPlus className="h-4 w-4" />{b.reviewer ? "Reassign" : "Assign reviewer"}</Button>
                  )}
                  {b.awaiting_me && <Button size="sm" variant="primary" to={`/bookings/${b.id}`}>Review</Button>}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {assign && <AssignReviewer booking={assign} meId={me.id} onClose={() => setAssign(null)} />}
    </>
  );
}

export function AssignReviewer({ booking, onClose, meId }: { booking: any; onClose: () => void; meId: number }) {
  const toast = useToast();
  const [reviewer, setReviewer] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const save = useSave(() => post(`/bookings/${booking.id}/assign`, { reviewer, note }), () => { toast("Reviewer assigned and notified"); onClose(); });
  return (
    <Modal open onClose={onClose} title={`Assign reviewer · ${booking.booking_code}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!reviewer} loading={save.isPending} onClick={() => save.mutate(undefined)}>Assign & notify</Button></>}>
      <div className="space-y-3">
        <p className="text-[13px] text-muted">Requested by {booking.requester.full_name}. The requester cannot review their own booking.</p>
        <Field label="Reviewing officer" required><OfficerSelect value={reviewer} onChange={setReviewer} exclude={[booking.requester.id]} /></Field>
        {reviewer === meId && <p className="text-[12.5px] text-muted">You are assigning yourself as reviewer.</p>}
        <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- calendar */
const SEG_COLOR: Record<string, string> = {
  awaiting_assignment: "bg-amber-100 border-amber-300 text-amber-900 border-dashed", awaiting_approval: "bg-sky-100 border-sky-300 text-sky-900 border-dashed", requested: "bg-slate-100 border-slate-300 border-dashed",
  booked: "bg-blue-500 border-blue-600 text-white", checked_out: "bg-violet-500 border-violet-600 text-white", in_progress: "bg-violet-500 border-violet-600 text-white",
  returned: "bg-teal-100 border-teal-300 text-teal-900", completed: "bg-emerald-100 border-emerald-300 text-emerald-900",
};

function CalendarView() {
  const [mode, setMode] = useState<"day" | "week">("day");
  const [start, setStart] = useState(nowParts().date);
  const [category, setCategory] = useState("");
  const [asset, setAsset] = useState("");
  const [availability, setAvailability] = useState("");
  const [status, setStatus] = useState("");
  const [bats, setBats] = useState(true);
  const cats = useCategories();
  const days = mode === "day" ? 1 : 7;
  const { data, isLoading, error } = useQuery({
    queryKey: ["calendar", start, days, category, asset, availability, status, bats],
    queryFn: () => get<any>(`/bookings/calendar${qs({ start, days, category, asset, availability, status, include_batteries: bats ? 1 : 0 })}`),
  });
  const shift = (n: number) => { const d = new Date(`${start}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n * days); setStart(d.toISOString().slice(0, 10)); };
  const t0 = data ? new Date(data.start).getTime() : 0, t1 = data ? new Date(data.end).getTime() : 1;
  const ticks = useMemo(() => {
    if (!data) return [];
    const out: { left: number; label: string }[] = [];
    const step = mode === "day" ? 3 * 3600e3 : 24 * 3600e3;
    for (let t = t0; t < t1; t += step) out.push({ left: ((t - t0) / (t1 - t0)) * 100, label: mode === "day" ? fmtTime(new Date(t)) : new Date(t).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", timeZone: "Asia/Kolkata" }) });
    return out;
  }, [data, mode, t0, t1]);
  const nowPct = Date.now() > t0 && Date.now() < t1 ? ((Date.now() - t0) / (t1 - t0)) * 100 : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented value={mode} onChange={setMode} options={[{ value: "day", label: "Day" }, { value: "week", label: "Week" }]} />
        <div className="flex items-center gap-1">
          <Button size="icon" onClick={() => shift(-1)} aria-label="Previous"><ChevronLeft className="h-4 w-4" /></Button>
          <Input type="date" className="w-auto" value={start} onChange={(e) => setStart(e.target.value)} />
          <Button size="icon" onClick={() => shift(1)} aria-label="Next"><ChevronRight className="h-4 w-4" /></Button>
          <Button size="sm" variant="ghost" onClick={() => setStart(nowParts().date)}>Today</Button>
        </div>
        <Select className="w-auto" value={category} onChange={(e) => setCategory(e.target.value)} options={[{ value: "", label: "All categories" }, ...(cats.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
        <Input className="w-36" placeholder="Asset ID…" value={asset} onChange={(e) => setAsset(e.target.value)} />
        <Select className="w-auto" value={availability} onChange={(e) => setAvailability(e.target.value)} options={[{ value: "", label: "Any availability" }, { value: "free", label: "Free in period" }, { value: "booked", label: "Has bookings" }]} />
        <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: "", label: "Pending + approved" }, { value: "booked,checked_out,in_progress", label: "Approved only" }, { value: "awaiting_assignment,awaiting_approval", label: "Pending only" }]} />
        <label className="flex items-center gap-1.5 text-[13px] text-muted"><input type="checkbox" checked={bats} onChange={(e) => setBats(e.target.checked)} />Batteries</label>
      </div>
      <Card className="overflow-hidden">
        {isLoading ? <Spinner /> : error ? <ErrorBox error={error} /> : (
          <div className="overflow-x-auto">
            <div className="min-w-[760px]">
              <div className="flex border-b border-line bg-canvas/60 text-[11.5px] text-muted">
                <div className="w-40 shrink-0 px-3 py-2">Resource</div>
                <div className="relative h-8 flex-1">{ticks.map((t, i) => <span key={i} className="absolute top-2 -translate-x-0" style={{ left: `${t.left}%` }}>&nbsp;{t.label}</span>)}</div>
              </div>
              {data.resources.length === 0 && <Empty icon={<CalendarClock className="h-8 w-8" />} title="No resources match the filters" />}
              {data.resources.map((r: any) => (
                <div key={`${r.type}-${r.id}`} className="flex border-b border-line last:border-0">
                  <Link to={`/assets/${r.type === "drone" ? "drones" : "batteries"}/${r.id}`} className="w-40 shrink-0 px-3 py-2 hover:bg-canvas">
                    <div className="text-[13px] font-medium">{r.code}</div><div className="truncate text-[11.5px] text-muted">{r.type === "drone" ? r.category : "Battery"}{r.status !== "available" && ` · ${r.status.replace(/_/g, " ")}`}</div>
                  </Link>
                  <div className={cn("relative flex-1", r.status !== "available" && "bg-[repeating-linear-gradient(45deg,#f6f7f9,#f6f7f9_6px,#eef0f3_6px,#eef0f3_12px)]")}>
                    {ticks.map((t, i) => <span key={i} className="absolute inset-y-0 border-l border-line/70" style={{ left: `${t.left}%` }} />)}
                    {nowPct !== null && <span className="absolute inset-y-0 z-10 border-l-2 border-red-500" style={{ left: `${nowPct}%` }} />}
                    {r.segments.map((s: any) => {
                      const a = Math.max(new Date(s.start_at).getTime(), t0), b = Math.min(new Date(s.end_at).getTime(), t1);
                      const left = ((a - t0) / (t1 - t0)) * 100, width = Math.max(((b - a) / (t1 - t0)) * 100, 0.8);
                      return (
                        <Link key={s.booking_id} to={`/bookings/${s.booking_id}`} title={`${s.booking_code} · ${s.status_label} · ${fmtShort(s.start_at)} – ${fmtShort(s.end_at)} · ${s.requester} · ${s.purpose}`}
                          className={cn("absolute top-1.5 bottom-1.5 z-20 overflow-hidden truncate rounded border px-1.5 text-[11px] leading-[26px]", SEG_COLOR[s.status] ?? "bg-slate-200")}
                          style={{ left: `${left}%`, width: `${width}%` }}>{s.booking_code.slice(-3)} {s.requester.split(" ")[0]}</Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>
      <div className="flex flex-wrap gap-3 text-[12px] text-muted">
        <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded border border-blue-600 bg-blue-500" />Approved</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded border border-violet-600 bg-violet-500" />Checked out / in progress</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded border border-dashed border-sky-300 bg-sky-100" />Pending (not reserved)</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded border border-emerald-300 bg-emerald-100" />Completed</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded bg-[repeating-linear-gradient(45deg,#f6f7f9,#f6f7f9_3px,#e2e5ea_3px,#e2e5ea_6px)]" />Not available (status)</span>
        {data && <span>Handover/return buffers: {data.buffers.handover}/{data.buffers.return} min</span>}
      </div>
    </div>
  );
}
