import { notFound } from "next/navigation";
import { Badge, Card, EmptyState } from "@seo-master/ui";
import { findModule, modules, navGroups } from "@/lib/modules";

export const dynamicParams = false;
export const generateStaticParams = () => modules.filter((m) => !m.ready).map((m) => ({ module: m.slug }));

export async function generateMetadata({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params;
  return { title: findModule(module)?.label };
}

export default async function ModulePage({ params }: { params: Promise<{ module: string }> }) {
  const { module } = await params;
  const mod = findModule(module);
  if (!mod || mod.ready) notFound();
  const Icon = mod.icon;
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-8 sm:py-12">
      <header className="mb-8 flex flex-col gap-2">
        <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-fg-subtle">
          {navGroups.find((g) => g.id === mod.group)?.label} <Badge tone="outline">Em breve</Badge>
        </div>
        <h1 className="text-3xl font-semibold tracking-tight">{mod.label}</h1>
        <p className="text-fg-muted">{mod.description}</p>
      </header>
      <Card variant="highlight" padding="lg">
        <EmptyState
          icon={<Icon size={20} />}
          title="Módulo em construção"
          description="Este módulo será desenvolvido em um dos próximos blocos, já usando o Design System e a arquitetura da plataforma."
        />
      </Card>
    </div>
  );
}
