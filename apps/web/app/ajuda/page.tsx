import { Prose, PublicShell } from "@/components/PublicPages";
import { modules, navGroups } from "@/lib/modules";

export const metadata = { title: "Central de ajuda" };
// O canal de suporte é configuração do ambiente (SUPPORT_EMAIL), lida a cada requisição.
export const dynamic = "force-dynamic";

const FAQ: { q: string; a: React.ReactNode }[] = [
  { q: "Por onde começo?", a: <>Depois de entrar, abra <a href="/comecar">Primeiros passos</a>: a lista mostra o que já foi feito na sua conta (canal, projeto, agentes, integrações) e leva direto a cada módulo.</> },
  { q: "O que é o Sigma Agent?", a: <>É o coordenador: recebe um objetivo, monta um plano e distribui as etapas entre os agentes especializados, acompanhando a entrega. Você aprova o plano antes da execução.</> },
  { q: "Como funcionam os agentes do Marketplace?", a: <>Cada agente tem uma especialidade e ferramentas autorizadas. Ao contratar, ele fica disponível nos seus projetos, conversas, equipes e no Canvas. Agentes só acessam o que você permitir (por exemplo, bibliotecas do Knowledge Studio).</> },
  { q: "O que são créditos?", a: <>O uso de recursos de IA consome créditos da carteira do seu espaço de trabalho. Antes de cada execução os créditos são reservados; se ela falhar, a reserva é devolvida. O histórico completo fica em <a href="/planos">Planos e créditos</a>.</> },
  { q: "Por que uma integração aparece como “não configurada”?", a: <>Algumas funções dependem de serviços externos (Claude, Gemini, ElevenLabs, YouTube, Telegram, Stripe). Enquanto o serviço não estiver configurado no servidor ou autorizado por você, o SEO Master mostra isso claramente em vez de simular um resultado.</> },
  { q: "Como conecto as métricas do meu canal?", a: <>Em <a href="/metricas">YouTube Analytics</a>, clique em conectar e autorize com sua conta Google. Os dados vêm só das APIs oficiais e você pode desconectar quando quiser.</> },
  { q: "Meus dados ficam visíveis para outras pessoas?", a: <>Não. Cada conta acessa só o próprio espaço de trabalho, com isolamento aplicado no banco de dados. Você pode exportar seus dados ou excluir a conta em <em>Minha conta › Dados e privacidade</em>. Veja a <a href="/privacidade">política de privacidade</a>.</> },
  { q: "Esqueci minha senha.", a: <>Use <a href="/recuperar-senha">Recuperar senha</a>. O link é enviado para o e-mail da conta e expira em pouco tempo.</> },
];

export default function HelpPage() {
  const support = process.env.SUPPORT_EMAIL?.trim();
  const groups = navGroups.filter((g) => g.id !== "admin");
  return (
    <PublicShell>
      <h1 className="mb-2 text-3xl font-semibold">Central de ajuda</h1>
      <p className="mb-10 text-fg-muted">Respostas rápidas sobre como usar o SEO Master.</p>

      <section aria-labelledby="faq" className="space-y-3">
        <h2 id="faq" className="text-xl font-semibold">Perguntas frequentes</h2>
        {FAQ.map((f) => (
          <details key={f.q} className="group rounded-lg border border-line bg-ink-900 p-4" data-testid="help-faq">
            <summary className="cursor-pointer font-medium">{f.q}</summary>
            <div className="mt-2 text-sm text-fg-muted [&_a]:text-brand [&_a:hover]:underline">{f.a}</div>
          </details>
        ))}
      </section>

      <section aria-labelledby="guia" className="mt-12">
        <h2 id="guia" className="mb-4 text-xl font-semibold">Guia dos módulos</h2>
        <Prose>
          {groups.map((g) => (
            <div key={g.id}>
              <h3>{g.label}</h3>
              <ul>
                {modules.filter((m) => m.group === g.id && m.ready && !m.adminOnly).map((m) => (
                  <li key={m.slug}><a href={m.href}>{m.label}</a> — {m.description}</li>
                ))}
              </ul>
            </div>
          ))}
        </Prose>
      </section>

      <section aria-labelledby="suporte" className="mt-12 rounded-lg border border-line bg-ink-900 p-5" data-testid="help-support">
        <h2 id="suporte" className="text-xl font-semibold">Suporte</h2>
        {support ? (
          <p className="mt-2 text-sm text-fg-muted">Fale com a equipe pelo e-mail <a className="text-brand hover:underline" href={`mailto:${support}`}>{support}</a>.</p>
        ) : (
          <p className="mt-2 text-sm text-fg-muted">O canal oficial de suporte ainda não foi definido. Ele será informado aqui antes da abertura ao público.</p>
        )}
      </section>
    </PublicShell>
  );
}
