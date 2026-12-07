import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Card, CardHeader, ErrorBox, Field, Input, Notice, PageHeader, Spinner, Textarea, useToast } from "@/components/ui";
import { get, patch, post } from "@/lib/api";
import { useAuth, useMe } from "@/lib/auth";
import { useSave } from "@/lib/hooks";
import { NOTIFICATION_CATEGORIES } from "./Notifications";

export default function SettingsPage() {
  return (
    <div className="space-y-4">
      <PageHeader title="Settings" sub="Your profile and device notifications, plus shared operating settings that apply to all officers." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Profile />
        <PushSettings />
      </div>
      <SystemSettings />
    </div>
  );
}

function Profile() {
  const me = useMe();
  const { refresh } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ full_name: me.full_name, designation: me.designation, department: me.department });
  const save = useSave(() => patch("/me", f), () => { toast("Profile updated"); refresh(); });
  return (
    <Card>
      <CardHeader title="My profile" sub={`${me.officer_id} · ${me.mobile}`} />
      <div className="space-y-3 p-4">
        <Field label="Full name" required><Input value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Designation"><Input value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })} /></Field>
          <Field label="Department / unit"><Input value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })} /></Field>
        </div>
        <ErrorBox error={save.error} />
        <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Save profile</Button>
      </div>
    </Card>
  );
}

