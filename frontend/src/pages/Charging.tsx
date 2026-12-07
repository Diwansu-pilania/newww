import { useQuery } from "@tanstack/react-query";
import { BatteryCharging, ClipboardCheck, Gauge, Plus, Save, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BATTERY_STATUS, CONDITIONS } from "@/components/forms";
import { Badge, Button, Card, CardHeader, Collapsible, Empty, ErrorBox, Field, humanize, Input, Modal, Notice, PageHeader, SearchSelect, SectionTabs, Select, Spinner, Table, Td, Textarea, useToast } from "@/components/ui";
import { ApiError, get, post, qs } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { useDraft } from "@/lib/draft";
import { fmtShort, minutesLabel, nowParts, num, relTime, toIso } from "@/lib/format";
import { useBatteries, useSave } from "@/lib/hooks";

export default function Charging() {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") ?? "sessions";
  const set = (k: string, v?: string) => { const n = new URLSearchParams(sp); v ? n.set(k, v) : n.delete(k); setSp(n, { replace: true }); };
  const [modal, setModal] = useState<"" | "health" | "cycle" | "inspection">("");
  return (
    <div>
      <PageHeader title="Battery Charging" sub="Charging records, battery health, cycle tracking and battery inspections"
        actions={<>
          <Button onClick={() => setModal("inspection")}><ClipboardCheck className="h-4 w-4" />Battery inspection</Button>
          <Button onClick={() => setModal("health")}><Gauge className="h-4 w-4" />Capacity test</Button>
          <Button variant="primary" onClick={() => set("new", "1")}><Zap className="h-4 w-4" />Quick charging entry</Button>
        </>} />
      <SectionTabs value={tab} onChange={(v) => setSp(new URLSearchParams({ tab: v }), { replace: true })}
        tabs={[{ value: "sessions", label: "Charging sessions" }, { value: "health", label: "Health & cycles" }, { value: "inspections", label: "Battery inspections" }]} />
      {tab === "sessions" && <Sessions />}
      {tab === "health" && <Health onNew={setModal} />}
      {tab === "inspections" && <Inspections onNew={() => setModal("inspection")} />}
      {sp.get("new") && <QuickCharging onClose={() => set("new")} presetBattery={sp.get("battery")} />}
      {modal === "health" && <HealthForm onClose={() => setModal("")} />}
      {modal === "cycle" && <CycleForm onClose={() => setModal("")} />}
      {modal === "inspection" && <BatteryInspectionForm onClose={() => setModal("")} />}
    </div>
  );
}

