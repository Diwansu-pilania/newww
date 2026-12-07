import { useQuery } from "@tanstack/react-query";
import { Download, Paperclip, Plus, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { api, ApiError, get, patch, post } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import { useCategories, useProfiles, useSave } from "@/lib/hooks";
import { Button, Collapsible, ErrorBox, Field, Input, Modal, Notice, Select, Textarea, useToast } from "./ui";

export const DRONE_STATUS: [string, string][] = [["available", "Available"], ["under_maintenance", "Under maintenance"], ["under_inspection", "Under inspection"], ["restricted", "Restricted"], ["retired", "Retired"]];
export const BATTERY_STATUS: [string, string][] = [["available", "Available"], ["charging", "Charging"], ["under_inspection", "Under inspection"], ["restricted", "Restricted"], ["retired", "Retired"]];
export const CHARGER_STATUS: [string, string][] = [["available", "Available"], ["under_maintenance", "Under maintenance"], ["restricted", "Restricted"], ["retired", "Retired"]];
export const CONDITIONS: [string, string][] = [["serviceable", "Serviceable"], ["serviceable_with_remarks", "Serviceable with remarks"], ["unserviceable", "Unserviceable"], ["unknown", "Not yet assessed"]];
const opts = (a: [string, string][]) => a.map(([value, label]) => ({ value, label }));
const fe = (e: unknown, f: string) => (e instanceof ApiError ? e.fieldError(f) : undefined);

/* ---------------------------------------------------------------- specification key/value editor */
export function SpecEditor({ value, onChange, suggestions = [] }: { value: Record<string, string>; onChange: (v: Record<string, string>) => void; suggestions?: string[] }) {
  const rows = Object.entries(value);
  const set = (rowsNew: [string, string][]) => onChange(Object.fromEntries(rowsNew.filter(([k]) => k !== "" || true)));
  return (
    <div className="space-y-1.5">
      {rows.map(([k, v], i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
          <Input value={k} placeholder="Parameter" list="spec-suggest" onChange={(e) => set(rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))} />
          <Input value={v} placeholder="Value" onChange={(e) => set(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))} />
          <Button size="icon" variant="ghost" onClick={() => set(rows.filter((_, j) => j !== i))} aria-label="Remove"><Trash2 className="h-4 w-4" /></Button>
        </div>
      ))}
      <datalist id="spec-suggest">{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
      <Button size="sm" variant="ghost" className="text-accent" onClick={() => onChange({ ...value, [`Parameter ${rows.length + 1}`]: "" })}><Plus className="h-4 w-4" />Add specification</Button>
    </div>
  );
}

/* ---------------------------------------------------------------- attachments */
export function Attachments({ entityType, entityId }: { entityType: string; entityId: number }) {
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ["attachments", entityType, entityId], queryFn: () => get<any[]>(`/attachments?entity_type=${entityType}&entity_id=${entityId}`) });
  const upload = async (f: File) => {
    setBusy(true); setErr(null);
    const fd = new FormData();
    fd.append("file", f); fd.append("entity_type", entityType); fd.append("entity_id", String(entityId));
    try { await api("/attachments", { form: fd }); toast(`Uploaded ${f.name}`); q.refetch(); } catch (e) { setErr(e); } finally { setBusy(false); if (ref.current) ref.current.value = ""; }
  };
  return (
    <div className="space-y-2">
      {(q.data ?? []).length === 0 && <p className="text-[13px] text-muted">No documents attached.</p>}
      {(q.data ?? []).map((a) => (
        <a key={a.id} href={a.url} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2 hover:bg-canvas">
          <span className="flex min-w-0 items-center gap-2"><Paperclip className="h-4 w-4 shrink-0 text-muted" /><span className="truncate text-[13.5px]">{a.name}</span></span>
          <span className="flex shrink-0 items-center gap-2 text-[12px] text-muted">{(a.size / 1024).toFixed(0)} KB · {a.uploaded_by?.full_name} · {fmtDateTime(a.uploaded_at)}<Download className="h-4 w-4" /></span>
        </a>
      ))}
      <ErrorBox error={err} />
      <input ref={ref} type="file" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
        accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.xlsx,.docx,.log,.bin,.json" />
      <Button size="sm" onClick={() => ref.current?.click()} loading={busy}><Upload className="h-4 w-4" />Attach document</Button>
    </div>
  );
}

