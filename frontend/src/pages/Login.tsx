import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, Plane, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, ErrorBox, Field, Input, Notice } from "@/components/ui";
import { ApiError, post } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function Login({ offline }: { offline?: boolean }) {
  const { state, refresh } = useAuth();
  const qc = useQueryClient();
  const setup = state?.setup_required;
  const [step, setStep] = useState<"mobile" | "otp">("mobile");
  const [mobile, setMobile] = useState("");
  const [code, setCode] = useState("");
  const [form, setForm] = useState({ full_name: "", designation: "", department: "", officer_id: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string>("");
  const [devOtp, setDevOtp] = useState<string>("");
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const sendCode = async () => {
    setBusy(true); setError(null);
    try {
      const r = setup ? await post("/auth/setup", { mobile, ...form }) : await post("/auth/otp/request", { mobile });
      setMobile(r.mobile);
      setInfo(r.detail);
      setDevOtp(r.dev_otp ?? "");
      setCooldown(r.resend_after_seconds ?? 45);
      setStep("otp");
    } catch (e) {
      setError(e);
      if (e instanceof ApiError && (e as any).status === 429) setCooldown(30);
    } finally { setBusy(false); }
  };

  const verify = async () => {
    setBusy(true); setError(null);
    try {
      await post("/auth/otp/verify", { mobile, code });
      qc.clear();
      refresh();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-full items-center justify-center bg-navy-900 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-3 text-white">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent"><Plane className="h-5 w-5" /></div>
          <div><div className="text-[17px] font-semibold">Drone Fleet Portal</div><div className="text-[12.5px] text-navy-300">Officer sign-in</div></div>
        </div>
        <div className="rounded-xl bg-white p-5 shadow-xl">
          {offline && <Notice tone="danger" className="mb-3">Cannot reach the portal server. Check that you are on the unit network or VPN.</Notice>}
          {setup && step === "mobile" && (
            <Notice className="mb-4">First installation: register the first officer. After this, officers register colleagues from the Officer Directory. There is no administrator account.</Notice>
          )}
          {step === "mobile" ? (
            <form onSubmit={(e) => { e.preventDefault(); sendCode(); }} className="space-y-3">
              {setup && (
                <>
                  <Field label="Full name" required><Input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required autoComplete="name" /></Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Designation"><Input value={form.designation} onChange={(e) => setForm({ ...form, designation: e.target.value })} /></Field>
                    <Field label="Officer ID" hint="Auto if blank"><Input value={form.officer_id} onChange={(e) => setForm({ ...form, officer_id: e.target.value })} /></Field>
                  </div>
                  <Field label="Department / unit"><Input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} /></Field>
                </>
              )}
              <Field label="Registered mobile number" required>
                <div className="flex items-center gap-2">
                  <Smartphone className="h-5 w-5 text-muted" />
                  <Input inputMode="tel" autoComplete="tel" placeholder="98765 43210" value={mobile} onChange={(e) => setMobile(e.target.value)} required autoFocus />
                </div>
              </Field>
              <ErrorBox error={error} />
              <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} disabled={cooldown > 0}>
                {cooldown > 0 ? `Wait ${cooldown}s` : setup ? "Register & send code" : "Send login code"}
              </Button>
            </form>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); verify(); }} className="space-y-3">
              <p className="text-[13.5px] text-muted">{info} <span className="font-medium text-ink">{mobile}</span></p>
              {devOtp && <Notice tone="warning">Demo / development mode – SMS not sent. Code: <b className="tracking-widest">{devOtp}</b></Notice>}
              <Field label="6-digit code" required>
                <div className="flex items-center gap-2">
                  <KeyRound className="h-5 w-5 text-muted" />
                  <Input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus className="tracking-[0.4em] text-[18px]" />
                </div>
              </Field>
              <ErrorBox error={error} />
              <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} disabled={code.length !== 6}>Verify & sign in</Button>
              <div className="flex justify-between text-[13px]">
                <button type="button" className="text-muted hover:text-ink" onClick={() => { setStep("mobile"); setCode(""); setError(null); }}>Change number</button>
                <button type="button" className="text-accent disabled:text-muted" disabled={cooldown > 0 || busy} onClick={() => { setCode(""); (async () => { setBusy(true); setError(null); try { const r = await post("/auth/otp/request", { mobile }); setDevOtp(r.dev_otp ?? ""); setInfo(r.detail); setCooldown(r.resend_after_seconds ?? 45); } catch (e) { setError(e); } finally { setBusy(false); } })(); }}>
                  {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
                </button>
              </div>
            </form>
          )}
        </div>
        <p className="mt-4 text-center text-[12px] text-navy-300">Codes are valid for 5 minutes and can be used once.</p>
      </div>
    </div>
  );
}
