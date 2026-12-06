import type { Mail, Mailer } from "./mailer";

/**
 * Caixa de saída SOMENTE para testes (servidor de teste e testes automatizados): guarda as
 * mensagens em memória em vez de enviá-las. Nunca é usada pela aplicação real.
 */
export class CapturingMailer implements Mailer {
  readonly available = true;
  readonly sent: Mail[] = [];
  async send(mail: Mail) {
    this.sent.push(mail);
  }
  /** Último link com token enviado para o endereço (verificação ou redefinição). */
  lastLink(to: string, path: string) {
    for (let i = this.sent.length - 1; i >= 0; i--) {
      const m = this.sent[i]!;
      if (m.to.toLowerCase() !== to.toLowerCase()) continue;
      const hit = m.text.match(new RegExp(`https?://[^\\s]*${path}\\?token=([A-Za-z0-9_-]+)`));
      if (hit) return { url: hit[0], token: hit[1]! };
    }
    return null;
  }
}
