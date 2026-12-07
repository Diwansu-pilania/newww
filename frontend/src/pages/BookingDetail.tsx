import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, BatteryFull, CheckCircle2, ClipboardCheck, Link2, Plane, PlayCircle, Undo2, UserPlus, XCircle } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { roleLabel } from "@/components/pickers";
import { ConditionSummary } from "@/components/shared";
import { CONDITIONS } from "@/components/forms";
import { Badge, Button, Card, CardHeader, Empty, ErrorBox, Field, Input, KV, Modal, Notice, Select, Spinner, Table, Td, Textarea, humanize, useToast } from "@/components/ui";
import { get, post, qs } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { fmtDateTime, fmtShort, minutesLabel, nowParts, num, relTime, toIso } from "@/lib/format";
import { AssignReviewer } from "./Bookings";

type Act = null | "approve" | "reject" | "cancel" | "checkout" | "return" | "link";

export default function BookingDetail() {
  const { id } = useParams();
  const me = useMe();
  const { data: b, isLoading, error } = useQuery({ queryKey: ["booking", id], queryFn: () => get<any>(`/bookings/${id}`) });
  const [act, setAct] = useState<Act>(null);
  const [assign, setAssign] = useState(false);

  if (isLoading) return <Spinner />;
  if (error || !b) return <ErrorBox error={error} />;
  const can = b.can;

  return (
    <div className="space-y-4">
      <Link to="/bookings" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" />Bookings & requests</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold">{b.booking_code}</h1>
            <Badge status={b.status} label={b.status_label} />
            {b.is_overdue && <Badge status="overdue" label="Overdue for return" />}
          </div>
          <p className="mt-0.5 text-[13px] text-muted">{b.drone.drone_id} – {b.drone.name} · {fmtDateTime(b.start_at)} → {fmtDateTime(b.end_at)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {can.assign && <Button onClick={() => setAssign(true)}><UserPlus className="h-4 w-4" />{b.reviewer ? "Reassign reviewer" : "Assign reviewer"}</Button>}
          {can.decide && <><Button variant="primary" onClick={() => setAct("approve")}><CheckCircle2 className="h-4 w-4" />Approve</Button><Button variant="danger" onClick={() => setAct("reject")}><XCircle className="h-4 w-4" />Reject</Button></>}
          {can.checkout && <Button variant="primary" onClick={() => setAct("checkout")}><ClipboardCheck className="h-4 w-4" />Check out equipment</Button>}
          {can.start && <StartButton id={b.id} />}
          {can.return && <Button variant="primary" onClick={() => setAct("return")}><Undo2 className="h-4 w-4" />Record return</Button>}
          {can.link_flight && <Button onClick={() => setAct("link")}><Link2 className="h-4 w-4" />Link flight report</Button>}
          {can.cancel && <Button variant="ghost" onClick={() => setAct("cancel")}>Cancel booking</Button>}
        </div>
      </div>

      {b.status === "awaiting_assignment" && <Notice tone="warning">No reviewer assigned yet. Any officer can assign a reviewer from this page or the shared queue.</Notice>}
      {b.decide_blocked_reason && <Notice tone="info">Awaiting decision by {b.reviewer?.full_name}. {b.decide_blocked_reason}</Notice>}
      {b.awaiting_me && <Notice tone="warning">You are the assigned reviewer. Check the equipment condition and any conflicts below before deciding.</Notice>}
      {b.reservation_conflicts?.length > 0 && (
        <Notice tone="danger"><b>Cannot be approved as requested:</b> {b.reservation_conflicts.map((c: any) => `${c.resource} reserved by ${c.booking} (${c.window})`).join(" · ")}</Notice>
      )}
      {b.pending_overlaps?.length > 0 && (
        <Notice tone="info">Other pending requests overlap: {b.pending_overlaps.map((c: any) => `${c.booking} by ${c.requester} (${c.resources.join(", ")}, ${c.window})`).join(", ")}. The first approved wins; the others will need to change equipment or time.</Notice>
      )}
      {(b.drone_blockers?.length > 0 || b.battery_details.some((x: any) => x.blockers.length)) && b.status !== "completed" && b.status !== "cancelled" && b.status !== "rejected" && (
        <Notice tone="danger"><AlertTriangle className="mr-1 inline h-4 w-4" />Equipment currently not serviceable: {[...b.drone_blockers, ...b.battery_details.flatMap((x: any) => x.blockers.map((m: string) => `${x.battery_id}: ${m}`))].join("; ")}</Notice>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader title="Request" />
            <div className="p-4">
              <KV items={[
                ["Booking window", `${fmtDateTime(b.start_at)} – ${fmtDateTime(b.end_at)} (${minutesLabel(Math.round((new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60000))})`],
                ["Drone", <Link key="d" className="text-accent" to={`/assets/drones/${b.drone.id}`}>{b.drone.drone_id} – {b.drone.name} ({b.drone.category})</Link>],
                ["Purpose", `${b.purpose_category}${b.purpose_remarks ? ` – ${b.purpose_remarks}` : ""}`],
                ["Location", b.location || "—"],
                ["Flight-plan ref.", b.flight_plan_ref || "—"],
                ["Requested by", `${b.requester.full_name} · ${fmtShort(b.created_at)}`],
                ["Responsible officer", b.responsible_officer.full_name],
                ["Reviewer", b.reviewer ? b.reviewer.full_name : "Not assigned"],
                ...(b.decided_by ? [["Decision", `${b.status === "rejected" ? "Rejected" : "Approved"} by ${b.decided_by.full_name} · ${fmtShort(b.decided_at)}${b.decision_reason ? ` – ${b.decision_reason}` : ""}`] as [string, string]] : []),
                ...(b.checked_out_at ? [["Checked out", `${fmtShort(b.checked_out_at)} by ${b.checked_out_by?.full_name}`] as [string, string]] : []),
                ...(b.returned_at ? [["Returned", `${fmtShort(b.returned_at)} by ${b.returned_by?.full_name} · ${humanize(b.return_condition)}${b.return_observations ? ` – ${b.return_observations}` : ""}`] as [string, string]] : []),
                ...(b.cancelled_at ? [["Cancelled", `${fmtShort(b.cancelled_at)} by ${b.cancelled_by?.full_name} – ${b.cancel_reason}`] as [string, string]] : []),
              ]} />
            </div>
          </Card>

          <Card>
            <CardHeader title="Personnel" />
            <div className="flex flex-wrap gap-2 p-4">
              {b.personnel.map((p: any) => (
                <Link key={p.officer.id + p.role} to={`/officers/${p.officer.id}`} className="rounded-md border border-line px-2.5 py-1.5 text-[13px] hover:border-slate-300">
                  {p.officer.full_name} <span className="text-muted">· {p.role_label ?? roleLabel(p.role)}</span>
                </Link>
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader title="Batteries" icon={<BatteryFull className="h-4 w-4" />} />
            <Table head={["Battery", "Status", "Last voltage", "SOC", "EFC", "Measured SOH", "Last inspection"]}>
              {b.battery_details.map((x: any) => (
                <tr key={x.id}>
                  <Td><Link className="font-medium text-accent" to={`/assets/batteries/${x.id}`}>{x.battery_id}</Link><div className="text-[12px] text-muted">{x.profile}</div></Td>
                  <Td><Badge status={x.live.state} label={x.live.label} />{x.blockers.map((m: string) => <div key={m} className="text-[12px] text-red-700">{m}</div>)}</Td>
                  <Td>{x.metrics.last_voltage ? <>{num(x.metrics.last_voltage.voltage)} V<div className="text-[12px] text-muted">{relTime(x.metrics.last_voltage.at)}</div></> : "No reading"}</Td>
                  <Td>{x.metrics.last_soc ? `${x.metrics.last_soc.soc}%` : "—"}</Td>
                  <Td title={x.metrics.efc.basis}>{x.metrics.efc.value ?? "Insufficient data"}</Td>
                  <Td>{x.metrics.soh ? `${x.metrics.soh.soh_percent}%` : "Not measured"}</Td>
                  <Td>{x.metrics.last_inspection ? `${x.metrics.last_inspection.outcome_label} · ${fmtShort(x.metrics.last_inspection.inspected_at)}` : "None recorded"}</Td>
                </tr>
              ))}
            </Table>
          </Card>

          <Card>
            <CardHeader title="Linked flight reports" icon={<Plane className="h-4 w-4" />} actions={can.link_flight && <Button size="sm" to={`/updates?new=flight&drone=${b.drone.id}&booking=${b.id}`}>Report flight</Button>} />
            {b.flights.length === 0 ? <div className="p-4 text-[13px] text-muted">No flight report linked. A booking is marked completed only after an actual flight record is linked.</div> : (
              <Table head={["Flight", "Start", "Duration", "Outcome"]}>
                {b.flights.map((f: any) => <tr key={f.id}><Td><Link className="text-accent" to={`/updates/flights/${f.id}`}>{f.flight_code}</Link></Td><Td>{fmtShort(f.start_at)}</Td><Td>{minutesLabel(f.duration_minutes)}</Td><Td>{humanize(f.outcome)}</Td></tr>)}
              </Table>
            )}
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader title="Drone condition (now)" sub={`Live state: ${b.drone_live.label}`} />
            <div className="p-4"><ConditionSummary c={b.drone_condition} droneId={b.drone.id} compact /></div>
            {b.condition_snapshot?.headline && <div className="border-t border-line px-4 py-2.5 text-[12px] text-muted">At request time: {b.condition_snapshot.headline}</div>}
          </Card>
          <Card>
            <CardHeader title="Reviewer assignments" />
            <div className="divide-y divide-line">
              {b.assignments.length === 0 && <div className="p-4 text-[13px] text-muted">None yet.</div>}
              {b.assignments.map((a: any, i: number) => (
                <div key={i} className="px-4 py-2.5 text-[13px]">
                  <div><b>{a.reviewer.full_name}</b> {a.active ? <Badge status="available" label="Current" /> : <span className="text-muted">(superseded)</span>}</div>
                  <div className="text-[12px] text-muted">assigned by {a.assigned_by.full_name} · {fmtShort(a.assigned_at)}{a.note ? ` – ${a.note}` : ""}</div>
                </div>
              ))}
            </div>
          </Card>
          <Card>
            <CardHeader title="History" />
            <ol className="space-y-3 p-4">
              {b.events.map((e: any, i: number) => (
                <li key={i} className="border-l-2 border-line pl-3 text-[13px]">
                  <div className="font-medium">{humanize(e.action)}{e.to_status && e.from_status !== e.to_status ? <span className="font-normal text-muted"> → {humanize(e.to_status)}</span> : null}</div>
                  <div className="text-[12px] text-muted">{e.actor?.full_name ?? "System"} · {fmtShort(e.at)}</div>
                  {e.note && <div className="mt-0.5 text-[12.5px]">{e.note}</div>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>

      {assign && <AssignReviewer booking={b} meId={me.id} onClose={() => setAssign(false)} />}
      {act && <ActionModal act={act} b={b} onClose={() => setAct(null)} />}
    </div>
  );
}

function StartButton({ id }: { id: number }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button loading={busy} onClick={async () => {
      setBusy(true);
      try { await post(`/bookings/${id}/start`); qc.invalidateQueries(); toast("Marked in progress"); } catch (e: any) { toast(e.message, "error"); } finally { setBusy(false); }
    }}><PlayCircle className="h-4 w-4" />Mark in progress</Button>
  );
}

const TITLES: Record<string, string> = { approve: "Approve booking", reject: "Reject booking", cancel: "Cancel booking", checkout: "Check out equipment", return: "Record return", link: "Link flight report" };

function ActionModal({ act, b, onClose }: { act: Exclude<Act, null>; b: any; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState("");
  const [cond, setCond] = useState("");
  const [flight, setFlight] = useState("");
  const n = nowParts();
  const [rd, setRd] = useState(n.date);
  const [rt, setRt] = useState(n.time);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const flights = useQuery({
    queryKey: ["flights-for-booking", b.drone.id, b.start_at],
    queryFn: () => get<any>(`/flights${qs({ drone: b.drone.id, date_from: b.start_at.slice(0, 10), page_size: 50 })}`),
    enabled: act === "link" || act === "return",
  });
  const candidates = (flights.data?.results ?? []).filter((f: any) => !f.booking || f.booking === b.id);

  const needsText = act === "reject" || act === "cancel";
  const submit = async () => {
    setBusy(true); setError(null);
    const path = act === "link" ? "link_flight" : act;
    const body: any = act === "reject" || act === "cancel" ? { reason: text } : act === "return" ? { condition: cond, observations: text, returned_at: toIso(rd, rt), flight: flight || undefined } : act === "link" ? { flight } : { note: text };
    try {
      const r = await post(`/bookings/${b.id}/${path}`, body);
      qc.setQueryData(["booking", String(b.id)], r);
      qc.invalidateQueries();
      toast(`${b.booking_code}: ${r.status_label}`);
      onClose();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title={`${TITLES[act]} – ${b.booking_code}`}
      footer={<><Button onClick={onClose}>Close</Button><Button variant={act === "reject" ? "danger" : "primary"} loading={busy}
        disabled={(needsText && !text.trim()) || (act === "return" && !cond) || (act === "link" && !flight)} onClick={submit}>{TITLES[act].split(" ")[0]}</Button></>}>
      <div className="space-y-3">
        {act === "approve" && (
          <>
            <Notice tone="info">Approval re-checks availability of {b.drone.drone_id} and {b.batteries.map((x: any) => x.battery_id).join(", ")} for {fmtDateTime(b.start_at)} – {fmtDateTime(b.end_at)} including handover and return buffers, and reserves them atomically.</Notice>
            <Field label="Note (optional)"><Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} /></Field>
          </>
        )}
        {needsText && <Field label={act === "reject" ? "Reason for rejection" : "Reason for cancellation"} required><Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} /></Field>}
        {act === "checkout" && (
          <>
            <p className="text-[13px]">Confirm handover of {b.drone.drone_id} and {b.batteries.map((x: any) => x.battery_id).join(", ")} to {b.responsible_officer.full_name}. Battery custody is recorded.</p>
            <Field label="Handover note (optional)"><Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} /></Field>
          </>
        )}
        {act === "return" && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Return date" required><Input type="date" value={rd} onChange={(e) => setRd(e.target.value)} /></Field>
              <Field label="Return time" required><Input type="time" value={rt} onChange={(e) => setRt(e.target.value)} /></Field>
            </div>
            <Field label="Condition at return" required>
              <Select value={cond} onChange={(e) => setCond(e.target.value)} placeholder="Select…" options={CONDITIONS.filter(([v]) => v !== "unknown").map(([value, label]) => ({ value, label }))} />
            </Field>
            {cond === "unserviceable" && <Notice tone="warning">An unserviceable return creates a grounding issue on {b.drone.drone_id} and notifies officers with upcoming bookings.</Notice>}
            <Field label="Observations"><Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} /></Field>
            <Field label="Flight report for this booking" hint="Completion requires an actual flight record. If no report exists yet, the booking stays 'Returned' until one is linked.">
              <Select value={flight} onChange={(e) => setFlight(e.target.value)} placeholder="Link later" options={candidates.map((f: any) => ({ value: f.id, label: `${f.flight_code} · ${fmtShort(f.start_at)} · ${minutesLabel(f.duration_minutes)}` }))} />
            </Field>
          </>
        )}
        {act === "link" && (
          flights.isLoading ? <Spinner /> : candidates.length === 0 ? (
            <Empty title="No unlinked flight reports for this drone since the booking date" action={<Button to={`/updates?new=flight&drone=${b.drone.id}&booking=${b.id}`} variant="primary">Report flight now</Button>} />
          ) : (
            <Field label="Flight report" required>
              <Select value={flight} onChange={(e) => setFlight(e.target.value)} placeholder="Select…" options={candidates.map((f: any) => ({ value: f.id, label: `${f.flight_code} · ${fmtShort(f.start_at)} · ${minutesLabel(f.duration_minutes)}` }))} />
            </Field>
          )
        )}
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}
