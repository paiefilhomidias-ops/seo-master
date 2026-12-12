import Link from "next/link";
import { StateView } from "@seo-master/ui";

export default function NotFound() {
  return (
    <div className="px-4 py-10">
      <StateView
        kind="unavailable"
        title="Página não encontrada"
        description="O endereço não existe ou você não tem acesso a este conteúdo."
        action={<Link href="/painel" className="text-sm text-brand hover:underline">Ir para o Dashboard</Link>}
      />
    </div>
  );
}
