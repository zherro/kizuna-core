/**
 * Mensagens dos códigos `?erro=` com que o fluxo de login social volta para o `/login`
 * (`loginErrorResponse` em `server/oauth-handlers.ts`). Sem `'use client'`: serve tanto à tela
 * cliente (`LoginPageContent`) quanto a uma página servidor que já resolva a mensagem.
 */
export const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  cancelado: 'Login cancelado. Tente de novo quando quiser.',
  sessao_expirada: 'A tentativa de login expirou. Tente de novo.',
  falha_provedor: 'Não conseguimos falar com o provedor de login. Tente de novo.',
  email_nao_verificado:
    'Este e-mail já tem conta aqui e não foi verificado pelo provedor. Entre com e-mail e senha.',
  conta_bloqueada: 'Esta conta está bloqueada.',
  provedor_indisponivel: 'Este jeito de entrar não está disponível.',
  falha_login: 'Não foi possível entrar agora. Tente de novo.',
};

/** Mensagem do código `?erro=` (código desconhecido vira a genérica); `null` sem código. */
export function oauthErrorMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  return OAUTH_ERROR_MESSAGES[code] ?? OAUTH_ERROR_MESSAGES.falha_login!;
}
