"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@seo-master/ui";
import type { CreateVoiceScriptInput, Decision, ScriptVersionDTO, SendToVoiceResult, VoiceScriptAdaptInput, VoiceScriptDTO, VoiceScriptSettings, VoiceScriptSourceDTO, VoiceScriptSummaryDTO } from "@seo-master/contracts";
import type { ScriptSourcesApi } from "./shared";

const json = (d: unknown) => JSON.stringify(d);
const P = "/voicescript";
export type ProposalSummary = { id: string; style: string; baseVersion: number; status: "proposed" | "applied" | "discarded"; resultVersion: number | null; edits: number; accepted: number; createdAt: string };

export const vsApi = {
  list: (f: { q?: string; projectId?: string; archived?: boolean } = {}) => {
    const qs = new URLSearchParams();
    if (f.q) qs.set("q", f.q);
    if (f.projectId) qs.set("projectId", f.projectId);
    if (f.archived) qs.set("archived", "1");
    return apiRequest<VoiceScriptSummaryDTO[]>(`${P}/scripts${qs.size ? `?${qs}` : ""}`);
  },
  create: (p: Partial<CreateVoiceScriptInput> & { name: string; text: string }) => apiRequest<VoiceScriptDTO>(`${P}/scripts`, { method: "POST", body: json(p) }),
  get: (id: string) => apiRequest<VoiceScriptDTO>(`${P}/scripts/${id}`),
  update: (id: string, p: { name?: string; language?: string; style?: string; settings?: Partial<VoiceScriptSettings>; projectId?: string | null; archived?: boolean }) => apiRequest<VoiceScriptDTO>(`${P}/scripts/${id}`, { method: "PATCH", body: json(p) }),
  remove: (id: string) => apiRequest<void>(`${P}/scripts/${id}`, { method: "DELETE" }),
  duplicate: (id: string) => apiRequest<VoiceScriptDTO>(`${P}/scripts/${id}/duplicate`, { method: "POST" }),
  version: (id: string, n: number) => apiRequest<ScriptVersionDTO>(`${P}/scripts/${id}/versions/${n}`),
  saveVersion: (id: string, p: { text: string; label: string }) => apiRequest<VoiceScriptDTO>(`${P}/scripts/${id}/versions`, { method: "POST", body: json(p) }),
  restore: (id: string, version: number) => apiRequest<VoiceScriptDTO>(`${P}/scripts/${id}/restore`, { method: "POST", body: json({ version }) }),
  patchSentence: (id: string, p: { paragraph: number; sentence: number; pauseAfterMs?: number | null; emphasis?: string[]; intonation?: string | null }) => apiRequest<VoiceScriptDTO>(`${P}/scripts/${id}/sentence`, { method: "PATCH", body: json(p) }),
  adapt: (id: string, p: VoiceScriptAdaptInput) => apiRequest<{ proposalId: string; script: VoiceScriptDTO }>(`${P}/scripts/${id}/adapt`, { method: "POST", body: json(p) }),
  proposals: (id: string) => apiRequest<ProposalSummary[]>(`${P}/scripts/${id}/proposals`),
  decide: (pid: string, decisions: Record<string, Decision>) => apiRequest<VoiceScriptDTO>(`${P}/proposals/${pid}/decide`, { method: "POST", body: json({ decisions }) }),
  apply: (pid: string) => apiRequest<{ skipped: string[]; script: VoiceScriptDTO }>(`${P}/proposals/${pid}/apply`, { method: "POST" }),
  discard: (pid: string) => apiRequest<VoiceScriptDTO>(`${P}/proposals/${pid}/discard`, { method: "POST" }),
  toVoice: (id: string, p: { target: "new" | "linked"; applyPauses: boolean }) => apiRequest<SendToVoiceResult>(`${P}/scripts/${id}/voice`, { method: "POST", body: json(p) }),
  toProject: (id: string, format: "txt" | "md") => apiRequest<{ fileId: string; name: string; projectId: string }>(`${P}/scripts/${id}/project-file`, { method: "POST", body: json({ format }) }),
  toSigma: (id: string) => apiRequest<{ fileId: string; name: string; projectId: string }>(`${P}/scripts/${id}/sigma`, { method: "POST" }),
  fromVoice: (voiceProjectId: string) => apiRequest<{ scriptId: string; newVersion: number | null; reviewNotes: number }>(`${P}/from-voice/${voiceProjectId}`, { method: "POST" }),
  sources: () => apiRequest<VoiceScriptSourceDTO[]>(`${P}/sources`),
  importSource: (ref: string) => apiRequest<{ text: string; source: string; sourceRef: string; name: string | null; projectId: string | null; ideaId: string | null }>(`${P}/sources/import`, { method: "POST", body: json({ ref }) }),
  importDocument: (file: File) => {
    const f = new FormData();
    f.append("file", file);
    return apiRequest<{ text: string; name: string }>(`${P}/import/document`, { method: "POST", body: f });
  },
  projects: () => apiRequest<{ id: string; name: string }[]>("/workspace/projects"),
};

export const VS_SOURCES_API: ScriptSourcesApi = {
  key: "voicescript",
  sources: vsApi.sources,
  importSource: vsApi.importSource,
  importDocument: vsApi.importDocument,
  empty: "Nenhuma origem disponível ainda: roteiros do Script Agent, Shorts Architect, AI Workspace, entregas aceitas do Sigma e briefings do Idea Studio aparecem aqui.",
};

export const useScripts = (f: { q?: string; projectId?: string; archived?: boolean }) => useQuery({ queryKey: ["voicescript", "list", f], queryFn: () => vsApi.list(f) });
export const useScript = (id: string) => useQuery({ queryKey: ["voicescript", "script", id], queryFn: () => vsApi.get(id), refetchOnWindowFocus: false });
export const useVersion = (id: string, n: number | null) => useQuery({ queryKey: ["voicescript", "version", id, n], queryFn: () => vsApi.version(id, n!), enabled: n !== null, staleTime: Infinity });
export const useProposals = (id: string) => useQuery({ queryKey: ["voicescript", "proposals", id], queryFn: () => vsApi.proposals(id) });
export const useVsProjects = () => useQuery({ queryKey: ["voicescript", "projects"], queryFn: vsApi.projects, staleTime: 60_000 });

/** Mutação que, quando devolve o roteiro, atualiza o cache sem nova consulta. */
export function useVsMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      const raw = data as unknown;
      const d = (raw && typeof raw === "object" && "script" in raw ? (raw as { script: VoiceScriptDTO }).script : raw) as VoiceScriptDTO | undefined;
      if (d && typeof d === "object" && "current" in d) qc.setQueryData(["voicescript", "script", d.id], d);
      void qc.invalidateQueries({ queryKey: ["voicescript", "list"] });
      void qc.invalidateQueries({ queryKey: ["voicescript", "proposals"] });
      void qc.invalidateQueries({ queryKey: ["session"] });
    },
  });
}
