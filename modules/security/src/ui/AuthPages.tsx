"use client";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Card, Field, InlineAlert, Input, Logo, errorMessage } from "@seo-master/ui";
import { PASSWORD_MIN } from "@seo-master/contracts";
import { safeNext, securityApi } from "./api";

function Shell({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-ink-950 px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="flex justify-center">
          <Logo size="md" />
        </div>
        <Card className="space-y-5 p-6">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold text-fg">{title}</h1>
            {subtitle && <p className="text-sm text-fg-muted">{subtitle}</p>}
          </div>
          {children}
        </Card>
        {footer && <div className="text-center text-sm text-fg-muted">{footer}</div>}
      </div>
    </main>
  );
}

const useQueryParam = (name: string) => {
  const [v, setV] = useState<string | null>(null);
  useEffect(() => setV(new URLSearchParams(window.location.search).get(name)), [name]);
  return v;
};
const useConfig = () => useQuery({ queryKey: ["auth-config"], queryFn: securityApi.config, staleTime: 300_000 });

function DevNotice() {
  return (
    <InlineAlert tone="warning">
      Este servidor está no modo de demonstração (AUTH_MODE=dev): o login por senha está desligado. Volte para a <a className="underline" href="/">página inicial</a>.
    </InlineAlert>
  );
}

export function LoginPage() {
  const next = useQueryParam("next");
  const cfg = useConfig();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await securityApi.login({ email, password });
      window.location.assign(safeNext(next));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <Shell
      title="Entrar"
      subtitle="Acesse sua central de comando."
      footer={
        <>
          Ainda não tem conta? <a className="text-brand underline-offset-2 hover:underline" href={`/cadastro${next ? `?next=${encodeURIComponent(next)}` : ""}`}>Criar conta</a>
        </>
      }
    >
      {cfg.data?.mode === "dev" ? (
        <DevNotice />
      ) : (
        <form className="space-y-4" onSubmit={submit} data-testid="login-form">
          <Field id="login-email" label="E-mail">
            <Input id="login-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field id="login-password" label="Senha">
            <Input id="login-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <Button type="submit" variant="primary" className="w-full" loading={busy}>
            Entrar
          </Button>
          <div className="text-center text-sm">
            <a className="text-fg-muted hover:text-fg" href="/recuperar-senha">
              Esqueci minha senha
            </a>
          </div>
        </form>
      )}
    </Shell>
  );
}

export function RegisterPage() {
  const next = useQueryParam("next");
  const cfg = useConfig();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [terms, setTerms] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mismatch = confirm.length > 0 && confirm !== password;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setError("As senhas não conferem.");
    setBusy(true);
    setError(null);
    try {
      await securityApi.register({ name, email, password, acceptTerms: terms });
      // Conta nova sem destino definido: começa pelos primeiros passos.
      window.location.assign(next ? safeNext(next) : "/comecar");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <Shell title="Criar conta" subtitle="Seus projetos, conversas e arquivos ficam privados na sua conta." footer={<>Já tem conta? <a className="text-brand underline-offset-2 hover:underline" href="/entrar">Entrar</a></>}>
      {cfg.data?.mode === "dev" ? (
        <DevNotice />
      ) : (
        <form className="space-y-4" onSubmit={submit} data-testid="register-form">
          <Field id="reg-name" label="Nome">
            <Input id="reg-name" autoComplete="name" required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field id="reg-email" label="E-mail" hint={cfg.data?.emailAvailable ? "Enviaremos um link para confirmar o e-mail." : undefined}>
            <Input id="reg-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field id="reg-password" label="Senha" hint={`Pelo menos ${PASSWORD_MIN} caracteres. Uma frase longa é mais segura que símbolos.`}>
            <Input id="reg-password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Field id="reg-confirm" label="Repita a senha" error={mismatch ? "As senhas não conferem." : undefined}>
            <Input id="reg-confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2 text-sm text-fg-muted">
            <input type="checkbox" className="mt-1" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
            <span>Li e aceito os <a className="text-brand underline-offset-2 hover:underline" href="/termos" target="_blank" rel="noopener">termos de uso</a> e a <a className="text-brand underline-offset-2 hover:underline" href="/privacidade" target="_blank" rel="noopener">política de privacidade</a> (tratamento dos dados conforme a LGPD).</span>
          </label>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!terms || mismatch}>
            Criar conta
          </Button>
        </form>
      )}
    </Shell>
  );
}

export function ForgotPage() {
  const cfg = useConfig();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await securityApi.forgot(email);
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell title="Recuperar senha" subtitle="Enviaremos um link para criar uma nova senha." footer={<a className="hover:text-fg" href="/entrar">Voltar para o login</a>}>
      {cfg.data && !cfg.data.emailAvailable ? (
        <InlineAlert tone="warning">A recuperação por e-mail não está configurada neste servidor. Fale com o suporte da plataforma.</InlineAlert>
      ) : sent ? (
        <InlineAlert tone="success">Se existir uma conta com este e-mail, você receberá o link em instantes. Ele vale por 1 hora.</InlineAlert>
      ) : (
        <form className="space-y-4" onSubmit={submit}>
          <Field id="forgot-email" label="E-mail">
            <Input id="forgot-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <Button type="submit" variant="primary" className="w-full" loading={busy}>
            Enviar link
          </Button>
        </form>
      )}
    </Shell>
  );
}

export function ResetPage() {
  const token = useQueryParam("token");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (password !== confirm) return setError("As senhas não conferem.");
    setBusy(true);
    setError(null);
    try {
      await securityApi.reset(token, password);
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell title="Criar nova senha" footer={<a className="hover:text-fg" href="/entrar">Ir para o login</a>}>
      {done ? (
        <InlineAlert tone="success">Senha alterada. Por segurança, todas as sessões foram encerradas — entre de novo com a nova senha.</InlineAlert>
      ) : token === null ? null : !token ? (
        <InlineAlert tone="danger">Link incompleto. Peça um novo em “Esqueci minha senha”.</InlineAlert>
      ) : (
        <form className="space-y-4" onSubmit={submit}>
          <Field id="reset-password" label="Nova senha" hint={`Pelo menos ${PASSWORD_MIN} caracteres.`}>
            <Input id="reset-password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Field id="reset-confirm" label="Repita a nova senha">
            <Input id="reset-confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <Button type="submit" variant="primary" className="w-full" loading={busy}>
            Salvar nova senha
          </Button>
        </form>
      )}
    </Shell>
  );
}

export function VerifyPage() {
  const token = useQueryParam("token");
  const [state, setState] = useState<{ ok: boolean; message: string } | null>(null);
  useEffect(() => {
    if (token === null) return;
    if (!token) return setState({ ok: false, message: "Link incompleto." });
    securityApi.verify(token).then(
      () => setState({ ok: true, message: "E-mail confirmado. Obrigado!" }),
      (err) => setState({ ok: false, message: errorMessage(err) }),
    );
  }, [token]);
  return (
    <Shell title="Confirmação de e-mail" footer={<a className="hover:text-fg" href="/">Ir para o SEO Master</a>}>
      {state ? <InlineAlert tone={state.ok ? "success" : "danger"}>{state.message}</InlineAlert> : <p className="text-sm text-fg-muted">Confirmando…</p>}
    </Shell>
  );
}
