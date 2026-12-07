import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, BatteryFull, ClipboardCheck, PlaneTakeoff, Plus, Save, ShieldAlert, Wrench, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CONDITIONS, DRONE_STATUS } from "@/components/forms";
import { CrewPicker, type CrewMember } from "@/components/pickers";
import { Badge, Button, Card, Collapsible, Empty, ErrorBox, Field, humanize, Input, Modal, Notice, PageHeader, SearchSelect, SectionTabs, Segmented, Select, Spinner, Table, Td, Textarea, useToast } from "@/components/ui";
import { ApiError, get, patch, post, qs } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { useDraft } from "@/lib/draft";
import { fmtDateTime, fmtShort, isoToLocalParts, minutesLabel, nowParts, relTime, toIso } from "@/lib/format";
import { useBatteries, useDrones, useSave, useSettings } from "@/lib/hooks";

export default function DroneUpdates() {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") ?? "flights";
  const set = (k: string, v?: string) => { const n = new URLSearchParams(sp); v ? n.set(k, v) : n.delete(k); setSp(n, { replace: true }); };
  const [issueForm, setIssueForm] = useState<"" | "issue" | "inspection" | "maintenance">("");
  return (
    <div>
      <PageHeader title="Drone Updates" sub="Daily flight reports, observations, equipment issues and inspections"
        actions={<>
          <Button onClick={() => setIssueForm("issue")}><ShieldAlert className="h-4 w-4" />Report issue</Button>
          <Button onClick={() => setIssueForm("inspection")}><ClipboardCheck className="h-4 w-4" />Inspection</Button>
          <Button variant="primary" onClick={() => set("new", "flight")}><PlaneTakeoff className="h-4 w-4" />Quick flight report</Button>
        </>} />
      <SectionTabs value={tab} onChange={(v) => setSp(new URLSearchParams({ tab: v }), { replace: true })} tabs={[{ value: "flights", label: "Flight Reports" }, { value: "issues", label: "Issues & Inspections" }]} />
      {tab === "flights" ? <FlightList /> : <IssuesSection onNew={setIssueForm} />}
      {sp.get("new") === "flight" && <QuickFlightReport onClose={() => set("new")} presetDrone={sp.get("drone")} presetBooking={sp.get("booking")} />}
      {issueForm && <IssueInspectionForm open kind={issueForm} onClose={() => setIssueForm("")} />}
    </div>
  );
}

