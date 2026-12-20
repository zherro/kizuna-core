type RecordValue = Record<string, unknown>;

export function parseActive(value: unknown) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 1;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === '1' || normalized === 'true' || normalized === 't';
  }
  return true;
}

export function makeSlug(value: string) {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export type ResourceConfig = {
  schema?: string;
  table: string;
  listRequiresAuth?: boolean;
  /**
   * Só com `listRequiresAuth: false`: segundos de cache HTTP (navegador + CDN) da listagem. Para
   * dados públicos que mudam pouco (taxonomia da home) — evita bater no PostgREST a cada visita.
   */
  publicCacheSeconds?: number;
  returnRepresentation?: boolean;
  returnCountPreferDisabled?: boolean;
  /**
   * POST vira upsert: colunas do conflito (ex. `'user_id,service_uid'`). Se a linha já existe, os
   * campos enviados a atualizam (`on_conflict` + `Prefer: resolution=merge-duplicates`).
   */
  upsertOn?: string;
  select: string;
  primaryKey: string;
  defaultOrder?: string;
  searchableColumns: string[];
  /** Colunas numéricas (ex.: id) buscadas por igualdade quando o termo é só dígitos (`01` → 1). */
  searchableNumericColumns?: string[];
  maxPageSize?: number;
  requiredFields?: string[];
  softDeleteField?: string;
  /**
   * Colunas extras aceitas em `filter.<col>`, `filter_cs.<col>` e `orderBy` além das que o `select`
   * já devolve (+ busca, PK, soft delete e ordem padrão). Fora dessa lista a rota responde 400:
   * filtrar por coluna escondida vira oráculo do valor dela. Ex.: `['tenant_id']` para a tela
   * filtrar as próprias linhas por uma coluna que não precisa sair na resposta.
   */
  filterableColumns?: string[];
  /**
   * Colunas booleanas que aceitam PATCH parcial: corpo SÓ com essas chaves vai direto ao PostgREST,
   * sem `mapInput` nem `requiredFields` (que preencheriam o resto do registro com padrões). Ex.:
   * `['active']` — o switch de ativar/inativar da listagem. RLS/triggers continuam valendo.
   */
  toggleFields?: string[];
  mapInput?: (input: RecordValue) => RecordValue;
  mapOutput?: (record: RecordValue) => RecordValue;
};

export type RpcConfig = {
  schema?: string;
  requiresAuth?: boolean;
  /** Com `requiresAuth: false`: repassa a sessão quando existir (anon continua permitido). */
  optionalAuth?: boolean;
  /** Ajusta o body (args `p_*`) antes de chamar a RPC — ex.: incluir cidades irmãs na busca. */
  mapParams?: (params: RecordValue) => RecordValue;
};
