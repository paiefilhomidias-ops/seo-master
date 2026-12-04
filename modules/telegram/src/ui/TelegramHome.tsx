"use client";
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TELEGRAM_NOTIFY, TELEGRAM_NOTIFY_LABEL, TELEGRAM_PERMISSIONS, TELEGRAM_PERMISSION_LABEL, type TelegramCodeDTO, type TelegramLinkDTO, type TelegramStatusDTO, type UpdateTelegramLinkInput } from "@seo-master/contracts";
import { Badge, Button, Card, ConfirmDialog, ErrorState, InlineAlert, LoadingState, Tabs, errorMessage } from "@seo-master/ui";
import { Bell, Copy, ExternalLink, Send, ShieldCheck, Unlink } from "@seo-master/ui/icons";
import { fmt, tgApi, useTelegramActivity, useTelegramStatus } from "./api";

const ENV: { key: string; description: string }[] = [
  { key: "TELEGRAM_BOT_TOKEN", description: "Token do bot criado no @BotFather (fica só no servidor)." },
  { key: "TELEGRAM_MODE", description: "webhook em produção (URL pública HTTPS) ou polling em desenvolvimento." },
  { key: "TELEGRAM_WEBHOOK_URL", description: "https://SEU-DOMINIO/api/telegram/webhook (portas 443, 80, 88 ou 8443)." },
  { key: "TELEGRAM_WEBHOOK_SECRET", description: "Segredo aleatório (A-Z a-z 0-9 _ -) conferido em cada atualização recebida." },
  { key: "APP_PUBLIC_URL", description: "Endereço público do SEO Master, para os botões “Abrir no SEO Master”." },
];

function BotCard({ st }: { st: TelegramStatusDTO }) {
  const b = st.bot;
  if (!b.configured)
    return (
      <Card padding="md" className="border-warning/40" data-testid="bot-pending">
        <p className="font-medium">Bot do Telegram pendente de configuração</p>
        <p className="mt-1 text-sm text-fg-muted">{b.reason ?? "O bot não está ativo neste servidor."} Nenhuma conversa é simulada: sem o bot oficial ativo, não é possível vincular contas.</p>
        <p className="mt-3 text-xs font-medium uppercase tracking-wide text-fg-subtle">Variáveis do servidor</p>
        <ul className="mt-1 flex flex-col gap-1 text-sm" aria-label="Configurações do servidor">
          {ENV.map((e) => (
            <li key={e.key}>
              <code className="rounded bg-ink-800 px-1 text-xs">{e.key}</code> — {e.description}
            </li>
          ))}
        </ul>
      </Card>
    );
  return (
    <Card padding="md" data-testid="bot-ok">
      <div className="flex flex-wrap items-center gap-2">
        <Send size={16} className="text-brand" />
        <p className="font-medium">@{b.username}</p>
        <Badge tone="success">Ativo</Badge>
        <Badge tone="outline">{b.mode === "webhook" ? "Webhook" : b.mode === "polling" ? "Long polling" : "Desligado"}</Badge>
      </div>
      {b.webhook && (
        <p className="mt-2 text-xs text-fg-subtle">
          Atualizações pendentes: {b.webhook.pendingUpdates}
          {b.webhook.lastError ? ` · último erro do Telegram: ${b.webhook.lastError} (${fmt(b.webhook.lastErrorAt)})` : ""}
        </p>
      )}
      {!b.appLinks && <p className="mt-2 text-xs text-fg-subtle">Defina APP_PUBLIC_URL no servidor para mostrar botões “Abrir no SEO Master” nas mensagens.</p>}
    </Card>
  );
}

function Countdown({ until, onEnd }: { until: string; onEnd: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.round((new Date(until).getTime() - now) / 1_000));
  useEffect(() => {
    if (left === 0) onEnd();
  }, [left, onEnd]);
  return <span aria-live="polite">{`${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`}</span>;
}

