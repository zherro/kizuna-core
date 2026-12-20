/**
 * Captcha (Cloudflare Turnstile) com flag de habilitar/desabilitar.
 *
 * Envs:
 * - `TURNSTILE_SECRET_KEY`            — server; usada na verificação (siteverify).
 * - `NEXT_PUBLIC_TURNSTILE_SITE_KEY`  — client; usada para renderizar o widget.
 *                                       O Next injeta `NEXT_PUBLIC_*` também no bundle server,
 *                                       então dá para checá-la aqui.
 * - `AUTH_CAPTCHA_ENABLED`            — opcional; se `"false"`, força o captcha desligado
 *                                       mesmo com as duas keys presentes.
 * - `auth.captchaEnabled` no kizuna.config.json — `false` desliga do mesmo jeito (via commit).
 *
 * Regra: captcha habilitado ⟺ `TURNSTILE_SECRET_KEY` presente
 *   E `NEXT_PUBLIC_TURNSTILE_SITE_KEY` presente
 *   E `AUTH_CAPTCHA_ENABLED !== "false"`.
 *
 * Sem as keys, o captcha simplesmente não existe (nem no server, nem na UI).
 *
 * Turnstile fora do ar (rede, timeout, 5xx):
 * - produção (`NODE_ENV=production`) → RECUSA (fail-closed, `reason: 'unavailable'`), com a mensagem
 *   amigável `CAPTCHA_UNAVAILABLE_MESSAGE`. Antes deixava passar, o que anulava o captcha justo
 *   quando alguém derrubasse/bloqueasse a verificação.
 * - `TURNSTILE_FAIL_OPEN=1` (ou `true`) → volta a deixar passar. Só para emergência (Cloudflare
 *   fora por muito tempo travando login/cadastro); tire assim que normalizar.
 * - fora de produção (dev/teste) → deixa passar, como sempre.
 */

import cfg from '@/../kizuna.config.json';

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** `true` quando o captcha está configurado e não foi desligado pela flag. */
export function isCaptchaEnabled(): boolean {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  if (!secret || !siteKey) return false;
  if (process.env.AUTH_CAPTCHA_ENABLED === 'false') return false;
  // Também desligável pelo projeto, via git: `auth.captchaEnabled: false` no kizuna.config.json.
  if ((cfg as { auth?: { captchaEnabled?: boolean } }).auth?.captchaEnabled === false) return false;
  return true;
}

export type VerifyCaptchaResult =
  | { ok: true }
  | { ok: false; reason: 'missing' | 'invalid' | 'config' | 'unavailable'; message?: string };

/** Mensagem para a pessoa quando o Turnstile não respondeu (fail-closed em produção). */
export const CAPTCHA_UNAVAILABLE_MESSAGE =
  'Não deu para confirmar que você não é um robô. Tente de novo em instantes.';

/** Turnstile fora do ar → recusa? Só em produção e sem a flag de emergência `TURNSTILE_FAIL_OPEN`. */
function failClosedOnOutage(): boolean {
  const flag = process.env.TURNSTILE_FAIL_OPEN?.trim().toLowerCase();
  if (flag === '1' || flag === 'true') return false;
  return process.env.NODE_ENV === 'production';
}

/**
 * Verifica um token do Turnstile contra a API da Cloudflare.
 *
 * - Captcha desabilitado → `{ ok: true }` (no-op, deixa passar).
 * - Habilitado e sem token → `{ ok: false, reason: 'missing' }`.
 * - `success: true`  → `{ ok: true }`.
 * - `success: false` → `{ ok: false, reason: 'invalid' }`.
 * - Erro de rede/timeout/5xx → em produção `{ ok: false, reason: 'unavailable', message }`
 *   (fail-closed); com `TURNSTILE_FAIL_OPEN=1` ou fora de produção, `{ ok: true }`. Loga `console.warn`.
 */
export async function verifyCaptcha(
  token: string | undefined | null,
  remoteIp?: string | null
): Promise<VerifyCaptchaResult> {
  if (!isCaptchaEnabled()) return { ok: true };

  if (!token) return { ok: false, reason: 'missing' };

  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return { ok: false, reason: 'config' };

  const body = new URLSearchParams();
  body.set('secret', secret);
  body.set('response', token);
  if (remoteIp) body.set('remoteip', remoteIp);

  try {
    const res = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (typeof res.status === 'number' && res.status >= 500) {
      throw new Error(`siteverify respondeu ${res.status}`);
    }
    const data = (await res.json()) as { success?: boolean };
    return data.success ? { ok: true } : { ok: false, reason: 'invalid' };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    if (failClosedOnOutage()) {
      console.warn('[captcha] verificação do Turnstile falhou; recusando (fail-closed):', detail);
      return { ok: false, reason: 'unavailable', message: CAPTCHA_UNAVAILABLE_MESSAGE };
    }
    console.warn('[captcha] verificação do Turnstile falhou; deixando passar (fail-open):', detail);
    return { ok: true };
  }
}
