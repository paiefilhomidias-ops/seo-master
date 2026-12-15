"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Field, InlineAlert, Input } from "@seo-master/ui";
import { SENSITIVE_ACTIONS, type ApprovalDTO } from "@seo-master/contracts";
import { signedOutDestination } from "./api";

type Pending = { approval: ApprovalDTO; resolve: (approved: boolean) => void };
const isApi = (url: string) => url.startsWith("/api/") || (typeof window !== "undefined" && url.startsWith(`${window.location.origin}/api/`));
const PUBLIC = /\/api\/(auth\/|session$|session\?)/;

/**
 * Aprovação de operações sensíveis em TODO o app, sem mudar cada módulo: quando o servidor
 * responde 428 `approval_required`, mostra a descrição que ELE enviou (o que vai acontecer), pede
 * a senha se exigido, registra a decisão e repete a mesma requisição com a aprovação. O bloqueio
 * real é no servidor — este diálogo só conduz o fluxo. Também leva ao login quando a sessão termina.
 */
export function ApprovalGate({ loginPath = "/entrar" }: { loginPath?: string }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const original = useRef<typeof fetch | null>(null);

  useEffect(() => {
    const orig = window.fetch.bind(window);
    original.current = orig;
    const ask = (approval: ApprovalDTO) => {
      const p = queue.current.then(() => new Promise<boolean>((resolve) => setPending({ approval, resolve })));
      queue.current = p.catch(() => undefined);
      return p;
    };
    const wrapped: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!isApi(url)) return orig(input, init);
      const retry = input instanceof Request ? input.clone() : null;
      const res = await orig(input, init);
      if (res.status === 401 && !PUBLIC.test(url) && !window.location.pathname.startsWith(loginPath)) {
        window.location.assign(signedOutDestination(window.location.pathname, window.location.search, loginPath));
        return res;
      }
      if (res.status !== 428) return res;
      const body = (await res.clone().json().catch(() => null)) as { error?: { code?: string; details?: { approval?: ApprovalDTO } } } | null;
      const approval = body?.error?.code === "approval_required" ? body.error.details?.approval : undefined;
      if (!approval) return res;
      const ok = await ask(approval);
      if (!ok) {
        await orig(`/api/security/approvals/${approval.id}/reject`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => undefined);
        return new Response(JSON.stringify({ error: { code: "approval_rejected", message: "Operação cancelada: você não aprovou." } }), { status: 409, headers: { "content-type": "application/json" } });
      }
      const headers = new Headers(retry ? retry.headers : init?.headers);
      headers.set("x-approval-id", approval.id);
      return retry ? orig(new Request(retry, { headers })) : orig(input, { ...init, headers });
    };
    window.fetch = wrapped;
    return () => {
      if (window.fetch === wrapped) window.fetch = orig;
    };
  }, [loginPath]);

  return pending ? (
    <ApprovalDialog
      key={pending.approval.id}
      approval={pending.approval}
      fetcher={original.current ?? fetch}
      onDone={(ok) => {
        pending.resolve(ok);
        setPending(null);
      }}
    />
  ) : null;
}

function ApprovalDialog({ approval, fetcher, onDone }: { approval: ApprovalDTO; fetcher: typeof fetch; onDone: (approved: boolean) => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const label = SENSITIVE_ACTIONS[approval.action as keyof typeof SENSITIVE_ACTIONS] ?? "Confirmar operação";
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetcher(`/api/security/approvals/${approval.id}/confirm`, {
        method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify(approval.requiresPassword ? { password } : {}),
      });
      if (res.ok) return onDone(true);
      const b = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(b?.error?.message ?? "Não foi possível confirmar.");
      if (res.status === 401 && !approval.requiresPassword) onDone(false);
    } catch {
      setError("Sem conexão com o servidor.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={() => onDone(false)}
      title={label}
      description="Confira o que vai acontecer. Nada é feito sem a sua aprovação."
      footer={
        <>
          <Button variant="ghost" onClick={() => onDone(false)} disabled={busy}>
            Cancelar
          </Button>
          <Button variant="primary" onClick={() => void confirm()} loading={busy} disabled={approval.requiresPassword && !password} data-testid="approval-confirm">
            Aprovar e continuar
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="approval-dialog">
        <p className="text-sm font-medium text-fg">{approval.summary}</p>
        {approval.details.length > 0 && (
          <ul className="list-disc space-y-1 pl-5 text-sm text-fg-muted">
            {approval.details.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        )}
        {approval.requiresPassword && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (password) void confirm();
            }}
          >
            <Field id="approval-password" label="Sua senha" hint="Por segurança, confirme a senha para esta operação.">
              <Input id="approval-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
            </Field>
          </form>
        )}
        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
        <p className="text-xs text-fg-subtle">O pedido vale por 15 minutos e só para esta operação. Fica registrado em Minha conta → Segurança.</p>
      </div>
    </Dialog>
  );
}
