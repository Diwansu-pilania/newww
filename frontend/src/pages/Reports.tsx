import { useQuery } from "@tanstack/react-query";
import { Bot, Download, FileText, Send } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button, Card, CardHeader, Empty, ErrorBox, Field, Input, Notice, PageHeader, SectionTabs, Segmented, Select, Spinner, Stat, Table, Td, humanize } from "@/components/ui";
import { get, post, qs } from "@/lib/api";
import { fmtDate, fmtShort, num, relTime } from "@/lib/format";
import { useOfficers } from "@/lib/hooks";

const TABS = [
  { value: "summary", label: "Fleet summary" },
  { value: "drones", label: "Drone analytics" },
  { value: "batteries", label: "Battery analytics" },
  { value: "tables", label: "Reports & export" },
  { value: "history", label: "Audit history" },
  { value: "ai", label: "Ask the records" },
];

export default function Reports() {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") ?? "summary";
  return (
    <div>
      <PageHeader title="Reports & history" sub="Every figure below is computed from recorded data. Exports include who generated them and when." />
      <SectionTabs tabs={TABS} value={tab} onChange={(v) => setSp({ tab: v })} />
      <div className="mt-4">
        {tab === "summary" && <Summary />}
        {tab === "drones" && <DroneAnalytics />}
        {tab === "batteries" && <BatteryAnalytics />}
        {tab === "tables" && <ReportTables />}
        {tab === "history" && <AuditHistory />}
        {tab === "ai" && <AskRecords />}
      </div>
    </div>
  );
}

type Period = "daily" | "weekly" | "monthly" | "quarterly" | "yearly" | "custom";
function usePeriod() {
  const [period, setPeriod] = useState<Period>("weekly");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const params = period === "custom" ? { from, to } : { period };
  const ready = period !== "custom" || (!!from && !!to);
  const control = (
    <div className="flex flex-wrap items-end gap-2">
      <Segmented value={period} onChange={setPeriod} options={(["daily", "weekly", "monthly", "quarterly", "yearly", "custom"] as Period[]).map((v) => ({ value: v, label: humanize(v) }))} />
      {period === "custom" && (
        <>
          <Input type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
          <Input type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" />
        </>
      )}
    </div>
  );
  return { params, ready, control };
}

