import nodemailer from 'nodemailer';
import { maskEmail } from '../auth';

/** Mascara qualquer e-mail num texto de erro (o SMTP costuma repetir o destinatário). */
function maskEmailsIn(text: string): string {
  return text.replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g, (m) => maskEmail(m));
}

export type EmailTemplate = {
  subject: string;
  text: string;
  html: string;
};

type SendEmailInput = {
  to: string;
  template: EmailTemplate;
};

function getMailerConfig() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || '587');
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM || 'no-reply@localhost';

  if (!host || !user || !pass) {
    return null;
  }

  return {
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
    from,
  };
}

export async function sendEmail(input: SendEmailInput) {
  const config = getMailerConfig();
  if (!config) {
    throw new Error('SMTP nao configurado. Defina SMTP_HOST, SMTP_PORT, SMTP_USER e SMTP_PASS.');
  }

  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.auth,
  });

  try {
    const info = await transporter.sendMail({
      from: config.from,
      to: input.to,
      subject: input.template.subject,
      text: input.template.text,
      html: input.template.html,
    });

    return info;
  } catch (error) {
    console.error('❌ [EMAIL] Erro ao enviar:', {
      to: maskEmail(input.to),
      error: maskEmailsIn(error instanceof Error ? error.message : String(error)),
    });
    throw error;
  }
}

export { renderEmailLayout, escapeHtml } from './layout';
export type { EmailLayoutInput } from './layout';
