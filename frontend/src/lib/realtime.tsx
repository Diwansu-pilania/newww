import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useToast } from "@/components/ui";

type Conn = "online" | "connecting" | "offline";
const Ctx = createContext<{ status: Conn; unread: number; setUnread: (n: number) => void }>({ status: "connecting", unread: 0, setUnread: () => {} });

/** Server-Sent Events: new notifications + a "change" signal that refreshes every open view. */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState<Conn>(navigator.onLine ? "connecting" : "offline");
  const [unread, setUnread] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let es: EventSource | null = null;
    let closed = false;
    const connect = () => {
      if (closed) return;
      es = new EventSource("/api/events/stream", { withCredentials: true });
      es.onopen = () => setStatus("online");
      es.onerror = () => {
        setStatus(navigator.onLine ? "connecting" : "offline");
        if (es?.readyState === EventSource.CLOSED) {
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(connect, 5000);
        }
      };
      es.addEventListener("notification", (e) => {
        const n = JSON.parse((e as MessageEvent).data);
        toast(n.title, "info", n.link || undefined);
        qc.invalidateQueries({ queryKey: ["notifications"] });
      });
      es.addEventListener("unread", (e) => setUnread(JSON.parse((e as MessageEvent).data).unread));
      es.addEventListener("change", () => {
        // Something changed in the shared database: refresh visible data (not forms/drafts).
        qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "auth" });
      });
    };
    connect();
    const on = () => { setStatus("connecting"); es?.close(); connect(); qc.invalidateQueries(); };
    const off = () => setStatus("offline");
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { closed = true; es?.close(); window.clearTimeout(timer.current); window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, [qc, toast]);

  return <Ctx.Provider value={{ status, unread, setUnread }}>{children}</Ctx.Provider>;
}
export const useRealtime = () => useContext(Ctx);
