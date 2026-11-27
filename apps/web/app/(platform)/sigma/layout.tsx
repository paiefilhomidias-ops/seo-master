import type { Metadata } from "next";
import { SigmaRoute } from "@/components/SigmaRoute";

export const metadata: Metadata = { title: "Sigma Agent" };

/** O Sigma vive no layout para manter o estado ao navegar entre projetos. */
export default function SigmaLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SigmaRoute />
      {children}
    </>
  );
}
