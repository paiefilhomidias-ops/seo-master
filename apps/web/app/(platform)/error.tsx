"use client";
import Link from "next/link";
import { useEffect } from "react";
import { ErrorState } from "@seo-master/ui";

/** Erro inesperado numa página: a navegação (barra lateral e cabeçalho) continua funcionando. */
export default function PlatformError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="px-4 py-10">
      <ErrorState
        title="Esta página encontrou um erro"
        description={`Não foi possível exibir o conteúdo. Tente novamente ou volte ao Dashboard.${error.digest ? ` Código: ${error.digest}` : ""}`}
        onRetry={reset}
      />
      <p className="text-center text-sm"><Link href="/painel" className="text-fg-muted underline-offset-2 hover:text-fg hover:underline">Ir para o Dashboard</Link></p>
    </div>
  );
}
