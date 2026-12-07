import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Badge, Button, Card, CardHeader, ErrorBox, Field, Input, KV, Modal, Spinner, Table, Td, Textarea, humanize, useToast } from "@/components/ui";
import { get, patch, post, qs } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { fmtDate, fmtShort, minutesLabel } from "@/lib/format";
import { useSave } from "@/lib/hooks";

export default function OfficerDetail() {
  const { id } = useParams();
  const me = useMe();
  const { data: o, isLoading, error } = useQuery({ queryKey: ["officer", id], queryFn: () => get<any>(`/officers/${id}`) });
  const flights = useQuery({ queryKey: ["officer-flights", id], queryFn: () => get<any>(`/flights${qs({ officer: id, page_size: 20 })}`) });
  const bookings = useQuery({ queryKey: ["officer-bookings", id], queryFn: () => get<any>(`/bookings${qs({ scope: "all", officer: id, limit: 20 })}`) });
  const [edit, setEdit] = useState(false);
  const [status, setStatus] = useState(false);
  if (isLoading) return <Spinner />;
  if (error || !o) return <ErrorBox error={error} />;
  const self = o.id === me.id;
  const bookingRows: any[] = Array.isArray(bookings.data) ? bookings.data : bookings.data?.results ?? [];
  return (
    <div className="space-y-4">
      <Link to="/officers" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><ArrowLeft className="h-3.5 w-3.5" />Officer directory</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2"><h1 className="text-xl font-semibold">{o.full_name}</h1><Badge status={o.status} /></div>
          <p className="text-[13px] text-muted">{o.officer_id} · {o.designation || "No designation"} {o.department && `· ${o.department}`}</p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => setEdit(true)}>Edit details</Button>
          {!self && <Button variant={o.status === "inactive" ? "primary" : "danger"} onClick={() => setStatus(true)}>{o.status === "inactive" ? "Reactivate" : "Deactivate"}</Button>}
        </div>
      </div>
      <Card className="p-4">
        <KV items={[["Mobile", o.mobile], ["Mobile verified", o.mobile_verified_at ? fmtShort(o.mobile_verified_at) : "Not yet verified"], ["Registered", fmtDate(o.date_registered)]]} />
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Recent flights" />
          {(flights.data?.results ?? []).length === 0 ? <div className="p-4 text-[13px] text-muted">No flights recorded.</div> : (
            <Table head={["Flight", "Drone", "Start", "Duration"]}>
              {flights.data.results.map((f: any) => <tr key={f.id}><Td><Link className="text-accent" to={`/updates/flights/${f.id}`}>{f.flight_code}</Link></Td><Td>{f.drone_code}</Td><Td>{fmtShort(f.start_at)}</Td><Td>{minutesLabel(f.duration_minutes)}</Td></tr>)}
            </Table>
          )}
        </Card>
        <Card>
          <CardHeader title="Bookings involving this officer" />
          {bookingRows.length === 0 ? <div className="p-4 text-[13px] text-muted">No bookings.</div> : (
            <Table head={["Booking", "Drone", "Window", "Status"]}>
              {bookingRows.map((b: any) => <tr key={b.id}><Td><Link className="text-accent" to={`/bookings/${b.id}`}>{b.booking_code}</Link></Td><Td>{b.drone.drone_id}</Td><Td>{fmtShort(b.start_at)}</Td><Td><Badge status={b.status} label={b.status_label} /></Td></tr>)}
            </Table>
          )}
        </Card>
      </div>
      <Card>
        <CardHeader title="Recent activity" />
        {o.recent_activity.length === 0 ? <div className="p-4 text-[13px] text-muted">No recorded activity.</div> : (
          <Table head={["When", "Action", "Record", "Summary"]}>
            {o.recent_activity.map((a: any, i: number) => <tr key={i}><Td className="whitespace-nowrap">{fmtShort(a.at)}</Td><Td>{humanize(a.action)}</Td><Td>{humanize(a.entity_type)} {a.entity_label}</Td><Td>{a.summary}</Td></tr>)}
          </Table>
        )}
      </Card>
      {edit && <EditOfficer o={o} self={self} onClose={() => setEdit(false)} />}
      {status && <StatusModal o={o} onClose={() => setStatus(false)} />}
    </div>
  );
}

function EditOfficer({ o, self, onClose }: { o: any; self: boolean; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ full_name: o.full_name, designation: o.designation, department: o.department });
  const save = useSave(() => patch(self ? "/me" : `/officers/${o.id}`, f), () => { toast("Officer details updated"); onClose(); });
  return (
    <Modal open onClose={onClose} title="Edit officer details" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Full name" required><Input value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
        <Field label="Designation"><Input value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })} /></Field>
        <Field label="Department / unit"><Input value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })} /></Field>
        <p className="text-[12px] text-muted">Mobile number changes require re-registration so the new number can be verified by OTP.</p>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}

function StatusModal({ o, onClose }: { o: any; onClose: () => void }) {
  const toast = useToast();
  const target = o.status === "inactive" ? "active" : "inactive";
  const [reason, setReason] = useState("");
  const save = useSave(() => post(`/officers/${o.id}/status`, { status: target, reason }), () => { toast(`${o.full_name} ${target === "inactive" ? "deactivated" : "reactivated"}`); onClose(); });
  return (
    <Modal open onClose={onClose} title={`${target === "inactive" ? "Deactivate" : "Reactivate"} ${o.full_name}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant={target === "inactive" ? "danger" : "primary"} disabled={!reason.trim()} loading={save.isPending} onClick={() => save.mutate(undefined)}>Confirm</Button></>}>
      <div className="space-y-3">
        <p className="text-[13px]">{target === "inactive" ? "The officer will be signed out and cannot sign in. Their records remain in history." : "The officer can sign in again with OTP."}</p>
        <Field label="Reason" required><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}
