"use client";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type {
  AttachmentDTO,
  CustomAgentConfig,
  ImproveInstructionsOutput,
  InterviewOutput,
  ModelInfoDTO,
  StudioAgentDTO,
  StudioAgentSummaryDTO,
  TestRunDTO,
  ToolInfoDTO,
  WorkflowDTO,
  WorkflowGraph,
  WorkflowRunDTO,
} from "@seo-master/contracts";

const json = (d: unknown) => JSON.stringify(d);
type Turn = { role: "user" | "assistant"; content: string };

export const studioApi = {
  models: () => apiRequest<ModelInfoDTO[]>("/studio/models"),
  tools: () => apiRequest<ToolInfoDTO[]>("/studio/tools"),
  list: () => apiRequest<StudioAgentSummaryDTO[]>("/studio/agents"),
  get: (id: string) => apiRequest<StudioAgentDTO>(`/studio/agents/${id}`),
  create: (config: CustomAgentConfig, note = "") => apiRequest<StudioAgentDTO>("/studio/agents", { method: "POST", body: json({ config, note }) }),
  save: (id: string, config: CustomAgentConfig, note: string, baseVersion: number) => apiRequest<StudioAgentDTO>(`/studio/agents/${id}`, { method: "PUT", body: json({ config, note, baseVersion }) }),
  remove: (id: string) => apiRequest<void>(`/studio/agents/${id}`, { method: "DELETE" }),
  duplicate: (id: string) => apiRequest<StudioAgentDTO>(`/studio/agents/${id}/duplicate`, { method: "POST" }),
  activate: (id: string, active: boolean) => apiRequest<StudioAgentDTO>(`/studio/agents/${id}/activate`, { method: "POST", body: json({ active }) }),
  restore: (id: string, version: number) => apiRequest<StudioAgentDTO>(`/studio/agents/${id}/restore`, { method: "POST", body: json({ version }) }),
  exportConfig: (id: string) => apiRequest<unknown>(`/studio/agents/${id}/export`),
  importConfig: (payload: unknown) => apiRequest<StudioAgentDTO>("/studio/import", { method: "POST", body: json(payload) }),
  submit: (id: string) => apiRequest<StudioAgentDTO>(`/studio/agents/${id}/submit`, { method: "POST" }),
  interview: (transcript: Turn[]) => apiRequest<InterviewOutput>("/studio/interview", { method: "POST", body: json({ transcript }) }),
  generate: (transcript: Turn[]) => apiRequest<CustomAgentConfig>("/studio/generate", { method: "POST", body: json({ transcript }) }),
  improve: (id: string, config: CustomAgentConfig) => apiRequest<ImproveInstructionsOutput>(`/studio/agents/${id}/improve`, { method: "POST", body: json({ config }) }),
  test: (id: string, body: { mode: "chat" | "task"; input: string; sampleContext: string; allowTools: boolean; config?: CustomAgentConfig }) =>
    apiRequest<TestRunDTO>(`/studio/agents/${id}/test`, { method: "POST", body: json(body) }),
  avatar: (id: string, body: { style: string; appearance: string; lighting: string; colors: string; background: string; baseFileId?: string; editInstructions?: string }) =>
    apiRequest<{ fileId: string; description: string; credits: number }>(`/studio/agents/${id}/avatar`, { method: "POST", body: json(body) }),
  deleteMemory: (id: string, memoryId: string) => apiRequest<StudioAgentDTO>(`/studio/agents/${id}/memory/${memoryId}`, { method: "DELETE" }),
  projectSettings: (id: string, projectId: string, extraInstructions: string) => apiRequest<StudioAgentDTO>(`/studio/agents/${id}/projects/${projectId}`, { method: "PUT", body: json({ extraInstructions }) }),
  upload: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return apiRequest<AttachmentDTO>("/files", { method: "POST", body: form });
  },
  /* Workflows */
  workflows: () => apiRequest<WorkflowDTO[]>("/workflows"),
  workflow: (id: string) => apiRequest<WorkflowDTO>(`/workflows/${id}`),
  createWorkflow: (name: string, description = "") => apiRequest<WorkflowDTO>("/workflows", { method: "POST", body: json({ name, description }) }),
  updateWorkflow: (id: string, body: { name?: string; description?: string; graph?: WorkflowGraph; baseVersion: number }) => apiRequest<WorkflowDTO>(`/workflows/${id}`, { method: "PUT", body: json(body) }),
  deleteWorkflow: (id: string) => apiRequest<void>(`/workflows/${id}`, { method: "DELETE" }),
  runs: (id: string) => apiRequest<WorkflowRunDTO[]>(`/workflows/${id}/runs`),
  startRun: (id: string, input: Record<string, string>) => apiRequest<WorkflowRunDTO>(`/workflows/${id}/runs`, { method: "POST", body: json({ input }) }),
  run: (id: string) => apiRequest<WorkflowRunDTO>(`/workflow-runs/${id}`),
  approve: (id: string, nodeId: string) => apiRequest<WorkflowRunDTO>(`/workflow-runs/${id}/approve`, { method: "POST", body: json({ nodeId }) }),
  cancel: (id: string) => apiRequest<WorkflowRunDTO>(`/workflow-runs/${id}/cancel`, { method: "POST" }),
};

export const studioKeys = {
  models: ["studio", "models"] as const,
  tools: ["studio", "tools"] as const,
  list: ["agents", "studio"] as const,
  agent: (id: string) => ["agents", "studio", id] as const,
  workflows: ["agents", "workflows"] as const,
  workflow: (id: string) => ["agents", "workflows", id] as const,
  runs: (id: string) => ["agents", "workflows", id, "runs"] as const,
  run: (id: string) => ["agents", "workflow-run", id] as const,
};

export const useModels = () => useQuery({ queryKey: studioKeys.models, queryFn: studioApi.models, staleTime: 300_000 });
export const useTools = () => useQuery({ queryKey: studioKeys.tools, queryFn: studioApi.tools, staleTime: 300_000 });
export const useStudioAgents = () => useQuery({ queryKey: studioKeys.list, queryFn: studioApi.list });
export const useStudioAgent = (id: string) => useQuery({ queryKey: studioKeys.agent(id), queryFn: () => studioApi.get(id) });
export const useWorkflows = () => useQuery({ queryKey: studioKeys.workflows, queryFn: studioApi.workflows });
export const useWorkflow = (id: string) => useQuery({ queryKey: studioKeys.workflow(id), queryFn: () => studioApi.workflow(id) });
export const useRuns = (id: string) => useQuery({ queryKey: studioKeys.runs(id), queryFn: () => studioApi.runs(id) });
export const useRun = (id?: string) =>
  useQuery({
    queryKey: studioKeys.run(id ?? ""),
    queryFn: () => studioApi.run(id!),
    enabled: Boolean(id),
    refetchInterval: (q) => (q.state.data?.status === "running" ? 1_200 : false),
  });

export const fileUrl = (id: string) => `/api/files/${id}/content`;
