import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button, Card, Empty, ErrorBox, PageHeader, Segmented, Select, Spinner } from "@/components/ui";
import { get, post, qs } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmtShort, relTime } from "@/lib/format";
import { useRealtime } from "@/lib/realtime";

export const NOTIFICATION_CATEGORIES: [string, string][] = [
  ["booking", "Booking"], ["review", "Review assignment"], ["crew", "Crew assignment"], ["handover", "Handover"],
  ["overdue", "Overdue return"], ["verification", "Report verification"], ["issue", "Equipment issue"], ["system", "System"],
];

export default function Notifications() {
  const [unreadOnly, setUnreadOnly] = useState<"all" | "unread">("all");
  const [category, setCategory] = useState("");
  const qc = useQueryClient();
  const nav = useNavigate();
  const { setUnread } = useRealtime();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["notifications", "page", unreadOnly, category],
    queryFn: () => get<any>(`/notifications${qs({ unread: unreadOnly === "unread" ? "1" : undefined, category, limit: 200 })}`),
  });
  const mark = async (ids: number[] | "all") => {
    const r = await post("/notifications/mark-read", { ids });
    setUnread(r.unread);
    refetch();
    qc.invalidateQueries({ queryKey: ["notifications"] });
  };
  return (
    <div>
      <PageHeader title="Notifications" sub="Stored for every officer, delivered live while the portal is open, and by push on devices where you enabled it."
        actions={<Button onClick={() => mark("all")} disabled={!data?.unread}>Mark all read</Button>} />
      <div className="mb-3 flex flex-wrap gap-2">
        <Segmented value={unreadOnly} onChange={setUnreadOnly} options={[{ value: "all", label: "All" }, { value: "unread", label: `Unread${data ? ` (${data.unread})` : ""}` }]} />
        <Select className="w-52" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="All categories" options={NOTIFICATION_CATEGORIES.map(([value, label]) => ({ value, label }))} />
      </div>
      <ErrorBox error={error} />
      {isLoading ? <Spinner /> : (data?.results ?? []).length === 0 ? <Empty title="No notifications" /> : (
        <Card className="divide-y divide-line">
          {data.results.map((n: any) => (
            <button key={n.id} className={cn("flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-canvas", !n.read && "bg-accent-50/40")}
              onClick={async () => { if (!n.read) await mark([n.id]); if (n.link) nav(n.link); }}>
              <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-accent")} />
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-medium">{n.title}</div>
                {n.body && <div className="mt-0.5 text-[13px] text-muted">{n.body}</div>}
                <div className="mt-1 text-[12px] text-muted">{n.category_label} · <span title={fmtShort(n.created_at)}>{relTime(n.created_at)}</span></div>
              </div>
            </button>
          ))}
        </Card>
      )}
    </div>
  );
}
