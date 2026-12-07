import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ClipboardCheck, Gauge, Pencil, UserRound, Zap } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Attachments, BATTERY_STATUS, BatteryForm, StatusChange } from "@/components/forms";
import { OfficerSelect } from "@/components/pickers";
import { ChangeHistory } from "@/components/shared";
import { Badge, Button, Card, CardHeader, ErrorBox, Field, Input, KV, Modal, Notice, Spinner, Stat, Table, Td, useToast } from "@/components/ui";
import { BatteryInspectionForm, CycleForm, HealthForm, QuickCharging } from "@/pages/Charging";
import { get, post } from "@/lib/api";
import { fmtDate, fmtShort, minutesLabel, num, relTime } from "@/lib/format";
import { useSave } from "@/lib/hooks";

export default function BatteryProfile() {
  const { id } = useParams();
  const { data, isLoading, error } = useQuery({ queryKey: ["battery-profile", id], queryFn: () => get<any>(`/batteries/${id}/profile`) });
  const an = useQuery({ queryKey: ["battery-analytics", id], queryFn: () => get<any>(`/reports/batteries/${id}`) });
  const [m, setM] = useState<"" | "edit" | "status" | "charge" | "insp" | "health" | "cycle" | "custody">("");
  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  const b = data.battery, p = data.profile, x = data.metrics;
  const volt = (an.data?.voltage_history ?? []).map((v: any) => ({ ...v, t: new Date(v.at).getTime() }));

  return (
    <div className="space-y-4">
      <Link to="/assets?section=batteries" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" />Batteries</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2"><h1 className="text-[22px] font-semibold">{b.battery_id}</h1><span className="text-[17px] text-muted">{b.name}</span>
            <Badge status={data.live.state} label={data.live.label} />{b.status_reason && <span className="text-[12.5px] text-muted">({b.status_reason})</span>}</div>
          <div className="text-[13px] text-muted">{p.name} · {p.chemistry} {p.cell_configuration}{b.serial_number && ` · S/N ${b.serial_number}`} · Custodian: {b.custodian_detail?.full_name ?? "store / unassigned"}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="primary" onClick={() => setM("charge")}><Zap className="h-4 w-4" />Charging entry</Button>
          <Button size="sm" onClick={() => setM("insp")}><ClipboardCheck className="h-4 w-4" />Inspection</Button>
          <Button size="sm" onClick={() => setM("health")}><Gauge className="h-4 w-4" />Capacity test</Button>
          <Button size="sm" onClick={() => setM("cycle")}>BMS cycles</Button>
          <Button size="sm" onClick={() => setM("custody")}><UserRound className="h-4 w-4" />Handover</Button>
          <Button size="sm" onClick={() => setM("status")}>Change status</Button>
          <Button size="sm" variant="ghost" onClick={() => setM("edit")}><Pencil className="h-4 w-4" />Edit</Button>
        </div>
      </div>
      {data.blockers.length > 0 && <Notice tone="danger">Cannot be booked: {data.blockers.join("; ")}.</Notice>}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Last recorded voltage" value={x.last_voltage ? `${num(x.last_voltage.voltage)} V` : "No reading"} sub={x.last_voltage ? `${fmtShort(x.last_voltage.at)} · ${x.last_voltage.source}` : undefined} />
        <Stat label="Recorded SOC" value={x.last_soc ? `${x.last_soc.soc}%` : "Not recorded"} sub={x.last_soc ? relTime(x.last_soc.at) : undefined} />
        <Stat label="Charging sessions" value={x.charging_session_count} sub="count of sessions, not cycles" />
        <Stat label="Equivalent full cycles" value={x.efc.value ?? "—"} sub={x.efc.basis} />
        <Stat label="Measured SOH" value={x.soh ? `${x.soh.soh_percent}%` : "Not measured"} sub={x.soh ? `${x.soh.method}, ${fmtDate(x.soh.measured_at)}` : "No capacity test recorded"} tone={x.soh && x.soh.soh_percent < 80 ? "warn" : "default"} />
        <Stat label="Cycle-life used (estimate)" value={x.cycle_life_estimate ? `${x.cycle_life_estimate.percent}%` : "—"} sub={x.cycle_life_estimate ? `EFC vs rated ${x.cycle_life_estimate.rated_cycle_life} cycles – not SOH` : "Needs EFC and rated cycle life"} />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Voltage history" sub="Recorded readings from charging sessions and flights (measurements only)" />
          <div className="h-64 p-3">
            {volt.length < 2 ? <p className="p-4 text-[13px] text-muted">Not enough recorded readings to plot.</p> : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={volt} margin={{ left: -10, right: 10, top: 5 }}>
                  <CartesianGrid stroke="#e8ebf0" vertical={false} />
                  <XAxis dataKey="t" type="number" scale="time" domain={["auto", "auto"]} tickFormatter={(t) => fmtDate(new Date(t)).slice(0, 6)} tick={{ fontSize: 11, fill: "#5d6879" }} />
                  <YAxis domain={["auto", "auto"]} tick={{ fontSize: 11, fill: "#5d6879" }} unit=" V" width={60} />
                  <Tooltip labelFormatter={(t) => fmtShort(new Date(t as number))} formatter={(v: any, _n, it: any) => [`${v} V`, it.payload.event]} />
                  <ReferenceLine y={an.data?.profile.max_charge_voltage} stroke="#dc2626" strokeDasharray="4 4" label={{ value: "max charge", fontSize: 10, fill: "#dc2626", position: "insideTopRight" }} />
                  {an.data?.profile.min_voltage && <ReferenceLine y={an.data.profile.min_voltage} stroke="#d97706" strokeDasharray="4 4" label={{ value: "min", fontSize: 10, fill: "#d97706", position: "insideBottomRight" }} />}
                  <Line type="linear" dataKey="voltage" stroke="#2557c7" strokeWidth={1.5} dot={{ r: 2 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title="Specifications (from profile)" />
          <div className="p-4">
            <KV cols={1} items={[["Manufacturer / model", `${p.manufacturer} ${p.model}`], ["Nominal / max charge / min", `${num(p.nominal_voltage)} / ${num(p.max_charge_voltage)} / ${num(p.min_voltage)} V`],
              ["Rated capacity", `${p.rated_capacity_mah} mAh`], ["Recommended charge", `${p.recommended_charge_current_a ? num(p.recommended_charge_current_a) + " A" : "—"} @ ${p.recommended_charge_voltage ? num(p.recommended_charge_voltage) + " V" : "—"}`],
              ["Charge temperature", p.charge_temp_min_c != null ? `${num(p.charge_temp_min_c)} – ${num(p.charge_temp_max_c)} °C` : "—"], ["Rated cycle life", p.rated_cycle_life ? `${p.rated_cycle_life} ${p.rated_cycle_life_condition ? `(${p.rated_cycle_life_condition})` : ""}` : "—"],
              ["Compatible drones", b.compatible_drones.map((d: any) => d.drone_id).join(", ")], ["Acquired / registered", `${fmtDate(b.acquisition_date)} / ${fmtDate(b.registration_date)}`], ["Next inspection", fmtDate(b.next_inspection_due)]]} />
          </div>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Charging history" sub={`${data.charging_history.length} session(s)`} />
          {data.charging_history.length === 0 ? <p className="px-4 py-3 text-[13px] text-muted">No charging sessions recorded.</p> : (
            <Table head={["Date", "Operator", "Start – end", "Duration", "V initial → final", "A / V measured", "Charger", "Remarks"]}>
              {data.charging_history.map((c: any) => (
                <tr key={c.id}><Td className="whitespace-nowrap">{fmtDate(c.start_at)}</Td><Td>{c.operator}</Td><Td className="whitespace-nowrap">{fmtShort(c.start_at).split(", ").pop()} – {c.end_at ? fmtShort(c.end_at).split(", ").pop() : "in progress"}</Td>
                  <Td>{minutesLabel(c.duration_minutes)}</Td><Td className="whitespace-nowrap">{num(c.initial_voltage)} → {num(c.final_voltage)}</Td><Td>{num(c.charge_current_a)} / {num(c.charge_voltage_v)}</Td><Td>{c.charger ?? "—"}</Td>
                  <Td className="text-[12.5px]">{c.remarks}{c.abnormalities && <div className="text-amber-700">{c.abnormalities}</div>}{c.revision > 1 && <div className="text-muted">corrected (rev {c.revision})</div>}</Td></tr>
              ))}
            </Table>
          )}
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Upcoming reservations" />
            <div className="divide-y divide-line">
              {data.upcoming_reservations.length === 0 && <p className="px-4 py-3 text-[13px] text-muted">None.</p>}
              {data.upcoming_reservations.map((r: any) => (
                <Link key={r.id} to={`/bookings/${r.id}`} className="flex items-center justify-between px-4 py-2 hover:bg-canvas">
                  <div><div className="text-[13px] font-medium">{fmtShort(r.start_at)} · {r.drone}</div><div className="text-[12px] text-muted">{r.booking_code} · {r.requester}</div></div><Badge status={r.status} label={r.status_label} />
                </Link>
              ))}
            </div>
          </Card>
          <Card>
            <CardHeader title="Measured health (capacity tests)" />
            <div className="space-y-1.5 p-4 text-[13px]">
              {data.health_measurements.length === 0 ? <p className="text-muted">Not measured. Record a capacity test to obtain SOH.</p> : data.health_measurements.map((h: any) => (
                <div key={h.id}><b>{h.soh_percent}%</b> · {h.measured_capacity_mah}/{h.reference_capacity_mah} mAh · {h.method} · {fmtDate(h.measured_at)} · {h.measured_by}</div>
              ))}
              {data.cycle_readings.length > 0 && <div className="border-t border-line pt-2 text-muted">BMS: {data.cycle_readings.map((r: any) => `${r.cycle_count} cycles (${r.source}, ${fmtDate(r.recorded_at)})`).join("; ")}</div>}
            </div>
          </Card>
          <Card>
            <CardHeader title="Temperature history" />
            <div className="max-h-48 space-y-1 overflow-y-auto p-4 text-[12.5px]">
              {data.temperature_history.length === 0 ? <p className="text-muted">No temperatures recorded.</p> : data.temperature_history.slice(-30).reverse().map((t: any, i: number) => (
                <div key={i} className="flex justify-between"><span>{fmtShort(t.at)} · {t.context}</span><b>{t.temp_c} °C</b></div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Flight usage" sub={`${data.flight_history.length} flight(s)`} />
          {data.flight_history.length === 0 ? <p className="px-4 py-3 text-[13px] text-muted">Not used in any recorded flight.</p> : (
            <Table head={["Flight", "Drone", "Date", "Duration", "V", "SOC", "mAh"]}>
              {data.flight_history.map((f: any) => <tr key={f.flight_id}><Td><Link className="text-accent" to={`/updates/flights/${f.flight_id}`}>{f.flight_code}</Link></Td><Td>{f.drone}</Td><Td className="whitespace-nowrap">{fmtShort(f.start_at)}</Td>
                <Td>{f.duration_minutes} min</Td><Td className="whitespace-nowrap">{num(f.initial_voltage)} → {num(f.final_voltage)}</Td><Td className="whitespace-nowrap">{f.initial_soc != null ? `${f.initial_soc} → ${f.final_soc}%` : "—"}</Td><Td>{f.consumed_mah ?? "—"}</Td></tr>)}
            </Table>
          )}
        </Card>
        <Card>
          <CardHeader title="Inspections & maintenance" />
          <div className="space-y-2 p-4 text-[13px]">
            {data.inspections.length === 0 && data.maintenance.length === 0 && <p className="text-muted">No inspection recorded.</p>}
            {data.inspections.map((i: any) => (
              <div key={i.id} className="rounded-md border border-line px-3 py-2">
                <div className="flex flex-wrap items-center gap-2"><Badge status={i.outcome === "Pass" ? "pass" : i.outcome === "Fail" ? "fail" : "pass_with_remarks"} label={i.outcome} /><span className="text-muted">{fmtShort(i.inspected_at)} · {i.inspected_by}</span></div>
                <div className="mt-1">{i.observations}</div>
                {i.corrective_action && <div className="text-muted">Action: {i.corrective_action}</div>}
              </div>
            ))}
            {data.maintenance.map((mm: any) => <div key={mm.id} className="text-muted">Maintenance: {mm.title} ({mm.status}) {fmtDate(mm.created_at)}</div>)}
            {data.handovers.length > 0 && <div className="border-t border-line pt-2 text-muted">Recent handovers: {data.handovers.slice(0, 5).map((h: any) => `${fmtShort(h.at)} → ${h.to?.full_name ?? "store"}`).join(" · ")}</div>}
          </div>
        </Card>
      </div>
      <Card><CardHeader title="Documents" /><div className="p-4"><Attachments entityType="battery" entityId={b.id} /></div></Card>
      <ChangeHistory entityType="battery" entityId={b.id} />

      {m === "edit" && <BatteryForm open battery={b} onClose={() => setM("")} />}
      {m === "status" && <StatusChange open onClose={() => setM("")} path={`/batteries/${b.id}/status`} current={b.status} options={BATTERY_STATUS} title={`Status of ${b.battery_id}`} />}
      {m === "charge" && <QuickCharging onClose={() => setM("")} presetBattery={String(b.id)} />}
      {m === "insp" && <BatteryInspectionForm onClose={() => setM("")} batteryId={b.id} />}
      {m === "health" && <HealthForm onClose={() => setM("")} batteryId={b.id} />}
      {m === "cycle" && <CycleForm onClose={() => setM("")} batteryId={b.id} />}
      {m === "custody" && <Custody b={b} onClose={() => setM("")} />}
    </div>
  );
}

function Custody({ b, onClose }: { b: any; onClose: () => void }) {
  const toast = useToast();
  const [to, setTo] = useState<number | null>(null);
  const [remarks, setRemarks] = useState("");
  const save = useSave(() => post(`/batteries/${b.id}/custodian`, { officer: to, remarks }), () => { toast("Handover recorded"); onClose(); });
  return (
    <Modal open onClose={onClose} title={`Handover ${b.battery_id}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Record handover</Button></>}>
      <div className="space-y-3">
        <p className="text-[13px] text-muted">Current custodian: {b.custodian_detail?.full_name ?? "store / unassigned"}</p>
        <Field label="Hand over to" hint="Leave empty to return to store"><OfficerSelect value={to} onChange={setTo} /></Field>
        <Field label="Remarks"><Input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}
