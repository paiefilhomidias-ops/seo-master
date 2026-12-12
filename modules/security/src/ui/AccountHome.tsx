"use client";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Button, Card, CardDescription, CardHeader, CardTitle, ErrorState, Field, InlineAlert, Input, LoadingState, TabPanel, Tabs, errorMessage } from "@seo-master/ui";
import { PASSWORD_MIN, SENSITIVE_ACTIONS, type AccountDTO, type ApprovalDTO } from "@seo-master/contracts";
import { securityApi } from "./api";

const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
const TABS = [
  { id: "perfil", label: "Perfil" },
  { id: "seguranca", label: "Segurança" },
  { id: "atividade", label: "Atividade" },
  { id: "integracoes", label: "Integrações" },
  { id: "privacidade", label: "Dados e privacidade" },
];

/** Minha conta: perfil, segurança (senha, sessões, aprovações), atividade, integrações e privacidade (LGPD). */
export type AccountExtraTab = { id: string; label: string; render: () => ReactNode };

/** `extraTabs`: abas fornecidas pelo app (ex.: Preferências da interface). `initialTab`: aba vinda da URL (?aba=). */
export function AccountHome({ extraTabs = [], initialTab }: { extraTabs?: AccountExtraTab[]; initialTab?: string | null } = {}) {
  const tabs = [...TABS, ...extraTabs.map(({ id, label }) => ({ id, label }))];
  const [tab, setTab] = useState(() => (initialTab && tabs.some((t) => t.id === initialTab) ? initialTab : "perfil"));
  useEffect(() => {
    const h = window.location.hash.replace("#", "");
    if (!initialTab && tabs.some((t) => t.id === h)) setTab(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const acct = useQuery({ queryKey: ["account"], queryFn: securityApi.account });
  const change = (id: string) => {
    setTab(id);
    history.replaceState(null, "", `${window.location.pathname}#${id}`);
  };
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-4 py-8 sm:px-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-fg">Minha conta</h1>
        <p className="text-sm text-fg-muted">Seus dados, sua segurança e seus direitos de privacidade.</p>
      </header>
      {acct.isLoading ? (
        <LoadingState />
      ) : acct.error || !acct.data ? (
        <ErrorState title="Não foi possível carregar a conta" description={errorMessage(acct.error)} />
      ) : (
        <>
          <Tabs items={tabs} value={tab} onChange={change} />
          <TabPanel id={tab}>
            {tab === "perfil" && <Profile a={acct.data} />}
            {tab === "seguranca" && <Security a={acct.data} />}
            {tab === "atividade" && <Activity />}
            {tab === "integracoes" && <Integrations />}
            {tab === "privacidade" && <Privacy a={acct.data} />}
            {extraTabs.find((t) => t.id === tab)?.render()}
          </TabPanel>
        </>
      )}
    </div>
  );
}

function Profile({ a }: { a: AccountDTO }) {
  const qc = useQueryClient();
  const [name, setName] = useState(a.user.name);
  const save = useMutation({ mutationFn: () => securityApi.updateProfile(name), onSuccess: () => void qc.invalidateQueries({ queryKey: ["account"] }).then(() => qc.invalidateQueries({ queryKey: ["session"] })) });
  const resend = useMutation({ mutationFn: securityApi.resendVerification });
  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-5">
        <CardHeader className="p-0">
          <CardTitle>Perfil</CardTitle>
        </CardHeader>
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field id="profile-name" label="Nome">
            <Input id="profile-name" value={name} minLength={2} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Button type="submit" loading={save.isPending} disabled={name.trim() === a.user.name || name.trim().length < 2}>
            Salvar
          </Button>
        </form>
        {save.error && <InlineAlert tone="danger">{errorMessage(save.error)}</InlineAlert>}
        {save.isSuccess && <InlineAlert tone="success">Nome atualizado.</InlineAlert>}
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-fg-subtle">E-mail</dt>
            <dd className="flex flex-wrap items-center gap-2 text-fg">
              {a.user.email}
              {a.user.emailVerified ? <Badge tone="success">Confirmado</Badge> : <Badge tone="warning">Não confirmado</Badge>}
            </dd>
          </div>
          <div>
            <dt className="text-fg-subtle">Conta criada em</dt>
            <dd className="text-fg">{when(a.user.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-fg-subtle">Tipo de acesso</dt>
            <dd className="flex flex-wrap gap-2 text-fg">
              {a.owner ? <Badge tone="brand">Proprietário da plataforma</Badge> : <Badge tone="neutral">Usuário</Badge>}
              {a.mode === "dev" && <Badge tone="warning">Modo de demonstração</Badge>}
            </dd>
          </div>
          <div>
            <dt className="text-fg-subtle">Espaços de trabalho</dt>
            <dd className="text-fg">{a.workspaces.map((w) => `${w.name} (${w.role === "owner" ? "dono" : w.role})`).join(", ") || "—"}</dd>
          </div>
        </dl>
        {!a.user.emailVerified && a.mode === "password" && (
          <div className="space-y-2">
            {a.emailAvailable ? (
              <Button variant="outline" size="sm" loading={resend.isPending} onClick={() => resend.mutate()}>
                Reenviar e-mail de confirmação
              </Button>
            ) : (
              <InlineAlert tone="warning">O envio de e-mail não está configurado neste servidor; a confirmação pode ser feita pelo administrador.</InlineAlert>
            )}
            {resend.isSuccess && <InlineAlert tone="success">Enviamos um novo link. Ele vale por 24 horas.</InlineAlert>}
            {resend.error && <InlineAlert tone="danger">{errorMessage(resend.error)}</InlineAlert>}
          </div>
        )}
      </Card>
    </div>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => securityApi.changePassword(current, next),
    onSuccess: () => {
      setCurrent("");
      setNext("");
      setConfirm("");
      void qc.invalidateQueries({ queryKey: ["account-sessions"] });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (next === confirm) m.mutate();
  };
  return (
    <Card className="space-y-4 p-5">
      <CardHeader className="p-0">
        <CardTitle>Trocar senha</CardTitle>
        <CardDescription>As outras sessões são encerradas e você recebe um aviso por e-mail.</CardDescription>
      </CardHeader>
      <form className="grid gap-3 sm:grid-cols-3" onSubmit={submit} data-testid="password-form">
        <Field id="pw-current" label="Senha atual">
          <Input id="pw-current" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field id="pw-next" label="Nova senha" hint={`Mínimo ${PASSWORD_MIN} caracteres.`}>
          <Input id="pw-next" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field id="pw-confirm" label="Repita a nova senha" error={confirm && confirm !== next ? "As senhas não conferem." : undefined}>
          <Input id="pw-confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <div className="sm:col-span-3">
          <Button type="submit" variant="primary" loading={m.isPending} disabled={!current || !next || next !== confirm}>
            Trocar senha
          </Button>
        </div>
      </form>
      {m.error && <InlineAlert tone="danger">{errorMessage(m.error)}</InlineAlert>}
      {m.data && <InlineAlert tone="success">Senha alterada.{m.data.revokedSessions ? ` ${m.data.revokedSessions} outra(s) sessão(ões) encerrada(s).` : ""}</InlineAlert>}
    </Card>
  );
}

const STATUS: Record<ApprovalDTO["status"], { label: string; tone: "neutral" | "success" | "warning" | "brand" | "outline" }> = {
  pending: { label: "Pendente", tone: "warning" },
  approved: { label: "Aprovada", tone: "brand" },
  executed: { label: "Executada", tone: "success" },
  failed: { label: "Falhou", tone: "warning" },
  rejected: { label: "Recusada", tone: "outline" },
  expired: { label: "Expirada", tone: "outline" },
};

function Security({ a }: { a: AccountDTO }) {
  const qc = useQueryClient();
  const sessions = useQuery({ queryKey: ["account-sessions"], queryFn: securityApi.sessions, enabled: a.mode === "password" });
  const approvals = useQuery({ queryKey: ["account-approvals"], queryFn: securityApi.approvals });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["account-sessions"] });
    void qc.invalidateQueries({ queryKey: ["account-approvals"] });
  };
  const revoke = useMutation({ mutationFn: securityApi.revokeSession, onSettled: refresh });
  const others = useMutation({ mutationFn: securityApi.revokeOthers, onSettled: refresh });
  return (
    <div className="space-y-4">
      {a.mode === "password" ? (
        <>
          <PasswordForm />
          <Card className="space-y-4 p-5">
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 p-0">
              <div>
                <CardTitle>Sessões ativas</CardTitle>
                <CardDescription>Sessões expiram após 7 dias sem uso ou 30 dias no total.</CardDescription>
              </div>
              <Button variant="danger" size="sm" loading={others.isPending} disabled={(sessions.data?.length ?? 0) < 2} onClick={() => others.mutate()}>
                Encerrar todas as outras
              </Button>
            </CardHeader>
            {others.data && <InlineAlert tone="success">{others.data.revoked} sessão(ões) encerrada(s).</InlineAlert>}
            {others.error && <InlineAlert tone="danger">{errorMessage(others.error)}</InlineAlert>}
            {revoke.error && <InlineAlert tone="danger">{errorMessage(revoke.error)}</InlineAlert>}
            <ul className="divide-y divide-line" data-testid="sessions-list">
              {(sessions.data ?? []).map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm text-fg">
                      {s.device}
                      {s.current && <Badge tone="success">Esta sessão</Badge>}
                    </p>
                    <p className="text-xs text-fg-subtle">
                      Iniciada {when(s.createdAt)} · último uso {when(s.lastUsedAt)}
                    </p>
                  </div>
                  {!s.current && (
                    <Button variant="ghost" size="sm" loading={revoke.isPending && revoke.variables === s.id} onClick={() => revoke.mutate(s.id)}>
                      Encerrar
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </>
      ) : (
        <InlineAlert tone="warning">Modo de demonstração: senha e sessões só existem com o login por senha (AUTH_MODE=password).</InlineAlert>
      )}
      <Card className="space-y-3 p-5">
        <CardHeader className="p-0">
          <CardTitle>Aprovações de operações sensíveis</CardTitle>
          <CardDescription>Exclusões, desconexões e exportações só acontecem depois da sua aprovação.</CardDescription>
        </CardHeader>
        {approvals.data?.length ? (
          <ul className="divide-y divide-line" data-testid="approvals-list">
            {approvals.data.map((ap) => (
              <li key={ap.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                <div className="min-w-0">
                  <p className="text-sm text-fg">{SENSITIVE_ACTIONS[ap.action as keyof typeof SENSITIVE_ACTIONS] ?? ap.action}</p>
                  <p className="text-xs text-fg-muted">{ap.summary}</p>
                  <p className="text-xs text-fg-subtle">
                    Pedido {when(ap.createdAt)}
                    {ap.decidedAt && ` · decidido ${when(ap.decidedAt)}`}
                    {ap.result && ` · ${ap.result}`}
                  </p>
                </div>
                <Badge tone={STATUS[ap.status].tone}>{STATUS[ap.status].label}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-muted">Nenhuma operação sensível ainda.</p>
        )}
      </Card>
    </div>
  );
}

function Activity() {
  const q = useQuery({ queryKey: ["account-activity"], queryFn: securityApi.activity });
  if (q.isLoading) return <LoadingState />;
  if (q.error) return <ErrorState title="Não foi possível carregar a atividade" description={errorMessage(q.error)} />;
  return (
    <Card className="space-y-3 p-5">
      <CardHeader className="p-0">
        <CardTitle>Atividade da conta</CardTitle>
        <CardDescription>Logins, trocas de senha, aprovações e alertas dos últimos 180 dias. Se algo não foi você, troque a senha e encerre as outras sessões.</CardDescription>
      </CardHeader>
      <ul className="divide-y divide-line" data-testid="activity-list">
        {(q.data ?? []).map((e) => (
          <li key={e.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
            <div className="min-w-0">
              <p className={e.kind.includes("locked") || e.kind.includes("failed") || e.kind === "suspicious_activity" ? "text-sm text-warning" : "text-sm text-fg"}>{e.label}</p>
              {(e.detail || e.userAgent) && <p className="truncate text-xs text-fg-subtle">{[e.detail, e.userAgent].filter(Boolean).join(" · ")}</p>}
            </div>
            <time className="text-xs text-fg-subtle">{when(e.at)}</time>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Integrations() {
  const q = useQuery({ queryKey: ["account-integrations"], queryFn: securityApi.integrations });
  if (q.isLoading) return <LoadingState />;
  if (q.error) return <ErrorState title="Não foi possível carregar as integrações" description={errorMessage(q.error)} />;
  return (
    <Card className="space-y-3 p-5">
      <CardHeader className="p-0">
        <CardTitle>Integrações conectadas</CardTitle>
        <CardDescription>Acessos concedidos por você a serviços oficiais. Ao revogar, a autorização é desfeita no provedor e os tokens são apagados.</CardDescription>
      </CardHeader>
      {q.data?.length ? (
        <ul className="divide-y divide-line">
          {q.data.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-sm text-fg">{i.name}</p>
                <p className="text-xs text-fg-subtle">
                  {i.detail} · desde {when(i.connectedAt)}
                </p>
              </div>
              <a className="text-sm text-brand hover:underline" href={i.revokeHref}>
                Gerenciar ou revogar
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-fg-muted">Nenhuma integração conectada.</p>
      )}
    </Card>
  );
}

function Privacy({ a }: { a: AccountDTO }) {
  const qc = useQueryClient();
  const exports = useQuery({
    queryKey: ["account-exports"],
    queryFn: securityApi.exports,
    refetchInterval: (q) => (q.state.data?.some((e) => e.status === "pending") ? 2_000 : false),
  });
  const req = useMutation({ mutationFn: securityApi.requestExport, onSettled: () => void qc.invalidateQueries({ queryKey: ["account-exports"] }) });
  const [password, setPassword] = useState("");
  const [phrase, setPhrase] = useState("");
  const del = useMutation({
    mutationFn: () => securityApi.deleteAccount(password, phrase),
    onSuccess: () => window.location.assign(a.mode === "password" ? "/entrar?conta=excluida" : "/"),
  });
  const c = a.counts;
  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-5">
        <CardHeader className="p-0">
          <CardTitle>Seus dados</CardTitle>
          <CardDescription>Tudo o que está guardado na sua conta.</CardDescription>
        </CardHeader>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          {[
            ["Projetos", c.projects],
            ["Suas conversas", c.conversations],
            ["Arquivos", `${c.files} (${bytes(c.filesBytes)})`],
            ["Canais", c.channels],
            ["Tarefas", c.tasks],
          ].map(([k, v]) => (
            <div key={k as string} className="rounded-md border border-line p-3">
              <dt className="text-fg-subtle">{k}</dt>
              <dd className="text-lg font-semibold text-fg">{v}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card className="space-y-3 p-5">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 p-0">
          <div>
            <CardTitle>Exportar meus dados</CardTitle>
            <CardDescription>Arquivo JSON compactado com seus projetos, conversas, tarefas, canais e metadados. Sem senhas, tokens ou chaves.</CardDescription>
          </div>
          <Button variant="primary" size="sm" loading={req.isPending} onClick={() => req.mutate()} data-testid="export-request">
            Gerar arquivo
          </Button>
        </CardHeader>
        {req.error && <InlineAlert tone="danger">{errorMessage(req.error)}</InlineAlert>}
        <ul className="divide-y divide-line" data-testid="exports-list">
          {(exports.data ?? []).map((e) => (
            <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
              <span className="text-fg">
                Pedido {when(e.createdAt)}
                {e.sizeBytes ? ` · ${bytes(e.sizeBytes)}` : ""}
              </span>
              {e.status === "ready" ? (
                <a className="text-brand hover:underline" href={`/api/privacy/exports/${e.id}/download`} download>
                  Baixar (até {when(e.expiresAt)})
                </a>
              ) : (
                <Badge tone={e.status === "pending" ? "warning" : "outline"}>{e.status === "pending" ? "Gerando…" : e.status === "failed" ? "Falhou" : "Vencida"}</Badge>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <Card className="space-y-3 p-5">
        <CardHeader className="p-0">
          <CardTitle>Política de retenção</CardTitle>
          <CardDescription>Por quanto tempo cada informação fica guardada (LGPD).</CardDescription>
        </CardHeader>
        <table className="w-full text-left text-sm">
          <tbody className="divide-y divide-line">
            {a.retention.map((r) => (
              <tr key={r.item}>
                <td className="py-2 pr-3 text-fg">{r.item}</td>
                <td className="py-2 text-fg-muted">{r.period}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-fg-subtle">Conversas, arquivos e projetos podem ser excluídos a qualquer momento nos próprios módulos (com aprovação).</p>
      </Card>

      <Card className="space-y-3 border-brand-line p-5">
        <CardHeader className="p-0">
          <CardTitle>Excluir minha conta</CardTitle>
          <CardDescription>Apaga projetos, conversas, arquivos, canais, tarefas e integrações, encerra as sessões e anonimiza o cadastro. Só registros fiscais de pagamentos (5 anos) e logs de segurança sem conteúdo são mantidos.</CardDescription>
        </CardHeader>
        {a.owner ? (
          <InlineAlert tone="warning">A conta do proprietário da plataforma não pode ser excluída por aqui.</InlineAlert>
        ) : (
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              del.mutate();
            }}
            data-testid="delete-account-form"
          >
            {a.mode === "password" && (
              <Field id="del-password" label="Sua senha">
                <Input id="del-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
            )}
            <Field id="del-phrase" label='Digite "EXCLUIR MINHA CONTA"'>
              <Input id="del-phrase" required value={phrase} onChange={(e) => setPhrase(e.target.value)} />
            </Field>
            <div className="sm:col-span-2">
              <Button type="submit" variant="danger" loading={del.isPending} disabled={phrase !== "EXCLUIR MINHA CONTA" || (a.mode === "password" && !password)}>
                Excluir conta definitivamente
              </Button>
            </div>
          </form>
        )}
        {del.error && <InlineAlert tone="danger">{errorMessage(del.error)}</InlineAlert>}
      </Card>
    </div>
  );
}
