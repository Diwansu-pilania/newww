import { AlertTriangle, BatteryCharging, Plane, Plug, Plus, Search, Settings2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { BatteryForm, CategoryManager, ChargerForm, DroneForm, ProfileForm } from "@/components/forms";
import { Badge, Button, Card, Empty, ErrorBox, Input, PageHeader, SectionTabs, Segmented, Select, Spinner, Table, Td } from "@/components/ui";
import { qs } from "@/lib/api";
import { fmtShort, num } from "@/lib/format";
import { useBatteries, useCategories, useChargers, useDrones, useProfiles } from "@/lib/hooks";

export default function Assets() {
  const [sp, setSp] = useSearchParams();
  const section = sp.get("section") ?? "drones";
  const set = (k: string, v?: string) => { const n = new URLSearchParams(sp); v ? n.set(k, v) : n.delete(k); setSp(n, { replace: true }); };
  const nav = useNavigate();
  const newKind = sp.get("new");

  return (
    <div>
      <PageHeader title="Assets" sub="Register and look up drones, batteries and chargers"
        actions={<>
          {section === "drones" && <Button variant="primary" onClick={() => set("new", "drone")}><Plus className="h-4 w-4" />Add drone</Button>}
          {section === "batteries" && <><Button onClick={() => set("new", "profile")}><Plus className="h-4 w-4" />Battery type</Button><Button variant="primary" onClick={() => set("new", "battery")}><Plus className="h-4 w-4" />Add battery</Button></>}
          {section === "chargers" && <Button variant="primary" onClick={() => set("new", "charger")}><Plus className="h-4 w-4" />Add charger</Button>}
        </>} />
      <SectionTabs value={section} onChange={(v) => setSp(new URLSearchParams({ section: v }), { replace: true })}
        tabs={[{ value: "drones", label: "Drones" }, { value: "batteries", label: "Batteries" }, { value: "chargers", label: "Chargers" }]} />
      {section === "drones" && <DronesSection />}
      {section === "batteries" && <BatteriesSection />}
      {section === "chargers" && <ChargersSection />}
      {newKind === "drone" && <DroneForm open onClose={() => set("new")} onSaved={(d) => nav(`/assets/drones/${d.id}`)} />}
      {newKind === "battery" && <BatteryForm open onClose={() => set("new")} onSaved={(b) => nav(`/assets/batteries/${b.id}`)} />}
      {newKind === "profile" && <ProfileForm open onClose={() => set("new")} />}
      {newKind === "charger" && <ChargerForm open onClose={() => set("new")} />}
    </div>
  );
}

function Filters({ children }: { children: React.ReactNode }) {
  return <div className="mb-3 flex flex-wrap items-center gap-2">{children}</div>;
}
function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative w-full sm:w-64">
      <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
      <Input className="pl-8" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

const STATE_OPTS = [{ value: "", label: "All states" }, { value: "available", label: "Available" }, { value: "booked,in_use", label: "Booked / in use" },
  { value: "under_maintenance", label: "Under maintenance" }, { value: "under_inspection", label: "Under inspection" }, { value: "restricted", label: "Restricted" }];

function DronesSection() {
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [cat, setCat] = useState("");
  const [state, setState] = useState(sp.get("state") ?? (sp.get("status") ? "" : ""));
  const [retired, setRetired] = useState(false);
  const [cm, setCm] = useState(false);
  const cats = useCategories();
  const { data, isLoading, error } = useDrones(qs({ q, category: cat, state, status: sp.get("status") ?? undefined, include_retired: retired ? 1 : undefined }));
  return (
    <>
      <Filters>
        <SearchBox value={q} onChange={setQ} placeholder="Search ID, name, model, serial…" />
        <Select className="w-auto" value={cat} onChange={(e) => setCat(e.target.value)} options={[{ value: "", label: "All categories" }, ...(cats.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
        <Select className="w-auto" value={state} onChange={(e) => { setState(e.target.value); if (sp.get("status")) { sp.delete("status"); setSp(sp); } }} options={STATE_OPTS} />
        <label className="flex items-center gap-1.5 text-[13px] text-muted"><input type="checkbox" checked={retired} onChange={(e) => setRetired(e.target.checked)} />Show retired</label>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setCm(true)}><Settings2 className="h-4 w-4" />Categories</Button>
      </Filters>
      {isLoading ? <Spinner /> : error ? <ErrorBox error={error} /> : data!.length === 0 ? (
        <Card><Empty icon={<Plane className="h-8 w-8" />} title="No drones match" sub="Register a drone or change the filters." /></Card>
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {data!.map((d) => (
            <Link key={d.id} to={`/assets/drones/${d.id}`} className="rounded-lg border border-line bg-white p-3.5 hover:border-accent/60">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[15px] font-semibold">{d.drone_id} <span className="font-normal text-muted">· {d.name}</span></div>
                  <div className="truncate text-[12.5px] text-muted">{d.category_name} · {[d.manufacturer, d.model].filter(Boolean).join(" ") || "—"}</div>
                </div>
                <Badge status={d.live.state} label={d.live.label} />
              </div>
              <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted">
                <span>{d.flight_count} flights</span>
                {d.live.booking && <span>Booking {d.live.booking}</span>}
                {d.open_issues > 0 && <span className="flex items-center gap-1 text-red-700"><AlertTriangle className="h-3.5 w-3.5" />{d.open_issues} open issue(s)</span>}
                {d.blockers.length > 0 && d.live.state === "available" && <span className="text-red-700">{d.blockers[0]}</span>}
              </div>
            </Link>
          ))}
        </div>
      )}
      {cm && <CategoryManager open onClose={() => setCm(false)} />}
    </>
  );
}

function BatteriesSection() {
  const [sp] = useSearchParams();
  const [view, setView] = useState<"batteries" | "profiles">("batteries");
  const [q, setQ] = useState("");
  const [profile, setProfile] = useState("");
  const [state, setState] = useState(sp.get("state") ?? "");
  const profiles = useProfiles();
  const [editProfile, setEditProfile] = useState<any>(null);
  const { data, isLoading, error } = useBatteries(qs({ q, profile, state: state || undefined }));
  return (
    <>
      <Filters>
        <Segmented value={view} onChange={setView} options={[{ value: "batteries", label: "Batteries" }, { value: "profiles", label: "Battery types" }]} />
        {view === "batteries" && <>
          <SearchBox value={q} onChange={setQ} placeholder="Search battery ID, name, serial…" />
          <Select className="w-auto" value={profile} onChange={(e) => setProfile(e.target.value)} options={[{ value: "", label: "All types" }, ...(profiles.data ?? []).map((p) => ({ value: p.id, label: p.name }))]} />
          <Select className="w-auto" value={state} onChange={(e) => setState(e.target.value)} options={[...STATE_OPTS.filter((o) => o.value !== "under_maintenance"), { value: "charging", label: "Charging" }]} />
        </>}
      </Filters>
      {view === "profiles" ? (
        <Card>
          {(profiles.data ?? []).length === 0 ? <Empty icon={<BatteryCharging className="h-8 w-8" />} title="No battery types yet" sub="Add a battery type with the manufacturer's specification before registering batteries." /> : (
            <Table head={["Type", "Chemistry", "Config", "Nominal V", "Max charge V", "Min V", "Capacity", "Charge current", "Cycle life", "Batteries", ""]}>
              {(profiles.data ?? []).map((p) => (
                <tr key={p.id}>
                  <Td><div className="font-medium">{p.name}</div><div className="text-[12px] text-muted">{p.manufacturer} {p.model}</div></Td>
                  <Td>{p.chemistry}</Td><Td>{p.cell_configuration}</Td><Td>{num(p.nominal_voltage)}</Td><Td>{num(p.max_charge_voltage)}</Td><Td>{num(p.min_voltage)}</Td>
                  <Td>{p.rated_capacity_mah} mAh</Td><Td>{p.recommended_charge_current_a ? `${num(p.recommended_charge_current_a)} A` : "—"}</Td><Td>{p.rated_cycle_life ?? "—"}</Td><Td>{p.battery_count}</Td>
                  <Td><Button size="sm" variant="ghost" onClick={() => setEditProfile(p)}>Edit</Button></Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      ) : isLoading ? <Spinner /> : error ? <ErrorBox error={error} /> : data!.length === 0 ? (
        <Card><Empty icon={<BatteryCharging className="h-8 w-8" />} title="No batteries match" /></Card>
      ) : (
        <Card>
          <Table head={["Battery", "Type", "State", "Last voltage", "Charging sessions", "EFC", "Measured SOH", "Custodian", "Compatible drones"]}>
            {data!.map((b) => (
              <tr key={b.id} className="hover:bg-canvas">
                <Td><Link className="font-medium text-accent hover:underline" to={`/assets/batteries/${b.id}`}>{b.battery_id}</Link><div className="text-[12px] text-muted">{b.name}</div></Td>
                <Td>{b.profile_name}</Td>
                <Td><Badge status={b.live.state} label={b.live.label} />{b.blockers.length > 0 && <div className="mt-1 text-[11.5px] text-red-700">{b.blockers[0]}</div>}</Td>
                <Td>{b.metrics.last_voltage ? <>{num(b.metrics.last_voltage.voltage)} V<div className="text-[11.5px] text-muted">{fmtShort(b.metrics.last_voltage.at)}</div></> : <span className="text-muted">No reading</span>}</Td>
                <Td>{b.metrics.charging_session_count}</Td>
                <Td title={b.metrics.efc.basis}>{b.metrics.efc.value ?? <span className="text-muted">Insufficient data</span>}</Td>
                <Td>{b.metrics.soh ? `${b.metrics.soh.soh_percent}%` : <span className="text-muted">Not measured</span>}</Td>
                <Td>{b.custodian_detail?.full_name ?? "—"}</Td>
                <Td className="text-[12px]">{b.compatible_drones.map((d: any) => d.drone_id).join(", ") || "—"}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      {editProfile && <ProfileForm open profile={editProfile} onClose={() => setEditProfile(null)} />}
    </>
  );
}

function ChargersSection() {
  const { data, isLoading, error } = useChargers();
  return isLoading ? <Spinner /> : error ? <ErrorBox error={error} /> : (data ?? []).length === 0 ? (
    <Card><Empty icon={<Plug className="h-8 w-8" />} title="No chargers registered" /></Card>
  ) : (
    <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
      {data!.map((c) => (
        <Link key={c.id} to={`/assets/chargers/${c.id}`} className="rounded-lg border border-line bg-white p-3.5 hover:border-accent/60">
          <div className="flex items-start justify-between">
            <div><div className="text-[15px] font-semibold">{c.charger_id}</div><div className="text-[12.5px] text-muted">{c.name || [c.manufacturer, c.model].filter(Boolean).join(" ")}</div></div>
            <Badge status={c.status} />
          </div>
          <div className="mt-2 text-[12.5px] text-muted">Types: {c.compatible_profile_names.join(", ") || "All"}</div>
        </Link>
      ))}
    </div>
  );
}
