/**
 * Verificação do e-mail da conta por código de 6 dígitos + link.
 *
 * - `createEmailCodeRequestHandler()` → `POST /api/onboarding/email/request-code`: gera o código,
 *   grava o HMAC dele (`hashEmailVerificationCode`; o banco nunca vê o código) pela RPC
 *   `fn_email_codigo__gravar` com o token de serviço (só depois de conferir a sessão) e manda o
 *   e-mail (layout do core) com o código e um botão. O código vale 15 min e aceita 5 tentativas;
 *   entre envios há espera de 60 s e um limite por dia (no banco), mais limite por IP e por conta
 *   (em memória). As RPCs vêm da migration do app `0061_seguranca_user_data.sql`. O link é `<APP_URL>/verificar-email#t=<token>`: o token é o código + o id do
 *   usuário criptografados (`sealToken`), no `#` — não vai para log de servidor/proxy, e a página
 *   tira da URL ao abrir.
 * - `resolveEmailVerificationCode()` → o `verify-code` aceita `{ code }` (digitado) ou
 *   `{ token }` (do link); o token só vale para o usuário logado que o recebeu.
 */

import { NextResponse } from 'next/server';
import { createHmac, randomInt } from 'node:crypto';
import { checkRateLimit } from './ai/rate-limit';
import { trustedClientIp } from './client-ip';
import { resolveAppUrl } from './app-url';
import { openToken, sealToken } from './app-crypto';
import { getServiceAuthHeader, getSession, maskEmail } from './auth';
import { sendEmail, type EmailTemplate } from './email';
import { renderEmailLayout } from './email/layout';
import { pgrstRpc } from './postrest/conn';

export const EMAIL_VERIFY_PURPOSE = 'email-verify';
/** Validade do código (e do link): 15 minutos a partir do envio. */
export const EMAIL_CODE_TTL_SECONDS = 15 * 60;
/** Tentativas por código; na última errada o código é anulado e é preciso pedir outro. */
export const EMAIL_CODE_MAX_ATTEMPTS = 5;
/** Espera entre envios (igual à do `useEmailCode`) e envios por conta por dia. */
export const EMAIL_CODE_RESEND_WAIT_SECONDS = 60;
export const EMAIL_CODE_DAILY_LIMIT = 10;
/** Pedidos de envio por janela de 15 min, em memória: por conta e por IP. */
const REQUEST_WINDOW_MS = 15 * 60_000;
const REQUEST_MAX_PER_USER = 5;
const REQUEST_MAX_PER_IP = 20;

/**
 * HMAC do código com o segredo do servidor, amarrado à conta (mesmo modelo do código por celular,
 * `hashOtpCode`): o que fica no banco não serve para nada sem o segredo.
 */
export function hashEmailVerificationCode(userId: string, code: string): string {
  const secret = process.env.PGRST_JWT_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error('Missing JWT secret env (PGRST_JWT_SECRET ou JWT_SECRET).');
  return createHmac('sha256', secret).update(`${EMAIL_VERIFY_PURPOSE}:${userId}:${code}`).digest('hex');
}

/** "1 minuto", "5 minutos", "30 segundos". */
function tempoDeEspera(sec: number): string {
  const s = Math.max(1, Math.ceil(Number(sec) || 0));
  if (s < 60) return s === 1 ? '1 segundo' : `${s} segundos`;
  const min = Math.ceil(s / 60);
  return min === 1 ? '1 minuto' : `${min} minutos`;
}

export type EmailVerificationEmailInput = { appName: string; code: string; url: string };

/** E-mail padrão com o código e o botão "Confirmar meu e-mail". */
export function buildEmailVerificationEmail({ appName, code, url }: EmailVerificationEmailInput): EmailTemplate {
  return renderEmailLayout({
    appName,
    subject: `${code} é o seu código de verificação — ${appName}`,
    title: 'Confirme o seu e-mail',
    intro: [
      `Falta pouco para confirmar o seu e-mail em ${appName}.`,
      'Toque no botão para confirmar agora — se precisar, a gente pede para você entrar e volta direto para cá.',
    ],
    action: { label: 'Confirmar meu e-mail', url },
    code: { label: 'Ou digite este código na tela de verificação:', value: code },
    notes: [
      'O código e o link valem por 15 minutos. Se pedir um código novo, este deixa de valer.',
      'Se não foi você, ignore este e-mail.',
    ],
  });
}

/** Link do e-mail: o código vai criptografado e amarrado ao usuário, no `#`. */
export function buildEmailVerificationUrl(appUrl: string, userId: string, code: string, path = '/verificar-email'): string {
  const token = sealToken(EMAIL_VERIFY_PURPOSE, { u: userId, c: code }, EMAIL_CODE_TTL_SECONDS);
  return `${appUrl}${path}#t=${token}`;
}