function LinkCard({ st }: { st: TelegramStatusDTO }) {
  const qc = useQueryClient();
  const [code, setCode] = useState<TelegramCodeDTO | null>(null);
  const [copied, setCopied] = useState(false);
  const gen = useMutation({ mutationFn: tgApi.code, onSuccess: (c) => (setCode(c), qc.invalidateQueries({ queryKey: ["telegram"] })) });
  const cancel = useMutation({ mutationFn: tgApi.cancelCode, onSuccess: () => (setCode(null), qc.invalidateQueries({ queryKey: ["telegram"] })) });
  return (
    <Card padding="md" data-testid="link-card">
      <div className="flex items-center gap-2"><ShieldCheck size={16} className="text-success" /><p className="font-medium">Vincular sua conta do Telegram</p></div>
      <ol className="mt-2 list-decimal pl-5 text-sm text-fg-muted">
        <li>Gere um código temporário (vale 10 minutos e só pode ser usado uma vez).</li>
        <li>Abra o bot <b>@{st.bot.username}</b> e envie o código — ou toque em “Abrir no Telegram”.</li>
        <li>O bot confirma a vinculação e esta página é atualizada.</li>
      </ol>
      <p className="mt-2 text-xs text-fg-subtle">Seu nome de usuário do Telegram não é usado como prova de identidade: só o código validado no servidor. Após 5 tentativas erradas, a conta do Telegram fica bloqueada por 15 minutos.</p>
      {gen.error && <InlineAlert className="mt-3">{errorMessage(gen.error)}</InlineAlert>}
      {code ? (
        <div className="mt-4 rounded-lg border border-line bg-ink-900 p-4" data-testid="code-box">
          <p className="text-xs text-fg-subtle">Seu código</p>
          <p className="mt-1 font-mono text-3xl font-semibold tracking-[0.2em]" data-testid="link-code">{code.code}</p>
          <p className="mt-1 text-xs text-fg-subtle">Expira em <Countdown until={code.expiresAt} onEnd={() => setCode(null)} /> · aguardando o bot…</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {code.deepLink && (
              <a href={code.deepLink} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-2 rounded-md bg-brand px-3 text-sm font-medium text-white hover:bg-brand-hover">
                <ExternalLink size={14} /> Abrir no Telegram
              </a>
            )}
            <Button variant="secondary" size="sm" onClick={() => void navigator.clipboard?.writeText(code.code).then(() => setCopied(true))}>
              <Copy size={14} /> {copied ? "Copiado" : "Copiar código"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => cancel.mutate()} loading={cancel.isPending}>Cancelar código</Button>
          </div>
        </div>
      ) : (
        <Button className="mt-4" onClick={() => gen.mutate()} loading={gen.isPending}>Gerar código de vinculação</Button>
      )}
      {!code && st.pendingCode && <p className="mt-2 text-xs text-fg-subtle">Há um código ativo até {fmt(st.pendingCode.expiresAt)}. Gerar outro invalida o anterior.</p>}
    </Card>
  );
}

function LinkedCard({ link }: { link: TelegramLinkDTO }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const test = useMutation({ mutationFn: tgApi.test });
  const revoke = useMutation({ mutationFn: tgApi.revoke, onSuccess: () => (setConfirm(false), qc.invalidateQueries({ queryKey: ["telegram"] })) });
  return (
    <Card padding="md" data-testid="linked-card">
      <div className="flex flex-wrap items-center gap-2">
        <Send size={16} className="text-brand" />
        <p className="font-medium">{link.firstName || "Telegram"}{link.username ? ` (@${link.username})` : ""}</p>
        <Badge tone="success">Vinculado</Badge>
      </div>
      <p className="mt-1 text-xs text-fg-subtle">Vinculado em {fmt(link.linkedAt)} · última atividade {fmt(link.lastSeenAt)}</p>
      {test.isSuccess && <InlineAlert tone="success" className="mt-3">Mensagem de teste enviada. Confira o Telegram.</InlineAlert>}
      {test.error && <InlineAlert className="mt-3">{errorMessage(test.error)}</InlineAlert>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => test.mutate()} loading={test.isPending}><Bell size={14} /> Enviar mensagem de teste</Button>
        <Button variant="danger" size="sm" onClick={() => setConfirm(true)}><Unlink size={14} /> Desconectar</Button>
      </div>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => revoke.mutate()}
        loading={revoke.isPending}
        title="Desconectar o Telegram?"
        description="O bot deixa de acessar sua conta imediatamente: conversas, notificações e aprovações pendentes pelo Telegram param. O histórico continua aqui."
        confirmLabel="Desconectar"
      />
    </Card>
  );
}

