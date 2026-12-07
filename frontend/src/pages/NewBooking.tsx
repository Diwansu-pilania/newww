import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, ArrowRight, BatteryFull, Check, CheckCircle2, Plane } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CardChoice, CrewPicker, OfficerSelect, roleLabel, type CrewMember } from "@/components/pickers";
import { ConditionSummary } from "@/components/shared";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, KV, Notice, PageHeader, Spinner, Textarea, useToast } from "@/components/ui";
import { ApiError, get, post, qs } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { useDraft } from "@/lib/draft";
import { fmtDateTime, fmtShort, minutesLabel, nowParts, num, relTime, toIso } from "@/lib/format";
import { useActiveOfficers, useBookingMeta } from "@/lib/hooks";

export default function NewBooking() {
  return (
    <div>
      <PageHeader title="New booking" sub="Select → review → submit. The request goes to the shared queue for review." />
      <NewBookingWizard />
    </div>
  );
}

type Draft = { date: string; start: string; end: string; category: number | null; drone: number | null; batteries: number[]; crew: CrewMember[]; reviewer: number | null;
  purpose: string; remarks: string; location: string; flight_plan_ref: string; ackIssues: boolean };

const STEPS = ["Date & time", "Category", "Drone", "Condition", "Batteries", "Personnel", "Purpose & review"];

