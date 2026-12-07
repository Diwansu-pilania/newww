import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get } from "./api";
import type { Officer } from "./auth";

export const useOfficers = () => useQuery({ queryKey: ["officers"], queryFn: () => get<Officer[]>("/officers"), staleTime: 60_000 });
export const useActiveOfficers = () => {
  const q = useOfficers();
  return { ...q, data: (q.data ?? []).filter((o) => o.status === "active") };
};
export const useCategories = () => useQuery({ queryKey: ["drone-categories"], queryFn: () => get<any[]>("/drone-categories"), staleTime: 60_000 });
export const useDrones = (params = "") => useQuery({ queryKey: ["drones", params], queryFn: () => get<any[]>(`/drones${params}`) });
export const useBatteries = (params = "") => useQuery({ queryKey: ["batteries", params], queryFn: () => get<any[]>(`/batteries${params}`) });
export const useProfiles = () => useQuery({ queryKey: ["battery-profiles"], queryFn: () => get<any[]>("/battery-profiles") });
export const useChargers = () => useQuery({ queryKey: ["chargers"], queryFn: () => get<any[]>("/chargers") });
export const useBookingMeta = () => useQuery({ queryKey: ["booking-meta"], queryFn: () => get<any>("/bookings/meta"), staleTime: 300_000 });
export const useSettings = () => useQuery({ queryKey: ["settings"], queryFn: () => get<any>("/settings"), staleTime: 300_000 });

/** Mutation that refreshes everything on success (shared data). */
export function useSave<TVars, TRes = any>(fn: (v: TVars) => Promise<TRes>, onSuccess?: (r: TRes) => void) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: (r) => { qc.invalidateQueries(); onSuccess?.(r); } });
}
