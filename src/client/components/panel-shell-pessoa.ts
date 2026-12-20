/**
 * Texto do cartão da pessoa no painel (cabeçalho e menu em grade) no modo resumido: o primeiro
 * nome do perfil no lugar do nome inteiro, e o contato encurtado, para não deixar o telefone ou o
 * e-mail inteiro na tela principal.
 */

/** Primeiro nome, só se for um nome de verdade (começa com letra, sem dígito nem @). */
export function primeiroNomeDoPerfil(nome: string | null | undefined): string | null {
  const primeiro = nome?.trim().split(/\s+/)[0];
  if (!primeiro || !/^\p{L}/u.test(primeiro) || /[\d@*]/.test(primeiro)) return null;
  return primeiro;
}

/**
 * Celular brasileiro (`+5565984059977`, `65984059977` ou já formatado) vira "(65) ****-9977";
 * e-mail vira "nome@***". Qualquer outro texto (CNPJ, matrícula, ID) passa igual.
 */
export function contatoResumido(texto: string | null | undefined): string | null {
  const t = texto?.trim();
  if (!t) return null;
  const arroba = t.indexOf('@');
  if (arroba > 0) return `${t.slice(0, arroba)}@***`;
  if (/^[\d\s()+-]+$/.test(t)) {
    const digitos = t.replace(/\D/g, '');
    const nacional = digitos.length >= 12 && digitos.startsWith('55') ? digitos.slice(2) : digitos;
    if (nacional.length === 10 || nacional.length === 11) {
      return `(${nacional.slice(0, 2)}) ****-${nacional.slice(-4)}`;
    }
  }
  return t;
}

/** Nome do cartão: primeiro nome do perfil; senão o da sessão; senão "Meu perfil". */
export function nomeDoCartao(
  nomeDoPerfil: string | null | undefined,
  nomeDaSessao: string | null | undefined
): string {
  return primeiroNomeDoPerfil(nomeDoPerfil) ?? primeiroNomeDoPerfil(nomeDaSessao) ?? 'Meu perfil';
}
