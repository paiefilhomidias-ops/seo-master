"use client";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import type { SessionDTO } from "@seo-master/contracts";

/** Avisos globais definidos no Admin Panel: manutenção e módulo desativado (o bloqueio real é no servidor). */
export function PlatformNotice() {
  const pathname = usePathname();
  const session = useQuery({
    queryKey: ["session"],
    queryFn: async (): Promise<SessionDTO> => {
      const res = await fetch("/api/session");
      if (!res.ok) throw new Error("Sessão indisponível");
      return res.json();
    },
    staleTime: 60_000,
  });
  const p = session.data?.platform;
  if (!p) return null;
  const unverified = session.data?.account?.mode === "password" && !session.data.account.emailVerified;
  const isAdmin = !!session.data?.platformAdmin;
  const slug = pathname.split("/")[1] ?? "";
  const moduleOff = p.disabledModules.includes(slug);
  if (!p.maintenance.enabled && !moduleOff && !unverified) return null;
  if (!p.maintenance.enabled && !moduleOff)
    return (
      <div role="status" className="border-b border-line bg-ink-900 px-4 py-2 text-sm text-fg-muted" data-testid="verify-notice">
        Confirme seu e-mail para proteger a conta e poder recuperar a senha. <a className="text-brand hover:underline" href="/conta">Minha conta</a>
      </div>
    );
  return (
    <div role="status" className="border-b border-warning/40 bg-warning-soft px-4 py-2 text-sm text-fg" data-testid="platform-notice">
      {p.maintenance.enabled && (
        <p>
          <strong>Manutenção:</strong> {p.maintenance.message || "A plataforma está em manutenção."}
          {isAdmin && " (administradores continuam com acesso)"}
        </p>
      )}
      {moduleOff && <p>Este módulo está desativado pela administração da plataforma{isAdmin ? " para os usuários (você vê porque é administrador)." : "."}</p>}
    </div>
  );
}
