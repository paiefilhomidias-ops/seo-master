"use client";
import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type { AgentInfoDTO, TeamDetailDTO, TeamInput, TeamSuggestionDTO, TeamSummaryDTO } from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
const T = (id: string) => `/teams/${id}`;
export type TeamSettings = Omit<TeamInput, "members">;
export type MemberDraft = { agentSlug: string; responsibility: string };

export const teamsApi = {
  list: () => apiRequest<TeamSummaryDTO[]>("/teams"),
  get: (id: string) => apiRequest<TeamDetailDTO>(T(id)),
  create: (body: TeamInput) => apiRequest<TeamDetailDTO>("/teams", { method: "POST", body: json(body) }),
  update: (id: string, body: TeamSettings & { baseVersion: number }) => apiRequest<TeamDetailDTO>(T(id), { method: "PUT", body: json(body) }),
  setMembers: (id: string, body: { members: MemberDraft[]; replacements: Record<string, string>; baseVersion: number }) => apiRequest<TeamDetailDTO>(`${T(id)}/members`, { method: "PUT", body: json(body) }),
  attach: (id: string, projectId: string) => apiRequest<TeamDetailDTO>(`${T(id)}/projects`, { method: "POST", body: json({ projectId }) }),
  detach: (id: string, projectId: string) => apiRequest<TeamDetailDTO>(`${T(id)}/projects/${projectId}`, { method: "DELETE" }),
  action: (id: string, action: "pause" | "activate" | "archive" | "duplicate") => apiRequest<TeamDetailDTO>(`${T(id)}/${action}`, { method: "POST" }),
  suggest: (objective: string, name?: string) => apiRequest<TeamSuggestionDTO>("/teams/suggest", { method: "POST", body: json({ objective, name }) }),
  hires: () => apiRequest<{ hireId: string; status: "active" | "inactive"; agent: AgentInfoDTO }[]>("/agents/hires"),
};

export const teamKeys = { list: ["teams"] as const, detail: (id: string) => ["teams", id] as const, hires: ["agents", "hires-for-teams"] as const };

export const useTeams = () => useQuery({ queryKey: teamKeys.list, queryFn: teamsApi.list, refetchInterval: 10_000 });
/** Atualiza enquanto há execução real em andamento nos projetos associados. */
export const useTeam = (id: string) =>
  useQuery({
    queryKey: teamKeys.detail(id),
    queryFn: () => teamsApi.get(id),
    refetchInterval: (q) => (q.state.data?.linkedProjects.some((p) => ["running", "planning", "consolidating"].includes(p.status)) ? 3_000 : false),
  });
/**
 * Tempo real: assina o mesmo fluxo SSE do Agent Canvas para cada projeto
 * associado; qualquer mudança real do Sigma atualiza a equipe.
 */
export function useTeamLive(teamId: string, projectIds: string[]) {
  const qc = useQueryClient();
  const key = projectIds.slice(0, 8).sort().join(",");
  useEffect(() => {
    if (!key || typeof EventSource === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sources = key.split(",").map((pid) => {
      const es = new EventSource(`/api/canvas/projects/${pid}/events`);
      es.addEventListener("change", () => {
        if (timer) return;
        timer = setTimeout(() => {
          timer = null;
          void qc.invalidateQueries({ queryKey: teamKeys.detail(teamId) });
        }, 250);
      });
      return es;
    });
    return () => {
      if (timer) clearTimeout(timer);
      sources.forEach((s) => s.close());
    };
  }, [teamId, key, qc]);
}

export const useHires = () => useQuery({ queryKey: teamKeys.hires, queryFn: teamsApi.hires });