function Preferences({ link }: { link: TelegramLinkDTO }) {
  const qc = useQueryClient();
  const [quiet, setQuiet] = useState({ start: link.prefs.quietStart ?? "", end: link.prefs.quietEnd ?? "" });
  const save = useMutation({ mutationFn: (p: UpdateTelegramLinkInput) => tgApi.update(p), onSuccess: () => qc.invalidateQueries({ queryKey: ["telegram", "status"] }) });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card padding="md" data-testid="permissions">
        <p className="font-medium">O que o bot pode fazer</p>
        <p className="mt-1 text-xs text-fg-subtle">Vale só para o Telegram, além das suas permissões normais no SEO Master. Ações importantes sempre pedem confirmação pelos botões do bot.</p>
        <ul className="mt-3 flex flex-col gap-2">
          {TELEGRAM_PERMISSIONS.map((p) => (
            <li key={p}>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5" checked={link.permissions[p]} disabled={save.isPending} onChange={(e) => save.mutate({ permissions: { [p]: e.target.checked } })} aria-label={TELEGRAM_PERMISSION_LABEL[p].label} />
                <span><span className="font-medium">{TELEGRAM_PERMISSION_LABEL[p].label}</span><span className="block text-xs text-fg-subtle">{TELEGRAM_PERMISSION_LABEL[p].description}</span></span>
              </label>
            </li>
          ))}
        </ul>
      </Card>
      <Card padding="md" data-testid="notify-prefs">
        <p className="font-medium">Notificações pelo Telegram</p>
        <ul className="mt-3 flex flex-col gap-2">
          {TELEGRAM_NOTIFY.map((k) => (
            <li key={k}>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={link.prefs.categories[k]} disabled={save.isPending} onChange={(e) => save.mutate({ prefs: { categories: { [k]: e.target.checked } } })} />
                {TELEGRAM_NOTIFY_LABEL[k]}
              </label>
            </li>
          ))}
        </ul>
        <label className="mt-4 flex items-center gap-2 text-sm">
          Máximo por hora
          <select className="rounded-md border border-line bg-ink-900 px-2 py-1 text-sm" value={link.prefs.maxPerHour} onChange={(e) => save.mutate({ prefs: { maxPerHour: Number(e.target.value) } })} aria-label="Máximo de notificações por hora">
            {[3, 5, 10, 20, 30, 60].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <p className="mt-1 text-xs text-fg-subtle">O excedente vira um único resumo; nada se perde no SEO Master.</p>
        <div className="mt-4 flex flex-wrap items-end gap-2 text-sm">
          <label className="flex flex-col gap-1">Silêncio de<input type="time" className="rounded-md border border-line bg-ink-900 px-2 py-1" value={quiet.start} onChange={(e) => setQuiet({ ...quiet, start: e.target.value })} /></label>
          <label className="flex flex-col gap-1">até<input type="time" className="rounded-md border border-line bg-ink-900 px-2 py-1" value={quiet.end} onChange={(e) => setQuiet({ ...quiet, end: e.target.value })} /></label>
          <Button size="sm" variant="secondary" onClick={() => save.mutate({ prefs: { quietStart: quiet.start || null, quietEnd: quiet.end || null } })} loading={save.isPending}>Salvar horário</Button>
        </div>
        <p className="mt-1 text-xs text-fg-subtle">No fuso do workspace. Durante o silêncio, as notificações esperam.</p>
        {save.error && <InlineAlert className="mt-3">{errorMessage(save.error)}</InlineAlert>}
      </Card>
    </div>
  );
}

