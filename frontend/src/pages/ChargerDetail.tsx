import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Pencil, Wrench } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Attachments, ChargerForm } from "@/components/forms";
import { ChangeHistory } from "@/components/shared";
import { Badge, Button, Card, CardHeader, ErrorBox, Field, Input, KV, Modal, Select, Spinner, Table, Td, Textarea, useToast } from "@/components/ui";
import { get, post } from "@/lib/api";
import { fmtDate, fmtShort, minutesLabel } from "@/lib/format";
import { useSave } from "@/lib/hooks";

export default function ChargerDetail() {
  const { id } = useParams();
  const { data, isLoading, error } = useQuery({ queryKey: ["charger", id], queryFn: () => get<any>(`/chargers/${id}/history`) });
  const [edit, setEdit] = useState(false);
  const [maint, setMaint] = useState(false);
  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  const c = data.charger;
  return (
    <div className="space-y-4">
      <Link to="/assets?section=chargers" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" />Chargers</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><div className="flex items-center gap-2"><h1 className="text-[22px] font-semibold">{c.charger_id}</h1><Badge status={c.status} /></div>
          <div className="text-[13px] text-muted">{c.name} · {[c.manufacturer, c.model].filter(Boolean).join(" ")}</div></div>
        <div className="flex gap-2"><Button size="sm" onClick={() => setMaint(true)}><Wrench className="h-4 w-4" />Maintenance</Button><Button size="sm" variant="ghost" onClick={() => setEdit(true)}><Pencil className="h-4 w-4" />Edit</Button></div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardHeader title="Specifications" /><div className="p-4"><KV cols={1} items={[["Compatible battery types", c.compatible_profile_names.join(", ") || "All types"], ["Serial number", c.serial_number],
          ["Registered", `${fmtDate(c.registration_date)} by ${c.registered_by?.full_name}`], ["Remarks", c.remarks], ...(Object.entries(c.specifications ?? {}) as [string, string][])]} /></div></Card>
        <Card><CardHeader title="Maintenance history" />
          <div className="space-y-2 p-4 text-[13px]">{data.maintenance.length === 0 ? <p className="text-muted">No maintenance recorded.</p> : data.maintenance.map((m: any) => (
            <div key={m.id}><b>{m.title}</b> · {m.status} · {fmtDate(m.completed_at ?? m.created_at)} · {m.by}{m.work_done && <div className="text-muted">{m.work_done}</div>}</div>))}</div>
        </Card>
      </div>
      <Card><CardHeader title="Recent charging sessions" />
        {data.recent_sessions.length === 0 ? <p className="px-4 py-3 text-[13px] text-muted">No sessions recorded with this charger.</p> : (
          <Table head={["Session", "Battery", "Start", "Duration", "Operator"]}>{data.recent_sessions.map((s: any) => <tr key={s.session_code}><Td>{s.session_code}</Td><Td>{s.battery}</Td><Td>{fmtShort(s.start_at)}</Td><Td>{minutesLabel(s.duration_minutes)}</Td><Td>{s.operator}</Td></tr>)}</Table>
        )}
      </Card>
      <Card><CardHeader title="Documents" /><div className="p-4"><Attachments entityType="charger" entityId={c.id} /></div></Card>
      <ChangeHistory entityType="charger" entityId={c.id} />
      {edit && <ChargerForm open charger={c} onClose={() => setEdit(false)} />}
      {maint && <ChargerMaint id={c.id} onClose={() => setMaint(false)} />}
    </div>
  );
}

function ChargerMaint({ id, onClose }: { id: number; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ title: "", description: "", status: "completed", work_done: "" });
  const save = useSave(() => post("/maintenance", { charger: id, ...f, completed_at: f.status === "completed" ? new Date().toISOString() : null, started_at: new Date().toISOString() }), () => { toast("Maintenance recorded"); onClose(); });
  return (
    <Modal open onClose={onClose} title="Charger maintenance" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Title" required><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} options={[["scheduled", "Scheduled"], ["in_progress", "In progress"], ["completed", "Completed"]].map(([v, l]) => ({ value: v, label: l }))} /></Field>
        <Field label="Work done"><Textarea rows={2} value={f.work_done} onChange={(e) => setF({ ...f, work_done: e.target.value })} /></Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}
