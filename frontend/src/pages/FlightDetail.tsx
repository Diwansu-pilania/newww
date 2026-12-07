import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Pencil } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Attachments } from "@/components/forms";
import { ChangeHistory } from "@/components/shared";
import { Badge, Button, Card, CardHeader, ErrorBox, Field, Input, KV, Modal, Notice, Spinner, Table, Td, Textarea, useToast } from "@/components/ui";
import { get, patch, post } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { fmtDateTime, isoToLocalParts, minutesLabel, num, toIso } from "@/lib/format";
import { useSave } from "@/lib/hooks";

export default function FlightDetail() {
  const { id } = useParams();
  const me = useMe();
  const toast = useToast();
  const { data: f, isLoading, error } = useQuery({ queryKey: ["flight", id], queryFn: () => get<any>(`/flights/${id}`) });
  const verify = useSave(() => post(`/flights/${id}/verify`), () => toast("Flight report verified"));
  const [edit, setEdit] = useState(false);
  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  const canVerify = f.verification_status !== "verified" && f.reported_by.id !== me.id;
  return (
    <div className="space-y-4">
      <Link to="/updates" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" />Drone Updates</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2"><h1 className="text-[20px] font-semibold">{f.flight_code}</h1>
            <Badge status={f.outcome} label={f.outcome === "issue" ? "Issue reported" : "Normal"} />
            <Badge status={f.verification_status} label={f.verification_status === "verified" ? `Verified by ${f.verified_by?.full_name}` : "Awaiting verification"} />
            {f.revision > 1 && <Badge status="scheduled" label={`Revision ${f.revision}`} />}</div>
          <div className="text-[13px] text-muted"><Link className="text-accent hover:underline" to={`/assets/drones/${f.drone}`}>{f.drone_code} – {f.drone_name}</Link> · {fmtDateTime(f.start_at)} → {fmtDateTime(f.end_at)} · {minutesLabel(f.duration_minutes)}</div>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => setEdit(true)}><Pencil className="h-4 w-4" />Correct</Button>
          {canVerify && <Button size="sm" variant="success" loading={verify.isPending} onClick={() => verify.mutate(undefined)}><CheckCircle2 className="h-4 w-4" />Verify report</Button>}
        </div>
      </div>
      <ErrorBox error={verify.error} />
      {f.verification_status !== "verified" && f.reported_by.id === me.id && <Notice>Another officer (e.g. the responsible officer) needs to verify this report.</Notice>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Flight details" />
          <div className="p-4">
            <KV items={[["Reported by", `${f.reported_by.full_name} · ${fmtDateTime(f.submitted_at)}`], ["Booking", f.booking_code ? <Link className="text-accent" to={`/bookings/${f.booking}`}>{f.booking_code}</Link> : "Not linked"],
              ["Remarks", f.remarks], ["Location", f.location], ["Flight-plan reference", f.flight_plan_ref], ["Temperature", f.temperature_c ? `${f.temperature_c} °C` : ""],
              ["Equipment observations", f.equipment_observations], ["Detailed observations", f.detailed_observations], ["Lessons learned", f.lessons_learned]]} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Crew" sub={`${f.crew.length} participating officer(s)`} />
          <div className="divide-y divide-line">
            {f.crew.map((c: any) => <Link key={c.officer.id} to={`/officers/${c.officer.id}`} className="flex justify-between px-4 py-2 hover:bg-canvas"><span className="text-[13.5px]">{c.officer.full_name}</span><span className="text-[12.5px] text-muted">{c.role_label}</span></Link>)}
          </div>
        </Card>
      </div>
      <Card>
        <CardHeader title="Batteries" sub="Per-battery measurements for this flight" />
        {f.batteries.length === 0 ? <p className="px-4 py-3 text-[13px] text-muted">No batteries recorded for this flight.</p> : (
          <Table head={["Battery", "Initial V", "Final V", "Initial SOC", "Final SOC", "Consumed", "Remarks"]}>
            {f.batteries.map((b: any) => (
              <tr key={b.battery}><Td><Link className="font-medium text-accent" to={`/assets/batteries/${b.battery}`}>{b.battery_code}</Link></Td><Td>{num(b.initial_voltage)}</Td><Td>{num(b.final_voltage)}</Td>
                <Td>{b.initial_soc != null ? `${num(b.initial_soc, 1)}%` : "—"}</Td><Td>{b.final_soc != null ? `${num(b.final_soc, 1)}%` : "—"}</Td><Td>{b.consumed_mah ? `${b.consumed_mah} mAh` : "—"}</Td><Td>{b.remarks || "—"}</Td></tr>
            ))}
          </Table>
        )}
      </Card>
      {f.issues.length > 0 && (
        <Card><CardHeader title="Issues reported" />
          <div className="divide-y divide-line">{f.issues.map((i: any) => <div key={i.id} className="flex items-center gap-2 px-4 py-2 text-[13.5px]"><Badge status={i.severity} /><Badge status={i.status} />{i.description}</div>)}</div>
        </Card>
      )}
      <Card><CardHeader title="Attachments" sub="Flight plan, logs, photos" /><div className="p-4"><Attachments entityType="flight" entityId={f.id} /></div></Card>
      <ChangeHistory entityType="flight" entityId={f.id} />
      {edit && <CorrectFlight f={f} onClose={() => setEdit(false)} />}
    </div>
  );
}

function CorrectFlight({ f, onClose }: { f: any; onClose: () => void }) {
  const toast = useToast();
  const s = isoToLocalParts(f.start_at), e = isoToLocalParts(f.end_at);
  const [v, setV] = useState({ sd: s.date, st: s.time, ed: e.date, et: e.time, remarks: f.remarks, location: f.location, flight_plan_ref: f.flight_plan_ref, change_reason: "" });
  const save = useSave(() => patch(`/flights/${f.id}`, { start_at: toIso(v.sd, v.st), end_at: toIso(v.ed, v.et), remarks: v.remarks, location: v.location, flight_plan_ref: v.flight_plan_ref, change_reason: v.change_reason }),
    () => { toast("Correction saved; previous values kept in history"); onClose(); });
  return (
    <Modal open onClose={onClose} title={`Correct ${f.flight_code}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Save correction</Button></>}>
      <div className="space-y-3">
        <Notice>Corrections never overwrite history: the previous values, your name and the reason are recorded. Verification is reset.</Notice>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Start date"><Input type="date" value={v.sd} onChange={(x) => setV({ ...v, sd: x.target.value })} /></Field>
          <Field label="Start time"><Input type="time" value={v.st} onChange={(x) => setV({ ...v, st: x.target.value })} /></Field>
          <Field label="End date"><Input type="date" value={v.ed} onChange={(x) => setV({ ...v, ed: x.target.value })} /></Field>
          <Field label="End time"><Input type="time" value={v.et} onChange={(x) => setV({ ...v, et: x.target.value })} /></Field>
        </div>
        <Field label="Remarks"><Input value={v.remarks} onChange={(x) => setV({ ...v, remarks: x.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Location"><Input value={v.location} onChange={(x) => setV({ ...v, location: x.target.value })} /></Field>
          <Field label="Flight-plan ref."><Input value={v.flight_plan_ref} onChange={(x) => setV({ ...v, flight_plan_ref: x.target.value })} /></Field>
        </div>
        <Field label="Reason for correction" required><Textarea rows={2} value={v.change_reason} onChange={(x) => setV({ ...v, change_reason: x.target.value })} /></Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}