function Activity() {
  const [tab, setTab] = useState("history");
  const q = useTelegramActivity(true);
  return (
    <Card padding="md" data-testid="activity">
      <Tabs items={[{ id: "history", label: "Histórico" }, { id: "approvals", label: "Aprovações" }, { id: "audit", label: "Segurança" }]} value={tab} onChange={setTab} />
      {q.isLoading ? <LoadingState /> : q.error ? <ErrorState description={errorMessage(q.error)} /> : (
        <ul className="mt-3 flex max-h-96 flex-col gap-2 overflow-auto text-sm">
          {tab === "history" && (q.data!.history.length ? q.data!.history.map((m) => (
            <li key={m.id} className="flex gap-2"><Badge tone={m.direction === "in" ? "outline" : "neutral"}>{m.direction === "in" ? "Você" : "Bot"}</Badge><span className="min-w-0 flex-1 truncate">{m.text}</span><span className="shrink-0 text-xs text-fg-subtle">{fmt(m.createdAt)}</span></li>
          )) : <li className="text-fg-subtle">Nenhuma interação ainda.</li>)}
          {tab === "approvals" && (q.data!.approvals.length ? q.data!.approvals.map((a) => (
            <li key={a.id} className="flex gap-2"><Badge tone={a.status === "approved" ? "success" : a.status === "pending" ? "warning" : "outline"}>{({ pending: "Pendente", approved: "Aprovada", rejected: "Recusada", expired: "Expirada", failed: "Falhou" } as Record<string, string>)[a.status]}</Badge><span className="min-w-0 flex-1">{a.summary}{a.result ? <span className="block text-xs text-fg-subtle">{a.result}</span> : null}</span><span className="shrink-0 text-xs text-fg-subtle">{fmt(a.createdAt)}</span></li>
          )) : <li className="text-fg-subtle">Nenhuma aprovação pelo Telegram.</li>)}
          {tab === "audit" && (q.data!.audit.length ? q.data!.audit.map((a) => (
            <li key={a.id} className="flex gap-2"><span className="min-w-0 flex-1">{a.detail}</span><span className="shrink-0 text-xs text-fg-subtle">{fmt(a.createdAt)}</span></li>
          )) : <li className="text-fg-subtle">Nenhum registro.</li>)}
        </ul>
      )}
    </Card>
  );
}

/** Telegram AI: vinculação da conta, permissões, notificações e histórico. */
export function TelegramHome() {
  const st0 = useTelegramStatus();
  const waiting = Boolean(st0.data && !st0.data.link && st0.data.pendingCode);
  const st = useTelegramStatus(waiting);
  const data = st.data ?? st0.data;
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
      <div className="flex items-center gap-2"><Send size={20} className="text-brand" /><h1 className="text-2xl font-semibold tracking-tight">Telegram AI</h1></div>
      <p className="mt-1 max-w-3xl text-sm text-fg-muted">Converse com o Sigma e os agentes, acompanhe projetos e tarefas, envie arquivos, aprove planos e receba notificações pelo bot oficial do SEO Master no Telegram — com os dados reais da sua conta.</p>
      {st0.isLoading ? <LoadingState /> : st0.error ? <ErrorState description={errorMessage(st0.error)} /> : data && (
        <div className="mt-5 flex flex-col gap-4">
          <BotCard st={data} />
          {data.link ? (
            <>
              <LinkedCard link={data.link} />
              <Preferences key={JSON.stringify(data.link.prefs)} link={data.link} />
              <Activity />
            </>
          ) : data.bot.configured ? <LinkCard st={data} /> : null}
        </div>
      )}
    </div>
  );
}
