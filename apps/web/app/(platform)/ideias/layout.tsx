import type { Metadata } from "next";
import { IdeaStudioRoute } from "@/components/IdeaStudioRoute";

export const metadata: Metadata = { title: "Idea Studio" };

/**
 * O Idea Studio vive no layout para manter o estado (mensagem em envio,
 * rascunhos) ao navegar entre /ideias e /ideias/[id].
 */
export default function IdeasLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <IdeaStudioRoute />
      {children}
    </>
  );
}