/* ---------------------------------------------------------------- drone */
export function DroneForm({ open, onClose, drone, onSaved }: { open: boolean; onClose: () => void; drone?: any; onSaved?: (d: any) => void }) {
  const toast = useToast();
  const cats = useCategories();
  const profiles = useProfiles();
  const [f, setF] = useState<any>(() => drone ? { ...drone, compatible_profiles: drone.compatible_profiles ?? [] } : {
    drone_id: "", name: "", category: "", manufacturer: "", model: "", serial_number: "", specifications: {}, initial_condition: "serviceable",
    status: "available", compatible_profiles: [], remarks: "", next_inspection_due: "", inspection_interval_days: "",
  });
  const save = useSave((d: any) => (drone ? patch(`/drones/${drone.id}`, d) : post("/drones", d)), (r) => { toast(drone ? "Drone updated" : `Drone ${r.drone_id} registered`); onSaved?.(r); onClose(); });
  const submit = () => {
    const body = { ...f, next_inspection_due: f.next_inspection_due || null, inspection_interval_days: f.inspection_interval_days || null,
      specifications: Object.fromEntries(Object.entries(f.specifications ?? {}).filter(([k, v]) => k.trim() && String(v).trim())) };
    if (drone) { delete body.status; delete body.registered_by; }
    save.mutate(body);
  };
  return (
    <Modal open={open} onClose={onClose} wide title={drone ? `Edit ${drone.drone_id}` : "Register drone"}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={submit}>{drone ? "Save changes" : "Register drone"}</Button></>}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Drone ID" required error={fe(save.error, "drone_id")} hint="Unique, e.g. D07"><Input value={f.drone_id} onChange={(e) => setF({ ...f, drone_id: e.target.value.toUpperCase() })} /></Field>
          <Field label="Drone name" required error={fe(save.error, "name")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Category" required error={fe(save.error, "category")}>
            <Select value={f.category} onChange={(e) => setF({ ...f, category: Number(e.target.value) })} placeholder="Select…" options={(cats.data ?? []).filter((c) => c.active).map((c) => ({ value: c.id, label: c.name }))} />
          </Field>
          <Field label="Manufacturer"><Input value={f.manufacturer} onChange={(e) => setF({ ...f, manufacturer: e.target.value })} /></Field>
          <Field label="Model"><Input value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} /></Field>
          <Field label="Serial number" error={fe(save.error, "serial_number")}><Input value={f.serial_number} onChange={(e) => setF({ ...f, serial_number: e.target.value })} /></Field>
        </div>
        <Field label="Compatible battery types" hint="Batteries of these types can be selected for this drone. Add types under Assets → Batteries → Battery types.">
          <div className="flex flex-wrap gap-2">
            {(profiles.data ?? []).map((p) => {
              const on = f.compatible_profiles.includes(p.id);
              return (
                <button key={p.id} type="button" onClick={() => setF({ ...f, compatible_profiles: on ? f.compatible_profiles.filter((x: number) => x !== p.id) : [...f.compatible_profiles, p.id] })}
                  className={`rounded-md border px-2.5 py-1.5 text-[13px] ${on ? "border-accent bg-accent-50 text-accent" : "border-line bg-white"}`}>{p.name}</button>
              );
            })}
            {(profiles.data ?? []).length === 0 && <span className="text-[13px] text-muted">No battery types registered yet.</span>}
          </div>
        </Field>
        {!drone && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Initial condition"><Select value={f.initial_condition} onChange={(e) => setF({ ...f, initial_condition: e.target.value })} options={opts(CONDITIONS)} /></Field>
            <Field label="Current operational status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} options={opts(DRONE_STATUS)} /></Field>
          </div>
        )}
        <Collapsible title="Technical specifications" defaultOpen={!drone}>
          <SpecEditor value={f.specifications ?? {}} onChange={(v) => setF({ ...f, specifications: v })} suggestions={["Max take-off weight", "Endurance (rated)", "Max range", "Payload", "Wingspan", "Wheelbase", "Max wind resistance", "Datalink"]} />
        </Collapsible>
        <Collapsible title="Inspection & remarks">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Next inspection due"><Input type="date" value={f.next_inspection_due ?? ""} onChange={(e) => setF({ ...f, next_inspection_due: e.target.value })} /></Field>
            <Field label="Inspection interval (days)"><Input type="number" min={1} value={f.inspection_interval_days ?? ""} onChange={(e) => setF({ ...f, inspection_interval_days: e.target.value })} /></Field>
          </div>
          <Field label="Remarks" className="mt-3"><Textarea value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></Field>
        </Collapsible>
        {drone && <Field label="Reason for change (kept in history)"><Input value={f.change_reason ?? ""} onChange={(e) => setF({ ...f, change_reason: e.target.value })} /></Field>}
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- battery */
export function BatteryForm({ open, onClose, battery, onSaved }: { open: boolean; onClose: () => void; battery?: any; onSaved?: (b: any) => void }) {
  const toast = useToast();
  const profiles = useProfiles();
  const [f, setF] = useState<any>(() => battery ? { ...battery } : { battery_id: "", name: "", profile: "", serial_number: "", acquisition_date: "", initial_condition: "serviceable", status: "available", custodian: null, remarks: "", next_inspection_due: "" });
  const save = useSave((d: any) => (battery ? patch(`/batteries/${battery.id}`, d) : post("/batteries", d)), (r) => { toast(battery ? "Battery updated" : `Battery ${r.battery_id} registered`); onSaved?.(r); onClose(); });
  const prof = (profiles.data ?? []).find((p) => p.id === Number(f.profile));
  const submit = () => {
    const body: any = { ...f, acquisition_date: f.acquisition_date || null, next_inspection_due: f.next_inspection_due || null };
    if (battery) { delete body.status; delete body.registered_by; delete body.compatible_drones; delete body.custodian_detail; }
    save.mutate(body);
  };
  return (
    <Modal open={open} onClose={onClose} title={battery ? `Edit ${battery.battery_id}` : "Register battery"} wide
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={submit}>{battery ? "Save changes" : "Register battery"}</Button></>}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Battery ID" required error={fe(save.error, "battery_id")} hint="Unique per physical battery"><Input value={f.battery_id} onChange={(e) => setF({ ...f, battery_id: e.target.value.toUpperCase() })} /></Field>
          <Field label="Battery name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Battery type / profile" required error={fe(save.error, "profile")}>
            <Select value={f.profile} onChange={(e) => setF({ ...f, profile: Number(e.target.value) })} placeholder="Select…" options={(profiles.data ?? []).map((p) => ({ value: p.id, label: p.name }))} />
          </Field>
        </div>
        {prof && (
          <Notice>Specifications come from the profile: {prof.chemistry} {prof.cell_configuration}, {prof.nominal_voltage} V nominal, max charge {prof.max_charge_voltage} V, {prof.rated_capacity_mah} mAh.
            Compatible drones are set on each drone.</Notice>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Serial number" error={fe(save.error, "serial_number")}><Input value={f.serial_number} onChange={(e) => setF({ ...f, serial_number: e.target.value })} /></Field>
          <Field label="Acquisition date"><Input type="date" value={f.acquisition_date ?? ""} onChange={(e) => setF({ ...f, acquisition_date: e.target.value })} /></Field>
          <Field label="Next inspection due"><Input type="date" value={f.next_inspection_due ?? ""} onChange={(e) => setF({ ...f, next_inspection_due: e.target.value })} /></Field>
          {!battery && <Field label="Initial condition"><Select value={f.initial_condition} onChange={(e) => setF({ ...f, initial_condition: e.target.value })} options={opts(CONDITIONS)} /></Field>}
          {!battery && <Field label="Current status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} options={opts(BATTERY_STATUS)} /></Field>}
        </div>
        <Field label="Remarks"><Textarea value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} rows={2} /></Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- battery profile */
export function ProfileForm({ open, onClose, profile }: { open: boolean; onClose: () => void; profile?: any }) {
  const toast = useToast();
  const [f, setF] = useState<any>(() => profile ? { ...profile } : {
    name: "", manufacturer: "", model: "", chemistry: "LiPo", cell_configuration: "", cells_in_series: "", nominal_voltage: "", max_charge_voltage: "", min_voltage: "",
    rated_capacity_mah: "", recommended_charge_current_a: "", recommended_charge_voltage: "", charge_temp_min_c: "", charge_temp_max_c: "", discharge_temp_min_c: "", discharge_temp_max_c: "",
    rated_cycle_life: "", rated_cycle_life_condition: "", datasheet_reference: "", notes: "",
  });
  const save = useSave((d: any) => (profile ? patch(`/battery-profiles/${profile.id}`, d) : post("/battery-profiles", d)), () => { toast("Battery type saved"); onClose(); });
  const nul = (o: any) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === "" ? null : v]));
  const n = (k: string, label: string, unit?: string, req?: boolean) => (
    <Field label={`${label}${unit ? ` (${unit})` : ""}`} required={req} error={fe(save.error, k)}>
      <Input type="number" step="any" value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </Field>
  );
  return (
    <Modal open={open} onClose={onClose} wide title={profile ? `Edit ${profile.name}` : "Add battery type / profile"}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => { const b = nul(f); ["name", "manufacturer", "model", "cell_configuration", "notes", "datasheet_reference", "rated_cycle_life_condition"].forEach((k) => (b[k] = b[k] ?? "")); delete b.created_by; delete b.battery_count; save.mutate(b); }}>Save</Button></>}>
      <div className="space-y-3">
        <Notice tone="warning">Enter values exactly as given in the manufacturer's datasheet. Batteries of the same chemistry can have different charging limits.</Notice>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Profile name" required error={fe(save.error, "name")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Manufacturer" required error={fe(save.error, "manufacturer")}><Input value={f.manufacturer} onChange={(e) => setF({ ...f, manufacturer: e.target.value })} /></Field>
          <Field label="Model" required error={fe(save.error, "model")}><Input value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} /></Field>
          <Field label="Chemistry" required><Select value={f.chemistry} onChange={(e) => setF({ ...f, chemistry: e.target.value })} options={["LiPo", "LiHV", "Li-ion", "LiFePO4", "Smart", "Other"].map((v) => ({ value: v, label: v }))} /></Field>
          <Field label="Cell configuration" required hint="e.g. 6S1P" error={fe(save.error, "cell_configuration")}><Input value={f.cell_configuration} onChange={(e) => setF({ ...f, cell_configuration: e.target.value.toUpperCase() })} /></Field>
          {n("cells_in_series", "Cells in series", "", true)}
          {n("nominal_voltage", "Nominal voltage", "V", true)}
          {n("max_charge_voltage", "Max permitted charge voltage", "V", true)}
          {n("min_voltage", "Min permitted voltage", "V")}
          {n("rated_capacity_mah", "Rated capacity", "mAh", true)}
          {n("recommended_charge_current_a", "Recommended charge current", "A")}
          {n("recommended_charge_voltage", "Recommended charge voltage", "V")}
          {n("charge_temp_min_c", "Charge temp min", "°C")}
          {n("charge_temp_max_c", "Charge temp max", "°C")}
          {n("discharge_temp_min_c", "Discharge temp min", "°C")}
          {n("discharge_temp_max_c", "Discharge temp max", "°C")}
          {n("rated_cycle_life", "Rated cycle life", "cycles")}
          <Field label="Cycle-life condition"><Input value={f.rated_cycle_life_condition} placeholder="e.g. to 80% at 1C" onChange={(e) => setF({ ...f, rated_cycle_life_condition: e.target.value })} /></Field>
        </div>
        <Field label="Datasheet reference"><Input value={f.datasheet_reference} onChange={(e) => setF({ ...f, datasheet_reference: e.target.value })} /></Field>
        <Field label="Notes"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- charger */
