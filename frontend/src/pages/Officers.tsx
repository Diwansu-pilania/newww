import { useQuery } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, Notice, PageHeader, Segmented, Spinner, Table, Td, useToast } from "@/components/ui";
import { get, post, qs } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { useSave } from "@/lib/hooks";

export default function Officers() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [invite, setInvite] = useState(false);
  const { data, isLoading, error } = useQuery({ queryKey: ["officers", q, status], queryFn: () => get<any[]>(`/officers${qs({ q, status })}`) });
  return (
    <div>
      <PageHeader title="Officer directory" sub="All officers have the same access. Any active officer can register another officer, who then verifies their mobile number by OTP."
        actions={<Button variant="primary" onClick={() => setInvite(true)}><UserPlus className="h-4 w-4" />Register officer</Button>} />
      <div className="mb-3 flex flex-wrap gap-2">
        <Input className="w-72" placeholder="Search name, ID, designation, mobile…" value={q} onChange={(e) => setQ(e.target.value)} />
        <Segmented value={status} onChange={setStatus} options={[{ value: "", label: "All" }, { value: "active", label: "Active" }, { value: "pending", label: "Pending verification" }, { value: "inactive", label: "Inactive" }]} />
      </div>
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : (data ?? []).length === 0 ? <Empty title="No officers match" /> : (
        <Card>
          <Table head={["Officer", "Designation", "Department", "Mobile", "Status", "Registered"]}>
            {data!.map((o) => (
              <tr key={o.id}>
                <Td><Link to={`/officers/${o.id}`} className="font-medium text-accent">{o.full_name}</Link><div className="text-[12px] text-muted">{o.officer_id}</div></Td>
                <Td>{o.designation || "—"}</Td><Td>{o.department || "—"}</Td><Td className="whitespace-nowrap">{o.mobile}</Td>
                <Td><Badge status={o.status} label={o.status === "pending" ? "Pending verification" : undefined} /></Td>
                <Td>{fmtDate(o.date_registered)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      {invite && <InviteOfficer onClose={() => setInvite(false)} />}
    </div>
  );
}

function InviteOfficer({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ full_name: "", mobile: "", designation: "", department: "", officer_id: "" });
  const save = useSave(() => post("/officers", f), (r: any) => { toast(`${r.full_name} registered as ${r.officer_id}. They can now sign in with an OTP sent to ${r.mobile}.`); onClose(); });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open onClose={onClose} title="Register officer"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!f.full_name || !f.mobile} onClick={() => save.mutate(undefined)}>Register</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Full name" required><Input value={f.full_name} onChange={set("full_name")} /></Field>
        <Field label="Mobile number" required hint="Indian numbers may be entered without +91."><Input inputMode="tel" value={f.mobile} onChange={set("mobile")} /></Field>
        <Field label="Designation"><Input value={f.designation} onChange={set("designation")} /></Field>
        <Field label="Department / unit"><Input value={f.department} onChange={set("department")} /></Field>
        <Field label="Officer ID" hint="Leave blank to assign the next ID automatically."><Input value={f.officer_id} onChange={set("officer_id")} /></Field>
      </div>
      <Notice className="mt-3" tone="info">The account stays "pending verification" until the officer signs in with the OTP sent to this number.</Notice>
      <ErrorBox error={save.error} className="mt-3" />
    </Modal>
  );
}
