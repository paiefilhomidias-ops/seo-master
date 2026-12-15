import type { ReactNode } from "react";
import { Logo } from "@seo-master/ui";

/**
 * Páginas públicas (Bloco 34): apresentação, ajuda, termos e privacidade. Não exigem login e não
 * chamam a API. Nada aqui anuncia preços, prazos ou condições comerciais: isso depende de aprovação
 * do proprietário e aparece só dentro da plataforma (Planos e créditos), com os valores do banco.
 */
export function PublicShell({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="min-h-dvh bg-ink-950 text-fg">
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-8">
          <a href="/bem-vindo" aria-label="SEO Master — página inicial"><Logo size="md" /></a>
          <nav aria-label="Acesso" className="flex items-center gap-2 text-sm">
            <a className="rounded-md px-3 py-2 text-fg-muted hover:text-fg" href="/ajuda">Ajuda</a>
            <a className="rounded-md px-3 py-2 text-fg-muted hover:text-fg" href="/entrar">Entrar</a>
            <a className="rounded-md bg-brand px-3 py-2 font-medium text-white hover:bg-brand-hover" href="/cadastro?next=%2Fcomecar">Criar conta</a>
          </nav>
        </div>
      </header>
      <main className={`mx-auto px-4 py-10 sm:px-8 sm:py-14 ${wide ? "max-w-6xl" : "max-w-3xl"}`}>{children}</main>
      <PublicFooter />
    </div>
  );
}

export function PublicFooter() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-fg-subtle sm:px-8">
        <span>SEO Master</span>
        <nav aria-label="Informações" className="flex flex-wrap gap-4">
          <a className="hover:text-fg" href="/ajuda">Central de ajuda</a>
          <a className="hover:text-fg" href="/termos">Termos de uso</a>
          <a className="hover:text-fg" href="/privacidade">Privacidade</a>
        </nav>
      </div>
    </footer>
  );
}

/** Aviso exibido em documentos que ainda dependem de revisão jurídica e aprovação do proprietário. */
export function DraftNotice({ children }: { children: ReactNode }) {
  return (
    <div role="note" className="mb-8 rounded-lg border border-warning bg-warning-soft p-4 text-sm text-fg" data-testid="draft-notice">
      <strong className="font-semibold">Rascunho técnico — ainda não aprovado.</strong> {children}
    </div>
  );
}

export function Prose({ children }: { children: ReactNode }) {
  return <div className="space-y-4 leading-relaxed text-fg-muted [&_h2]:mt-10 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-fg [&_h3]:mt-6 [&_h3]:font-semibold [&_h3]:text-fg [&_li]:ml-5 [&_li]:list-disc [&_strong]:text-fg [&_a]:text-brand [&_a:hover]:underline">{children}</div>;
}