export function ChargerForm({ open, onClose, charger }: { open: boolean; onClose: () => void; charger?: any }) {
  const toast = useToast();
  const profiles = useProfiles();
  const [f, setF] = useState<any>(() => charger ? { ...charger } : { charger_id: "", name: "", manufacturer: "", model: "", serial_number: "", specifications: {}, compatible_profiles: [], status: "available", remarks: "" });
  const save = useSave((d: any) => (charger ? patch(`/chargers/${charger.id}`, d) : post("/chargers", d)), () => { toast("Charger saved"); onClose(); });
  return (
    <Modal open={open} onClose={onClose} wide title={charger ? `Edit ${charger.charger_id}` : "Register charger"}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => { const b = { ...f }; delete b.registered_by; delete b.compatible_profile_names; save.mutate(b); }}>Save</Button></>}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Charger ID" required error={fe(save.error, "charger_id")}><Input value={f.charger_id} onChange={(e) => setF({ ...f, charger_id: e.target.value.toUpperCase() })} /></Field>
          <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} options={opts(CHARGER_STATUS)} /></Field>
          <Field label="Manufacturer"><Input value={f.manufacturer} onChange={(e) => setF({ ...f, manufacturer: e.target.value })} /></Field>
          <Field label="Model"><Input value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} /></Field>
          <Field label="Serial number"><Input value={f.serial_number} onChange={(e) => setF({ ...f, serial_number: e.target.value })} /></Field>
        </div>
        <Field label="Compatible battery types" hint="Leave empty if the charger accepts all types">
          <div className="flex flex-wrap gap-2">
            {(profiles.data ?? []).map((p) => {
              const on = f.compatible_profiles.includes(p.id);
              return <button key={p.id} type="button" onClick={() => setF({ ...f, compatible_profiles: on ? f.compatible_profiles.filter((x: number) => x !== p.id) : [...f.compatible_profiles, p.id] })}
                className={`rounded-md border px-2.5 py-1.5 text-[13px] ${on ? "border-accent bg-accent-50 text-accent" : "border-line bg-white"}`}>{p.name}</button>;
            })}
          </div>
        </Field>
        <Collapsible title="Specifications" defaultOpen={!charger}><SpecEditor value={f.specifications ?? {}} onChange={(v) => setF({ ...f, specifications: v })} suggestions={["Channels", "Max power", "Max current", "Input"]} /></Collapsible>
        <Field label="Remarks"><Textarea rows={2} value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- categories */
