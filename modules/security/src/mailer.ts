import { createTransport, type Transporter } from "nodemailer";

export type Mail = { to: string; subject: string; text: string; html?: string };
export interface Mailer {
  readonly available: boolean;
  send(mail: Mail): Promise<void>;
}

export type SmtpConfig = { host?: string; port?: number; secure?: boolean; user?: string; pass?: string; from?: string };

/**
 * Envio por SMTP (qualquer provedor: SES, SendGrid, Gmail Workspace, Resend SMTP...).
 * Sem host/remetente configurados, fica indisponível — nada é simulado: a interface informa.
 */
export class SmtpMailer implements Mailer {
  private transport: Transporter | null = null;
  readonly available: boolean;
  constructor(private readonly cfg: SmtpConfig) {
    this.available = Boolean(cfg.host && cfg.from);
    if (this.available) {
      this.transport = createTransport({
        host: cfg.host,
        port: cfg.port ?? 587,
        secure: cfg.secure ?? cfg.port === 465,
        // STARTTLS obrigatório fora da porta 465: o servidor recusa SMTP sem criptografia.
        requireTLS: !(cfg.secure ?? cfg.port === 465),
        auth: cfg.user ? { user: cfg.user, pass: cfg.pass ?? "" } : undefined,
      });
    }
  }
  async send(mail: Mail) {
    if (!this.transport) throw new Error("Envio de e-mail não configurado (SMTP_HOST e SMTP_FROM).");
    await this.transport.sendMail({ from: this.cfg.from, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html });
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Modelos de e-mail (texto + HTML simples, sem conteúdo externo). */
export const templates = {
  verify: (name: string, link: string, app: string) => ({
    subject: `${app}: confirme seu e-mail`,
    text: `Olá, ${name}.\n\nConfirme seu e-mail para proteger sua conta no ${app}:\n${link}\n\nO link vale por 24 horas. Se você não criou esta conta, ignore esta mensagem.`,
    html: `<p>Olá, ${esc(name)}.</p><p>Confirme seu e-mail para proteger sua conta no ${esc(app)}:</p><p><a href="${esc(link)}">Confirmar e-mail</a></p><p>O link vale por 24 horas. Se você não criou esta conta, ignore esta mensagem.</p>`,
  }),
  reset: (name: string, link: string, app: string) => ({
    subject: `${app}: redefinição de senha`,
    text: `Olá, ${name}.\n\nRecebemos um pedido para redefinir sua senha:\n${link}\n\nO link vale por 1 hora e só pode ser usado uma vez. Se não foi você, ignore — sua senha continua a mesma.`,
    html: `<p>Olá, ${esc(name)}.</p><p>Recebemos um pedido para redefinir sua senha:</p><p><a href="${esc(link)}">Redefinir senha</a></p><p>O link vale por 1 hora e só pode ser usado uma vez. Se não foi você, ignore — sua senha continua a mesma.</p>`,
  }),
  notice: (name: string, title: string, body: string, app: string) => ({
    subject: `${app}: ${title}`,
    text: `Olá, ${name}.\n\n${body}\n\nSe não foi você, troque sua senha e encerre as outras sessões em Minha conta → Segurança.`,
    html: `<p>Olá, ${esc(name)}.</p><p>${esc(body)}</p><p>Se não foi você, troque sua senha e encerre as outras sessões em <b>Minha conta → Segurança</b>.</p>`,
  }),
};
