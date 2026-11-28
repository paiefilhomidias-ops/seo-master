"use client";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type {
  CanvasAgentDetailDTO,
  CanvasLayout,
  CanvasStateDTO,
  CanvasTaskDetailDTO,
  ExecutionPlan,
  ExecutionRunDTO,
  FlowTemplateData,
  FlowTemplateDTO,
  SigmaProjectDetailDTO,
  TemplateCheckDTO,
} from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
const P = (id: string) => `/canvas/projects/${id}`;

export const canvasApi = {
  state: (id: string) => apiRequest<CanvasStateDTO>(P(id)),
  task: (id: string, key: string) => apiRequest<CanvasTaskDetailDTO>(`${P(id)}/tasks/${encodeURIComponent(key)}`),
  agent: (id: string, slug: string) => apiRequest<CanvasAgentDetailDTO>(`${P(id)}/agents/${encodeURIComponent(slug)}`),
  history: (id: string) => apiRequest<ExecutionRunDTO[]>(`${P(id)}/history`),
  saveLayout: (id: string, data: CanvasLayout, baseVersion: number) => apiRequest<{ version: number; data: CanvasLayout }>(`${P(id)}/layout`, { method: "PUT", body: json({ data, baseVersion }) }),
  resetLayout: (id: string) => apiRequest<void>(`${P(id)}/layout`, { method: "DELETE" }),
  proposeFlow: (id: string, data: ExecutionPlan, baseVersion: number) => apiRequest<SigmaProjectDetailDTO>(`${P(id)}/flow`, { method: "PUT", body: json({ data, baseVersion }) }),
  command: (id: string, text: string) => apiRequest<{ reply: string | null }>(`${P(id)}/command`, { method: "POST", body: json({ text }) }),
  applyTemplate: (id: string, templateId: string, replacements: Record<string, string>) => apiRequest<SigmaProjectDetailDTO>(`${P(id)}/apply-template`, { method: "POST", body: json({ templateId, replacements }) }),
  /* Ações reais do Sigma (mesmas rotas usadas pelo módulo Sigma). */
  taskAction: (id: string, key: string, action: "approve" | "rerun" | "accept" | "cancel", body?: { feedback?: string; agentSlug?: string }) =>
    apiRequest<SigmaProjectDetailDTO>(`/sigma/projects/${id}/tasks/${encodeURIComponent(key)}/${action}`, { method: "POST", body: json(body ?? {}) }),
  projectAction: (id: string, action: "pause" | "resume" | "plan/approve" | "delivery/accept") => apiRequest<SigmaProjectDetailDTO>(`/sigma/projects/${id}/${action}`, { method: "POST" }),
  /* Modelos de fluxo */
  templates: () => apiRequest<FlowTemplateDTO[]>("/canvas/templates"),
  template: (id: string) => apiRequest<FlowTemplateDTO>(`/canvas/templates/${id}`),
  createTemplate: (body: { name: string; description: string } & ({ projectId: string } | { data: FlowTemplateData })) => apiRequest<FlowTemplateDTO>("/canvas/templates", { method: "POST", body: json(body) }),
  updateTemplate: (id: string, body: { name: string; description: string; data: FlowTemplateData; baseVersion: number }) => apiRequest<FlowTemplateDTO>(`/canvas/templates/${id}`, { method: "PUT", body: json(body) }),
  duplicateTemplate: (id: string) => apiRequest<FlowTemplateDTO>(`/canvas/templates/${id}/duplicate`, { method: "POST" }),
  deleteTemplate: (id: string) => apiRequest<void>(`/canvas/templates/${id}`, { method: "DELETE" }),
  checkTemplate: (id: string, projectId: string) => apiRequest<TemplateCheckDTO>(`/canvas/templates/${id}/check?projectId=${projectId}`),
};

export const canvasKeys = {
  all: (id: string) => ["canvas", id] as const,
  state: (id: string) => ["canvas", id, "state"] as const,
  task: (id: string, key: string) => ["canvas", id, "task", key] as const,
  agent: (id: string, slug: string) => ["canvas", id, "agent", slug] as const,
  history: (id: string) => ["canvas", id, "history"] as const,
  templates: ["canvas-templates"] as const,
  template: (id: string) => ["canvas-templates", id] as const,
};

/** Estados em que o Sigma trabalha sozinho: sem conexão ao vivo, a tela consulta periodicamente. */
const WORKING = new Set(["running", "consolidating", "planning", "awaiting_sigma"]);

export type LiveStatus = "connecting" | "live" | "offline";

/**
 * Atualizações em tempo real por SSE. "Ao vivo" só é exibido com a conexão
 * aberta; sem ela, cai para consulta periódica (e o indicador diz isso).
 */
export function useCanvasLive(projectId: string): LiveStatus {
  const qc = useQueryClient();
  const [status, setStatus] = useState<LiveStatus>("connecting");
  useEffect(() => {
    if (typeof EventSource === "undefined") {
      setStatus("offline");
      return;
    }
    const es = new EventSource(`/api/canvas/projects/${projectId}/events`);
    let timer: ReturnType<typeof setTimeout> | null = null;
    es.addEventListener("ready", () => setStatus("live"));
    es.addEventListener("change", () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void qc.invalidateQueries({ queryKey: canvasKeys.all(projectId) });
      }, 150);
    });
    es.onerror = () => setStatus(es.readyState === EventSource.CLOSED ? "offline" : "connecting");
    return () => {
      if (timer) clearTimeout(timer);
      es.close();
    };
  }, [projectId, qc]);
  return status;
}

export const useCanvasState = (id: string, live: LiveStatus) =>
  useQuery({
    queryKey: canvasKeys.state(id),
    queryFn: () => canvasApi.state(id),
    refetchInterval: (q) => (live !== "live" && q.state.data && WORKING.has(q.state.data.project.status) ? 3_000 : false),
  });
export const useTaskDetail = (id: string, key: string | null) => useQuery({ queryKey: canvasKeys.task(id, key ?? ""), queryFn: () => canvasApi.task(id, key!), enabled: Boolean(key) });
export const useAgentDetail = (id: string, slug: string | null) => useQuery({ queryKey: canvasKeys.agent(id, slug ?? ""), queryFn: () => canvasApi.agent(id, slug!), enabled: Boolean(slug) });
export const useHistory = (id: string, enabled: boolean) => useQuery({ queryKey: canvasKeys.history(id), queryFn: () => canvasApi.history(id), enabled });
export const useTemplates = () => useQuery({ queryKey: canvasKeys.templates, queryFn: canvasApi.templates });
export const useTemplate = (id: string) => useQuery({ queryKey: canvasKeys.template(id), queryFn: () => canvasApi.template(id) });