export function NewBookingWizard() {
  const me = useMe();
  const nav = useNavigate();
  const toast = useToast();
  const [sp] = useSearchParams();
  const meta = useBookingMeta();
  const officers = useActiveOfficers();
  const n = nowParts(60);
  const init: Draft = { date: n.date, start: `${n.time.slice(0, 2)}:00`, end: `${String(Math.min(Number(n.time.slice(0, 2)) + 2, 23)).padStart(2, "0")}:00`,
    category: sp.get("category") ? Number(sp.get("category")) : null, drone: sp.get("drone") ? Number(sp.get("drone")) : null, batteries: [], crew: [{ officer: me.id, role: "responsible" }],
    reviewer: null, purpose: "", remarks: "", location: "", flight_plan_ref: "", ackIssues: false };
  const { value: d, patch: p, clear, savedAt } = useDraft<Draft>(`booking:${me.id}`, init);
  const [step, setStep] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const startIso = toIso(d.date, d.start), endIso = toIso(d.date, d.end);
  const windowOk = !!d.start && !!d.end && new Date(endIso) > new Date(startIso);
  const drones = useQuery({ queryKey: ["avail-drones", startIso, endIso], queryFn: () => get<any[]>(`/bookings/available-drones${qs({ start_at: startIso, end_at: endIso })}`), enabled: windowOk });
  const selDrone = (drones.data ?? []).find((x) => x.id === d.drone);
  const profile = useQuery({ queryKey: ["drone-profile", d.drone], queryFn: () => get<any>(`/drones/${d.drone}/profile`), enabled: !!d.drone });
  const bats = useQuery({ queryKey: ["avail-bats", d.drone, startIso, endIso], queryFn: () => get<any>(`/bookings/available-batteries${qs({ drone: d.drone, start_at: startIso, end_at: endIso })}`), enabled: !!d.drone && windowOk });

  useEffect(() => { if (sp.get("drone") && selDrone && step === 0 && d.category === null) p({ category: selDrone.category_id }); }, [selDrone]); // eslint-disable-line react-hooks/exhaustive-deps

  const categories = useMemo(() => {
    const m = new Map<number, { id: number; name: string; total: number; available: number }>();
    (drones.data ?? []).forEach((x) => {
      const c = m.get(x.category_id) ?? { id: x.category_id, name: x.category, total: 0, available: 0 };
      c.total++; if (x.available) c.available++;
      m.set(x.category_id, c);
    });
    return [...m.values()];
  }, [drones.data]);

  const issues = profile.data?.condition.unresolved_issues.length ?? 0;
  const canNext = [
    windowOk && new Date(startIso).getTime() > Date.now() - 5 * 60000,
    !!d.category,
    !!selDrone?.available,
    !!profile.data && (issues === 0 || d.ackIssues),
    d.batteries.length > 0,
    d.crew.some((c) => c.role === "responsible"),
    !!d.purpose,
  ];
  const go = (i: number) => { setError(null); setStep(i); window.scrollTo({ top: 0 }); };

  const submit = async () => {
    setBusy(true); setError(null);
    const responsible = d.crew.find((c) => c.role === "responsible")!.officer;
    try {
      const r = await post("/bookings", {
        drone: d.drone, batteries: d.batteries, start_at: startIso, end_at: endIso, responsible_officer: responsible,
        personnel: d.crew.filter((c) => c.role !== "responsible"), purpose_category: d.purpose, purpose_remarks: d.remarks, location: d.location, flight_plan_ref: d.flight_plan_ref,
        reviewer: d.reviewer,
      });
      clear();
      toast(`${r.booking.booking_code} submitted to the shared request queue`);
      r.warnings?.forEach((w: string) => toast(w, "info"));
      nav(`/bookings/${r.booking.id}`);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  const perFlight = bats.data?.drone.batteries_per_flight ?? 1;
  const officerName = (id: number) => officers.data.find((o) => o.id === id)?.full_name ?? `#${id}`;

  return (
    <div className="grid gap-4 lg:grid-cols-[200px_minmax(0,1fr)]">
      {/* Stepper */}
      <ol className="flex gap-1 overflow-x-auto lg:flex-col lg:gap-0.5">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button aria-label={`Step ${i + 1}: ${s}`} aria-current={i === step ? "step" : undefined} disabled={i > step && !canNext.slice(0, i).every(Boolean)} onClick={() => go(i)}
              className={cn("flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-2 text-left text-[13px] disabled:opacity-40",
                i === step ? "bg-white font-medium text-ink shadow-sm ring-1 ring-line" : "text-muted hover:text-ink")}>
              <span className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px]", i < step && canNext[i] ? "bg-emerald-600 text-white" : i === step ? "bg-accent text-white" : "bg-line text-muted")}>
                {i < step && canNext[i] ? <Check className="h-3 w-3" /> : i + 1}</span>
              <span className="hidden sm:inline">{s}</span>
            </button>
          </li>
        ))}
        {savedAt && <li className="hidden px-2.5 pt-2 text-[11.5px] text-muted lg:block">Draft saved {relTime(new Date(savedAt).toISOString())} · <button className="text-accent" onClick={() => { clear(); setStep(0); }}>discard</button></li>}
      </ol>

      <Card className="p-4">
        {step === 0 && (
          <div className="space-y-4">
            <h2 className="text-[15px] font-semibold">When do you need the equipment?</h2>
            <div className="grid max-w-xl gap-3 sm:grid-cols-3">
              <Field label="Booking date" required><Input type="date" min={nowParts().date} value={d.date} onChange={(e) => p({ date: e.target.value, drone: null, batteries: [] })} /></Field>
              <Field label="Start time" required><Input type="time" value={d.start} onChange={(e) => p({ start: e.target.value, batteries: [] })} /></Field>
              <Field label="Expected end" required><Input type="time" value={d.end} onChange={(e) => p({ end: e.target.value, batteries: [] })} /></Field>
            </div>
            {!windowOk && <Notice tone="warning">Expected end time must be after the start time.</Notice>}
            {windowOk && drones.data && (
              <Notice tone="info">{minutesLabel(Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60000))} · {drones.data.filter((x) => x.available).length} of {drones.data.length} drones available in this window
                (including {meta.data?.handover_buffer_min ?? 0} min handover and {meta.data?.return_buffer_min ?? 0} min return buffers).</Notice>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-3">
            <h2 className="text-[15px] font-semibold">Select drone category</h2>
            {drones.isLoading ? <Spinner /> : <CardChoice value={d.category} onChange={(v) => p({ category: v, drone: null, batteries: [] })} options={categories.map((c) => ({ value: c.id, label: c.name, sub: `${c.available} of ${c.total} available` }))} />}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-3">
            <h2 className="text-[15px] font-semibold">Select drone</h2>
            <p className="text-[13px] text-muted">{fmtDateTime(startIso)} – {d.end}. Unavailable drones are shown with the reason.</p>
            <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              {(drones.data ?? []).filter((x) => x.category_id === d.category).map((x) => (
                <button key={x.id} disabled={!x.available} onClick={() => p({ drone: x.id, batteries: [], ackIssues: false })}
                  className={cn("rounded-lg border p-3 text-left transition-colors", d.drone === x.id ? "border-accent bg-accent-50 ring-1 ring-accent" : "border-line bg-white hover:border-slate-300",
                    !x.available && "cursor-not-allowed bg-canvas opacity-70")}>
                  <div className="flex items-start justify-between gap-2">
                    <div><div className="text-[15px] font-semibold"><Plane className="mr-1 inline h-4 w-4" />{x.drone_id} <span className="font-normal text-muted">{x.name}</span></div><div className="text-[12px] text-muted">{x.model}</div></div>
                    <Badge status={x.available ? "available" : x.status !== "available" ? x.status : "booked"} label={x.available ? "Available" : x.status !== "available" ? x.status_label : "Reserved"} />
                  </div>
                  <div className="mt-2 text-[12.5px]">{x.condition_headline}</div>
                  {x.open_issues > 0 && <div className="mt-1 flex items-center gap-1 text-[12px] text-amber-700"><AlertTriangle className="h-3.5 w-3.5" />{x.open_issues} outstanding issue(s)</div>}
                  {!x.available && <div className="mt-1 text-[12px] text-red-700">{x.unavailable_reasons.join("; ")}</div>}
                  {x.pending_requests.length > 0 && <div className="mt-1 text-[12px] text-sky-700">{x.pending_requests.length} pending request(s) overlap: {x.pending_requests.map((r: any) => r.booking).join(", ")}</div>}
                  {x.compatible_battery_count === 0 && <div className="mt-1 text-[12px] text-red-700">No compatible batteries registered</div>}
                </button>
              ))}
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-3">
            <h2 className="text-[15px] font-semibold">Condition of {selDrone?.drone_id} before booking</h2>
            {profile.isLoading ? <Spinner /> : profile.data && (
              <>
                <ConditionSummary c={profile.data.condition} droneId={d.drone!} />
                <div className="text-[13px] text-muted">Usage: {profile.data.usage.total_flights} flights · {profile.data.usage.total_hours} h total · last 30 days {profile.data.usage.last_30d.flights} flights</div>
                {issues > 0 && (
                  <label className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-[13px]">
                    <input type="checkbox" className="mt-0.5" checked={d.ackIssues} onChange={(e) => p({ ackIssues: e.target.checked })} />
                    I have reviewed the {issues} outstanding issue(s) above. The reviewing officer will also see them.
                  </label>
                )}
              </>
            )}
          </div>
        )}

        {step === 4 && (
          <div className="space-y-3">
            <h2 className="text-[15px] font-semibold">Select batteries</h2>
            <p className="text-[13px] text-muted">Only batteries compatible with {selDrone?.drone_id} are shown. This drone uses {perFlight} batter{perFlight > 1 ? "ies" : "y"} per flight; select spares as needed.</p>
            {bats.isLoading ? <Spinner /> : (bats.data?.batteries ?? []).length === 0 ? <Empty title="No compatible batteries registered" sub="Register batteries or update drone compatibility in Assets." /> : (
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {bats.data.batteries.map((b: any) => {
                  const on = d.batteries.includes(b.id);
                  const m = b.metrics;
                  return (
                    <button key={b.id} disabled={!b.available} onClick={() => p({ batteries: on ? d.batteries.filter((x) => x !== b.id) : [...d.batteries, b.id] })}
                      className={cn("rounded-lg border p-3 text-left", on ? "border-accent bg-accent-50 ring-1 ring-accent" : "border-line bg-white hover:border-slate-300", !b.available && "cursor-not-allowed bg-canvas opacity-70")}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-[14.5px] font-semibold"><BatteryFull className="mr-1 inline h-4 w-4" />{b.battery_id} <span className="text-[12.5px] font-normal text-muted">{b.name}</span></div>
                        {on ? <CheckCircle2 className="h-5 w-5 text-accent" /> : <Badge status={b.available ? "available" : "restricted"} label={b.available ? "Free in window" : "Unavailable"} />}
                      </div>
                      <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[12px]">
                        <span className="text-muted">Last voltage</span><span>{m.last_voltage ? `${num(m.last_voltage.voltage)} V · ${relTime(m.last_voltage.at)}` : "No reading"}</span>
                        <span className="text-muted">Recorded SOC</span><span>{m.last_soc ? `${m.last_soc.soc}%` : "—"}</span>
                        <span className="text-muted">EFC</span><span title={m.efc.basis}>{m.efc.value ?? "Insufficient data"}</span>
                        <span className="text-muted">Measured SOH</span><span>{m.soh ? `${m.soh.soh_percent}%` : "Not measured"}</span>
                        <span className="text-muted">Last inspection</span><span>{m.last_inspection ? `${m.last_inspection.outcome_label}, ${fmtShort(m.last_inspection.inspected_at).split(",")[0]}` : "None recorded"}</span>
                      </div>
                      {b.available && !["available", "charging"].includes(b.live.state) && <div className="mt-1 text-[12px] text-muted">Right now: {b.live.label}</div>}
                      {b.notes.map((x: string) => <div key={x} className="mt-1 text-[12px] text-amber-700">{x}</div>)}
                      {!b.available && <div className="mt-1 text-[12px] text-red-700">{b.unavailable_reasons.join("; ")}</div>}
                      {b.pending_requests.length > 0 && <div className="mt-1 text-[12px] text-sky-700">Also requested in {b.pending_requests.map((r: any) => r.booking).join(", ")} (pending)</div>}
                    </button>
                  );
                })}
              </div>
            )}
            {d.batteries.length > 0 && d.batteries.length < perFlight && <Notice tone="warning">This drone normally needs {perFlight} batteries per flight.</Notice>}
          </div>
        )}

        {step === 5 && (
          <div className="max-w-2xl space-y-4">
            <h2 className="text-[15px] font-semibold">Personnel</h2>
            <p className="text-[13px] text-muted">You ({me.full_name}) are the requester. Select the responsible officer and crew from registered officers.</p>
            <CrewPicker value={d.crew} onChange={(crew) => p({ crew })} />
            <Field label="Suggest a reviewing officer (optional)" hint="Any officer can also assign a reviewer later from the shared queue. You cannot review your own request.">
              <OfficerSelect value={d.reviewer} onChange={(v) => p({ reviewer: v })} exclude={[me.id]} placeholder="Leave unassigned" />
            </Field>
          </div>
        )}

        {step === 6 && (
          <div className="space-y-4">
            <h2 className="text-[15px] font-semibold">Purpose</h2>
            <CardChoice value={d.purpose || null} onChange={(v) => p({ purpose: v })} options={(meta.data?.purpose_categories ?? []).map((c: string) => ({ value: c, label: c }))} />
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Remarks (optional)" className="sm:col-span-3"><Textarea rows={2} value={d.remarks} onChange={(e) => p({ remarks: e.target.value })} /></Field>
              <Field label="Location"><Input value={d.location} onChange={(e) => p({ location: e.target.value })} /></Field>
              <Field label="Approved flight-plan ref."><Input value={d.flight_plan_ref} onChange={(e) => p({ flight_plan_ref: e.target.value })} /></Field>
            </div>
            <div className="rounded-lg border border-line bg-canvas/50 p-4">
              <h3 className="mb-3 text-[14px] font-semibold">Review</h3>
              <KV items={[
                ["Booking date & time", `${fmtDateTime(startIso)} – ${d.end}`],
                ["Drone", selDrone ? `${selDrone.drone_id} – ${selDrone.name} (${selDrone.category})` : "—"],
                ["Batteries", (bats.data?.batteries ?? []).filter((b: any) => d.batteries.includes(b.id)).map((b: any) => b.battery_id).join(", ")],
                ["Personnel", d.crew.map((c) => `${officerName(c.officer)} (${roleLabel(c.role)})`).join(", ")],
                ["Purpose", d.purpose ? `${d.purpose}${d.remarks ? ` – ${d.remarks}` : ""}` : "—"],
                ["Suggested reviewer", d.reviewer ? officerName(d.reviewer) : "Unassigned (shared queue)"],
                ["Drone condition", profile.data?.condition.headline],
                ["Battery condition", (bats.data?.batteries ?? []).filter((b: any) => d.batteries.includes(b.id)).map((b: any) => `${b.battery_id}: ${b.metrics.last_voltage ? num(b.metrics.last_voltage.voltage) + " V" : "no reading"}, SOH ${b.metrics.soh ? b.metrics.soh.soh_percent + "%" : "not measured"}`).join("; ")],
              ]} />
            </div>
            <ErrorBox error={error} />
            {error instanceof ApiError && error.status === 409 && <Notice tone="warning">Go back and choose other equipment or another time.</Notice>}
          </div>
        )}

        <div className="mt-6 flex items-center justify-between border-t border-line pt-4">
          <Button disabled={step === 0} onClick={() => go(step - 1)}><ArrowLeft className="h-4 w-4" />Back</Button>
          {step < STEPS.length - 1 ? (
            <Button variant="primary" disabled={!canNext[step]} onClick={() => go(step + 1)}>Continue<ArrowRight className="h-4 w-4" /></Button>
          ) : (
            <Button variant="primary" loading={busy} disabled={!canNext.every(Boolean)} onClick={submit}>Submit request</Button>
          )}
        </div>
      </Card>
    </div>
  );
}
