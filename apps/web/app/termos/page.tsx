import { DraftNotice, Prose, PublicShell } from "@/components/PublicPages";

export const metadata = { title: "Termos de uso" };

/**
 * Rascunho técnico (Bloco 34): descreve como o serviço funciona hoje (créditos, assinaturas, conteúdo
 * gerado por IA, limites técnicos). Preços, reembolso, foro, identificação da empresa e demais
 * condições comerciais dependem do proprietário e de revisão jurídica — marcados como pendentes.
 */
export default function TermsPage() {
  return (
    <PublicShell>
      <h1 className="mb-6 text-3xl font-semibold">Termos de uso</h1>
      <DraftNotice>
        Este texto descreve como o serviço funciona hoje. Ele ainda precisa de revisão jurídica e de aprovação do proprietário, e não
        estabelece preços nem condições comerciais. Os itens marcados como <strong>pendente</strong> não foram definidos.
      </DraftNotice>
      <Prose>
        <h2>1. O serviço</h2>
        <p>
          O SEO Master é uma plataforma com agentes de inteligência artificial para criadores no YouTube: planejamento de canal, ideias, roteiros,
          narração, cenas, vídeos, Shorts, métricas e pesquisa competitiva. <strong>Pendente:</strong> identificação da empresa responsável.
        </p>

        <h2>2. Conta</h2>
        <ul>
          <li>Você é responsável pela confidencialidade da sua senha e pelas ações feitas na sua conta.</li>
          <li>Ações sensíveis (como excluir a conta ou exportar dados) exigem confirmação por senha.</li>
          <li>Contas podem ser suspensas por uso abusivo, como varredura de endereços de outros usuários ou volume de requisições acima dos limites técnicos.</li>
        </ul>

        <h2>3. Conteúdo gerado por IA</h2>
        <ul>
          <li>Respostas, roteiros, imagens, vozes e análises são gerados por modelos de IA de terceiros e podem conter erros. Revise antes de publicar.</li>
          <li>Os relatórios separam <strong>fatos</strong> medidos de <strong>hipóteses</strong>; métricas vêm apenas das APIs oficiais do YouTube conectadas por você.</li>
          <li>Use somente vozes próprias, licenciadas ou autorizadas na geração de narrações.</li>
          <li>Você continua titular do conteúdo que envia. <strong>Pendente:</strong> regras de propriedade e licença sobre o conteúdo gerado.</li>
        </ul>

        <h2>4. Créditos, planos e pagamentos</h2>
        <ul>
          <li>O uso de recursos de IA consome créditos da carteira do espaço de trabalho, conforme as regras exibidas em <em>Planos e créditos</em>. Execuções que falham têm a reserva de créditos devolvida.</li>
          <li>Créditos podem ter validade; a carteira mostra cada lote e a data de expiração.</li>
          <li>Pagamentos e assinaturas são processados pela Stripe. O cancelamento de uma assinatura vale ao fim do período já pago; até lá, o plano continua ativo.</li>
          <li><strong>Pendente:</strong> preços, conteúdo de cada plano, política de reembolso, reajustes e tributos. Nenhum valor é anunciado fora da área logada antes da aprovação do proprietário.</li>
        </ul>

        <h2>5. Integrações de terceiros</h2>
        <p>
          YouTube, Telegram, Stripe e os provedores de IA têm seus próprios termos e limites (cotas, disponibilidade). Quando uma integração não está
          configurada ou o provedor está indisponível, o SEO Master informa isso em vez de simular um resultado.
        </p>

        <h2>6. Encerramento</h2>
        <p>
          Você pode excluir a conta a qualquer momento em <em>Minha conta › Dados e privacidade</em> (é preciso cancelar antes uma assinatura paga ativa).
          O que é apagado e o que é mantido por obrigação legal está na <a href="/privacidade">política de privacidade</a>.
        </p>

        <h2>7. Disposições gerais</h2>
        <p><strong>Pendente:</strong> limitação de responsabilidade, foro, legislação aplicável, data de vigência e versão deste documento.</p>
      </Prose>
    </PublicShell>
  );
}