function urlB64ToUint8Array(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

function PushSettings() {
  const toast = useToast();
  const qc = useQueryClient();
  const key = useQuery({ queryKey: ["push-key"], queryFn: () => get<any>("/push/key") });
  const me = useQuery({ queryKey: ["me-full"], queryFn: () => get<any>("/me") });
  const [sub, setSub] = useState<PushSubscription | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const supported = typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const secure = typeof window !== "undefined" && window.isSecureContext;

  useEffect(() => {
    if (!supported) return;
    navigator.serviceWorker.getRegistration().then((r) => r?.pushManager.getSubscription().then(setSub));
  }, [supported]);

  const enable = async () => {
    setBusy(true); setErr(null);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error("Notification permission was not granted in this browser.");
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
      await navigator.serviceWorker.ready;
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(key.data.public_key) });
      await post("/push/subscribe", { subscription: s.toJSON() });
      setSub(s); toast("Push notifications enabled on this device"); key.refetch();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const disable = async () => {
    if (!sub) return;
    setBusy(true);
    try { await post("/push/unsubscribe", { endpoint: sub.endpoint }); await sub.unsubscribe(); setSub(null); toast("Push disabled on this device"); key.refetch(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const muted: Record<string, boolean> = me.data?.notification_prefs?.push_muted ?? {};
  const toggle = async (cat: string) => {
    const next = { ...muted, [cat]: !muted[cat] };
    await patch("/me", { notification_prefs: { push_muted: next } });
    qc.invalidateQueries({ queryKey: ["me-full"] });
  };

  return (
    <Card>
      <CardHeader title="Device notifications" icon={<BellRing className="h-4 w-4" />} sub="In-app notifications are always kept. Push alerts this device even when the portal is closed." />
      <div className="space-y-3 p-4">
        {key.isLoading ? <Spinner /> : !key.data?.enabled ? (
          <Notice tone="warning">Push is not configured on this server (VAPID keys missing). Run <code>manage.py generate_vapid</code> and set the keys in the environment. In-app and live notifications still work.</Notice>
        ) : !supported ? (
          <Notice tone="warning">This browser does not support web push. On iPhone, add the portal to the Home Screen first (iOS 16.4+).</Notice>
        ) : !secure ? (
          <Notice tone="warning">Push requires HTTPS (or localhost).</Notice>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {sub ? <><span className="text-[13px] text-emerald-700">Enabled on this device.</span><Button size="sm" onClick={disable} loading={busy}>Disable</Button>
              <Button size="sm" onClick={async () => { await post("/push/test"); toast("Test notification sent"); }}>Send test</Button></>
              : <Button variant="primary" onClick={enable} loading={busy}>Enable push on this device</Button>}
            <span className="text-[12px] text-muted">{key.data.subscriptions} device(s) registered to your account</span>
          </div>
        )}
        <ErrorBox error={err} />
        <div>
          <div className="mb-1.5 text-[13px] font-medium">Push for these categories</div>
          <div className="grid gap-1 sm:grid-cols-2">
            {NOTIFICATION_CATEGORIES.map(([v, l]) => (
              <label key={v} className="flex items-center gap-2 text-[13px]">
                <input type="checkbox" checked={!muted[v]} onChange={() => toggle(v)} disabled={!me.data} />{l}
              </label>
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}

const LABELS: Record<string, string> = {
  booking_handover_buffer_min: "Handover buffer before booking (minutes)",
  booking_return_buffer_min: "Return buffer after booking (minutes)",
  booking_allow_self_approval: "Allow an officer to approve their own request",
  drone_inspection_interval_days: "Drone inspection interval (days)",
  battery_inspection_interval_days: "Battery inspection interval (days)",
  purpose_categories: "Booking purpose categories",
  issue_categories: "Issue categories",
};

function SystemSettings() {
  const toast = useToast();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["settings"], queryFn: () => get<any>("/settings") });
  const [vals, setVals] = useState<Record<string, any> | null>(null);
  const [reason, setReason] = useState("");
  useEffect(() => { if (data) setVals(data.values); }, [data]);
  const changed = vals && data ? Object.keys(vals).filter((k) => JSON.stringify(vals[k]) !== JSON.stringify(data.values[k])) : [];
  const save = useSave(() => patch("/settings", { ...Object.fromEntries(changed.map((k) => [k, vals![k]])), change_reason: reason }), () => { toast("Settings saved"); setReason(""); refetch(); });
  if (isLoading || !vals) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  return (
    <Card>
      <CardHeader title="Shared operating settings" sub={`Apply to all officers. Every change is recorded in the audit history. Timezone ${data.timezone} · SMS ${data.sms_backend} · Local AI ${data.ai_enabled ? "on" : "off"}`} />
      <div className="grid gap-4 p-4 md:grid-cols-2">
        {Object.keys(vals).map((k) => {
          const v = vals[k];
          const label = LABELS[k] ?? k;
          if (typeof v === "boolean") return (
            <label key={k} className="flex items-start gap-2 text-[13px] md:col-span-2">
              <input type="checkbox" className="mt-0.5" checked={v} onChange={(e) => setVals({ ...vals, [k]: e.target.checked })} />
              <span>{label}<span className="block text-[12px] text-muted">{data.descriptions[k]}</span></span>
            </label>
          );
          if (Array.isArray(v)) return <ListEditor key={k} label={label} hint={data.descriptions[k]} value={v} onChange={(nv) => setVals({ ...vals, [k]: nv })} />;
          return <Field key={k} label={label} hint={data.descriptions[k]}><Input type="number" min={0} value={v} onChange={(e) => setVals({ ...vals, [k]: e.target.value === "" ? "" : Number(e.target.value) })} /></Field>;
        })}
      </div>
      {changed.length > 0 && (
        <div className="space-y-3 border-t border-line p-4">
          <Field label="Reason for change" required><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <ErrorBox error={save.error} />
          <div className="flex gap-2">
            <Button variant="primary" disabled={!reason.trim()} loading={save.isPending} onClick={() => save.mutate(undefined)}>Save {changed.length} change(s)</Button>
            <Button onClick={() => setVals(data.values)}>Discard</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function ListEditor({ label, hint, value, onChange }: { label: string; hint?: string; value: string[]; onChange: (v: string[]) => void }) {
  const [add, setAdd] = useState("");
  return (
    <Field label={label} hint={hint}>
      <div className="flex flex-wrap gap-1.5">
        {value.map((x) => (
          <span key={x} className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas px-2.5 py-1 text-[12.5px]">
            {x}<button aria-label={`Remove ${x}`} onClick={() => onChange(value.filter((y) => y !== x))}><X className="h-3 w-3" /></button>
          </span>
        ))}
      </div>
      <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (add.trim() && !value.includes(add.trim())) onChange([...value, add.trim()]); setAdd(""); }}>
        <Input value={add} onChange={(e) => setAdd(e.target.value)} placeholder="Add…" />
        <Button type="submit" size="sm"><Plus className="h-4 w-4" /></Button>
      </form>
    </Field>
  );
}