function Summary() {
  const { params, ready, control } = usePeriod();
  const { data, isLoading, error } = useQuery({ queryKey: ["fleet-summary", params], queryFn: () => get<any>(`/reports/fleet${qs(params)}`), enabled: ready });
  const s = data?.summary;
  return (
    <div className="space-y-4">
      {control}
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : s && (
        <>
          <p className="text-[13px] text-muted">{fmtDate(data.from)} – {fmtDate(data.to)}</p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
            <Stat label="Flights" value={s.flights} sub={`${s.issue_flights} with issues`} />
            <Stat label="Flight hours" value={s.flight_hours} />
            <Stat label="Drones used" value={s.drones_used} />
            <Stat label="Batteries used" value={s.batteries_used} />
            <Stat label="Charging sessions" value={s.charging_sessions} sub={`${s.charging_hours} h charging`} />
            <Stat label="Inspections" value={s.inspections} />
            <Stat label="Booking requests" value={s.bookings_requested} sub={`${s.bookings_approved} approved · ${s.bookings_rejected} rejected · ${s.bookings_cancelled} cancelled`} />
            <Stat label="Issues reported" value={s.issues_reported} sub={`${s.issues_resolved} resolved in period`} />
            <Stat label="Unresolved issues now" value={s.unresolved_issues_now} tone={s.unresolved_issues_now ? "warn" : "default"} />
          </div>
          <Card>
            <CardHeader title="Flights per day" />
            <div className="h-64 p-3">
              {s.flights === 0 ? <Empty title="No flights recorded in this period" /> : (
                <ResponsiveContainer>
                  <BarChart data={s.by_day}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
                    <XAxis dataKey="date" tickFormatter={(v) => v.slice(5)} fontSize={11} />
                    <YAxis allowDecimals={false} fontSize={11} width={28} />
                    <Tooltip formatter={(v: any, n: any) => [v, n === "flights" ? "Flights" : "Hours"]} />
                    <Bar dataKey="flights" fill="#2557c7" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

function useOverview() {
  return useQuery({ queryKey: ["reports-overview"], queryFn: () => get<any>("/reports/overview") });
}

function DroneAnalytics() {
  const { data, isLoading, error } = useOverview();
  const [win, setWin] = useState<"7" | "30" | "90">("30");
  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  const chart = data.drones.map((d: any) => ({ name: d.drone_id, hours: d[`hours_${win}d`], flights: d[`flights_${win}d`] }));
  return (
    <div className="space-y-4">
      <Segmented value={win} onChange={setWin} options={[{ value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" }]} />
      <Card>
        <CardHeader title={`Flight hours per drone, last ${win} days`} />
        <div className="h-60 p-3">
          <ResponsiveContainer>
            <BarChart data={chart}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
              <XAxis dataKey="name" fontSize={11} /><YAxis fontSize={11} width={32} />
              <Tooltip /><Bar dataKey="hours" name="Hours" fill="#2557c7" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <Card>
        <Table head={["Drone", "Status", `Flights (${win}d)`, `Hours (${win}d)`, "Total flights", "Total hours", "Avg. flight", "Last flight", "Open issues", "Upcoming bookings"]}>
          {data.drones.map((d: any) => (
            <tr key={d.id}>
              <Td><Link to={`/assets/drones/${d.id}`} className="font-medium text-accent">{d.drone_id}</Link><div className="text-[12px] text-muted">{d.name} · {d.category}</div></Td>
              <Td>{d.status}</Td><Td>{d[`flights_${win}d`]}</Td><Td>{d[`hours_${win}d`]}</Td><Td>{d.flights}</Td><Td>{d.hours}</Td>
              <Td>{d.avg_minutes != null ? `${d.avg_minutes} min` : "—"}</Td><Td>{d.last_flight ? relTime(d.last_flight) : "No flights recorded"}</Td>
              <Td>{d.open_issues}</Td><Td>{d.upcoming_bookings}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}

function BatteryAnalytics() {
  const { data, isLoading, error } = useOverview();
  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  return (
    <div className="space-y-3">
      <Notice tone="info">Charging sessions, equivalent full cycles (EFC) and measured state of health (SOH) are separate measures. A partial charge counts as a session but only a fraction of a cycle. SOH is shown only where a capacity test or BMS reading exists; the cycle-life figure is an estimate from the manufacturer's rated cycle life, not a health measurement.</Notice>
      <Card>
        <Table head={["Battery", "Type", "Status", "Charging sessions", "Flights", "EFC", "Measured SOH", "Cycle-life used (est.)", "Last voltage"]}>
          {data.batteries.map((b: any) => (
            <tr key={b.id}>
              <Td><Link to={`/assets/batteries/${b.id}`} className="font-medium text-accent">{b.battery_id}</Link><div className="text-[12px] text-muted">{b.name}</div></Td>
              <Td>{b.profile}</Td><Td>{b.status}</Td><Td>{b.charging_sessions}</Td><Td>{b.flights}</Td>
              <Td title={b.efc_basis}>{b.efc ?? <span className="text-muted">Insufficient data</span>}</Td>
              <Td>{b.soh != null ? `${b.soh}%` : <span className="text-muted">Not measured</span>}</Td>
              <Td>{b.cycle_life_pct != null ? `${b.cycle_life_pct}%` : "—"}</Td>
              <Td>{b.last_voltage ? `${num(b.last_voltage.voltage)} V · ${relTime(b.last_voltage.at)}` : "No reading"}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}

const REPORTS = [
  ["flights", "Flight log"], ["drone_usage", "Drone usage"], ["battery_charging", "Battery charging"], ["battery_health", "Battery health"],
  ["officer_activity", "Officer activity"], ["booking_utilisation", "Booking utilisation"], ["maintenance_inspection", "Maintenance & inspection"], ["unresolved_issues", "Unresolved issues"],
] as const;

function ReportTables() {
  const [name, setName] = useState<string>("flights");
  const { params, ready, control } = usePeriod();
  const { data, isLoading, error } = useQuery({ queryKey: ["report", name, params], queryFn: () => get<any>(`/reports/table/${name}${qs(params)}`), enabled: ready });
  const exportUrl = (fmt: string) => `/api/reports/export/${name}${qs({ ...params, format: fmt })}`;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Report" className="w-60"><Select value={name} onChange={(e) => setName(e.target.value)} options={REPORTS.map(([value, label]) => ({ value, label }))} /></Field>
        {control}
        <div className="ml-auto flex gap-2">
          <a href={ready ? exportUrl("csv") : undefined}><Button disabled={!ready}><Download className="h-4 w-4" />CSV</Button></a>
          <a href={ready ? exportUrl("pdf") : undefined}><Button disabled={!ready}><FileText className="h-4 w-4" />PDF</Button></a>
        </div>
      </div>
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : data && (
        <Card>
          <CardHeader title={data.title} sub={`${fmtDate(data.from)} – ${fmtDate(data.to)} · ${data.rows.length} rows`} />
          {data.rows.length === 0 ? <Empty title="No records in this period" /> : (
            <Table head={data.columns}>
              {data.rows.slice(0, 500).map((r: any[], i: number) => <tr key={i}>{r.map((c, j) => <Td key={j}>{c === null || c === "" ? "—" : String(c)}</Td>)}</tr>)}
            </Table>
          )}
          {data.rows.length > 500 && <div className="p-3 text-[12px] text-muted">Showing first 500 rows. Export for the full report.</div>}
        </Card>
      )}
    </div>
  );
}

function AuditHistory() {
  const officers = useOfficers();
  const [q, setQ] = useState("");
  const [actor, setActor] = useState("");
  const [type, setType] = useState("");
  const [offset, setOffset] = useState(0);
  const { data, isLoading, error } = useQuery({ queryKey: ["audit", q, actor, type, offset], queryFn: () => get<any>(`/audit${qs({ q, actor, entity_type: type, limit: 100, offset })}`) });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Input className="w-64" placeholder="Search summary, record, reason…" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
        <Select className="w-52" value={actor} onChange={(e) => { setActor(e.target.value); setOffset(0); }} placeholder="All officers" options={(officers.data ?? []).map((o) => ({ value: o.id, label: o.full_name }))} />
        <Select className="w-44" value={type} onChange={(e) => { setType(e.target.value); setOffset(0); }} placeholder="All records"
          options={["drone", "drone_category", "battery", "battery_profile", "charger", "flight", "issue", "maintenance", "charging", "booking", "officer", "setting", "report", "ai"].map((v) => ({ value: v, label: humanize(v) }))} />
      </div>
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : data && (
        <Card>
          <Table head={["When", "Officer", "Action", "Record", "Summary", "Reason"]}>
            {data.results.map((a: any) => (
              <tr key={a.id}>
                <Td className="whitespace-nowrap">{fmtShort(a.at)}</Td>
                <Td>{a.actor?.full_name ?? "System"}</Td>
                <Td>{humanize(a.action)}</Td>
                <Td>{humanize(a.entity_type)} {a.entity_label}</Td>
                <Td>{a.summary}{a.changes && Object.keys(a.changes).length > 0 && (
                  <details className="mt-1 text-[12px] text-muted"><summary className="cursor-pointer">{Object.keys(a.changes).length} field(s) changed</summary>
                    {Object.entries(a.changes).map(([k, v]: any) => <div key={k}>{humanize(k)}: {JSON.stringify(v?.[0])} → {JSON.stringify(v?.[1])}</div>)}</details>)}</Td>
                <Td>{a.reason || "—"}</Td>
              </tr>
            ))}
          </Table>
          <div className="flex items-center justify-between border-t border-line p-3 text-[12.5px] text-muted">
            <span>{data.total} entries · append-only</span>
            <div className="flex gap-2">
              <Button size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 100))}>Newer</Button>
              <Button size="sm" disabled={offset + 100 >= data.total} onClick={() => setOffset(offset + 100)}>Older</Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

const EXAMPLES = ["Which drones flew today?", "Which batteries have the highest EFC?", "What issues are unresolved?", "Which bookings are pending?", "Which batteries have no voltage reading recently?", "Summarise this week's flights"];

function AskRecords() {
  const status = useQuery({ queryKey: ["ai-status"], queryFn: () => get<any>("/ai/status") });
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [history, setHistory] = useState<any[]>([]);
  const ask = async (question: string) => {
    if (!question.trim()) return;
    setBusy(true); setError(null);
    try { const r = await post("/ai/ask", { question }); setHistory((h) => [r, ...h]); setQ(""); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const s = status.data;
  return (
    <div className="max-w-3xl space-y-3">
      <Notice tone="info">
        <Bot className="mr-1 inline h-4 w-4" />
        {s?.enabled ? (s.reachable ? `Local AI (${s.model}) is connected${s.model_installed === false ? " but the model is not installed" : ""}.` : `Local AI is enabled but the Ollama service is not reachable. Answers fall back to the matching records.`)
          : "Local AI is turned off. Questions are answered by showing the matching records directly."} The assistant is read-only and answers only from the records shown with each answer.
      </Notice>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); ask(q); }}>
        <Input value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} placeholder="Ask about flights, batteries, bookings, issues…" />
        <Button variant="primary" loading={busy} type="submit"><Send className="h-4 w-4" />Ask</Button>
      </form>
      <div className="flex flex-wrap gap-1.5">{EXAMPLES.map((x) => <button key={x} onClick={() => ask(x)} className="rounded-full border border-line bg-white px-2.5 py-1 text-[12px] hover:border-slate-300">{x}</button>)}</div>
      <ErrorBox error={error} />
      {history.map((h, i) => (
        <Card key={i} className="p-4">
          <div className="text-[13px] font-medium">{h.question}</div>
          {h.answer && <div className="mt-2 whitespace-pre-wrap text-[13.5px]">{h.answer}</div>}
          <details className="mt-2" open={!h.answer}>
            <summary className="cursor-pointer text-[12px] text-muted">Records used ({h.source})</summary>
            {Object.entries(h.facts).map(([k, v]: [string, any]) => (
              <div key={k} className="mt-2">
                <div className="text-[12.5px] font-medium">{humanize(k)}</div>
                {Array.isArray(v) ? (v.length === 0 ? <div className="text-[12.5px] text-muted">No matching records.</div> : (
                  <ul className="mt-1 list-disc pl-5 text-[12.5px]">{v.map((r: any, j: number) => <li key={j}>{typeof r === "string" ? r : JSON.stringify(r)}</li>)}</ul>
                )) : <div className="text-[12.5px]">{typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}</div>}
              </div>
            ))}
          </details>
          <div className="mt-2 text-[11.5px] text-muted">{h.note}</div>
        </Card>
      ))}
    </div>
  );
}
