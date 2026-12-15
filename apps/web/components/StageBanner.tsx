"use client";
import { useEffect, useState } from "react";

/**
 * Faixa de ambiente de homologação. A etapa vem do servidor (`/api/health`, só informada quando
 * DEPLOY_STAGE=homologacao); em produção nada é exibido. Não bloqueia cliques (pointer-events: none).
 */
export function StageBanner() {
  const [homolog, setHomolog] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/health", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { stage?: string } | null) => alive && setHomolog(j?.stage === "homologacao"))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!homolog) return null;
  return (
    <div
      role="status"
      data-testid="stage-banner"
      className="pointer-events-none fixed bottom-3 left-1/2 z-[60] -translate-x-1/2 rounded-full border border-warning/40 bg-ink-950 px-3 py-1 text-xs font-medium text-warning shadow-lg whitespace-nowrap"
    >
      Homologação · dados de teste<span className="hidden sm:inline"> · pagamentos em modo de teste</span>
    </div>
  );
}
