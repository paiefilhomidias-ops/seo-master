"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Plus, Send, Sparkles, X } from "@seo-master/ui/icons";
import { Badge, Button, IconButton, InlineAlert, Input, Spinner, Textarea, cn } from "@seo-master/ui";
import type { Briefing, BriefingVersion, IdeaDetailDTO, Reference } from "@seo-master/contracts";

/* ---------------- Campos reutilizáveis ---------------- */

function FieldBlock({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-xs font-medium uppercase tracking-wide text-fg-subtle">
        {label}
      </label>
      {children}
    </div>
  );
}

function ListEditor({ label, items, onChange, placeholder }: { label: string; items: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  return (
    <FieldBlock label={label}>
      <ul className="flex flex-col gap-1.5">
        {items.map((item, i) => (
          <li key={i} className="flex items-center gap-1.5">
            <Input
              aria-label={`${label} ${i + 1}`}
              value={item}
              onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
              className="h-9"
            />
            <IconButton size="icon-sm" label={`Remover item ${i + 1} de ${label}`} icon={<X size={14} />} onClick={() => onChange(items.filter((_, j) => j !== i))} />
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="sm" className="self-start" leftIcon={<Plus size={14} />} onClick={() => onChange([...items, ""])}>
        {placeholder}
      </Button>
    </FieldBlock>
  );
}

function ReferencesEditor({ items, onChange }: { items: Reference[]; onChange: (v: Reference[]) => void }) {
  const set = (i: number, patch: Partial<Reference>) => onChange(items.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <FieldBlock label="Referências">
      <ul className="flex flex-col gap-2">
        {items.map((r, i) => (
          <li key={i} className="rounded-md border border-line bg-ink-850 p-2.5">
            <div className="flex items-center gap-1.5">
              <Input aria-label={`Referência ${i + 1}: título`} value={r.title} placeholder="Título" onChange={(e) => set(i, { title: e.target.value })} className="h-8" />
              <IconButton size="icon-sm" label={`Remover referência ${i + 1}`} icon={<X size={14} />} onClick={() => onChange(items.filter((_, j) => j !== i))} />
            </div>
            <Input aria-label={`Referência ${i + 1}: link`} value={r.url ?? ""} placeholder="Link (opcional)" onChange={(e) => set(i, { url: e.target.value || null })} className="mt-1.5 h-8" />
            <Input aria-label={`Referência ${i + 1}: observação`} value={r.note ?? ""} placeholder="Por que usar (opcional)" onChange={(e) => set(i, { note: e.target.value || null })} className="mt-1.5 h-8" />
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="sm" className="self-start" leftIcon={<Plus size={14} />} onClick={() => onChange([...items, { title: "", url: null, note: null }])}>
        Adicionar referência
      </Button>
    </FieldBlock>
  );
}

const TEXT_FIELDS: { key: keyof Briefing; label: string; rows: number }[] = [
  { key: "coreIdea", label: "Ideia central", rows: 3 },
  { key: "objective", label: "Objetivo", rows: 2 },
  { key: "targetAudience", label: "Público-alvo", rows: 2 },
  { key: "niche", label: "Nicho", rows: 1 },
  { key: "format", label: "Formato", rows: 1 },
  { key: "estimatedDuration", label: "Duração estimada", rows: 1 },
  { key: "visualStyle", label: "Estilo visual", rows: 2 },
  { key: "narrativeStyle", label: "Estilo narrativo", rows: 2 },
];

/* ---------------- Status ---------------- */

export function BriefingStatusBadge({ briefing, ideaStatus }: { briefing: BriefingVersion; ideaStatus: IdeaDetailDTO["status"] }) {
  if (ideaStatus === "sent_to_sigma" && briefing.status === "confirmed") return <Badge tone="success">Enviado ao Sigma</Badge>;
  if (briefing.status === "confirmed") return <Badge tone="success">Confirmado</Badge>;
  return <Badge tone="warning">Em revisão</Badge>;
}

/* ---------------- Painel ---------------- */

export type BriefingPanelProps = {
  idea: IdeaDetailDTO;
  briefing: BriefingVersion;
  /** Salva sobre `baseVersion`; rejeita (409) se o briefing mudou no servidor. */
  onSave: (data: Briefing, baseVersion: number) => Promise<unknown>;
  /** Chamado quando o servidor recusou a edição por conflito de versão. */
  onConflict: () => void;
  onConfirm: () => void;
  onSendToSigma: () => void;
  onRegenerate: () => void;
  busy?: "confirm" | "sigma" | "regenerate" | null;
  error?: string | null;
};

/** Briefing editável com salvamento automático, confirmação e envio ao Sigma. */
export function BriefingPanel({ idea, briefing, onSave, onConflict, onConfirm, onSendToSigma, onRegenerate, busy, error }: BriefingPanelProps) {
  const [draft, setDraft] = useState<Briefing>(briefing.data);
  const [save, setSave] = useState<"idle" | "pending" | "saving" | "saved" | "error" | "conflict">("idle");
  const version = useRef(briefing.version);
  version.current = briefing.version;
  const dirty = useRef(false);
  /** true enquanto o próprio salvamento cria uma nova versão (não é conflito). */
  const selfSaving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(draft);
  latest.current = draft;

  // Recebe versões novas do servidor (revisão por IA, nova versão) quando não há edição pendente.
  useEffect(() => {
    if (!dirty.current) setDraft(briefing.data);
  }, [briefing.id, briefing.version, briefing.data]);

  // Uma nova versão chegou com edição local pendente: a versão do servidor prevalece.
  useEffect(() => {
    if (dirty.current && !selfSaving.current) {
      clearTimeout(timer.current);
      dirty.current = false;
      setDraft(briefing.data);
      setSave("conflict");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [briefing.version]);

  const flush = async () => {
    clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    setSave("saving");
    selfSaving.current = true;
    try {
      await onSave(latest.current, version.current);
      setSave(dirty.current ? "pending" : "saved");
    } catch (e) {
      if ((e as { status?: number }).status === 409) {
        // Outra versão chegou (ex.: revisão da IA): mostra a versão do servidor.
        setSave("conflict");
        onConflict();
        return;
      }
      dirty.current = true;
      setSave("error");
    } finally {
      selfSaving.current = false;
    }
  };

  // Ao fechar o painel (ex.: gaveta no celular), salva o que estiver pendente.
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (dirty.current) void saveRef.current(latest.current, version.current).catch(() => {});
    },
    [],
  );

  const update = (patch: Partial<Briefing>) => {
    setDraft((d) => ({ ...d, ...patch }));
    dirty.current = true;
    setSave("pending");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 900);
  };

  const clean = (b: Briefing): Briefing => ({
    ...b,
    requirements: b.requirements.filter((x) => x.trim()),
    constraints: b.constraints.filter((x) => x.trim()),
    notes: b.notes.filter((x) => x.trim()),
    references: b.references.filter((r) => r.title.trim() || r.url),
  });

  const isDraft = briefing.status === "draft";
  const sent = idea.status === "sent_to_sigma" && briefing.status === "confirmed";
  const saveLabel = {
    idle: null,
    pending: "Alterações não salvas",
    saving: "Salvando…",
    saved: "Salvo",
    error: "Falha ao salvar — tentaremos de novo na próxima alteração",
    conflict: "O briefing foi atualizado. Reaplique sua última alteração, se ainda precisar.",
  }[save];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-line px-5 pb-4 pt-5 pr-12 xl:pr-5">
        <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-fg-subtle">
          Briefing · v{briefing.version}
          <BriefingStatusBadge briefing={briefing} ideaStatus={idea.status} />
        </div>
        <label htmlFor="briefing-name" className="sr-only">Nome provisório do projeto</label>
        <input
          id="briefing-name"
          value={draft.projectName}
          onChange={(e) => update({ projectName: e.target.value })}
          className="mt-2 w-full rounded-sm bg-transparent text-xl font-semibold tracking-tight text-fg outline-none focus-visible:focus-ring"
        />
        <div className="mt-1 flex min-h-4 items-center gap-1.5 text-xs text-fg-subtle" aria-live="polite">
          {save === "saving" && <Spinner size={12} />}
          {save === "saved" && <Check size={12} className="text-success" />}
          <span className={cn((save === "error" || save === "conflict") && "text-warning")}>{saveLabel}</span>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <div className="flex flex-col gap-5">
          {TEXT_FIELDS.map((f) => (
            <FieldBlock key={f.key} label={f.label} htmlFor={`briefing-${f.key}`}>
              <Textarea
                id={`briefing-${f.key}`}
                rows={f.rows}
                value={draft[f.key] as string}
                onChange={(e) => update({ [f.key]: e.target.value } as Partial<Briefing>)}
                className="min-h-0 resize-y leading-6"
              />
            </FieldBlock>
          ))}
          <ReferencesEditor items={draft.references} onChange={(references) => update({ references })} />
          <ListEditor label="Requisitos" items={draft.requirements} onChange={(requirements) => update({ requirements })} placeholder="Adicionar requisito" />
          <ListEditor label="Restrições" items={draft.constraints} onChange={(constraints) => update({ constraints })} placeholder="Adicionar restrição" />
          <FieldBlock label="Materiais anexados">
            {draft.attachments.length === 0 ? (
              <p className="text-sm text-fg-subtle">Nenhum material anexado.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {draft.attachments.map((a, i) => (
                  <li key={a.fileId} className="rounded-md border border-line bg-ink-850 p-2.5">
                    <div className="truncate text-sm text-fg">{a.name}</div>
                    <Input
                      aria-label={`Uso de ${a.name}`}
                      value={a.usage}
                      onChange={(e) => update({ attachments: draft.attachments.map((x, j) => (j === i ? { ...x, usage: e.target.value } : x)) })}
                      className="mt-1.5 h-8"
                    />
                  </li>
                ))}
              </ul>
            )}
          </FieldBlock>
          <ListEditor label="Observações importantes" items={draft.notes} onChange={(notes) => update({ notes })} placeholder="Adicionar observação" />
        </div>
      </div>

      <div className="flex flex-col gap-2 border-t border-line p-4">
        {error && <InlineAlert>{error}</InlineAlert>}
        {isDraft ? (
          <Button
            variant="primary"
            loading={busy === "confirm"}
            leftIcon={<Check size={16} />}
            onClick={async () => {
              if (dirty.current) {
                setDraft(clean(latest.current));
                latest.current = clean(latest.current);
                await flush();
              }
              onConfirm();
            }}
          >
            Confirmar briefing
          </Button>
        ) : (
          <Button variant={sent ? "secondary" : "primary"} loading={busy === "sigma"} leftIcon={<Send size={16} />} onClick={onSendToSigma}>
            {sent ? "Criar novo projeto a partir desta ideia" : "Enviar para Sigma Agent"}
          </Button>
        )}
        <Button variant="ghost" size="sm" loading={busy === "regenerate"} leftIcon={<Sparkles size={14} />} onClick={onRegenerate}>
          Gerar novamente a partir da conversa
        </Button>
      </div>
    </div>
  );
}
