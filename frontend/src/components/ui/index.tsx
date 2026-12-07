import { cva, type VariantProps } from "class-variance-authority";
import { AlertTriangle, Check, ChevronDown, Info, Loader2, Search, X } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";

/* ------------------------------------------------------------------ Button */
const buttonV = cva(
  "inline-flex items-center justify-center gap-1.5 rounded-md text-sm font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap select-none",
  {
    variants: {
      variant: {
        primary: "bg-accent text-white hover:bg-accent-600 shadow-sm",
        secondary: "bg-white text-ink border border-line hover:bg-canvas",
        ghost: "text-ink hover:bg-canvas",
        danger: "bg-red-600 text-white hover:bg-red-700",
        success: "bg-emerald-600 text-white hover:bg-emerald-700",
        link: "text-accent hover:underline px-0 h-auto",
      },
      size: { sm: "h-8 px-2.5 text-[13px]", md: "h-9 px-3.5", lg: "h-11 px-5 text-[15px]", icon: "h-9 w-9" },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonV> & { loading?: boolean; to?: string };
export function Button({ className, variant, size, loading, children, to, ...p }: BtnProps) {
  const cls = cn(buttonV({ variant, size }), className);
  if (to) return <Link to={to} className={cls}>{children}</Link>;
  return (
    <button className={cls} disabled={loading || p.disabled} {...p} type={p.type ?? "button"}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ Card */
export function Card({ className, children, ...p }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-lg border border-line bg-surface", className)} {...p}>{children}</div>;
}
export function CardHeader({ title, sub, actions, icon }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink">{icon}{title}</h3>
        {sub && <p className="mt-0.5 text-[12.5px] text-muted">{sub}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[20px] font-semibold tracking-tight text-ink">{title}</h1>
        {sub && <p className="mt-0.5 text-[13px] text-muted">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ Status badge */
const STATUS_TONE: Record<string, string> = {
  available: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  booked: "bg-blue-50 text-blue-700 ring-blue-200",
  in_use: "bg-violet-50 text-violet-700 ring-violet-200",
  charging: "bg-amber-50 text-amber-800 ring-amber-200",
  under_maintenance: "bg-amber-50 text-amber-800 ring-amber-200",
  under_inspection: "bg-amber-50 text-amber-800 ring-amber-200",
  restricted: "bg-red-50 text-red-700 ring-red-200",
  retired: "bg-slate-100 text-slate-600 ring-slate-200",
  awaiting_assignment: "bg-amber-50 text-amber-800 ring-amber-200",
  awaiting_approval: "bg-sky-50 text-sky-700 ring-sky-200",
  requested: "bg-slate-50 text-slate-700 ring-slate-200",
  rejected: "bg-red-50 text-red-700 ring-red-200",
  cancelled: "bg-slate-100 text-slate-600 ring-slate-200",
  checked_out: "bg-violet-50 text-violet-700 ring-violet-200",
  in_progress: "bg-violet-50 text-violet-700 ring-violet-200",
  returned: "bg-teal-50 text-teal-700 ring-teal-200",
  completed: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  open: "bg-red-50 text-red-700 ring-red-200",
  under_review: "bg-amber-50 text-amber-800 ring-amber-200",
  resolved: "bg-teal-50 text-teal-700 ring-teal-200",
  closed: "bg-slate-100 text-slate-600 ring-slate-200",
  pass: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  pass_with_remarks: "bg-amber-50 text-amber-800 ring-amber-200",
  fail: "bg-red-50 text-red-700 ring-red-200",
  low: "bg-slate-50 text-slate-700 ring-slate-200",
  medium: "bg-amber-50 text-amber-800 ring-amber-200",
  high: "bg-orange-50 text-orange-700 ring-orange-200",
  critical: "bg-red-50 text-red-700 ring-red-200",
  verified: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  submitted: "bg-sky-50 text-sky-700 ring-sky-200",
  active: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  pending: "bg-amber-50 text-amber-800 ring-amber-200",
  inactive: "bg-slate-100 text-slate-600 ring-slate-200",
  normal: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  issue: "bg-red-50 text-red-700 ring-red-200",
  scheduled: "bg-slate-50 text-slate-700 ring-slate-200",
};
export const humanize = (s?: string | null) => (s ? s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "—");
export function Badge({ status, label, className }: { status?: string; label?: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[11.5px] font-medium ring-1 ring-inset", STATUS_TONE[status ?? ""] ?? "bg-slate-50 text-slate-700 ring-slate-200", className)}>
      {label ?? humanize(status)}
    </span>
  );
}

/* ------------------------------------------------------------------ Forms */
export function Field({ label, hint, error, children, required, className }: { label: string; hint?: ReactNode; error?: string; children: ReactNode; required?: boolean; className?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1 block text-[12.5px] font-medium text-ink">{label}{required && <span className="text-red-600"> *</span>}</span>
      {children}
      {error ? <span className="mt-1 block text-[12px] text-red-600">{error}</span> : hint ? <span className="mt-1 block text-[12px] text-muted">{hint}</span> : null}
    </label>
  );
}
const inputCls = "w-full rounded-md border border-line bg-white px-2.5 text-[14px] text-ink placeholder:text-slate-400 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:bg-canvas";
export function Input(p: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cn(inputCls, "h-10 sm:h-9", p.className)} />;
}
export function Textarea(p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={p.rows ?? 3} {...p} className={cn(inputCls, "py-2", p.className)} />;
}
export function Select({ options, placeholder, ...p }: React.SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string | number; label: string }[]; placeholder?: string }) {
  return (
    <select {...p} className={cn(inputCls, "h-10 sm:h-9 pr-8", p.className)}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function Segmented<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; className?: string }) {
  return (
    <div className={cn("inline-flex rounded-md border border-line bg-white p-0.5", className)}>
      {options.map((o) => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)}
          className={cn("rounded px-3 py-1.5 text-[13px] font-medium", value === o.value ? "bg-navy-900 text-white" : "text-muted hover:text-ink")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Searchable single-select dropdown (selection instead of typing). */
export function SearchSelect<T>({ items, value, onChange, getKey, getLabel, getSub, placeholder = "Select…", disabled, renderBadge }: {
  items: T[]; value: string | number | null | undefined; onChange: (key: string | number | null, item: T | null) => void;
  getKey: (t: T) => string | number; getLabel: (t: T) => string; getSub?: (t: T) => ReactNode; placeholder?: string; disabled?: boolean; renderBadge?: (t: T) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const selected = items.find((i) => String(getKey(i)) === String(value ?? ""));
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? items.filter((i) => getLabel(i).toLowerCase().includes(s)) : items;
  }, [q, items, getLabel]);
  return (
    <div ref={ref} className="relative">
      <button type="button" disabled={disabled} onClick={() => setOpen((o) => !o)}
        className={cn(inputCls, "flex h-10 items-center justify-between text-left sm:h-9", !selected && "text-slate-400")}>
        <span className="truncate">{selected ? getLabel(selected) : placeholder}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted" />
      </button>
      {open && (
        <div className="absolute z-40 mt-1 w-full min-w-[240px] overflow-hidden rounded-md border border-line bg-white shadow-lg">
          <div className="flex items-center gap-2 border-b border-line px-2.5">
            <Search className="h-4 w-4 text-muted" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="h-9 w-full bg-transparent text-[14px] outline-none" />
          </div>
          <div className="max-h-64 overflow-y-auto scrollbar-thin">
            {selected && <button type="button" className="w-full px-3 py-2 text-left text-[13px] text-muted hover:bg-canvas" onClick={() => { onChange(null, null); setOpen(false); }}>Clear selection</button>}
            {filtered.length === 0 && <div className="px-3 py-3 text-[13px] text-muted">No matches</div>}
            {filtered.map((i) => (
              <button type="button" key={getKey(i)} onClick={() => { onChange(getKey(i), i); setOpen(false); setQ(""); }}
                className={cn("flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-canvas", String(getKey(i)) === String(value) && "bg-accent-50")}>
                <span className="min-w-0">
                  <span className="block truncate text-[14px]">{getLabel(i)}</span>
                  {getSub && <span className="block truncate text-[12px] text-muted">{getSub(i)}</span>}
                </span>
                {renderBadge?.(i)}
                {String(getKey(i)) === String(value) && <Check className="h-4 w-4 text-accent" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Expandable section for advanced/optional fields. */
export function Collapsible({ title, children, defaultOpen = false, badge }: { title: string; children: ReactNode; defaultOpen?: boolean; badge?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-md border border-line">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between px-3 py-2.5 text-[13.5px] font-medium">
        <span className="flex items-center gap-2">{title}{badge}</span>
        <ChevronDown className={cn("h-4 w-4 text-muted transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="border-t border-line p-3">{children}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ Feedback */
export function Spinner({ label }: { label?: string }) {
  return <div className="flex items-center gap-2 py-8 text-[13px] text-muted justify-center"><Loader2 className="h-4 w-4 animate-spin" />{label ?? "Loading…"}</div>;
}
export function Empty({ title, sub, action, icon }: { title: string; sub?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
      {icon && <div className="mb-2 text-slate-400">{icon}</div>}
      <p className="text-[14px] font-medium text-ink">{title}</p>
      {sub && <p className="mt-1 max-w-sm text-[13px] text-muted">{sub}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
export function ErrorBox({ error, className }: { error: unknown; className?: string }) {
  if (!error) return null;
  const e = error as ApiError;
  return (
    <div className={cn("flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-[13px] text-red-800", className)} role="alert">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p>{e.message || "Something went wrong."}</p>
        {Array.isArray(e.conflicts) && e.conflicts.length > 0 && (
          <ul className="mt-1 list-disc pl-4">
            {(e.conflicts as any[]).map((c, i) => <li key={i}>{c.resource} — {c.booking} ({c.window})</li>)}
          </ul>
        )}
      </div>
    </div>
  );
}
export function Notice({ tone = "info", children, className }: { tone?: "info" | "warning" | "danger" | "success"; children: ReactNode; className?: string }) {
  const t = { info: "border-sky-200 bg-sky-50 text-sky-900", warning: "border-amber-200 bg-amber-50 text-amber-900", danger: "border-red-200 bg-red-50 text-red-800", success: "border-emerald-200 bg-emerald-50 text-emerald-900" }[tone];
  const Icon = tone === "info" ? Info : tone === "success" ? Check : AlertTriangle;
  return <div className={cn("flex items-start gap-2 rounded-md border px-3 py-2.5 text-[13px]", t, className)}><Icon className="mt-0.5 h-4 w-4 shrink-0" /><div className="min-w-0 flex-1">{children}</div></div>;
}

/* ------------------------------------------------------------------ Modal / sheet */
export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", h);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", h); document.body.style.overflow = prev; };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-navy-950/40 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" className={cn("flex max-h-[92vh] w-full flex-col rounded-t-xl bg-white shadow-xl sm:rounded-xl", wide ? "sm:max-w-3xl" : "sm:max-w-lg")}>
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded p-1 text-muted hover:bg-canvas" aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <div className="overflow-y-auto px-4 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-4 py-3 safe-bottom">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ Internal section tabs */
export function SectionTabs({ tabs, value, onChange }: { tabs: { value: string; label: string; count?: number }[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="mb-4 flex gap-1 overflow-x-auto border-b border-line scrollbar-thin">
      {tabs.map((t) => (
        <button key={t.value} onClick={() => onChange(t.value)}
          className={cn("-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-[13.5px] font-medium", value === t.value ? "border-accent text-accent" : "border-transparent text-muted hover:text-ink")}>
          {t.label}
          {t.count !== undefined && t.count > 0 && <span className="rounded-full bg-canvas px-1.5 text-[11px] text-muted">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ Key-value list */
export function KV({ items, cols = 2 }: { items: [string, ReactNode][]; cols?: number }) {
  return (
    <dl className={cn("grid gap-x-6 gap-y-2.5", cols === 3 ? "sm:grid-cols-3" : cols === 1 ? "" : "sm:grid-cols-2")}>
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-[12px] text-muted">{k}</dt>
          <dd className="text-[14px] text-ink break-words">{v === null || v === undefined || v === "" ? "—" : v}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ------------------------------------------------------------------ Toasts */
type Toast = { id: number; text: string; tone: "success" | "error" | "info"; link?: string };
const ToastCtx = createContext<(text: string, tone?: Toast["tone"], link?: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = (text: string, tone: Toast["tone"] = "success", link?: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text, tone, link }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "error" ? 8000 : 4500);
  };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-20 left-1/2 z-[60] flex w-[92vw] max-w-md -translate-x-1/2 flex-col gap-2 lg:bottom-6 lg:left-auto lg:right-6 lg:translate-x-0">
        {toasts.map((t) => (
          <div key={t.id} role="status" className={cn("pointer-events-auto flex items-start gap-2 rounded-md px-3 py-2.5 text-[13.5px] text-white shadow-lg",
            t.tone === "success" ? "bg-emerald-700" : t.tone === "error" ? "bg-red-700" : "bg-navy-800")}>
            {t.tone === "success" ? <Check className="mt-0.5 h-4 w-4 shrink-0" /> : t.tone === "error" ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <Info className="mt-0.5 h-4 w-4 shrink-0" />}
            <span className="flex-1">{t.text}{t.link && <> · <Link className="underline" to={t.link}>Open</Link></>}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ------------------------------------------------------------------ Stat card */
export function Stat({ label, value, sub, to, tone, icon }: { label: string; value: ReactNode; sub?: ReactNode; to?: string; tone?: "default" | "warn" | "danger" | "good"; icon?: ReactNode }) {
  const inner = (
    <div className={cn("h-full rounded-lg border bg-surface px-3.5 py-3 transition-colors", to && "hover:border-accent/50 hover:bg-accent-50/30",
      tone === "warn" ? "border-amber-200" : tone === "danger" ? "border-red-200" : "border-line")}>
      <div className="flex items-center justify-between text-[12px] text-muted"><span className="truncate">{label}</span>{icon}</div>
      <div className={cn("mt-1 text-[22px] font-semibold leading-tight", tone === "danger" ? "text-red-700" : tone === "warn" ? "text-amber-700" : tone === "good" ? "text-emerald-700" : "text-ink")}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-[12px] text-muted">{sub}</div>}
    </div>
  );
  return to ? <Link to={to} className="block">{inner}</Link> : inner;
}

/* ------------------------------------------------------------------ Table */
export function Table({ head, children, className }: { head: ReactNode[]; children: ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-x-auto scrollbar-thin", className)}>
      <table className="w-full min-w-[640px] text-left text-[13px]">
        <thead className="border-b border-line bg-canvas/60 text-[12px] text-muted">
          <tr>{head.map((h, i) => <th key={i} className="whitespace-nowrap px-3 py-2 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}
export const Td = ({ children, className, ...p }: React.TdHTMLAttributes<HTMLTableCellElement>) => <td className={cn("px-3 py-2 align-top", className)} {...p}>{children}</td>;