export function CategoryManager({ open, onClose }: { open: boolean; onClose: () => void }) {
  const cats = useCategories();
  const toast = useToast();
  const [name, setName] = useState("");
  const add = useSave((n: string) => post("/drone-categories", { name: n, active: true }), () => { setName(""); toast("Category added"); });
  const toggle = useSave((c: any) => patch(`/drone-categories/${c.id}`, { active: !c.active }));
  return (
    <Modal open={open} onClose={onClose} title="Drone categories">
      <div className="space-y-2">
        {(cats.data ?? []).map((c) => (
          <div key={c.id} className="flex items-center justify-between rounded-md border border-line px-3 py-2">
            <span className="text-[14px]">{c.name} <span className="text-[12px] text-muted">· {c.drone_count} drones</span></span>
            <Button size="sm" variant="ghost" onClick={() => toggle.mutate(c)}>{c.active ? "Hide from new bookings" : "Re-activate"}</Button>
          </div>
        ))}
        <form className="flex gap-2 pt-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) add.mutate(name.trim()); }}>
          <Input placeholder="New category, e.g. Tethered" value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" variant="primary" loading={add.isPending}>Add</Button>
        </form>
        <ErrorBox error={add.error || toggle.error} />
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- status change */
export function StatusChange({ open, onClose, path, current, options, title }: { open: boolean; onClose: () => void; path: string; current: string; options: [string, string][]; title: string }) {
  const toast = useToast();
  const [status, setStatus] = useState(current);
  const [reason, setReason] = useState("");
  const save = useSave(() => post(path, { status, reason }), () => { toast("Status updated"); onClose(); });
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Update status</Button></>}>
      <div className="space-y-3">
        <Field label="Recorded operational status"><Select value={status} onChange={(e) => setStatus(e.target.value)} options={opts(options)} /></Field>
        <Field label="Reason" required hint="Visible to everyone and kept in the history"><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}
