"use client";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApprovalGate } from "@seo-master/module-security/ui";
import { StageBanner } from "./StageBanner";

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } }),
  );
  return (
    <QueryClientProvider client={client}>
      {children}
      {/* Aprovação de operações sensíveis (428) e retorno ao login quando a sessão termina (401). */}
      <ApprovalGate />
      <StageBanner />
    </QueryClientProvider>
  );
}
