"use client";
import { useState } from "react";
import { Badge, Button, Card, Dialog, EmptyState, ErrorState, Field, InlineAlert, Input, LoadingState, errorMessage } from "@seo-master/ui";
import { AudioLines, Plus } from "@seo-master/ui/icons";
import { useRefs, useVoiceList, useVoiceMutation, useVoiceStatus, voiceApi } from "./api";
import { ScriptInput, Sel } from "./shared";

/** ElevenLabs Sentence Sync: lista de narrações e criação a partir de um roteiro. */
export function VoiceHome({ onNavigate }: { onNavigate: (h: string) => void }) {
  const status = useVoiceStatus();
  const list = useVoiceList();
  const refs = useRefs();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", script: "", projectId: "", source: "manual", sourceRef: null as string | null });
  const create = useVoiceMutation(() => voiceApi.create({ name: f.name.trim(), script: f.script, source: f.source, sourceRef: f.sourceRef, projectId: f.projectId || null, channelId: null }));
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-8 sm:py-8">
      <h1 className="text-2xl font-semibold tracking-tight">ElevenLabs Sentence Sync</h1>
      <p className="mt-1 max-w-3xl text-sm text-fg-muted">Divida o roteiro em frases, gere a narração frase a frase, corrija e regenere só o que precisa, aprove as versões e monte a narração completa com pausas e legendas.</p>
      {status.data && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs" data-testid="voice-status">
          <Badge tone={status.data.available ? "success" : "warning"}>{status.data.provider}: {status.data.available ? "conectada" : "não configurada"}</Badge>
          {status.data.quota && <Badge tone="outline">Cota da conta: {status.data.quota.used.toLocaleString("pt-BR")} de {status.data.quota.limit.toLocaleString("pt-BR")} caracteres</Badge>}
          <span className="text-fg-subtle">{status.data.note}</span>
        </div>
      )}
      <Button variant="primary" className="mt-5" leftIcon={<Plus size={15} />} onClick={() => setOpen(true)}>Nova narração</Button>
      <div className="mt-5">
        {list.isLoading ? <LoadingState /> : list.isError ? <ErrorState description={errorMessage(list.error)} /> : list.data!.length === 0 ? (
          <EmptyState icon={<AudioLines size={20} />} title="Nenhuma narração" description="Comece colando um roteiro, importando do Script Agent ou do Shorts Architect, ou enviando um documento." />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2" aria-label="Narrações">
            {list.data!.map((v) => (
              <li key={v.id}>
                <Card variant="interactive" padding="md" role="link" tabIndex={0} onClick={() => onNavigate(`/narracao/${v.id}`)} onKeyDown={(e) => e.key === "Enter" && onNavigate(`/narracao/${v.id}`)}>
                  <p className="font-medium">{v.name}</p>
                  <p className="text-xs text-fg-subtle">{v.segments} frase(s) · {v.withAudio} com áudio{v.voiceName ? ` · ${v.voiceName}` : ""} · {new Date(v.updatedAt).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</p>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title="Nova narração" footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button><Button variant="primary" disabled={!f.name.trim()} loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: (v) => onNavigate(`/narracao/${v.id}`) })}>Criar e dividir em frases</Button></>}>
        <div className="flex flex-col gap-3">
          <Field id="nv-name" label="Nome"><Input id="nv-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field id="nv-proj" label="Projeto"><Sel id="nv-proj" value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">Nenhum</option>{(refs.projects.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel></Field>
          <ScriptInput value={f.script} onChange={(script) => setF((x) => ({ ...x, script }))} onSource={(s) => setF((x) => ({ ...x, ...s }))} />
          {create.isError && <InlineAlert>{errorMessage(create.error)}</InlineAlert>}
        </div>
      </Dialog>
    </div>
  );
}
