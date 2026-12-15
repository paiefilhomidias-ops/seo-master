import { PublicShell } from "@/components/PublicPages";
import { modules, navGroups } from "@/lib/modules";

export const metadata = {
  title: "Bem-vindo",
  description: "Central de comando com IA para criadores no YouTube: canal, roteiros, narração, vídeo, Shorts, métricas e agentes especializados.",
};

const STEPS = [
  { n: "1", title: "Crie sua conta", text: "Cadastro com e-mail e senha. Seus projetos, conversas e arquivos ficam privados no seu espaço de trabalho." },
  { n: "2", title: "Configure seu canal", text: "O Channel Architect conduz uma entrevista e monta posicionamento, identidade e estratégia do canal." },
  { n: "3", title: "Trabalhe com os agentes", text: "Converse com o Sigma Agent ou contrate agentes especializados; tudo fica organizado em projetos e tarefas." },
];

/** Página pública de apresentação (Bloco 34). Lista os módulos a partir do mesmo registro da navegação. */
export default function WelcomePage() {
  const groups = navGroups.filter((g) => g.id !== "admin" && g.id !== "inicio");
  return (
    <PublicShell wide>
      <section className="max-w-3xl space-y-5" aria-labelledby="hero">
        <h1 id="hero" className="text-4xl font-semibold tracking-tight sm:text-5xl">A central de comando com IA para o seu canal no YouTube</h1>
        <p className="text-lg text-fg-muted">
          Do posicionamento do canal à publicação: ideias, roteiros, narração, cenas, vídeos, Shorts, métricas oficiais e inteligência competitiva —
          com agentes especializados coordenados pelo Sigma Agent.
        </p>
        <div className="flex flex-wrap gap-3">
          <a className="rounded-md bg-brand px-5 py-3 font-medium text-white hover:bg-brand-hover" href="/cadastro?next=%2Fcomecar">Criar conta</a>
          <a className="rounded-md border border-line-strong px-5 py-3 font-medium hover:bg-ink-800" href="/entrar">Já tenho conta</a>
        </div>
      </section>

      <section className="mt-16" aria-labelledby="como">
        <h2 id="como" className="text-2xl font-semibold">Como começar</h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          {STEPS.map((s) => (
            <li key={s.n} className="rounded-lg border border-line bg-ink-900 p-5">
              <span className="text-sm font-semibold text-brand">Passo {s.n}</span>
              <h3 className="mt-1 font-semibold">{s.title}</h3>
              <p className="mt-2 text-sm text-fg-muted">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-16" aria-labelledby="modulos">
        <h2 id="modulos" className="text-2xl font-semibold">Módulos</h2>
        <div className="mt-6 space-y-10">
          {groups.map((g) => (
            <div key={g.id}>
              <h3 className="text-sm font-semibold uppercase tracking-wide text-fg-subtle">{g.label}</h3>
              <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {modules.filter((m) => m.group === g.id && m.ready && !m.adminOnly).map((m) => {
                  const Icon = m.icon;
                  return (
                    <li key={m.slug} className="flex gap-3 rounded-lg border border-line bg-ink-900 p-4" data-testid="welcome-module">
                      <span className="mt-0.5 text-brand"><Icon size={18} /></span>
                      <span>
                        <span className="block font-medium">{m.label}</span>
                        <span className="mt-1 block text-sm text-fg-muted">{m.description}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-16 rounded-lg border border-line bg-ink-900 p-6" aria-labelledby="dados">
        <h2 id="dados" className="text-xl font-semibold">Seus dados</h2>
        <p className="mt-2 text-sm text-fg-muted">
          Cada conta só acessa o próprio espaço de trabalho. Integrações como YouTube Analytics e Telegram só funcionam depois da sua autorização,
          e você pode exportar seus dados ou excluir a conta em <em>Minha conta › Dados e privacidade</em>. Detalhes na <a className="text-brand hover:underline" href="/privacidade">política de privacidade</a>.
        </p>
      </section>
    </PublicShell>
  );
}
