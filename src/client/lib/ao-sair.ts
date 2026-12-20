/**
 * Gancho de saída da conta, para o app que guarda dados da pessoa no aparelho (IndexedDB, caches).
 * `logout()` do `AuthProvider` pergunta a todos antes (`podeSair`) e, depois que o servidor encerrou a
 * sessão, manda apagar (`limpar`). Excluir a conta só limpa.
 */
export type AoSair = {
  /** `false` segura a saída (ex.: a pessoa escolheu ficar e enviar o que falta). */
  podeSair?: () => Promise<boolean>;
  limpar?: () => Promise<void>;
};

const registrados = new Set<AoSair>();

export function registrarAoSair(g: AoSair): () => void {
  registrados.add(g);
  return () => {
    registrados.delete(g);
  };
}

export async function podeSairDaConta(): Promise<boolean> {
  for (const g of registrados) {
    if (g.podeSair && !(await g.podeSair())) return false;
  }
  return true;
}

/** Nunca lança: uma limpeza que falha não prende a pessoa na conta. */
export async function limparAoSair(): Promise<void> {
  await Promise.allSettled([...registrados].map(async (g) => g.limpar?.()));
}
