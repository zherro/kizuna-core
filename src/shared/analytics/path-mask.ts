/**
 * Caminhos com segredo (código de convite, token, id de registro privado) nunca vão para o
 * analytics: o trecho secreto vira um marcador (`/convite/:codigo`). Aplicado no cliente
 * (`sendPageView`) E no servidor (`/api/analytics/page-view`) — defesa em profundidade: um cliente
 * antigo ou forjado não grava o segredo.
 *
 * Regras:
 * 1. Prefixos conhecidos (`SECRET_PATH_PREFIXES`): o segmento logo depois do prefixo é trocado.
 * 2. Qualquer segmento com cara de credencial, em qualquer rota (rotas novas ficam cobertas):
 *    (UUID NÃO é mascarado: é o endereço público do anúncio, `/anuncios/<uid>`, e as visitas por
 *    anúncio dependem dele; acesso a registro privado por uid é barrado pela RLS, não pelo segredo.)
 *    - hex com 32+ caracteres → `:token`;
 *    - base64url com 20+ caracteres e alguma MAIÚSCULA ou `_` → `:token` (slug é minúsculo com
 *      hífen; um código aleatório de 20+ caracteres sem maiúscula nem `_` é raríssimo).
 */

/** Prefixo de rota → marcador do segmento seguinte. */
export const SECRET_PATH_PREFIXES: ReadonlyArray<readonly [prefix: string, placeholder: string]> = [
  // convite pessoal da rede (144 bits, resgatável) — db/migrations/0014_rede_convites.sql
  ['/convite', ':codigo'],
];

const HEX_TOKEN = /^[0-9a-f]{32,}$/i;
const B64URL_TOKEN = /^[A-Za-z0-9_-]{20,}$/;

function maskSegment(segment: string): string {
  if (!segment || segment.startsWith(':')) return segment;
  if (HEX_TOKEN.test(segment)) return ':token';
  if (B64URL_TOKEN.test(segment) && /[A-Z_]/.test(segment)) return ':token';
  return segment;
}

/** Troca os trechos secretos do caminho (já normalizado: só path, começa com `/`) por marcadores. */
export function maskSecretPath(path: string): string {
  const segments = path.split('/');
  // segments[0] é '' (o caminho começa com '/')
  for (const [prefix, placeholder] of SECRET_PATH_PREFIXES) {
    const prefixSegments = prefix.split('/');
    const n = prefixSegments.length;
    if (
      segments.length > n &&
      prefixSegments.every((s, i) => segments[i] === s) &&
      segments[n] !== ''
    ) {
      segments[n] = placeholder;
    }
  }
  return segments.map(maskSegment).join('/');
}
