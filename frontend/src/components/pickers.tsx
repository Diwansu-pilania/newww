import { Plus, UserRound, X } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { useActiveOfficers } from "@/lib/hooks";
import { SearchSelect, Select } from "./ui";

export const ROLES = [
  { value: "responsible", label: "Responsible officer" },
  { value: "pilot", label: "Pilot / operator" },
  { value: "additional_operator", label: "Additional operator" },
  { value: "observer", label: "Observer" },
  { value: "technical_support", label: "Technical support" },
];
export const roleLabel = (r: string) => ROLES.find((x) => x.value === r)?.label ?? r;

export type CrewMember = { officer: number; role: string };

export function OfficerSelect({ value, onChange, exclude = [], placeholder = "Select officer…" }: { value?: number | null; onChange: (id: number | null) => void; exclude?: number[]; placeholder?: string }) {
  const { data } = useActiveOfficers();
  return (
    <SearchSelect items={data.filter((o) => !exclude.includes(o.id) || o.id === value)} value={value ?? null} onChange={(k) => onChange(k === null ? null : Number(k))}
      getKey={(o) => o.id} getLabel={(o) => `${o.full_name} (${o.officer_id})`} getSub={(o) => o.designation} placeholder={placeholder} />
  );
}

/** Crew as selectable cards: one responsible officer + any number of others with roles. No typing names. */
export function CrewPicker({ value, onChange, responsibleLabel = "Responsible officer" }: { value: CrewMember[]; onChange: (v: CrewMember[]) => void; responsibleLabel?: string }) {
  const { data: officers } = useActiveOfficers();
  const [adding, setAdding] = useState(false);
  const byId = (id: number) => officers.find((o) => o.id === id);
  const responsible = value.find((c) => c.role === "responsible");
  const others = value.filter((c) => c.role !== "responsible");
  const used = value.map((c) => c.officer);
  return (
    <div className="space-y-2">
      <div>
        <div className="mb-1 text-[12.5px] font-medium">{responsibleLabel} <span className="text-red-600">*</span></div>
        <OfficerSelect value={responsible?.officer ?? null} exclude={used}
          onChange={(id) => onChange([...(id ? [{ officer: id, role: "responsible" }] : []), ...others.filter((o) => o.officer !== id)])} />
      </div>
      <div>
        <div className="mb-1 text-[12.5px] font-medium">Other participating personnel</div>
        <div className="flex flex-wrap gap-2">
          {others.map((c, i) => {
            const o = byId(c.officer);
            return (
              <div key={c.officer} className="flex items-center gap-2 rounded-md border border-line bg-white py-1 pl-2 pr-1">
                <UserRound className="h-4 w-4 text-muted" />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium leading-tight">{o?.full_name ?? `#${c.officer}`}</div>
                  <select value={c.role} onChange={(e) => onChange(value.map((x) => (x.officer === c.officer ? { ...x, role: e.target.value } : x)))}
                    className="bg-transparent text-[12px] text-muted outline-none">
                    {ROLES.filter((r) => r.value !== "responsible").map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                  </select>
                </div>
                <button type="button" aria-label="Remove" className="rounded p-1 text-muted hover:bg-canvas" onClick={() => onChange(value.filter((_, j) => j !== value.indexOf(others[i])))}>
                  <X className="h-4 w-4" />
                </button>
              </div>
            );
          })}
          {!adding && (
            <button type="button" onClick={() => setAdding(true)} className="flex items-center gap-1 rounded-md border border-dashed border-line px-3 py-2 text-[13px] text-accent hover:bg-accent-50">
              <Plus className="h-4 w-4" /> Add person
            </button>
          )}
        </div>
        {adding && (
          <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto]">
            <OfficerSelect exclude={used} onChange={(id) => { if (id) onChange([...value, { officer: id, role: "pilot" }]); setAdding(false); }} placeholder="Choose officer to add…" />
            <button type="button" className="text-[13px] text-muted" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Horizontal selectable cards. */
export function CardChoice<T extends string | number>({ options, value, onChange, className }: { options: { value: T; label: string; sub?: string; disabled?: boolean }[]; value: T | null; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="radiogroup" className={cn("grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]", className)}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled} onClick={() => onChange(o.value)}
          className={cn("rounded-lg border px-3 py-2.5 text-left transition-colors disabled:opacity-50",
            value === o.value ? "border-accent bg-accent-50 ring-1 ring-accent" : "border-line bg-white hover:border-slate-300")}>
          <div className="text-[14px] font-medium">{o.label}</div>
          {o.sub && <div className="text-[12px] text-muted">{o.sub}</div>}
        </button>
      ))}
    </div>
  );
}

export function StatusSelect({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return <Select value={value} onChange={(e) => onChange(e.target.value)} options={options.map(([v, l]) => ({ value: v, label: l }))} />;
}
