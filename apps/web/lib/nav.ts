"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type { GlobalSearchDTO, OnboardingDTO, HomeDashboardDTO, RunningActivitiesDTO, SessionDTO, UserPreferencesDTO, UserPreferencesPatch } from "@seo-master/contracts";

/** Sessão (uma consulta para toda a interface). Sem sessão: vai para o login e volta depois. */
export function useSession() {
  return useQuery({
    queryKey: ["session"],
    queryFn: async (): Promise<SessionDTO> => {
      const res = await fetch("/api/session");
      if (res.status === 401) {
        // Visitante na raiz: apresentação pública; nas demais rotas, login com retorno.
        if (window.location.pathname === "/" && !window.location.search) window.location.assign("/bem-vindo");
        else window.location.assign(`/entrar?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        throw new Error("Faça login.");
      }
      if (!res.ok) throw new Error("Sessão indisponível");
      return res.json();
    },
    staleTime: 60_000,
  });
}

const json = (b: unknown) => JSON.stringify(b);
export const navApi = {
  search: (p: { q: string; category?: string; sort?: string; limit?: number }) => apiRequest<GlobalSearchDTO>(`/nav/search?${new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])).toString()}`),
  activities: () => apiRequest<RunningActivitiesDTO>("/nav/activities"),
  dashboard: () => apiRequest<HomeDashboardDTO>("/nav/dashboard"),
  onboarding: () => apiRequest<OnboardingDTO>("/nav/onboarding"),
  preferences: () => apiRequest<UserPreferencesDTO>("/preferences"),
  savePreferences: (p: UserPreferencesPatch) => apiRequest<UserPreferencesDTO>("/preferences", { method: "PUT", body: json(p) }),
  visit: (slug: string) => apiRequest<UserPreferencesDTO>("/preferences/visit", { method: "POST", body: json({ slug }) }),
};

export const PREFS_KEY = ["preferences"] as const;

export function usePreferences() {
  return useQuery({ queryKey: PREFS_KEY, queryFn: navApi.preferences, staleTime: 5 * 60_000 });
}

/** Salva preferências com atualização otimista (a interface responde na hora; o servidor é a fonte da verdade). */
export function useSavePreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: navApi.savePreferences,
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: PREFS_KEY });
      const prev = qc.getQueryData<UserPreferencesDTO>(PREFS_KEY);
      if (prev) qc.setQueryData<UserPreferencesDTO>(PREFS_KEY, { ...prev, ...patch, view: { ...prev.view, ...(patch.view ?? {}) }, sidebar: patch.sidebar ?? prev.sidebar, notifications: patch.notifications ?? prev.notifications } as UserPreferencesDTO);
      return { prev };
    },
    onError: (_e, _p, ctx) => ctx?.prev && qc.setQueryData(PREFS_KEY, ctx.prev),
    onSuccess: (data) => qc.setQueryData(PREFS_KEY, data),
  });
}

/** Atividades em andamento: atualiza com mais frequência enquanto houver algo rodando. */
export function useActivities() {
  return useQuery({ queryKey: ["nav", "activities"], queryFn: navApi.activities, refetchInterval: (q) => (q.state.data?.total ? 5_000 : 30_000), refetchOnWindowFocus: true });
}