function Sessions() {
  const [battery, setBattery] = useState("");
  const bats = useBatteries("?lite=1&include_retired=1");
  const live = useQuery({ queryKey: ["charging", "live"], queryFn: () => get<any>("/charging?in_progress=1") });
  const hist = useQuery({ queryKey: ["charging", battery], queryFn: () => get<any>(`/charging${qs({ battery, page_size: 100 })}`) });
  const [complete, setComplete] = useState<any>(null);
  return (
    <div className="space-y-4">
      {(live.data?.results ?? []).length > 0 && (
        <Card>
          <CardHeader title="Charging now" icon={<BatteryCharging className="h-4 w-4 text-amber-600" />} sub="Sessions started without an end time" />
          <div className="divide-y divide-line">
            {live.data.results.map((c: any) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <div><span className="font-medium">{c.battery_code}</span> <span className="text-[13px] text-muted">· {c.session_code} · started {fmtShort(c.start_at)} ({relTime(c.start_at)}) · {c.charger_code ?? "charger not recorded"} · {c.operator.full_name}</span></div>
                <Button size="sm" variant="primary" onClick={() => setComplete(c)}>Record completion</Button>
              </div>
            ))}
          </div>
        </Card>
      )}
      <Card>
        <CardHeader title="Charging history" actions={<Select className="w-44" value={battery} onChange={(e) => setBattery(e.target.value)} options={[{ value: "", label: "All batteries" }, ...(bats.data ?? []).map((b) => ({ value: b.id, label: b.battery_id }))]} />} />
        {hist.isLoading ? <Spinner /> : hist.data.results.length === 0 ? <Empty icon={<Zap className="h-8 w-8" />} title="No charging sessions" /> : (
          <Table head={["Session", "Battery", "Date / start – end", "Duration", "Initial → final V", "Current / voltage", "Charger", "Operator", "Remarks / flags"]}>
            {hist.data.results.map((c: any) => (
              <tr key={c.id}>
                <Td className="whitespace-nowrap font-medium">{c.session_code}{c.revision > 1 && <div className="text-[11px] text-muted">rev {c.revision}</div>}</Td>
                <Td><Link className="text-accent hover:underline" to={`/assets/batteries/${c.battery}`}>{c.battery_code}</Link></Td>
                <Td className="whitespace-nowrap">{fmtShort(c.start_at)} – {c.end_at ? fmtShort(c.end_at).split(", ").pop() : <Badge status="charging" label="In progress" />}</Td>
                <Td>{minutesLabel(c.duration_minutes)}</Td>
                <Td className="whitespace-nowrap">{num(c.initial_voltage)} → {num(c.final_voltage)} V</Td>
                <Td className="whitespace-nowrap">{c.charge_current_a ? `${num(c.charge_current_a)} A` : "—"} / {c.charge_voltage_v ? `${num(c.charge_voltage_v)} V` : "—"}</Td>
                <Td>{c.charger_code ?? "—"}</Td>
                <Td>{c.operator.full_name}</Td>
                <Td className="max-w-xs text-[12.5px]">{c.remarks}{c.flags.map((fl: string) => <div key={fl} className="text-amber-700">⚠ {fl}</div>)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {complete && <CompleteSession c={complete} onClose={() => setComplete(null)} />}
    </div>
  );
}

type ChargeDraft = { battery: number | null; sd: string; st: string; ed: string; et: string; inProgress: boolean; charger: string; initial_voltage: string; final_voltage: string;
  charge_current_a: string; charge_voltage_v: string; remarks: string; initial_cells: string[]; final_cells: string[]; temp_before_c: string; temp_after_c: string;
  delivered_mah: string; delivered_wh: string; observations: string; abnormalities: string };

export function QuickCharging({ onClose, presetBattery }: { onClose: () => void; presetBattery?: string | null }) {
  const me = useMe();
  const toast = useToast();
  const n = nowParts();
  const init: ChargeDraft = { battery: presetBattery ? Number(presetBattery) : null, sd: n.date, st: "", ed: n.date, et: n.time, inProgress: false, charger: "", initial_voltage: "", final_voltage: "",
    charge_current_a: "", charge_voltage_v: "", remarks: "", initial_cells: [], final_cells: [], temp_before_c: "", temp_after_c: "", delivered_mah: "", delivered_wh: "", observations: "", abnormalities: "" };
  const { value: f, patch: p, savedAt, clear } = useDraft<ChargeDraft>(`charge:${me.id}`, init);
  const bats = useBatteries("?lite=1");
  const pre = useQuery({ queryKey: ["charge-prefill", f.battery], queryFn: () => get<any>(`/charging/prefill?battery=${f.battery}`), enabled: !!f.battery });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const prof = pre.data?.profile;
  useEffect(() => {
    if (pre.data && !f.charger && pre.data.suggested_charger) p({ charger: String(pre.data.suggested_charger) });
    if (pre.data?.last_voltage && !f.initial_voltage) p({ initial_voltage: String(pre.data.last_voltage.voltage) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pre.data]);
  const duration = f.st && !f.inProgress && f.et ? Math.round((new Date(toIso(f.ed, f.et)).getTime() - new Date(toIso(f.sd, f.st)).getTime()) / 60000) : null;
  const overV = prof && f.final_voltage && Number(f.final_voltage) > Number(prof.max_charge_voltage);

  const submit = async () => {
    setError(null);
    if (!f.battery) return setError(new ApiError("Select the battery.", 400));
    if (!f.st) return setError(new ApiError("Enter the charging start time.", 400));
    if (duration !== null && duration <= 0) return setError(new ApiError("End must be after start.", 400));
    const nz = (v: string) => (v === "" ? null : v);
    setBusy(true);
    try {
      const r = await post("/charging", {
        battery: f.battery, start_at: toIso(f.sd, f.st), end_at: f.inProgress ? null : toIso(f.ed, f.et), charger: nz(f.charger),
        initial_voltage: nz(f.initial_voltage), final_voltage: f.inProgress ? null : nz(f.final_voltage), charge_current_a: nz(f.charge_current_a), charge_voltage_v: nz(f.charge_voltage_v),
        remarks: f.remarks, initial_cell_voltages: f.initial_cells.filter(Boolean), final_cell_voltages: f.final_cells.filter(Boolean), temp_before_c: nz(f.temp_before_c), temp_after_c: nz(f.temp_after_c),
        delivered_mah: nz(f.delivered_mah), delivered_wh: nz(f.delivered_wh), observations: f.observations, abnormalities: f.abnormalities,
      });
      clear();
      toast(`${r.session_code} saved${r.duration_minutes ? ` (${minutesLabel(r.duration_minutes)})` : " – charging in progress"}`);
      r.flags?.forEach((fl: string) => toast(fl, "error"));
      onClose();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const cells = prof?.cells_in_series ?? 0;
  return (
    <Modal open onClose={onClose} wide title="Quick charging entry"
      footer={<><span className="mr-auto self-center text-[12px] text-muted">{savedAt ? `Draft saved ${relTime(new Date(savedAt).toISOString())}` : `Operator: ${me.full_name}`}</span>
        <Button variant="ghost" onClick={clear}>Clear</Button><Button onClick={onClose}><Save className="h-4 w-4" />Keep draft</Button><Button variant="primary" loading={busy} onClick={submit}>Save session</Button></>}>
      <div className="space-y-4">
        <Field label="Battery" required>
          <SearchSelect items={bats.data ?? []} value={f.battery} onChange={(k) => p({ battery: k as number, charger: "", initial_voltage: "" })} getKey={(b) => b.id}
            getLabel={(b) => `${b.battery_id}${b.name ? ` – ${b.name}` : ""}`} getSub={(b) => `${b.profile_name} · ${b.live.label}`} />
        </Field>
        {prof && (
          <div className="rounded-md bg-canvas px-3 py-2.5 text-[12.5px]">
            <div className="mb-1 font-medium">{prof.name} — from the battery profile</div>
            <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-muted">
              <span>{prof.chemistry} {prof.cell_configuration}</span><span>Nominal {num(prof.nominal_voltage)} V</span><span className="text-ink">Max charge {num(prof.max_charge_voltage)} V</span>
              {prof.recommended_charge_current_a && <span>Rec. current {num(prof.recommended_charge_current_a)} A</span>}<span>{prof.rated_capacity_mah} mAh</span>
              {prof.charge_temp_max_c && <span>Charge temp {num(prof.charge_temp_min_c)}–{num(prof.charge_temp_max_c)} °C</span>}
              {pre.data.last_voltage && <span>Last reading {num(pre.data.last_voltage.voltage)} V ({relTime(pre.data.last_voltage.at)})</span>}
            </div>
          </div>
        )}
        {pre.data?.in_progress && <Notice tone="warning">This battery already has an open session ({pre.data.in_progress.session_code}). Record its completion from “Charging now” instead.</Notice>}
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Start date" required><Input type="date" value={f.sd} max={n.date} onChange={(e) => p({ sd: e.target.value, ed: e.target.value > f.ed ? e.target.value : f.ed })} /></Field>
          <Field label="Start time" required><Input type="time" value={f.st} onChange={(e) => p({ st: e.target.value })} /></Field>
          <Field label="End date"><Input type="date" disabled={f.inProgress} value={f.ed} max={n.date} onChange={(e) => p({ ed: e.target.value })} /></Field>
          <Field label="End time"><Input type="time" disabled={f.inProgress} value={f.et} onChange={(e) => p({ et: e.target.value })} /></Field>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-[13px]">
          <span className="rounded-md bg-canvas px-2.5 py-1">Duration: <b>{f.inProgress ? "in progress" : duration === null ? "—" : duration > 0 ? minutesLabel(duration) : "check times"}</b></span>
          <label className="flex items-center gap-1.5 text-muted"><input type="checkbox" checked={f.inProgress} onChange={(e) => p({ inProgress: e.target.checked })} />Still charging (record end later)</label>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Charger"><Select value={f.charger} onChange={(e) => p({ charger: e.target.value })} placeholder="Not recorded" options={(pre.data?.chargers ?? []).map((c: any) => ({ value: c.id, label: `${c.charger_id}${c.name ? ` – ${c.name}` : ""}` }))} /></Field>
          <Field label="Initial voltage (V)"><Input inputMode="decimal" value={f.initial_voltage} onChange={(e) => p({ initial_voltage: e.target.value })} /></Field>
          <Field label="Final voltage (V)" error={overV ? `Above profile maximum ${num(prof.max_charge_voltage)} V` : undefined}><Input inputMode="decimal" disabled={f.inProgress} value={f.final_voltage} onChange={(e) => p({ final_voltage: e.target.value })} /></Field>
          <Field label="Charging current (A)" hint="If measured"><Input inputMode="decimal" value={f.charge_current_a} onChange={(e) => p({ charge_current_a: e.target.value })} /></Field>
          <Field label="Charging voltage (V)" hint="If measured"><Input inputMode="decimal" value={f.charge_voltage_v} onChange={(e) => p({ charge_voltage_v: e.target.value })} /></Field>
          <Field label="Short remarks"><Input value={f.remarks} onChange={(e) => p({ remarks: e.target.value })} /></Field>
        </div>
        <Collapsible title="Advanced technical data" badge={<span className="text-[12px] font-normal text-muted">optional</span>}>
          <div className="space-y-3">
            {cells > 0 && (
              <>
                <Field label={`Initial cell voltages (${cells} cells)`}>
                  <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">{Array.from({ length: cells }, (_, i) => <Input key={i} inputMode="decimal" placeholder={`C${i + 1}`} value={f.initial_cells[i] ?? ""} onChange={(e) => { const a = [...f.initial_cells]; a[i] = e.target.value; p({ initial_cells: a }); }} />)}</div>
                </Field>
                <Field label={`Final cell voltages (${cells} cells)`}>
                  <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">{Array.from({ length: cells }, (_, i) => <Input key={i} inputMode="decimal" placeholder={`C${i + 1}`} value={f.final_cells[i] ?? ""} onChange={(e) => { const a = [...f.final_cells]; a[i] = e.target.value; p({ final_cells: a }); }} />)}</div>
                </Field>
              </>
            )}
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="Temp before (°C)"><Input inputMode="decimal" value={f.temp_before_c} onChange={(e) => p({ temp_before_c: e.target.value })} /></Field>
              <Field label="Temp after (°C)"><Input inputMode="decimal" value={f.temp_after_c} onChange={(e) => p({ temp_after_c: e.target.value })} /></Field>
              <Field label="Delivered (mAh)" hint="As measured by charger"><Input inputMode="numeric" value={f.delivered_mah} onChange={(e) => p({ delivered_mah: e.target.value })} /></Field>
              <Field label="Delivered (Wh)"><Input inputMode="decimal" value={f.delivered_wh} onChange={(e) => p({ delivered_wh: e.target.value })} /></Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Additional observations"><Textarea rows={2} value={f.observations} onChange={(e) => p({ observations: e.target.value })} /></Field>
              <Field label="Abnormalities"><Textarea rows={2} value={f.abnormalities} onChange={(e) => p({ abnormalities: e.target.value })} /></Field>
            </div>
          </div>
        </Collapsible>
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

function CompleteSession({ c, onClose }: { c: any; onClose: () => void }) {
  const toast = useToast();
  const n = nowParts();
  const [f, setF] = useState({ ed: n.date, et: n.time, final_voltage: "", remarks: c.remarks ?? "", delivered_mah: "", temp_after_c: "" });
  const save = useSave(() => post(`/charging/${c.id}/complete`, { end_at: toIso(f.ed, f.et), final_voltage: f.final_voltage || null, remarks: f.remarks, delivered_mah: f.delivered_mah || null, temp_after_c: f.temp_after_c || null }),
    (r: any) => { toast(`${r.session_code} completed (${minutesLabel(r.duration_minutes)})`); r.flags?.forEach((fl: string) => toast(fl, "error")); onClose(); });
  return (
    <Modal open onClose={onClose} title={`Complete ${c.session_code} · ${c.battery_code}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="End date"><Input type="date" value={f.ed} onChange={(e) => setF({ ...f, ed: e.target.value })} /></Field>
        <Field label="End time"><Input type="time" value={f.et} onChange={(e) => setF({ ...f, et: e.target.value })} /></Field>
        <Field label="Final voltage (V)" hint={`Profile max ${num(c.profile.max_charge_voltage)} V`}><Input inputMode="decimal" value={f.final_voltage} onChange={(e) => setF({ ...f, final_voltage: e.target.value })} /></Field>
        <Field label="Temp after (°C)"><Input inputMode="decimal" value={f.temp_after_c} onChange={(e) => setF({ ...f, temp_after_c: e.target.value })} /></Field>
        <Field label="Delivered (mAh)"><Input inputMode="numeric" value={f.delivered_mah} onChange={(e) => setF({ ...f, delivered_mah: e.target.value })} /></Field>
        <Field label="Remarks"><Input value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></Field>
      </div>
      <ErrorBox className="mt-3" error={save.error} />
    </Modal>
  );
}

function Health({ onNew }: { onNew: (k: "health" | "cycle") => void }) {
  const h = useQuery({ queryKey: ["health"], queryFn: () => get<any>("/health-measurements?page_size=200") });
  const c = useQuery({ queryKey: ["cycles"], queryFn: () => get<any>("/cycle-readings?page_size=200") });
  const bats = useBatteries();
  return (
    <div className="space-y-4">
      <Notice>
        <b>Three separate measures:</b> charging sessions are counted as recorded; <b>Equivalent Full Cycles</b> come from a BMS reading or measured discharge throughput ÷ rated capacity (partial charges are never counted as full cycles);
        <b> measured SOH</b> = measured capacity ÷ reference capacity × 100 and is shown only when a capacity test has been recorded. Cycle-life use is an estimate and is never labelled as SOH.
      </Notice>
      <Card>
        <CardHeader title="Battery health overview" actions={<><Button size="sm" onClick={() => onNew("cycle")}><Plus className="h-4 w-4" />BMS cycle reading</Button><Button size="sm" variant="primary" onClick={() => onNew("health")}><Plus className="h-4 w-4" />Capacity test</Button></>} />
        {bats.isLoading ? <Spinner /> : (
          <Table head={["Battery", "Status", "Charging sessions", "EFC", "EFC basis", "Measured SOH", "Cycle-life used (estimate)"]}>
            {(bats.data ?? []).map((b) => (
              <tr key={b.id}>
                <Td><Link className="font-medium text-accent" to={`/assets/batteries/${b.id}`}>{b.battery_id}</Link></Td>
                <Td><Badge status={b.live.state} label={b.live.label} /></Td>
                <Td>{b.metrics.charging_session_count}</Td>
                <Td>{b.metrics.efc.value ?? "—"}</Td>
                <Td className="max-w-xs text-[12px] text-muted">{b.metrics.efc.basis}</Td>
                <Td>{b.metrics.soh ? <>{b.metrics.soh.soh_percent}% <span className="text-[11.5px] text-muted">({fmtShort(b.metrics.soh.measured_at)})</span></> : <span className="text-muted">Not measured</span>}</Td>
                <Td>{b.metrics.cycle_life_estimate ? `${b.metrics.cycle_life_estimate.percent}% of ${b.metrics.cycle_life_estimate.rated_cycle_life}` : <span className="text-muted">—</span>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Capacity measurements (SOH)" />
          {h.isLoading ? <Spinner /> : h.data.results.length === 0 ? <Empty title="No capacity tests recorded" /> : (
            <Table head={["Battery", "Date", "Method", "Measured / reference", "SOH", "By"]}>
              {h.data.results.map((m: any) => <tr key={m.id}><Td>{m.battery_code}</Td><Td>{fmtShort(m.measured_at)}</Td><Td className="text-[12px]">{humanize(m.method)}</Td><Td>{m.measured_capacity_mah} / {m.reference_capacity_mah} mAh</Td><Td className="font-medium">{m.soh_percent}%</Td><Td>{m.measured_by_detail?.full_name}</Td></tr>)}
            </Table>
          )}
        </Card>
        <Card>
          <CardHeader title="BMS cycle readings" />
          {c.isLoading ? <Spinner /> : c.data.results.length === 0 ? <Empty title="No BMS readings recorded" /> : (
            <Table head={["Battery", "Recorded", "Cycles", "Source"]}>
              {c.data.results.map((r: any) => <tr key={r.id}><Td>{(bats.data ?? []).find((b) => b.id === r.battery)?.battery_id ?? r.battery}</Td><Td>{fmtShort(r.recorded_at)}</Td><Td>{r.cycle_count}</Td><Td>{r.source}</Td></tr>)}
            </Table>
          )}
        </Card>
      </div>
    </div>
  );
}

function Inspections({ onNew }: { onNew: () => void }) {
  const q = useQuery({ queryKey: ["inspections", "battery"], queryFn: () => get<any>("/inspections?asset_type=battery&page_size=200") });
  const due = useBatteries();
  const today = nowParts().date;
  const needs = (due.data ?? []).filter((b) => b.status === "under_inspection" || (b.next_inspection_due && b.next_inspection_due <= today) || b.metrics.last_inspection?.outcome === "fail");
  return (
    <div className="space-y-4">
      {needs.length > 0 && (
        <Card><CardHeader title="Requiring inspection" icon={<ClipboardCheck className="h-4 w-4 text-amber-600" />} />
          <div className="flex flex-wrap gap-2 p-4">{needs.map((b) => <Link key={b.id} to={`/assets/batteries/${b.id}`} className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[13px]">{b.battery_id} · {b.metrics.last_inspection?.outcome === "fail" ? "failed last inspection" : b.status === "under_inspection" ? "under inspection" : `due ${b.next_inspection_due}`}</Link>)}</div>
        </Card>
      )}
      <Card>
        <CardHeader title="Battery inspection records" actions={<Button size="sm" variant="primary" onClick={onNew}><Plus className="h-4 w-4" />New inspection</Button>} />
        {q.isLoading ? <Spinner /> : q.data.results.length === 0 ? <Empty title="No battery inspections" /> : (
          <Table head={["Battery", "Date", "Outcome", "Condition", "Observations", "Corrective action", "Next due", "Status", "By"]}>
            {q.data.results.map((i: any) => (
              <tr key={i.id}><Td><Link className="font-medium text-accent" to={`/assets/batteries/${i.battery}`}>{i.asset_label.code}</Link></Td><Td className="whitespace-nowrap">{fmtShort(i.inspected_at)}</Td><Td><Badge status={i.outcome} /></Td>
                <Td>{humanize(i.condition)}</Td><Td className="max-w-xs">{i.observations}{i.swelling_observed && <div className="text-red-700">Swelling observed</div>}</Td><Td className="max-w-xs">{i.corrective_action || "—"}</Td>
                <Td>{i.next_inspection_due ?? "—"}</Td><Td><Badge status={i.status === "open" ? "under_review" : "closed"} label={i.status === "open" ? "Follow-up open" : "Closed"} /></Td><Td>{i.inspected_by_detail?.full_name}</Td></tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}

export function HealthForm({ onClose, batteryId }: { onClose: () => void; batteryId?: number }) {
  const toast = useToast();
  const bats = useBatteries("?lite=1");
  const n = nowParts();
  const [f, setF] = useState<any>({ battery: batteryId ?? null, date: n.date, time: n.time, method: "charger_capacity_test", measured_capacity_mah: "", reference_capacity_mah: "", internal_resistance_mohm: "", remarks: "" });
  const bat = (bats.data ?? []).find((b) => b.id === f.battery);
  const save = useSave(() => post("/health-measurements", { battery: f.battery, measured_at: toIso(f.date, f.time), method: f.method, measured_capacity_mah: f.measured_capacity_mah, reference_capacity_mah: f.reference_capacity_mah || undefined, internal_resistance_mohm: f.internal_resistance_mohm || null, remarks: f.remarks }),
    (r: any) => { toast(`Measured SOH recorded: ${r.soh_percent}%`); onClose(); });
  return (
    <Modal open onClose={onClose} title="Record capacity test (measured SOH)" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Save measurement</Button></>}>
      <div className="space-y-3">
        <Field label="Battery" required><SearchSelect items={bats.data ?? []} value={f.battery} onChange={(k) => setF({ ...f, battery: k })} getKey={(b) => b.id} getLabel={(b) => b.battery_id} getSub={(b) => b.profile_name} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Time"><Input type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></Field>
        </div>
        <Field label="Test method" required><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} options={[["full_discharge_test", "Controlled full discharge test"], ["charger_capacity_test", "Charger capacity test"], ["bms_reported", "BMS reported full-charge capacity"], ["other", "Other documented method"]].map(([v, l]) => ({ value: v, label: l }))} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Measured usable capacity (mAh)" required><Input inputMode="numeric" value={f.measured_capacity_mah} onChange={(e) => setF({ ...f, measured_capacity_mah: e.target.value })} /></Field>
          <Field label="Reference capacity (mAh)" hint={bat ? "Blank = profile rated capacity" : undefined}><Input inputMode="numeric" value={f.reference_capacity_mah} onChange={(e) => setF({ ...f, reference_capacity_mah: e.target.value })} /></Field>
          <Field label="Internal resistance (mΩ)"><Input inputMode="decimal" value={f.internal_resistance_mohm} onChange={(e) => setF({ ...f, internal_resistance_mohm: e.target.value })} /></Field>
        </div>
        <Field label="Supporting remarks" hint="e.g. discharge rate, cut-off voltage, ambient temperature"><Textarea rows={2} value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}

export function CycleForm({ onClose, batteryId }: { onClose: () => void; batteryId?: number }) {
  const toast = useToast();
  const bats = useBatteries("?lite=1");
  const [f, setF] = useState<any>({ battery: batteryId ?? null, cycle_count: "", source: "", remarks: "" });
  const save = useSave(() => post("/cycle-readings", f), () => { toast("BMS cycle reading saved"); onClose(); });
  return (
    <Modal open onClose={onClose} title="Record BMS cycle count" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Battery" required><SearchSelect items={bats.data ?? []} value={f.battery} onChange={(k) => setF({ ...f, battery: k })} getKey={(b) => b.id} getLabel={(b) => b.battery_id} /></Field>
        <Field label="Cycle count reported by BMS" required><Input inputMode="numeric" value={f.cycle_count} onChange={(e) => setF({ ...f, cycle_count: e.target.value })} /></Field>
        <Field label="Source" required hint="e.g. smart battery app / BMS readout tool"><Input value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} /></Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}

export function BatteryInspectionForm({ onClose, batteryId }: { onClose: () => void; batteryId?: number }) {
  const toast = useToast();
  const me = useMe();
  const bats = useBatteries("?lite=1");
  const n = nowParts();
  const [f, setF] = useState<any>({ battery: batteryId ?? null, date: n.date, time: n.time, observations: "", outcome: "pass", condition: "serviceable", measured_voltage: "", temperature_c: "", swelling: "", corrective_action: "", follow_up: "", next_inspection_due: "", set_asset_status: "" });
  const save = useSave(() => post("/inspections", { battery: f.battery, inspected_at: toIso(f.date, f.time), observations: f.observations, outcome: f.outcome, condition: f.condition,
    measured_voltage: f.measured_voltage || null, temperature_c: f.temperature_c || null, swelling_observed: f.swelling === "" ? null : f.swelling === "yes", corrective_action: f.corrective_action,
    follow_up: f.follow_up, next_inspection_due: f.next_inspection_due || null, status: f.follow_up ? "open" : "closed", set_asset_status: f.set_asset_status }), () => { toast("Battery inspection recorded"); onClose(); });
  return (
    <Modal open onClose={onClose} wide title="Battery inspection"
      footer={<><span className="mr-auto self-center text-[12px] text-muted">Inspected by {me.full_name}</span><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Save inspection</Button></>}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
          <Field label="Battery" required><SearchSelect items={bats.data ?? []} value={f.battery} onChange={(k) => setF({ ...f, battery: k })} getKey={(b) => b.id} getLabel={(b) => b.battery_id} getSub={(b) => b.live.label} /></Field>
          <Field label="Date"><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Time"><Input type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></Field>
        </div>
        <Field label="Recorded observations" required><Textarea rows={2} value={f.observations} onChange={(e) => setF({ ...f, observations: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Outcome"><Select value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })} options={[["pass", "Pass"], ["pass_with_remarks", "Pass with remarks"], ["fail", "Fail"]].map(([v, l]) => ({ value: v, label: l }))} /></Field>
          <Field label="Condition"><Select value={f.condition} onChange={(e) => setF({ ...f, condition: e.target.value })} options={CONDITIONS.map(([v, l]) => ({ value: v, label: l }))} /></Field>
          <Field label="Measured voltage (V)"><Input inputMode="decimal" value={f.measured_voltage} onChange={(e) => setF({ ...f, measured_voltage: e.target.value })} /></Field>
          <Field label="Swelling"><Select value={f.swelling} onChange={(e) => setF({ ...f, swelling: e.target.value })} placeholder="Not checked" options={[{ value: "no", label: "None" }, { value: "yes", label: "Observed" }]} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Corrective action"><Textarea rows={2} value={f.corrective_action} onChange={(e) => setF({ ...f, corrective_action: e.target.value })} /></Field>
          <Field label="Follow-up" hint="Leaving this filled keeps the inspection open"><Textarea rows={2} value={f.follow_up} onChange={(e) => setF({ ...f, follow_up: e.target.value })} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Next inspection due"><Input type="date" value={f.next_inspection_due} onChange={(e) => setF({ ...f, next_inspection_due: e.target.value })} /></Field>
          <Field label="Set battery status"><Select value={f.set_asset_status} onChange={(e) => setF({ ...f, set_asset_status: e.target.value })} placeholder="Leave unchanged" options={BATTERY_STATUS.map(([v, l]) => ({ value: v, label: l }))} /></Field>
        </div>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}


