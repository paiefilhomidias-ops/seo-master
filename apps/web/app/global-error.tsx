"use client";

/** Último recurso: erro no layout raiz. Sem dependências para nunca exibir página em branco. */
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="pt-BR">
      <body style={{ margin: 0, minHeight: "100dvh", display: "grid", placeItems: "center", background: "#101010", color: "#fff", fontFamily: "system-ui, sans-serif" }}>
        <div role="alert" style={{ textAlign: "center", padding: 16 }}>
          <h1 style={{ fontSize: 20, fontWeight: 600 }}>Algo deu errado</h1>
          <p style={{ color: "#a3a3a3", fontSize: 14 }}>Não foi possível carregar a plataforma. Tente novamente.</p>
          <button type="button" onClick={reset} style={{ marginTop: 12, padding: "8px 14px", borderRadius: 6, border: "1px solid #D71920", background: "#252525", color: "#fff", cursor: "pointer" }}>
            Tentar novamente
          </button>
        </div>
      </body>
    </html>
  );
}
