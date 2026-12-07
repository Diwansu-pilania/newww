import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, type ReactNode } from "react";
import { get, post } from "./api";
import { setTimezone } from "./format";

export type Officer = { id: number; officer_id: string; full_name: string; designation: string; mobile: string; department: string; status: string; date_registered?: string };
type AuthState = { setup_required: boolean; authenticated: boolean; officer: Officer | null; timezone?: string };

const Ctx = createContext<{ state?: AuthState; loading: boolean; refresh: () => void; logout: () => Promise<void> }>({ loading: true, refresh: () => {}, logout: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["auth"], queryFn: () => get<AuthState>("/auth/state"), staleTime: 60_000, retry: 1 });
  useEffect(() => {
    if (q.data?.timezone) setTimezone(q.data.timezone);
  }, [q.data?.timezone]);
  useEffect(() => {
    const h = () => qc.invalidateQueries({ queryKey: ["auth"] });
    window.addEventListener("auth:expired", h);
    return () => window.removeEventListener("auth:expired", h);
  }, [qc]);
  const logout = async () => {
    await post("/auth/logout");
    qc.clear();
    await q.refetch();
  };
  return <Ctx.Provider value={{ state: q.data, loading: q.isLoading, refresh: () => q.refetch(), logout }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
export const useMe = () => useContext(Ctx).state?.officer as Officer;