/** Código de 6 dígitos vindo do corpo: `{ code }` digitado ou `{ token }` do link (do próprio usuário). */
export function resolveEmailVerificationCode(body: unknown, userId: string): string | null {
  const input = (body ?? {}) as { code?: unknown; token?: unknown };
  if (typeof input.token === 'string' && input.token) {
    const data = openToken<{ u?: string; c?: string }>(EMAIL_VERIFY_PURPOSE, input.token);
    if (!data || data.u !== userId || !/^\d{6}$/.test(String(data.c ?? ''))) return null;
    return String(data.c);
  }
  const code = String(input.code ?? '').trim();
  return /^\d{6}$/.test(code) ? code : null;
}

export type EmailCodeRequestOptions = {
  /** Nome no assunto/corpo. Padrão: env `APP_NAME` ou "nosso site". */
  appName?: string;
  /** Rota pública que abre o link. Padrão `/verificar-email`. */
  linkPath?: string;
  /** Troca o e-mail padrão. */
  buildEmail?: (input: EmailVerificationEmailInput) => EmailTemplate;
};

/** `POST /api/onboarding/email/request-code` (exige login). */
export function createEmailCodeRequestHandler(options: EmailCodeRequestOptions = {}) {
  const buildEmail = options.buildEmail ?? buildEmailVerificationEmail;

  return async function handleEmailCodeRequest(request: Request): Promise<Response> {
    const session = await getSession();
    if (!session?.login) return NextResponse.json({ error: 'Entre na sua conta para confirmar o e-mail.' }, { status: 401 });

    const ip = trustedClientIp(request) || 'unknown';
    if (
      !checkRateLimit(`email-code-req-user:${session.user_id}`, REQUEST_MAX_PER_USER, REQUEST_WINDOW_MS) ||
      !checkRateLimit(`email-code-req-ip:${ip}`, REQUEST_MAX_PER_IP, REQUEST_WINDOW_MS)
    ) {
      return NextResponse.json(
        { error: 'Muitos pedidos de código seguidos. Espere alguns minutos e tente de novo.' },
        { status: 429, headers: { 'Retry-After': String(REQUEST_WINDOW_MS / 1000) } }
      );
    }

    const serviceAuth = getServiceAuthHeader();
    if (!serviceAuth) {
      console.error('[email.request-code] sem token de serviço (PGRST_JWT_SECRET/POSTGREST_SERVICE_TOKEN)');
      return NextResponse.json({ error: 'Não deu para gerar o código agora. Tente de novo em instantes.' }, { status: 500 });
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const saved = await pgrstRpc(
      'fn_email_codigo__gravar',
      {
        p_user_id: session.user_id,
        p_tenant_id: session.tenant_id ?? null,
        p_code_hash: hashEmailVerificationCode(session.user_id, code),
        p_espera_sec: EMAIL_CODE_RESEND_WAIT_SECONDS,
        p_limite_dia: EMAIL_CODE_DAILY_LIMIT,
      },
      { auth: serviceAuth, schema: 'public' }
    );
    const result = (await saved.json().catch(() => null)) as
      | { ok?: boolean; reason?: string; retry_after?: number }
      | null;
    if (!saved.ok || !result) {
      console.error('[email.request-code] save_failed', { status: saved.status });
      return NextResponse.json({ error: 'Não deu para gerar o código agora. Tente de novo em instantes.' }, { status: 500 });
    }
    if (result.ok !== true) {
      if (result.reason === 'cooldown') {
        const wait = Number(result.retry_after) || EMAIL_CODE_RESEND_WAIT_SECONDS;
        return NextResponse.json(
          { error: `Espere ${tempoDeEspera(wait)} para pedir outro código.` },
          { status: 429, headers: { 'Retry-After': String(wait) } }
        );
      }
      if (result.reason === 'daily_limit') {
        return NextResponse.json(
          { error: 'Você já pediu muitos códigos hoje. Tente de novo amanhã.' },
          { status: 429 }
        );
      }
      console.error('[email.request-code] save_refused', { reason: result.reason });
      return NextResponse.json({ error: 'Não deu para gerar o código agora. Tente de novo em instantes.' }, { status: 500 });
    }

    const appName = options.appName || process.env.APP_NAME || 'nosso site';
    const url = buildEmailVerificationUrl(resolveAppUrl(request), session.user_id, code, options.linkPath);
    try {
      await sendEmail({ to: session.login, template: buildEmail({ appName, code, url }) });
    } catch (error) {
      console.error('[email.request-code] send_failed', error instanceof Error ? error.message : error);
      return NextResponse.json({ error: 'Não deu para enviar o e-mail agora. Tente de novo em instantes.' }, { status: 503 });
    }

    return NextResponse.json({ message: `Enviamos um código para ${maskEmail(session.login)}.` });
  };
}
