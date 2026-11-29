"use client";
import { useEffect, useState } from "react";
import { Button, Dialog, Field, InlineAlert, Input, Textarea, errorMessage } from "@seo-master/ui";
import { Sparkles } from "@seo-master/ui/icons";
import type { ConversationDTO } from "@seo-master/contracts";
import { useAgentOptions, useChannels, useProjects, useTeamsList, useWsMutation, wsApi } from "./api";
import { Checkbox, NativeSelect } from "./shared";

export function RenameDialog({ conv, open, onClose }: { conv: ConversationDTO; open: boolean; onClose: () => void }) {
  const [title, setTitle] = useState(conv.title);
  const save = useWsMutation((t: string) => wsApi.updateConversation(conv.id, { title: t }));
  useEffect(() => setTitle(conv.title), [conv.title, open]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Renomear conversa"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={save.isPending} disabled={!title.trim()} onClick={() => save.mutate(title.trim(), { onSuccess: onClose })}>Salvar</Button>
        </>
      }
    >
      <Field id="conv-title" label="Título">
        <Input id="conv-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </Field>
      {save.isError && <InlineAlert className="mt-3">{errorMessage(save.error)}</InlineAlert>}
    </Dialog>
  );
}

/** Adiciona um agente colaborador ou os membros de uma equipe. */
export function AddAgentDialog({ conv, open, onClose }: { conv: ConversationDTO; open: boolean; onClose: () => void }) {
  const agents = useAgentOptions(conv.project?.id ?? null);
  const teams = useTeamsList();
  const [pick, setPick] = useState("");
  const add = useWsMutation((p: { agentSlug?: string; teamId?: string }) => wsApi.addParticipant(conv.id, p));
  const inConv = new Set([conv.agent.slug, ...conv.participants.map((p) => p.slug)]);
  const options = (agents.data ?? []).filter((a) => !inConv.has(a.slug) && a.available);
  const activeTeams = (teams.data ?? []).filter((t) => t.status === "active");
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Adicionar agentes à conversa"
      description={conv.project ? "Só aparecem agentes autorizados neste projeto. Autorize outros na aba Agentes do projeto." : "Agentes contratados e ativos, ou todos os membros de uma equipe."}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            loading={add.isPending}
            disabled={!pick}
            onClick={() => add.mutate(pick.startsWith("team:") ? { teamId: pick.slice(5) } : { agentSlug: pick }, { onSuccess: () => { setPick(""); onClose(); } })}
          >
            Adicionar
          </Button>
        </>
      }
    >
      <Field id="add-agent" label="Agente ou equipe">
        <NativeSelect id="add-agent" value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Escolha…</option>
          <optgroup label="Agentes">
            {options.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}
          </optgroup>
          {activeTeams.length > 0 && (
            <optgroup label="Equipes (todos os membros)">
              {activeTeams.map((t) => <option key={t.id} value={`team:${t.id}`}>{t.name}</option>)}
            </optgroup>
          )}
        </NativeSelect>
      </Field>
      {add.isError && <InlineAlert className="mt-3">{errorMessage(add.error)}</InlineAlert>}
    </Dialog>
  );
}

