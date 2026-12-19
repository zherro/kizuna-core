/**
 * Filtro único de "voltar para" (anti open redirect). Neutro: roda no servidor e no navegador.
 *
 * Aceita só caminho do próprio site (`/painel?a=1`, `/contratar#x`). Recusa:
 * - o que não começa com `/`, ou começa com `//` (protocol-relative);
 * - `\`, espaço e caracteres de controle em qualquer posição (o navegador remove TAB/CR/LF e
 *   troca `\` por `/`: `/\t/x.com` e `/\x.com` viravam `//x.com`);
 * - os mesmos caracteres e o `//` inicial no caminho depois de decodificar `%xx` uma vez
 *   (`/%09/x.com`, `/%2F%2Fx.com`, `/%5Cx.com`). Na query/fragmento o decodificado não é
 *   checado: `?q=pintor%20casa` é legítimo e não muda o host;
 * - qualquer valor cuja origem, resolvida contra um host fictício, não seja esse host.
 */
const PROIBIDO = /[\x00-\x20\x7f\\]/;
const BASE = 'http://x';

function decodificarUmaVez(v: string): string | null {
  try {
    return decodeURIComponent(v);
  } catch {
    return null;
  }
}

function caminhoLocal(v: string): boolean {
  return v.startsWith('/') && !v.startsWith('//') && !PROIBIDO.test(v);
}

export function isSafeLocalPath(value: unknown): value is string {
  if (typeof value !== 'string' || !caminhoLocal(value)) return false;

  const fim = value.search(/[?#]/);
  const caminho = fim >= 0 ? value.slice(0, fim) : value;
  const decodificado = decodificarUmaVez(caminho);
  if (decodificado === null || !caminhoLocal(decodificado)) return false;

  try {
    return new URL(value, BASE).origin === BASE && new URL(decodificado, BASE).origin === BASE;
  } catch {
    return false;
  }
}

/** `value` se for caminho local seguro; senão `fallback`. */
export function safeLocalPathOr<T>(value: unknown, fallback: T): string | T {
  return isSafeLocalPath(value) ? value : fallback;
}