function FlightList() {
  const [sp] = useSearchParams();
  const today = nowParts().date;
  const [drone, setDrone] = useState("");
  const [from, setFrom] = useState(sp.get("date") === "today" ? today : "");
  const [verification, setVerification] = useState(sp.get("verification") ?? "");
  const [outcome, setOutcome] = useState("");
  const drones = useDrones("?include_retired=1");
  const { data, isLoading, error } = useQuery({
    queryKey: ["flights", drone, from, verification, outcome],
    queryFn: () => get<any>(`/flights${qs({ drone, date_from: from, date_to: sp.get("date") === "today" ? today : undefined, verification, outcome, page_size: 100 })}`),
  });
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <Select className="w-auto" value={drone} onChange={(e) => setDrone(e.target.value)} options={[{ value: "", label: "All drones" }, ...(drones.data ?? []).map((d) => ({ value: d.id, label: d.drone_id }))]} />
        <Input type="date" className="w-auto" value={from} onChange={(e) => setFrom(e.target.value)} title="From date" />
        <Select className="w-auto" value={outcome} onChange={(e) => setOutcome(e.target.value)} options={[{ value: "", label: "Any outcome" }, { value: "normal", label: "Normal" }, { value: "issue", label: "Issue reported" }]} />
        <Select className="w-auto" value={verification} onChange={(e) => setVerification(e.target.value)} options={[{ value: "", label: "Any verification" }, { value: "submitted", label: "Awaiting verification" }, { value: "verified", label: "Verified" }]} />
      </div>
      <Card>
        {isLoading ? <Spinner /> : error ? <ErrorBox error={error} /> : data.results.length === 0 ? <Empty icon={<PlaneTakeoff className="h-8 w-8" />} title="No flight reports" sub="Use Quick flight report after each sortie." /> : (
          <Table head={["Flight", "Drone", "Start – end", "Duration", "Crew", "Batteries", "Outcome", "Verification"]}>
            {data.results.map((f: any) => (
              <tr key={f.id} className="hover:bg-canvas">
                <Td><Link className="font-medium text-accent hover:underline" to={`/updates/flights/${f.id}`}>{f.flight_code}</Link><div className="text-[11.5px] text-muted">by {f.reported_by.full_name}</div></Td>
                <Td>{f.drone_code}</Td>
                <Td className="whitespace-nowrap">{fmtShort(f.start_at)} – {fmtShort(f.end_at).split(", ").pop()}</Td>
                <Td>{minutesLabel(f.duration_minutes)}</Td>
                <Td className="text-[12.5px]">{f.crew.map((c: any) => c.officer.full_name).join(", ")}</Td>
                <Td className="text-[12.5px]">{f.batteries.map((b: any) => b.battery_code).join(", ") || "—"}</Td>
                <Td><Badge status={f.outcome} label={f.outcome === "issue" ? "Issue" : "Normal"} /></Td>
                <Td><Badge status={f.verification_status} label={f.verification_status === "verified" ? "Verified" : "Awaiting"} /></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

/* ------------------------------------------------------------------------- quick flight report */
type BatRow = { battery: number; initial_voltage: string; final_voltage: string; initial_soc: string; final_soc: string; consumed_mah: string; remarks: string };
type FlightDraft = {
  drone: number | null; booking: number | null; date: string; start: string; end: string; endNextDay: boolean; crew: CrewMember[]; batteries: BatRow[]; outcome: "normal" | "issue"; remarks: string;
  location: string; flight_plan_ref: string; equipment_observations: string; temperature_c: string; detailed_observations: string; lessons_learned: string;
  issue: { description: string; category: string; severity: string; grounding: boolean; time: string; immediate_action: string; follow_up: string; status: string };
};

export function QuickFlightReport({ onClose, presetDrone, presetBooking }: { onClose: () => void; presetDrone?: string | null; presetBooking?: string | null }) {
  const me = useMe();
  const toast = useToast();
  const nav = useNavigate();
  const settings = useSettings();
  const n = nowParts();
  const initial: FlightDraft = {
    drone: presetDrone ? Number(presetDrone) : null, booking: presetBooking ? Number(presetBooking) : null, date: n.date, start: "", end: n.time, endNextDay: false,
    crew: [{ officer: me.id, role: "responsible" }], batteries: [], outcome: "normal", remarks: "", location: "", flight_plan_ref: "", equipment_observations: "",
    temperature_c: "", detailed_observations: "", lessons_learned: "",
    issue: { description: "", category: "", severity: "medium", grounding: false, time: "", immediate_action: "", follow_up: "", status: "open" },
  };
  const { value: f, setValue: setF, patch: p, savedAt, clear } = useDraft<FlightDraft>(`flight:${me.id}`, initial);
  const drones = useDrones();
  const compatible = useBatteries(f.drone ? `?compatible_with=${f.drone}&lite=1` : "?none=1");
  const suggestions = useQuery({ queryKey: ["flight-suggestions"], queryFn: () => get<any[]>("/flights/suggestions") });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (presetDrone && f.drone !== Number(presetDrone)) p({ drone: Number(presetDrone), batteries: [] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetDrone]);

  const endDate = useMemo(() => {
    if (!f.endNextDay) return f.date;
    const d = new Date(`${f.date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10);
  }, [f.date, f.endNextDay]);
  const duration = f.start && f.end ? Math.round((new Date(toIso(endDate, f.end)).getTime() - new Date(toIso(f.date, f.start)).getTime()) / 60000) : null;

  const applySuggestion = (s: any) => {
    const st = isoToLocalParts(s.start_at);
    setF({ ...f, drone: s.drone, booking: s.booking, date: st.date, start: st.time,
      crew: s.crew.length ? s.crew : f.crew, batteries: s.batteries.map((b: number) => ({ battery: b, initial_voltage: "", final_voltage: "", initial_soc: "", final_soc: "", consumed_mah: "", remarks: "" })) });
  };
  const toggleBattery = (id: number) => {
    const has = f.batteries.some((b) => b.battery === id);
    p({ batteries: has ? f.batteries.filter((b) => b.battery !== id) : [...f.batteries, { battery: id, initial_voltage: "", final_voltage: "", initial_soc: "", final_soc: "", consumed_mah: "", remarks: "" }] });
  };
  const setBat = (id: number, k: keyof BatRow, v: string) => p({ batteries: f.batteries.map((b) => (b.battery === id ? { ...b, [k]: v } : b)) });

  const submit = async () => {
    setError(null);
    if (!f.drone) return setError(new ApiError("Select the drone that flew.", 400));
    if (!f.start || !f.end) return setError(new ApiError("Enter the actual start and end times.", 400));
    if (duration !== null && duration <= 0) return setError(new ApiError("End time must be after the start time. Tick “ends next day” for flights past midnight.", 400));
    const nz = (v: string) => (v === "" ? null : v);
    const body: any = {
      drone: f.drone, booking: f.booking, start_at: toIso(f.date, f.start), end_at: toIso(endDate, f.end), crew: f.crew, outcome: f.outcome, remarks: f.remarks,
      batteries: f.batteries.map((b) => ({ battery: b.battery, initial_voltage: nz(b.initial_voltage), final_voltage: nz(b.final_voltage), initial_soc: nz(b.initial_soc), final_soc: nz(b.final_soc), consumed_mah: nz(b.consumed_mah), remarks: b.remarks })),
      location: f.location, flight_plan_ref: f.flight_plan_ref, equipment_observations: f.equipment_observations, temperature_c: nz(f.temperature_c),
      detailed_observations: f.detailed_observations, lessons_learned: f.lessons_learned,
    };
    if (f.outcome === "issue") body.issue = { ...f.issue, observed_at: f.issue.time ? toIso(f.date, f.issue.time) : undefined };
    setBusy(true);
    try {
      const r = await post("/flights", body);
      clear();
      toast(`Flight ${r.flight.flight_code} saved (${minutesLabel(r.flight.duration_minutes)})`);
      onClose();
      nav(`/updates/flights/${r.flight.id}`);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  const drone = (drones.data ?? []).find((d) => d.id === f.drone);
  return (
    <Modal open onClose={onClose} wide title="Quick flight report"
      footer={<>
        <span className="mr-auto self-center text-[12px] text-muted">{savedAt ? `Draft saved ${relTime(new Date(savedAt).toISOString())}` : "Reporting as " + me.full_name}</span>
        <Button variant="ghost" onClick={() => { clear(); }}>Clear</Button>
        <Button onClick={onClose}><Save className="h-4 w-4" />Keep draft</Button>
        <Button variant="primary" loading={busy} onClick={submit}>Submit report</Button>
      </>}>
      <div className="space-y-4">
        {(suggestions.data ?? []).length > 0 && !f.drone && (
          <Notice>Your bookings without a flight report:{" "}
            {suggestions.data!.map((s) => <button key={s.booking} className="ml-1 rounded border border-sky-300 bg-white px-2 py-0.5 text-[12.5px] font-medium text-sky-800 hover:bg-sky-100" onClick={() => applySuggestion(s)}>{s.booking_code} · {s.drone_code} · {fmtShort(s.start_at)}</button>)}
          </Notice>
        )}
        <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_1fr]">
          <Field label="Drone" required>
            <SearchSelect items={drones.data ?? []} value={f.drone} onChange={(k) => p({ drone: k as number | null, batteries: [], booking: null })} getKey={(d) => d.id}
              getLabel={(d) => `${d.drone_id} – ${d.name}`} getSub={(d) => `${d.category_name} · ${d.live.label}`} />
          </Field>
          <Field label="Flight date" required><Input type="date" value={f.date} max={n.date} onChange={(e) => p({ date: e.target.value })} /></Field>
          <Field label="Actual start" required><Input type="time" value={f.start} onChange={(e) => p({ start: e.target.value })} /></Field>
          <Field label="Actual end" required><Input type="time" value={f.end} onChange={(e) => p({ end: e.target.value })} /></Field>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-[13px]">
          <span className="rounded-md bg-canvas px-2.5 py-1">Duration: <b>{duration === null ? "—" : duration > 0 ? minutesLabel(duration) : "check times"}</b></span>
          <label className="flex items-center gap-1.5 text-muted"><input type="checkbox" checked={f.endNextDay} onChange={(e) => p({ endNextDay: e.target.checked })} />Ends next day</label>
          {f.booking && <span className="text-muted">Linked to booking #{f.booking} <button className="text-accent" onClick={() => p({ booking: null })}>unlink</button></span>}
        </div>
        {drone?.open_issues > 0 && <Notice tone="warning">{drone.drone_id} has {drone.open_issues} unresolved issue(s). <Link className="underline" to={`/assets/drones/${drone.id}`}>View</Link></Notice>}

        <CrewPicker value={f.crew} onChange={(crew) => p({ crew })} />

        <div>
          <div className="mb-1 text-[12.5px] font-medium">Batteries used</div>
          {!f.drone ? <p className="text-[13px] text-muted">Select a drone to see compatible batteries.</p> : (
            <div className="flex flex-wrap gap-2">
              {(compatible.data ?? []).map((b) => {
                const on = f.batteries.some((x) => x.battery === b.id);
                return <button key={b.id} type="button" onClick={() => toggleBattery(b.id)}
                  className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[13px] ${on ? "border-accent bg-accent-50 text-accent" : "border-line bg-white"}`}>
                  <BatteryFull className="h-4 w-4" />{b.battery_id}</button>;
              })}
              {(compatible.data ?? []).length === 0 && <span className="text-[13px] text-muted">No compatible batteries registered for this drone.</span>}
            </div>
          )}
          {f.batteries.length > 0 && (
            <div className="mt-2 space-y-2">
              {f.batteries.map((b) => {
                const info = (compatible.data ?? []).find((x) => x.id === b.battery);
                return (
                  <div key={b.battery} className="rounded-md border border-line p-2.5">
                    <div className="mb-1.5 flex items-center justify-between text-[13px] font-medium">{info?.battery_id ?? `#${b.battery}`}
                      <button onClick={() => toggleBattery(b.battery)} className="text-muted"><X className="h-4 w-4" /></button></div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <Input inputMode="decimal" placeholder="Initial V" value={b.initial_voltage} onChange={(e) => setBat(b.battery, "initial_voltage", e.target.value)} />
                      <Input inputMode="decimal" placeholder="Final V" value={b.final_voltage} onChange={(e) => setBat(b.battery, "final_voltage", e.target.value)} />
                      <Input inputMode="decimal" placeholder="Initial SOC %" value={b.initial_soc} onChange={(e) => setBat(b.battery, "initial_soc", e.target.value)} />
                      <Input inputMode="decimal" placeholder="Final SOC %" value={b.final_soc} onChange={(e) => setBat(b.battery, "final_soc", e.target.value)} />
                      <Input inputMode="numeric" placeholder="Consumed mAh (if measured)" className="col-span-2" value={b.consumed_mah} onChange={(e) => setBat(b.battery, "consumed_mah", e.target.value)} />
                      <Input placeholder="Usage remarks" className="col-span-2" value={b.remarks} onChange={(e) => setBat(b.battery, "remarks", e.target.value)} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <Field label="Flight outcome" required>
          <Segmented value={f.outcome} onChange={(v) => p({ outcome: v })} options={[{ value: "normal", label: "Normal" }, { value: "issue", label: "Issue reported" }]} />
        </Field>
        {f.outcome === "issue" && (
          <div className="space-y-3 rounded-md border border-red-200 bg-red-50/40 p-3">
            <Field label="Issue description" required><Textarea value={f.issue.description} onChange={(e) => p({ issue: { ...f.issue, description: e.target.value } })} /></Field>
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="Category"><Select value={f.issue.category} onChange={(e) => p({ issue: { ...f.issue, category: e.target.value } })} placeholder="Select…" options={(settings.data?.values.issue_categories ?? []).map((c: string) => ({ value: c, label: c }))} /></Field>
              <Field label="Severity"><Select value={f.issue.severity} onChange={(e) => p({ issue: { ...f.issue, severity: e.target.value } })} options={["low", "medium", "high", "critical"].map((v) => ({ value: v, label: humanize(v) }))} /></Field>
              <Field label="Time observed"><Input type="time" value={f.issue.time} onChange={(e) => p({ issue: { ...f.issue, time: e.target.value } })} /></Field>
              <Field label="Status"><Select value={f.issue.status} onChange={(e) => p({ issue: { ...f.issue, status: e.target.value } })} options={[["open", "Open"], ["under_review", "Under review"], ["resolved", "Resolved"]].map(([v, l]) => ({ value: v, label: l }))} /></Field>
            </div>
            <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={f.issue.grounding} onChange={(e) => p({ issue: { ...f.issue, grounding: e.target.checked } })} />Ground the drone (block bookings until resolved)</label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Immediate observations / action"><Textarea rows={2} value={f.issue.immediate_action} onChange={(e) => p({ issue: { ...f.issue, immediate_action: e.target.value } })} /></Field>
              <Field label="Follow-up required"><Textarea rows={2} value={f.issue.follow_up} onChange={(e) => p({ issue: { ...f.issue, follow_up: e.target.value } })} /></Field>
            </div>
            <p className="text-[12px] text-muted">Reported by {me.full_name}.</p>
          </div>
        )}
        <Field label="Short remarks"><Input value={f.remarks} onChange={(e) => p({ remarks: e.target.value })} placeholder="e.g. Mapping run completed, 3 sorties" /></Field>
        <Collapsible title="Additional details" badge={<span className="text-[12px] font-normal text-muted">optional</span>}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Location"><Input value={f.location} onChange={(e) => p({ location: e.target.value })} /></Field>
            <Field label="Approved flight-plan ref."><Input value={f.flight_plan_ref} onChange={(e) => p({ flight_plan_ref: e.target.value })} /></Field>
            <Field label="Temperature (°C)"><Input inputMode="decimal" value={f.temperature_c} onChange={(e) => p({ temperature_c: e.target.value })} /></Field>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <Field label="Equipment observations"><Textarea rows={2} value={f.equipment_observations} onChange={(e) => p({ equipment_observations: e.target.value })} /></Field>
            <Field label="Detailed operational observations"><Textarea rows={2} value={f.detailed_observations} onChange={(e) => p({ detailed_observations: e.target.value })} /></Field>
            <Field label="Lessons learned"><Textarea rows={2} value={f.lessons_learned} onChange={(e) => p({ lessons_learned: e.target.value })} /></Field>
          </div>
          <p className="mt-2 text-[12px] text-muted">Attach flight-plan documents or logs on the flight page after submitting.</p>
        </Collapsible>
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------------- issues & inspections */
function IssuesSection({ onNew }: { onNew: (k: "issue" | "inspection" | "maintenance") => void }) {
  const [view, setView] = useState<"issues" | "inspections" | "maintenance">("issues");
  const [filter, setFilter] = useState("open,under_review");
  const issues = useQuery({ queryKey: ["issues", filter], queryFn: () => get<any>(`/issues${qs({ status: filter, page_size: 200 })}`), enabled: view === "issues" });
  const insp = useQuery({ queryKey: ["inspections", "drone"], queryFn: () => get<any>(`/inspections?asset_type=drone&page_size=100`), enabled: view === "inspections" });
  const maint = useQuery({ queryKey: ["maintenance"], queryFn: () => get<any>(`/maintenance?page_size=100`), enabled: view === "maintenance" });
  const [act, setAct] = useState<any>(null);
  const [editMaint, setEditMaint] = useState<any>(null);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented value={view} onChange={setView} options={[{ value: "issues", label: "Issues" }, { value: "inspections", label: "Inspections" }, { value: "maintenance", label: "Maintenance" }]} />
        {view === "issues" && <Select className="w-auto" value={filter} onChange={(e) => setFilter(e.target.value)} options={[{ value: "open,under_review", label: "Unresolved" }, { value: "resolved", label: "Resolved" }, { value: "closed", label: "Closed / verified" }, { value: "", label: "All" }]} />}
        <Button size="sm" className="ml-auto" onClick={() => onNew(view === "issues" ? "issue" : view === "inspections" ? "inspection" : "maintenance")}><Plus className="h-4 w-4" />New {view === "issues" ? "issue" : view === "inspections" ? "inspection" : "maintenance record"}</Button>
      </div>
      <Card>
        {view === "issues" && (issues.isLoading ? <Spinner /> : issues.data.results.length === 0 ? <Empty icon={<AlertTriangle className="h-8 w-8" />} title="No issues in this view" /> : (
          <Table head={["Drone", "Issue", "Severity", "Status", "Observed", "Reported by", ""]}>
            {issues.data.results.map((i: any) => (
              <tr key={i.id}>
                <Td><Link className="font-medium text-accent hover:underline" to={`/assets/drones/${i.drone}`}>{i.drone_code}</Link></Td>
                <Td className="max-w-md"><div>{i.description}</div>{i.flight_code && <div className="text-[12px] text-muted">During {i.flight_code}</div>}{i.resolution_notes && <div className="mt-1 whitespace-pre-line text-[12px] text-muted">{i.resolution_notes}</div>}</Td>
                <Td><Badge status={i.severity} />{i.grounding && <Badge className="ml-1" status="restricted" label="Grounding" />}</Td>
                <Td><Badge status={i.status} /></Td>
                <Td className="whitespace-nowrap">{fmtShort(i.observed_at)}</Td>
                <Td>{i.reported_by_detail?.full_name}</Td>
                <Td><Button size="sm" variant="ghost" onClick={() => setAct(i)}>Update</Button></Td>
              </tr>
            ))}
          </Table>
        ))}
        {view === "inspections" && (insp.isLoading ? <Spinner /> : insp.data.results.length === 0 ? <Empty title="No drone inspections recorded" /> : (
          <Table head={["Drone", "Date", "Outcome", "Condition", "Observations", "Corrective action", "Inspected by"]}>
            {insp.data.results.map((i: any) => (
              <tr key={i.id}><Td><Link className="font-medium text-accent" to={`/assets/drones/${i.drone}`}>{i.asset_label.code}</Link></Td><Td className="whitespace-nowrap">{fmtShort(i.inspected_at)}</Td>
                <Td><Badge status={i.outcome} /></Td><Td>{humanize(i.condition)}</Td><Td className="max-w-sm">{i.observations}</Td><Td className="max-w-xs">{i.corrective_action || "—"}</Td><Td>{i.inspected_by_detail?.full_name}</Td></tr>
            ))}
          </Table>
        ))}
        {view === "maintenance" && (maint.isLoading ? <Spinner /> : maint.data.results.length === 0 ? <Empty icon={<Wrench className="h-8 w-8" />} title="No maintenance records" /> : (
          <Table head={["Asset", "Work", "Status", "Started / completed", "Officer", ""]}>
            {maint.data.results.map((m: any) => (
              <tr key={m.id}><Td className="font-medium">{m.asset_code}</Td><Td className="max-w-md"><div>{m.title}</div><div className="text-[12px] text-muted">{m.work_done || m.description}</div></Td>
                <Td><Badge status={m.status} /></Td><Td className="whitespace-nowrap text-[12.5px]">{fmtShort(m.started_at)} / {fmtShort(m.completed_at)}</Td><Td>{m.performed_by_detail?.full_name}</Td>
                <Td>{m.status !== "completed" && <Button size="sm" variant="ghost" onClick={() => setEditMaint(m)}>Update</Button>}</Td></tr>
            ))}
          </Table>
        ))}
      </Card>
      {act && <IssueStatusModal issue={act} onClose={() => setAct(null)} />}
      {editMaint && <MaintenanceUpdate m={editMaint} onClose={() => setEditMaint(null)} />}
    </>
  );
}

function IssueStatusModal({ issue, onClose }: { issue: any; onClose: () => void }) {
  const toast = useToast();
  const me = useMe();
  const [status, setStatus] = useState(issue.status === "open" ? "under_review" : issue.status === "under_review" ? "resolved" : "closed");
  const [notes, setNotes] = useState("");
  const save = useSave(() => post(`/issues/${issue.id}/update_status`, { status, notes }), () => { toast("Issue updated"); onClose(); });
  return (
    <Modal open onClose={onClose} title={`Update issue on ${issue.drone_code}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Save</Button></>}>
      <div className="space-y-3">
        <p className="text-[13.5px]">{issue.description}</p>
        <Field label="New status"><Select value={status} onChange={(e) => setStatus(e.target.value)} options={[["open", "Open"], ["under_review", "Under review"], ["resolved", "Resolved"], ["closed", "Closed / verified"]].map(([v, l]) => ({ value: v, label: l }))} /></Field>
        {status === "closed" && issue.resolved_by === me.id && <Notice tone="warning">You resolved this issue; a different officer should verify and close it.</Notice>}
        <Field label={status === "resolved" || status === "closed" ? "Corrective action / resolution" : "Notes"} required={status === "resolved" || status === "closed"}><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}

function MaintenanceUpdate({ m, onClose }: { m: any; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ status: m.status === "scheduled" ? "in_progress" : "completed", work_done: m.work_done ?? "", set_asset_status: "" });
  const save = useSave(() => patch(`/maintenance/${m.id}`, { ...f, started_at: m.started_at ?? (f.status !== "scheduled" ? new Date().toISOString() : null) }), () => { toast("Maintenance updated"); onClose(); });
  return (
    <Modal open onClose={onClose} title={`${m.asset_code}: ${m.title}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} options={[["scheduled", "Scheduled"], ["in_progress", "In progress"], ["completed", "Completed"]].map(([v, l]) => ({ value: v, label: l }))} /></Field>
        <Field label="Work done"><Textarea value={f.work_done} onChange={(e) => setF({ ...f, work_done: e.target.value })} /></Field>
        {m.drone && <Field label="Also set drone status" hint="e.g. back to Available after completion"><Select value={f.set_asset_status} onChange={(e) => setF({ ...f, set_asset_status: e.target.value })} placeholder="Leave unchanged" options={DRONE_STATUS.map(([v, l]) => ({ value: v, label: l }))} /></Field>}
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}

/** Issue / inspection / maintenance quick entry (no flight required). */
export function IssueInspectionForm({ open, onClose, kind: initialKind, droneId }: { open: boolean; onClose: () => void; kind: "issue" | "inspection" | "maintenance"; droneId?: number }) {
  const toast = useToast();
  const me = useMe();
  const settings = useSettings();
  const drones = useDrones();
  const n = nowParts();
  const [kind, setKind] = useState(initialKind);
  const [f, setF] = useState<any>({ drone: droneId ?? null, date: n.date, time: n.time, description: "", category: "", severity: "medium", grounding: false, immediate_action: "", follow_up: "",
    outcome: "pass", condition: "serviceable", corrective_action: "", next_inspection_due: "", status: "open", set_asset_status: "", title: "", maint_status: "in_progress" });
  const save = useSave(() => {
    const at = toIso(f.date, f.time);
    if (kind === "issue") return post("/issues", { drone: f.drone, description: f.description, category: f.category, severity: f.severity, grounding: f.grounding, observed_at: at, immediate_action: f.immediate_action, follow_up: f.follow_up, status: f.status });
    if (kind === "inspection") return post("/inspections", { drone: f.drone, inspected_at: at, observations: f.description, outcome: f.outcome, condition: f.condition, corrective_action: f.corrective_action, follow_up: f.follow_up, next_inspection_due: f.next_inspection_due || null, status: f.follow_up ? "open" : "closed", set_asset_status: f.set_asset_status });
    return post("/maintenance", { drone: f.drone, title: f.title, description: f.description, status: f.maint_status, started_at: f.maint_status !== "scheduled" ? at : null, completed_at: f.maint_status === "completed" ? at : null, work_done: f.corrective_action, set_asset_status: f.set_asset_status });
  }, () => { toast(kind === "issue" ? "Issue reported" : kind === "inspection" ? "Inspection recorded" : "Maintenance recorded"); onClose(); });
  return (
    <Modal open={open} onClose={onClose} title={kind === "issue" ? "Report drone issue" : kind === "inspection" ? "Record drone inspection" : "Record maintenance"} wide
      footer={<><span className="mr-auto self-center text-[12px] text-muted">Recorded by {me.full_name}</span><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Submit</Button></>}>
      <div className="space-y-3">
        <Segmented value={kind} onChange={setKind} options={[{ value: "issue", label: "Issue" }, { value: "inspection", label: "Inspection" }, { value: "maintenance", label: "Maintenance" }]} />
        <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
          <Field label="Drone" required>
            <SearchSelect items={drones.data ?? []} value={f.drone} onChange={(k) => setF({ ...f, drone: k })} getKey={(d) => d.id} getLabel={(d) => `${d.drone_id} – ${d.name}`} getSub={(d) => d.live.label} />
          </Field>
          <Field label="Date"><Input type="date" value={f.date} max={n.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Time"><Input type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></Field>
        </div>
        {kind === "maintenance" && <Field label="Work title" required><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Replace propellers" /></Field>}
        <Field label={kind === "inspection" ? "Observations" : "Description"} required={kind !== "maintenance"}><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        {kind === "issue" && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Category"><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} placeholder="Select…" options={(settings.data?.values.issue_categories ?? []).map((c: string) => ({ value: c, label: c }))} /></Field>
              <Field label="Severity"><Select value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })} options={["low", "medium", "high", "critical"].map((v) => ({ value: v, label: humanize(v) }))} /></Field>
              <Field label="Resolution status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} options={[["open", "Open"], ["under_review", "Under review"]].map(([v, l]) => ({ value: v, label: l }))} /></Field>
            </div>
            <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={f.grounding} onChange={(e) => setF({ ...f, grounding: e.target.checked })} />Ground the drone (block bookings until resolved)</label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Immediate action"><Textarea rows={2} value={f.immediate_action} onChange={(e) => setF({ ...f, immediate_action: e.target.value })} /></Field>
              <Field label="Follow-up required"><Textarea rows={2} value={f.follow_up} onChange={(e) => setF({ ...f, follow_up: e.target.value })} /></Field>
            </div>
          </>
        )}
        {kind === "inspection" && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Inspection outcome" required><Select value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })} options={[["pass", "Pass"], ["pass_with_remarks", "Pass with remarks"], ["fail", "Fail"]].map(([v, l]) => ({ value: v, label: l }))} /></Field>
              <Field label="Condition"><Select value={f.condition} onChange={(e) => setF({ ...f, condition: e.target.value })} options={CONDITIONS.map(([v, l]) => ({ value: v, label: l }))} /></Field>
              <Field label="Next inspection due"><Input type="date" value={f.next_inspection_due} onChange={(e) => setF({ ...f, next_inspection_due: e.target.value })} /></Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Corrective action"><Textarea rows={2} value={f.corrective_action} onChange={(e) => setF({ ...f, corrective_action: e.target.value })} /></Field>
              <Field label="Follow-up"><Textarea rows={2} value={f.follow_up} onChange={(e) => setF({ ...f, follow_up: e.target.value })} /></Field>
            </div>
          </>
        )}
        {kind === "maintenance" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Status"><Select value={f.maint_status} onChange={(e) => setF({ ...f, maint_status: e.target.value })} options={[["scheduled", "Scheduled"], ["in_progress", "In progress"], ["completed", "Completed"]].map(([v, l]) => ({ value: v, label: l }))} /></Field>
            <Field label="Work done"><Input value={f.corrective_action} onChange={(e) => setF({ ...f, corrective_action: e.target.value })} /></Field>
          </div>
        )}
        {kind !== "issue" && (
          <Field label="Also set drone status" hint="Optional – e.g. Under maintenance while work is in progress"><Select value={f.set_asset_status} onChange={(e) => setF({ ...f, set_asset_status: e.target.value })} placeholder="Leave unchanged" options={DRONE_STATUS.map(([v, l]) => ({ value: v, label: l }))} /></Field>
        )}
        <ErrorBox error={save.error} />
        <p className="text-[12px] text-muted">{fmtDateTime(toIso(f.date, f.time))}</p>
      </div>
    </Modal>
  );
}