/** Vincular a um projeto existente: a mesma conversa, com histórico, anexos, modelo e agentes. */
export function LinkDialog({ conv, open, onClose, onDone }: { conv: ConversationDTO; open: boolean; onClose: () => void; onDone?: (projectId: string) => void }) {
  const projects = useProjects({ sort: "recent" });
  const [projectId, setProjectId] = useState("");
  const [authorize, setAuthorize] = useState(true);
  const [summarize, setSummarize] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const link = useWsMutation((p: { projectId: string; authorizeAgents: boolean; summarize: boolean }) => wsApi.link(conv.id, p));
  const hired = [conv.agent, ...conv.participants].filter((a) => a.kind === "marketplace" || a.kind === "custom");
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Vincular a um projeto"
      description="A conversa passa a pertencer ao projeto sem ser copiada: histórico, anexos, modelo, agentes e resultados continuam aqui, agora com o contexto do projeto."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            loading={link.isPending}
            disabled={!projectId}
            onClick={() =>
              link.mutate(
                { projectId, authorizeAgents: authorize, summarize },
                {
                  onSuccess: (r) => {
                    if (r.summaryError) setNotice(`Conversa vinculada. O resumo não foi gerado: ${r.summaryError}`);
                    else {
                      onClose();
                      onDone?.(projectId);
                    }
                  },
                },
              )
            }
          >
            Vincular
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field id="link-project" label="Projeto">
          <NativeSelect id="link-project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">Escolha…</option>
            {(projects.data ?? []).filter((p) => p.id !== conv.project?.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </NativeSelect>
        </Field>
        {hired.length > 0 && <Checkbox id="link-auth" checked={authorize} onChange={setAuthorize} label={`Autorizar no projeto: ${hired.map((a) => a.name).join(", ")}`} hint="Para que continuem respondendo com o contexto do projeto." />}
        <Checkbox id="link-sum" checked={summarize} onChange={setSummarize} label="Registrar um resumo na memória do projeto" hint="Decisões, resultados e pendências da conversa ficam disponíveis para o Sigma e os agentes. Usa IA e consome créditos." />
        {notice && <InlineAlert tone="warning">{notice}</InlineAlert>}
        {link.isError && <InlineAlert>{errorMessage(link.error)}</InlineAlert>}
      </div>
    </Dialog>
  );
}

/** Formulário de projeto (criação e conversão de conversa). */
export type ProjectForm = { name: string; description: string; objectives: string; category: string; tags: string; channelId: string; dueDate: string };
export const emptyProjectForm = (): ProjectForm => ({ name: "", description: "", objectives: "", category: "", tags: "", channelId: "", dueDate: "" });
export const toProjectInput = (f: ProjectForm) => ({
  name: f.name.trim(),
  description: f.description.trim(),
  objectives: f.objectives.split("\n").map((x) => x.trim()).filter(Boolean),
  category: f.category.trim() || null,
  tags: f.tags.split(",").map((x) => x.trim()).filter(Boolean),
  channelId: f.channelId || null,
  dueDate: f.dueDate || null,
});

export function ProjectFields({ form, set, idPrefix = "pf" }: { form: ProjectForm; set: (f: ProjectForm) => void; idPrefix?: string }) {
  const channels = useChannels();
  const id = (s: string) => `${idPrefix}-${s}`;
  return (
    <div className="flex flex-col gap-3">
      <Field id={id("name")} label="Nome"><Input id={id("name")} value={form.name} maxLength={120} onChange={(e) => set({ ...form, name: e.target.value })} /></Field>
      <Field id={id("desc")} label="Descrição"><Textarea id={id("desc")} rows={3} maxLength={4000} value={form.description} onChange={(e) => set({ ...form, description: e.target.value })} /></Field>
      <Field id={id("obj")} label="Objetivos" hint="Um por linha."><Textarea id={id("obj")} rows={3} value={form.objectives} onChange={(e) => set({ ...form, objectives: e.target.value })} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={id("cat")} label="Categoria"><Input id={id("cat")} maxLength={60} value={form.category} onChange={(e) => set({ ...form, category: e.target.value })} placeholder="Ex.: Educação" /></Field>
        <Field id={id("tags")} label="Etiquetas" hint="Separadas por vírgula."><Input id={id("tags")} value={form.tags} onChange={(e) => set({ ...form, tags: e.target.value })} placeholder="finanças, shorts" /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={id("ch")} label="Canal do YouTube">
          <NativeSelect id={id("ch")} value={form.channelId} onChange={(e) => set({ ...form, channelId: e.target.value })}>
            <option value="">Nenhum</option>
            {(channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </NativeSelect>
        </Field>
        <Field id={id("due")} label="Prazo final"><Input id={id("due")} type="date" value={form.dueDate} onChange={(e) => set({ ...form, dueDate: e.target.value })} /></Field>
      </div>
    </div>
  );
}

/** Transformar a conversa em projeto: rascunho opcional com IA, revisão do usuário, conversa preservada. */
export function ConvertDialog({ conv, open, onClose, onDone }: { conv: ConversationDTO; open: boolean; onClose: () => void; onDone: (projectId: string) => void }) {
  const [form, setForm] = useState<ProjectForm>({ ...emptyProjectForm(), name: conv.title });
  const [summarize, setSummarize] = useState(true);
  const draft = useWsMutation(() => wsApi.draftProject(conv.id));
  const convert = useWsMutation((p: ReturnType<typeof toProjectInput> & { summarize: boolean }) => wsApi.convert(conv.id, p));
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Transformar em projeto"
      description="Cria um projeto e move esta conversa para ele, com histórico, arquivos, modelo, agentes e resultados."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={convert.isPending} disabled={form.name.trim().length < 2} onClick={() => convert.mutate({ ...toProjectInput(form), summarize }, { onSuccess: (r) => { onClose(); onDone(r.projectId); } })}>
            Criar projeto
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          leftIcon={<Sparkles size={14} />}
          loading={draft.isPending}
          onClick={() => draft.mutate(undefined, { onSuccess: (d) => setForm({ ...form, name: d.name, description: d.description, objectives: d.objectives.join("\n"), category: d.category ?? "", tags: d.tags.join(", ") }) })}
        >
          Preencher com IA a partir da conversa
        </Button>
        {draft.isError && <InlineAlert>{errorMessage(draft.error)}</InlineAlert>}
        <ProjectFields form={form} set={setForm} idPrefix="conv" />
        <Checkbox id="conv-sum" checked={summarize} onChange={setSummarize} label="Registrar um resumo na memória do projeto" hint="Usa IA e consome créditos." />
        {convert.isError && <InlineAlert>{errorMessage(convert.error)}</InlineAlert>}
      </div>
    </Dialog>
  );
}
