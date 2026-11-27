"use client";
import { Check, Circle, Minus, Sparkles } from "@seo-master/ui/icons";
import { Button, cn } from "@seo-master/ui";
import { InterviewTopic, TOPIC_LABELS, type IdeaDetailDTO } from "@seo-master/contracts";

/** Painel lateral durante a entrevista: o que já se sabe e o que falta. */
export function InterviewProgress({
  idea,
  onGenerate,
  generating,
}: {
  idea: IdeaDetailDTO;
  onGenerate: () => void;
  generating?: boolean;
}) {
  const topics = InterviewTopic.options;
  const missing = new Set(idea.missingTopics);
  const done = topics.filter((t) => !missing.has(t)).length;
  const hasUserMessage = idea.messages.some((m) => m.role === "user");

  const value = (t: InterviewTopic): string | null => {
    const f = idea.facts;
    if (t === "references") return f.references.map((r) => r.title).join(", ") || null;
    if (t === "constraints") return [...f.constraints, ...f.preferences].join(" · ") || null;
    return f[t];
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-line px-5 pb-4 pt-5 pr-12 xl:pr-5">
        <div className="text-xs uppercase tracking-wide text-fg-subtle">Entrevista</div>
        <div className="mt-1 text-xl font-semibold tracking-tight">{done} de {topics.length} tópicos</div>
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-ink-700" role="progressbar" aria-valuemin={0} aria-valuemax={topics.length} aria-valuenow={done} aria-label="Progresso da entrevista">
          <div className="h-full rounded-full bg-fg transition-[width] duration-500 ease-standard" style={{ width: `${(done / topics.length) * 100}%` }} />
        </div>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {topics.map((t) => {
          const skipped = idea.facts.skipped.includes(t);
          const v = value(t);
          const known = !missing.has(t);
          return (
            <li key={t} className="flex gap-3 rounded-md px-2 py-2.5">
              <span className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full", known && !skipped ? "bg-success-soft text-success" : "text-fg-disabled")}>
                {skipped ? <Minus size={13} /> : known ? <Check size={13} /> : <Circle size={9} />}
              </span>
              <div className="min-w-0">
                <div className={cn("text-sm", known ? "text-fg" : "text-fg-subtle")}>{TOPIC_LABELS[t]}</div>
                {skipped ? (
                  <div className="text-xs text-fg-subtle">A critério da IA</div>
                ) : (
                  v && <div className="mt-0.5 line-clamp-2 text-xs text-fg-muted">{v}</div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-line p-4">
        <Button variant="secondary" className="w-full" disabled={!hasUserMessage} loading={generating} leftIcon={<Sparkles size={16} />} onClick={onGenerate}>
          Gerar briefing agora
        </Button>
        <p className="mt-2 text-center text-xs text-fg-subtle">A IA gera o briefing sozinha quando tiver o suficiente.</p>
      </div>
    </div>
  );
}
