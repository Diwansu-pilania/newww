import { useQuery } from "@tanstack/react-query";
import {
  BarChart3, BatteryCharging, Bell, CalendarClock, ChevronsLeft, ChevronsRight, LayoutDashboard, LogOut, Menu, Package, Plane, PlaneTakeoff,
  Plus, Search, Settings, UserRound, Users, Wifi, WifiOff, Zap,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { Modal } from "@/components/ui";
import { get, post } from "@/lib/api";
import { useAuth, useMe } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { relTime } from "@/lib/format";
import { useRealtime } from "@/lib/realtime";

/** Exactly six primary tabs. Notifications, officers and settings are global elements, not tabs. */
export const TABS = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/assets", label: "Assets", icon: Package },
  { to: "/updates", label: "Drone Updates", icon: PlaneTakeoff },
  { to: "/charging", label: "Battery Charging", icon: BatteryCharging },
  { to: "/bookings", label: "Bookings & Requests", icon: CalendarClock },
  { to: "/reports", label: "Reports & History", icon: BarChart3 },
];

const QUICK = [
  { to: "/assets?new=drone", label: "Register Drone", icon: Plane },
  { to: "/assets?section=batteries&new=battery", label: "Register Battery", icon: BatteryCharging },
  { to: "/bookings/new", label: "New Booking", icon: CalendarClock },
  { to: "/updates?new=flight", label: "Quick Flight Report", icon: PlaneTakeoff },
  { to: "/charging?new=1", label: "Quick Charging Entry", icon: Zap },
  { to: "/assets", label: "View Fleet", icon: Package },
];

export default function AppShell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("sidebar") === "collapsed");
  const [more, setMore] = useState(false);
  const loc = useLocation();
  useEffect(() => setMore(false), [loc.pathname]);
  useEffect(() => localStorage.setItem("sidebar", collapsed ? "collapsed" : "open"), [collapsed]);

  return (
    <div className="flex h-full">
      {/* Desktop sidebar */}
      <aside className={cn("no-print hidden shrink-0 flex-col bg-navy-900 text-navy-300 lg:flex", collapsed ? "w-[64px]" : "w-[232px]")}>
        <div className="flex h-14 items-center gap-2 border-b border-white/5 px-4">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent text-white"><Plane className="h-4.5 w-4.5" /></div>
          {!collapsed && <div className="leading-tight"><div className="text-[14px] font-semibold text-white">Drone Fleet</div><div className="text-[11px]">Portal</div></div>}
        </div>
        <nav className="flex-1 space-y-0.5 p-2">
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.end} title={t.label}
              className={({ isActive }) => cn("flex items-center gap-3 rounded-md px-3 py-2 text-[13.5px] font-medium transition-colors",
                isActive ? "bg-white/10 text-white" : "hover:bg-white/5 hover:text-white")}>
              <t.icon className="h-[18px] w-[18px] shrink-0" />
              {!collapsed && <span className="truncate">{t.label}</span>}
            </NavLink>
          ))}
        </nav>
        <button aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={() => setCollapsed((c) => !c)} className="m-2 flex items-center gap-2 rounded-md px-3 py-2 text-[12px] hover:bg-white/5 hover:text-white">
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" /> Collapse</>}
        </button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <Header />
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-[1400px] px-3 pb-24 pt-4 sm:px-5 lg:pb-8">{children}</div>
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-white safe-bottom lg:hidden">
        {[
          { to: "/", label: "Home", icon: LayoutDashboard, end: true },
          { to: "/bookings", label: "Bookings", icon: CalendarClock },
          { to: "/assets", label: "Assets", icon: Package },
          { to: "/reports", label: "Reports", icon: BarChart3 },
        ].map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => cn("flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium leading-tight", isActive ? "text-accent" : "text-muted")}>
            <t.icon className="h-5 w-5" />{t.label}
          </NavLink>
        ))}
        <button onClick={() => setMore(true)} className={cn("flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium leading-tight", ["/updates", "/charging", "/officers", "/settings"].some((p) => loc.pathname.startsWith(p)) ? "text-accent" : "text-muted")}>
          <Menu className="h-5 w-5" />More
        </button>
      </nav>
      <MoreSheet open={more} onClose={() => setMore(false)} />
    </div>
  );
}

function MoreSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { logout } = useAuth();
  const items = [
    { to: "/updates", label: "Drone Updates", sub: "Flight reports, issues & inspections", icon: PlaneTakeoff },
    { to: "/charging", label: "Battery Charging", sub: "Charging, health & battery inspections", icon: BatteryCharging },
    { to: "/officers", label: "Officer Directory", sub: "Registered officers", icon: Users },
    { to: "/notifications", label: "Notifications", sub: "Inbox", icon: Bell },
    { to: "/settings", label: "Profile & settings", sub: "Push notifications, booking rules", icon: Settings },
  ];
  return (
    <Modal open={open} onClose={onClose} title="More">
      <div className="space-y-1">
        {items.map((i) => (
          <Link key={i.to} to={i.to} className="flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-canvas">
            <i.icon className="h-5 w-5 text-accent" />
            <div><div className="text-[14px] font-medium">{i.label}</div><div className="text-[12px] text-muted">{i.sub}</div></div>
          </Link>
        ))}
        <button onClick={logout} className="flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left text-red-700 hover:bg-red-50">
          <LogOut className="h-5 w-5" /><span className="text-[14px] font-medium">Sign out</span>
        </button>
      </div>
    </Modal>
  );
}

function Header() {
  const me = useMe();
  const { logout } = useAuth();
  const { status } = useRealtime();
  const loc = useLocation();
  const title = TABS.find((t) => (t.end ? loc.pathname === t.to : loc.pathname.startsWith(t.to)))?.label ?? "";
  const [menu, setMenu] = useState<"" | "quick" | "profile">("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setMenu(""), [loc.pathname, loc.search]);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setMenu("");
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  return (
    <header ref={ref} className="no-print sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b border-line bg-white px-3 sm:px-5">
      <div className="flex items-center gap-2 lg:hidden">
        <div className="flex h-8 w-8 items-center justify-center rounded-md bg-navy-900 text-white"><Plane className="h-4 w-4" /></div>
      </div>
      <div className="hidden min-w-0 text-[14px] font-semibold text-ink sm:block lg:w-48">{title}</div>
      <GlobalSearch />
      <div className="ml-auto flex items-center gap-1">
        <ConnectionPill status={status} />
        <div className="relative">
          <button aria-label="Quick actions" aria-expanded={menu === "quick"} onClick={() => setMenu(menu === "quick" ? "" : "quick")} className="flex h-9 items-center gap-1.5 rounded-md bg-accent px-2.5 text-[13px] font-medium text-white hover:bg-accent-600">
            <Plus className="h-4 w-4" /><span className="hidden sm:inline">Quick action</span>
          </button>
          {menu === "quick" && (
            <div className="absolute right-0 mt-1 w-60 overflow-hidden rounded-md border border-line bg-white py-1 shadow-lg">
              {QUICK.map((q) => (
                <Link key={q.label} to={q.to} className="flex items-center gap-2.5 px-3 py-2 text-[13.5px] hover:bg-canvas"><q.icon className="h-4 w-4 text-accent" />{q.label}</Link>
              ))}
            </div>
          )}
        </div>
        <NotificationBell />
        <div className="relative">
          <button onClick={() => setMenu(menu === "profile" ? "" : "profile")} className="flex h-9 items-center gap-2 rounded-md px-1.5 hover:bg-canvas" aria-label="Officer profile">
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-navy-800 text-[12px] font-semibold text-white">{me.full_name.split(" ").map((p) => p[0]).slice(0, 2).join("")}</div>
            <div className="hidden text-left leading-tight xl:block"><div className="text-[13px] font-medium">{me.full_name}</div><div className="text-[11px] text-muted">{me.officer_id}</div></div>
          </button>
          {menu === "profile" && (
            <div className="absolute right-0 mt-1 w-64 overflow-hidden rounded-md border border-line bg-white py-1 shadow-lg">
              <div className="border-b border-line px-3 py-2"><div className="text-[13.5px] font-medium">{me.full_name}</div><div className="text-[12px] text-muted">{me.designation} · {me.officer_id}</div></div>
              <Link to={`/officers/${me.id}`} className="flex items-center gap-2.5 px-3 py-2 text-[13.5px] hover:bg-canvas"><UserRound className="h-4 w-4 text-muted" />My profile & activity</Link>
              <Link to="/officers" className="flex items-center gap-2.5 px-3 py-2 text-[13.5px] hover:bg-canvas"><Users className="h-4 w-4 text-muted" />Officer directory</Link>
              <Link to="/settings" className="flex items-center gap-2.5 px-3 py-2 text-[13.5px] hover:bg-canvas"><Settings className="h-4 w-4 text-muted" />Settings & notifications</Link>
              <button onClick={logout} className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13.5px] text-red-700 hover:bg-red-50"><LogOut className="h-4 w-4" />Sign out</button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

function ConnectionPill({ status }: { status: string }) {
  const map: Record<string, [string, string]> = { online: ["Live", "text-emerald-700 bg-emerald-50"], connecting: ["Reconnecting", "text-amber-800 bg-amber-50"], offline: ["Offline", "text-red-700 bg-red-50"] };
  const [label, cls] = map[status] ?? map.connecting;
  return (
    <span title={status === "offline" ? "The portal server cannot be reached. Changes will not be saved until the connection returns." : "Connection to the portal server"}
      className={cn("mr-1 hidden items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium sm:inline-flex", cls)}>
      {status === "offline" ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}{label}
    </span>
  );
}

function GlobalSearch() {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const { data } = useQuery({ queryKey: ["search", q], queryFn: () => get<{ results: any[] }>(`/search?q=${encodeURIComponent(q)}`), enabled: q.trim().length >= 2 });
  const results = data?.results ?? [];
  return (
    <div className="relative min-w-0 flex-1 sm:max-w-md">
      <div className="flex h-9 items-center gap-2 rounded-md border border-line bg-canvas px-2.5 focus-within:border-accent focus-within:bg-white">
        <Search className="h-4 w-4 shrink-0 text-muted" />
        <input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder="Search drones, batteries, bookings, officers…" className="h-full w-full min-w-0 bg-transparent text-[13.5px] outline-none"
          onKeyDown={(e) => { if (e.key === "Enter" && results[0]) { nav(results[0].link); setQ(""); setOpen(false); } }} />
      </div>
      {open && q.trim().length >= 2 && (
        <div className="absolute left-0 right-0 z-40 mt-1 max-h-96 overflow-y-auto rounded-md border border-line bg-white py-1 shadow-lg">
          {results.length === 0 && <div className="px-3 py-3 text-[13px] text-muted">No matching records</div>}
          {results.map((r, i) => (
            <Link key={i} to={r.link} onClick={() => { setQ(""); setOpen(false); }} className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-canvas">
              <span className="min-w-0"><span className="block truncate text-[13.5px]">{r.label}</span>{r.sub && <span className="text-[12px] text-muted">{r.sub}</span>}</span>
              <span className="shrink-0 rounded bg-canvas px-1.5 py-0.5 text-[11px] text-muted">{r.type}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function NotificationBell() {
  const { unread, setUnread } = useRealtime();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  const { data, refetch } = useQuery({ queryKey: ["notifications", "bell"], queryFn: () => get<any>("/notifications?limit=15"), refetchInterval: 60_000 });
  useEffect(() => { if (data) setUnread(data.unread); }, [data, setUnread]);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  const openItem = async (n: any) => {
    if (!n.read) await post("/notifications/mark-read", { ids: [n.id] }).catch(() => {});
    setOpen(false);
    refetch();
    if (n.link) nav(n.link);
  };
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="relative flex h-9 w-9 items-center justify-center rounded-md hover:bg-canvas" aria-label={`Notifications (${unread} unread)`}>
        <Bell className="h-5 w-5 text-ink" />
        {unread > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <div className="fixed inset-x-2 top-14 z-40 overflow-hidden rounded-md border border-line bg-white shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-1 sm:w-96">
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <span className="text-[13.5px] font-semibold">Notifications</span>
            <button className="text-[12.5px] text-accent hover:underline" onClick={async () => { await post("/notifications/mark-read", { ids: "all" }); refetch(); }}>Mark all read</button>
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {(data?.results ?? []).length === 0 && <div className="px-3 py-6 text-center text-[13px] text-muted">No notifications yet</div>}
            {(data?.results ?? []).map((n: any) => (
              <button key={n.id} onClick={() => openItem(n)} className={cn("block w-full border-b border-line px-3 py-2.5 text-left hover:bg-canvas", !n.read && "bg-accent-50/50")}>
                <div className="flex items-start gap-2">
                  {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent" />}
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium leading-snug">{n.title}</div>
                    {n.body && <div className="mt-0.5 line-clamp-2 text-[12.5px] text-muted">{n.body}</div>}
                    <div className="mt-1 text-[11.5px] text-muted">{n.category_label} · {relTime(n.created_at)}</div>
                  </div>
                </div>
              </button>
            ))}
          </div>
          <Link to="/notifications" onClick={() => setOpen(false)} className="block px-3 py-2 text-center text-[13px] font-medium text-accent hover:bg-canvas">View all notifications</Link>
        </div>
      )}
    </div>
  );
}
