import { DraftNotice, Prose, PublicShell } from "@/components/PublicPages";

export const metadata = { title: "Política de privacidade" };

/**
 * Rascunho técnico (Bloco 34): descreve o que o sistema FAZ hoje com os dados (fatos verificáveis no
 * código — docs/SECURITY.md). Identificação do controlador, encarregado (DPO), bases legais e canal
 * oficial dependem do proprietário e de revisão jurídica: ficam marcados como pendentes.
 */
export default function PrivacyPage() {
  return (
    <PublicShell>
      <h1 className="mb-6 text-3xl font-semibold">Política de privacidade</h1>
      <DraftNotice>
        Este texto descreve o tratamento de dados que o SEO Master realiza hoje. Ele ainda precisa de revisão jurídica (LGPD) e de
        aprovação do proprietário. Os itens marcados como <strong>pendente</strong> não foram definidos.
      </DraftNotice>
      <Prose>
        <h2>1. Quem trata os dados</h2>
        <p><strong>Pendente:</strong> razão social, CNPJ, endereço do controlador e contato do encarregado pelo tratamento de dados (DPO).</p>

        <h2>2. Dados que coletamos</h2>
        <ul>
          <li><strong>Cadastro:</strong> nome, e-mail e senha (guardada apenas como hash scrypt, nunca em texto).</li>
          <li><strong>Conteúdo que você cria ou envia:</strong> projetos, conversas com agentes, roteiros, narrações, imagens, vídeos, arquivos, tarefas e bibliotecas de conhecimento.</li>
          <li><strong>Integrações que você autoriza:</strong> tokens do YouTube Analytics (criptografados em repouso), vínculo com o Telegram e dispositivos de automação.</li>
          <li><strong>Segurança e operação:</strong> sessões, atividade da conta e eventos de segurança. O endereço IP é guardado como hash com sal; senhas, tokens e conteúdo não entram nos registros.</li>
          <li><strong>Pagamentos:</strong> os dados do cartão são tratados diretamente pela Stripe; o SEO Master guarda apenas identificadores, valores e situação das cobranças.</li>
        </ul>

        <h2>3. Com quem os dados são compartilhados</h2>
        <p>Somente com os provedores necessários para executar o que você pede, e só quando a integração está configurada:</p>
        <ul>
          <li><strong>Anthropic (Claude)</strong> e <strong>Google (Gemini)</strong>: o texto e os arquivos enviados aos agentes para gerar respostas, análises e imagens.</li>
          <li><strong>ElevenLabs</strong>: o texto do roteiro e a voz escolhida, para gerar narrações.</li>
          <li><strong>Manus</strong>: o pedido de pesquisa, quando você usa pesquisa aprofundada.</li>
          <li><strong>Google (YouTube Data e YouTube Analytics)</strong>: consultas a dados públicos de canais e, com sua autorização OAuth, às métricas do seu canal.</li>
          <li><strong>Telegram</strong>: as mensagens trocadas com o bot, quando você vincula a conta.</li>
          <li><strong>Stripe</strong>: dados de pagamento e assinatura.</li>
          <li><strong>Provedor de e-mail (SMTP)</strong>: seu e-mail, para confirmação de conta, recuperação de senha e avisos de segurança.</li>
        </ul>
        <p>Não vendemos dados. <strong>Pendente:</strong> a lista definitiva de suboperadores, os países onde cada um processa os dados (transferência internacional) e as bases legais de cada finalidade.</p>

        <h2>4. Isolamento e segurança</h2>
        <p>
          Cada conta acessa somente o próprio espaço de trabalho; o isolamento é aplicado no banco de dados (Row Level Security), não só na interface.
          Arquivos são servidos apenas por endereços autenticados. Sessões expiram após 7 dias sem uso ou 30 dias no total.
        </p>

        <h2>5. Por quanto tempo guardamos</h2>
        <ul>
          <li>Itens na lixeira de arquivos: apagados do disco após 30 dias.</li>
          <li>Exportações de dados: removidas após 48 horas.</li>
          <li>Atividade da conta: 180 dias. Registros de aprovações sensíveis: 1 ano.</li>
          <li>Registros fiscais de pagamentos: 5 anos, mesmo após a exclusão da conta.</li>
          <li>Demais conteúdos: enquanto a conta existir.</li>
        </ul>

        <h2>6. Seus direitos</h2>
        <p>Em <em>Minha conta › Dados e privacidade</em> você pode:</p>
        <ul>
          <li><strong>Exportar</strong> seus dados em um arquivo JSON compactado (com confirmação por senha).</li>
          <li><strong>Excluir a conta</strong>: apaga os espaços de trabalho em que você é o único membro (projetos, conversas, arquivos, canais, tarefas e integrações), encerra as sessões e anonimiza o cadastro. Os registros fiscais seguem a regra acima.</li>
          <li>Revogar integrações (YouTube Analytics, Telegram, dispositivos) e encerrar sessões a qualquer momento.</li>
        </ul>
        <p><strong>Pendente:</strong> canal oficial para solicitações do titular que não estejam disponíveis na própria conta e prazo de resposta.</p>

        <h2>7. Cookies</h2>
        <p>Usamos apenas o cookie de sessão necessário para manter você conectado (HttpOnly, não acessível a scripts). Não há cookies de publicidade nem de rastreamento de terceiros.</p>

        <h2>8. Alterações</h2>
        <p><strong>Pendente:</strong> data de vigência, versão deste documento e forma de aviso sobre mudanças.</p>
      </Prose>
    </PublicShell>
  );
}
