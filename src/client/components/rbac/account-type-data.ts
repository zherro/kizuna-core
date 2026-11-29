import { pgrstRpc, pgrstTable } from '../../../server';

/**
 * Leitores server-side da tela de módulos por tipo de conta (`AccountTypeMatrix`, sql/0122). Só root
 * lê (RLS da tabela e checagem na RPC).
 */

const AUTH_PROFILE = { headers: { 'Accept-Profile': 'auth' } } as const;

/** Linha de `auth.account_type_permissions` (sql/0122): allowed=false tira a permissão do tipo. */
export type AccountTypePermissionRow = {
  account_type: string;
  permission_id: number;
  allowed: boolean;
};

/** Linha de `auth.fn_rbac__account_type_overview()`: contas ativas por tipo de conta. */
export type AccountTypeOverviewRow = { account_type: string; users: number };

export async function getAccountTypePermissions(): Promise<AccountTypePermissionRow[]> {
  const res = await pgrstTable(
    '/account_type_permissions?select=account_type,permission_id,allowed',
    AUTH_PROFILE
  );
  if (!res.ok) return [];
  return (await res.json()) as AccountTypePermissionRow[];
}

export async function getAccountTypeOverview(): Promise<AccountTypeOverviewRow[]> {
  const res = await pgrstRpc('fn_rbac__account_type_overview', {}, { schema: 'auth' });
  if (!res.ok) return [];
  return ((await res.json()) as AccountTypeOverviewRow[]).map((r) => ({
    ...r,
    users: Number(r.users),
  }));
}
