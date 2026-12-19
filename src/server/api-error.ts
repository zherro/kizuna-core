export type ApiErrorShape = {
  code: string;
  message: string;
  details?: string;
};

/**
 * Plain-data shape for the `error` field embedded in a JSON body — NOT an HTTP response itself.
 * Callers still pick their own status via `NextResponse.json({ message, error: apiError(...) }, { status })`.
 */
export function apiError(input: {
  code: string | number;
  message: string;
  details?: string;
}): ApiErrorShape {
  return {
    code: String(input.code),
    message: input.message,
    details: input.details,
  };
}

/**
 * Detalhe cru de erro (texto do PostgREST/banco, `schema.função`, role) só sai para o cliente com
 * `API_EXPOSE_ERROR_DETAILS=1` (ou `true`). Desligado por padrão — e deve ficar desligado em produção.
 */
export function exposeErrorDetails(): boolean {
  const v = process.env.API_EXPOSE_ERROR_DETAILS?.trim().toLowerCase();
  return v === '1' || v === 'true';
}

/**
 * SQLSTATEs que as funções do banco usam em `RAISE ... USING errcode` com frase escrita para a
 * pessoa ler (ou código que a tela traduz, ex.: `nao_recusado`): `P0001` (RAISE padrão), `P0002`,
 * `P0099`, `22023` (parâmetro inválido) e `PTxxx` (status HTTP do PostgREST). Os demais (violação
 * de unique, função inexistente, erro do próprio PostgREST…) trazem nome de tabela/constraint.
 */
const MENSAGEM_DE_APP = /^(P0\d{3}|22023|PT\d{3})$/;

export function isAppRaisedPgError(code: unknown): boolean {
  return typeof code === 'string' && MENSAGEM_DE_APP.test(code);
}
