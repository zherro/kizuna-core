'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { PermissionMap } from '../../types/auth';
import { toast } from 'sonner';
import { GoogleOneTap } from '../components/auth/google-one-tap';
import { limparAoSair, podeSairDaConta } from '../lib/ao-sair';

export interface PublicSession {
  user_id: string;
  display_name?: string;
  login?: string;
  tenant_type?: string;
  is_root?: boolean;
  /** Nome do root que está vendo a conta como este usuário (só leitura); ausente fora de impersonação. */
  impersonado_por_nome?: string;
  perms?: PermissionMap;
}

export interface AuthUser extends PublicSession {
  name: string;
  subtitle: string;
  /**
   * Inicial do primeiro nome — fallback do avatar quando não há foto. Vazia quando o nome não
   * começa com letra (ex.: o celular mascarado `(65) 9****-0187` de quem entrou por código): aí o
   * avatar mostra um ícone de pessoa em vez de "(".
   */
  initials: string;
  canManageCatalog: boolean;
  hasPerm: (resource: string, action?: keyof PermissionMap[string]) => boolean;
}

/** Inicial (maiúscula) do primeiro nome, só se for letra; senão `''` (quem desenha usa um ícone). */
export function nameInitial(name: string): string {
  const first = Array.from(name.trim())[0] ?? '';
  return /\p{L}/u.test(first) ? first.toUpperCase() : '';
}

function buildAuthUser(raw: PublicSession): AuthUser {
  const displayName = raw.display_name?.trim();
  const login = raw.login?.trim();
  const canManageCatalog = (raw.tenant_type ?? '').toUpperCase() === 'ADMIN';
  const perms = raw.perms ?? {};
  // Mirrors auth.fun_auth_has_perm's bypass on the DB side: a root session isn't granted every
  // permission row (plugins never auto-grant, see plugins/README.md), it bypasses the check
  // entirely — so the client-side gate (nav items, page guards keyed off `permResource`) must
  // bypass the same way, or a root-only feature with no explicit grant just disappears for root.
  //
  // No implicit "default" bypass here on purpose — every resource, baseline nav included, is a
  // real row in the catalog and must be granted via `auth.role_grants` (see
  // db/migrations/0002_rbac_app_permissions.sql in the consuming project for the baseline
  // `default.view` grant to every template role). A resource simply absent from `perms` is
  // "not granted", full stop.
  const hasPerm = (resource: string, action: keyof PermissionMap[string] = 'view') =>
    raw.is_root === true || perms[resource]?.[action] === true;

  if (displayName) {
    return {
      ...raw,
      name: displayName,
      subtitle: login || 'Conta autenticada',
      initials: nameInitial(displayName),
      canManageCatalog,
      hasPerm,
    };
  }

  if (login) {
    const name =
      (login.split('@')[0] ?? 'Usuario')
        .replace(/[._-]+/g, ' ')
        .trim()
        .split(' ')
        .filter(Boolean)
        .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
        .join(' ') || 'Usuario';
    return {
      ...raw,
      name,
      subtitle: login,
      initials: nameInitial(name),
      canManageCatalog,
      hasPerm,
    };
  }

  return {
    ...raw,
    name: 'Usuario',
    subtitle: 'Conta autenticada',
    initials: 'U',
    canManageCatalog,
    hasPerm,
  };
}

interface AuthContextValue {
  user: AuthUser | null;
  /**
   * `true` enquanto a sessão ainda está sendo hidratada via `GET /api/auth/me` (layout sem
   * `initialUser`). Com `user === null && !loading` o visitante é anônimo de fato — gates
   * client-side devem esperar isso antes de redirecionar ou pedir login.
   */
  loading: boolean;
  setUser: (raw: PublicSession | null) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
  initialUser,
  googleOneTap = true,
}: {
  children: React.ReactNode;
  initialUser: PublicSession | null;
  /**
   * Balão "Entrar com o Google" (One Tap) para visitante anônimo. Só aparece se o servidor tiver o
   * Google configurado (e `GOOGLE_ONE_TAP` ≠ `false`). `false` desliga neste provider.
   */
  googleOneTap?: boolean;
}) {
  const [user, setUserRaw] = useState<AuthUser | null>(
    initialUser ? buildAuthUser(initialUser) : null
  );
  const [loading, setLoading] = useState(initialUser == null);

  const setUser = useCallback((raw: PublicSession | null) => {
    setUserRaw(raw ? buildAuthUser(raw) : null);
    setLoading(false);
  }, []);

  // Hidratação client-side: quando o layout raiz NÃO passa `initialUser` (para
  // as páginas públicas poderem ser estáticas — ver docs/manutencao/hardening.md), busca a
  // sessão uma vez via `GET /api/auth/me`. Se `initialUser` veio do servidor
  // (ex.: layout de /painel), pula. Um `setUser` manual (pós login/registro)
  // também trava a hidratação.
  const hydrated = useRef(initialUser != null);
  useEffect(() => {
    if (hydrated.current) return;
    hydrated.current = true;
    const ac = new AbortController();
    fetch('/api/auth/me', { credentials: 'same-origin', signal: ac.signal })
      .then((r) => (r.ok ? r.json() : { user: null }))
      .then((d: { user?: PublicSession | null }) => {
        if (d?.user) setUserRaw(buildAuthUser(d.user));
      })
      .catch(() => {})
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => {
      ac.abort();
      // abortado antes de responder (ex.: StrictMode monta o effect duas vezes): libera a
      // próxima montagem para buscar de novo, senão a sessão nunca hidrata e `loading` não cai.
      hydrated.current = false;
    };
  }, []);

  const logout = useCallback(async () => {
    if (!(await podeSairDaConta())) return;
    const res = await fetch('/api/auth/logout', { method: 'POST' }).catch(() => null);
    if (!res) {
      // sem resposta, o cookie da sessão continua: dizer que saiu seria mentira
      toast.error('Não deu para sair da conta agora. Confira a internet e tente de novo.');
      return;
    }
    await limparAoSair();
    // Hard redirect on purpose: a client-side router.push() re-renders the tree with
    // user=null while still on the old /painel/* route, and panel-shell's
    // checkPagePermission() hits notFound() before the navigation lands — the user gets
    // stuck on a 404 inside /painel instead of reaching /login. A full reload discards
    // that tree instead of racing it.
    window.location.href = '/login';
  }, []);

  const value = useMemo(() => ({ user, loading, setUser, logout }), [user, loading, setUser, logout]);

  return (
    <AuthContext.Provider value={value}>
      {children}
      <GoogleOneTap active={googleOneTap && !loading && !user} />
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
