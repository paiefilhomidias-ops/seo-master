import Link from "next/link";
import { Logo, StateView } from "@seo-master/ui";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-ink-950 px-4">
      <Logo />
      <StateView
        kind="unavailable"
        title="Página não encontrada"
        description="O endereço não existe ou foi movido."
        action={<Link href="/painel" className="text-sm text-brand hover:underline">Ir para o Dashboard</Link>}
      />
    </main>
  );
}
