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

/** Frase genérica quando o erro do banco não foi escrito para a pessoa ler. */
export const GENERIC_PG_ERROR_MESSAGE = 'Não deu para concluir. Tente de novo.';

export const UNIQUE_VIOLATION_MESSAGE =
  'Já existe um registro com esse valor. Verifique os campos que precisam ser únicos.';
export const UNIQUE_SLUG_VIOLATION_MESSAGE =
  'Já existe um registro com mesmo slug. Use outro nome.';
export const CHECK_VIOLATION_MESSAGE =
  'Algum valor não é aceito. Confira os campos e tente de novo.';
export const PERMISSION_DENIED_MESSAGE = 'Você não tem permissão para fazer isso.';

/** Corpo de erro seguro para o cliente: sem texto cru do PostgREST/banco. */
export type PublicPgError = {
  message: string;
  /** SQLSTATE quando a tela pode precisar dele (unique, check, permissão, RAISE do app). */
  code?: string;
  /** Só o NOME da constraint (unique/check) — a tela usa para escolher a frase; sem valores. */
  constraint?: string;
  /** `detail` de um RAISE nosso (ex.: uid do pedido repetido) — ou tudo, com exposeErrorDetails. */
  details?: string;
};

type PgErrorJson = {
  code?: unknown;
  message?: unknown;
  details?: unknown;
  hint?: unknown;
  error?: unknown;
};

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

function constraintName(message: string | undefined): string | undefined {
  const m = message?.match(/constraint "([^"]+)"/i);
  return m?.[1];
}

/**
 * Traduz o erro do PostgREST para o que pode ir ao cliente. Regra (a mesma do /api/postgrest/rpc):
 * só passa a mensagem de erro levantado pelo app (`isAppRaisedPgError`) ou com
 * `API_EXPOSE_ERROR_DETAILS` ligado. Unique (23505) e check (23514) viram frases amigáveis com
 * `code` + nome da constraint; permissão (42501) vira frase genérica; o resto vira `fallback`.
 * O texto cru vai para o log do servidor (`logTag`), nunca para a resposta.
 */
export function publicPgError(
  payload: unknown,
  fallback: string = GENERIC_PG_ERROR_MESSAGE,
  logTag = '[pg-error]'
): PublicPgError {
  const json =
    ((payload && typeof payload === 'object' ? payload : null) as PgErrorJson | null) ?? {};
  const code = str(json.code);
  const rawMessage = str(json.message) ?? str(json.error);
  const rawDetails = str(json.details) ?? str(json.hint);

  if (exposeErrorDetails()) {
    return {
      message: rawMessage ?? fallback,
      ...(code ? { code } : {}),
      ...(rawDetails ? { details: rawDetails } : {}),
    };
  }

  if (isAppRaisedPgError(code)) {
    return {
      message: rawMessage ?? fallback,
      code,
      ...(str(json.details) ? { details: str(json.details) } : {}),
    };
  }

  // Daqui para baixo o texto é do Postgres/PostgREST (tabela, coluna, valores de outras linhas).
  console.warn(logTag, { code, message: rawMessage, details: rawDetails });

  if (code === '23505') {
    // RAISE ... USING ERRCODE = 'unique_violation' de uma função nossa traz frase própria.
    if (rawMessage && !/duplicate key|unique constraint/i.test(rawMessage)) {
      return { message: rawMessage, code };
    }
    const constraint = constraintName(rawMessage);
    return {
      message:
        constraint && /slug/i.test(constraint)
          ? UNIQUE_SLUG_VIOLATION_MESSAGE
          : UNIQUE_VIOLATION_MESSAGE,
      code,
      ...(constraint ? { constraint } : {}),
    };
  }
  if (code === '23514') {
    const constraint = constraintName(rawMessage);
    return { message: CHECK_VIOLATION_MESSAGE, code, ...(constraint ? { constraint } : {}) };
  }
  if (code === '42501') return { message: PERMISSION_DENIED_MESSAGE, code };
  return { message: fallback };
}
