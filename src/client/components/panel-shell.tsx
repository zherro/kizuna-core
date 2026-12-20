'use client';

import Link from 'next/link';
import { notFound, usePathname } from 'next/navigation';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { ChevronRight, LogOut, UserRound } from 'lucide-react';
import { buttonVariants } from './ui/button';
import { CloseButton } from './ui/close-button';
import { nameInitial, useAuth } from '../providers/auth-provider';
import { avatarImgProps, useUserProfileBasics } from '../hooks/use-user-avatar-url';
import { contatoResumido, nomeDoCartao } from './panel-shell-pessoa';
import { HIDE_WHEN_IMMERSIVE } from '../hooks/use-immersive-mode';
import { cn } from '../../lib/utils';
import type { PermissionActions } from '../../types/auth';
import { MobileMenuButton } from './mobile-menu-button';
import { PanelSidebarContext, type PanelSidebarControl } from './panel-sidebar-context';
import { activeNavHref } from './panel-shell-active';

export type PanelNavIcon = ComponentType<{ className?: string }>;

export type PanelNavAccessCondition = {
  /** Resource key from the JWT's `perms` claim — passes if `user.hasPerm(resource)` is true. */
  permResource?: string;
  /** Ação do recurso conferida em `permResource` (padrão: `view`). Ex.: `review`, `manage`. */
  permAction?: keyof PermissionActions;
  /** Passes if `user.is_root` — a different axis from `permResource`/`hasPerm`. */
  rootOnly?: boolean;
};

export type PanelNavItem = {
  title: string;
  href: string;
  icon: PanelNavIcon;
  /** Resource key from the JWT's `perms` claim — hidden unless `user.hasPerm(resource)` is true. */
  permResource?: string;
  /** Hidden unless `process.env.NODE_ENV !== 'production'`. */
  devOnly?: boolean;
  /** Hidden unless `user.is_root` — a different axis from `permResource`/`hasPerm`. */
  rootOnly?: boolean;
  /**
   * Alternative to `permResource`/`rootOnly`: visible (and reachable via direct
   * navigation) if ANY of these conditions passes. Used by "hub" items that
   * aggregate access to several sub-resources — the hub link itself has no
   * single `permResource` of its own.
   */
  visibleIf?: PanelNavAccessCondition[];
  /**
   * Hides the item from the rendered sidebar while keeping it valid for
   * `checkPagePermission` — use when a real screen's navigation moved into a
   * hub page but the screen's own URL didn't change.
   */
  sidebarHidden?: boolean;
};

export type PanelNavGroup = {
  title: string;
  items: PanelNavItem[];
};

/** A quick-access shortcut rendered as one of the icon chips at the top of the sidebar. */
export type PanelTopAction = {
  title: string;
  icon: PanelNavIcon;
  /** Navigates when set. Omit and use `onClick` for a non-navigation action (e.g. opening search). */
  href?: string;
  onClick?: () => void;
  isActive?: boolean;
};

/** User shape needed to evaluate access — a subset of `useAuth()`'s `user`. */
export type PanelNavAccessUser =
  | {
      hasPerm?: (resource: string, action?: keyof PermissionActions) => boolean;
      is_root?: boolean;
    }
  | null
  | undefined;

/**
 * Whether `item` is reachable by `user` — same rule `PanelShellBase` uses for
 * both sidebar visibility and direct-navigation permission checks. Exported
 * so other consumers (e.g. a command palette) apply the identical rule
 * instead of re-implementing it.
 */
export function isPanelNavItemAccessible(
  item: Pick<PanelNavItem, 'permResource' | 'rootOnly' | 'visibleIf'>,
  user: PanelNavAccessUser
): boolean {
  if (item.visibleIf && item.visibleIf.length > 0) {
    return item.visibleIf.some(
      (cond) =>
        (!cond.permResource || (user?.hasPerm?.(cond.permResource, cond.permAction) ?? false)) &&
        (!cond.rootOnly || (user?.is_root ?? false))
    );
  }
  return (
    (!item.permResource || (user?.hasPerm?.(item.permResource) ?? false)) &&
    (!item.rootOnly || (user?.is_root ?? false))
  );
}

/**
 * Login de celular (`+5565999990002`) vira "(65) 99999-0002" no cartão da pessoa do menu em grade;
 * qualquer outro texto (e-mail, CNPJ, ID) passa igual.
 */
function subtituloLegivel(texto: string): string {
  const m = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(texto.trim());
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : texto;
}

export type PanelShellBranding = {
  /** Small uppercase kicker above the brand name in the sidebar header. */
  kicker: string;
  /** Short badge label (e.g. initials) shown in the brand mark. */
  shortLabel: string;
  /** Full brand label shown next to `shortLabel`. */
  fullLabel: string;
  /**
   * URL da logo (ex.: "/brand/logo.png"), a mesma do header do site. Quando presente, substitui o
   * selo `shortLabel` + textos; com o menu recolhido vira um quadrado com a logo contida.
   */
  logo?: string;
  /** Legenda curta embaixo da logo (ex.: "Painel de controle"). Só aparece junto com `logo`. */
  caption?: string;
};

const topActionClassName = (active: boolean, collapsed: boolean) =>
  cn(
    'flex items-center justify-center gap-1.5 rounded-2xl py-2.5 text-xs font-semibold transition',
    collapsed ? 'lg:flex-col lg:gap-1 lg:py-2' : 'flex-col',
    active
      ? 'bg-primary text-primary-foreground shadow-sm'
      : 'bg-muted/60 text-muted-foreground hover:bg-accent hover:text-accent-foreground'
  );

export type PanelShellBaseProps = {
  children: ReactNode;
  navGroups: PanelNavGroup[];
  branding: PanelShellBranding;
  /**
   * Quick-access shortcuts rendered as icon chips at the top of the sidebar,
   * above the nav groups (e.g. Home / Busca / Painel).
   */
  topActions?: PanelTopAction[];
  /**
   * Só o ícone nos chips de `topActions` (sem legenda visível). O título continua como
   * `aria-label` e `title` (tooltip nativo).
   */
  topActionsIconOnly?: boolean;
  /**
   * Routes that should render children full-bleed (just a brand header, no sidebar) —
   * e.g. a wizard flow. Receives the current pathname.
   */
  isFullBleedRoute?: (pathname: string) => boolean;
  /** Optional trailing badge for a nav item (e.g. an unread count). */
  renderItemBadge?: (item: PanelNavItem, collapsed: boolean) => ReactNode;
  /**
   * Extra content rendered on the right of the single full-bleed header (e.g. a wizard's
   * mode label + layout toggle). Only shown on full-bleed routes.
   */
  fullBleedHeaderExtra?: ReactNode;
  /**
   * Extra content rendered on the right of the standard (non full-bleed)
   * header, before the user card — e.g. a search trigger.
   */
  headerExtra?: ReactNode;
  /**
   * When true (default), a pathname that matches no visible nav item calls `notFound()`.
   * Set false to let the shell render any `/painel` route regardless of the nav list.
   */
  enforcePagePermission?: boolean;
  /** When set, the user's name in the header links here (e.g. a "my account" page). */
  userProfileHref?: string;
  /**
   * Menu no celular (abaixo de `lg`): `drawer` (padrão) é a gaveta lateral; `grid` abre uma tela
   * cheia com a pessoa no topo e os itens de cada grupo em grade de 4 colunas (ícone + nome), no
   * estilo dos apps de compra. No desktop a barra lateral é a mesma nos dois.
   */
  mobileMenu?: 'drawer' | 'grid';
  /** Só no menu em grade: conteúdo logo abaixo do cartão da pessoa (ex.: atalhos de situação). */
  mobileMenuTop?: ReactNode;
  /**
   * Rodapé fixo da barra lateral (desktop e gaveta), abaixo da lista — ex.: trocar de modo. Recebe
   * `collapsed` para mostrar só o ícone com o menu recolhido.
   */
  navFooter?: (collapsed: boolean) => ReactNode;
  /**
   * Cartão da pessoa resumido (cabeçalho e menu em grade): o primeiro nome do perfil no lugar do
   * nome inteiro (sem nome: "Meu perfil") e o contato encurtado — celular "(65) ****-9977",
   * e-mail "nome@***" —, para não deixar o contato inteiro na tela principal.
   */
  compactUserCard?: boolean;
};

export function PanelShellBase({
  children,
  navGroups,
  branding,
  topActions,
  topActionsIconOnly = false,
  isFullBleedRoute,
  renderItemBadge,
  fullBleedHeaderExtra,
  headerExtra,
  enforcePagePermission = true,
  userProfileHref,
  mobileMenu = 'drawer',
  mobileMenuTop,
  navFooter,
  compactUserCard = false,
}: PanelShellBaseProps) {
  const { user, logout } = useAuth();
  const { avatarUrl, fullName } = useUserProfileBasics(user?.user_id);
  const cartaoNome = compactUserCard && user ? nomeDoCartao(fullName, user.name) : user?.name;
  const cartaoDetalhe = user?.subtitle
    ? compactUserCard
      ? contatoResumido(user.subtitle)
      : subtituloLegivel(user.subtitle)
    : null;
  const cartaoInicial = compactUserCard
    ? cartaoNome && cartaoNome !== 'Meu perfil'
      ? nameInitial(cartaoNome)
      : ''
    : user?.initials;
  const [failedAvatar, setFailedAvatar] = useState('');
  const showAvatar = avatarUrl !== '' && failedAvatar !== avatarUrl;
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const gridMenu = mobileMenu === 'grid';

  // Menu em grade aberto: a página por baixo não rola, e Esc fecha.
  useEffect(() => {
    if (!gridMenu || !mobileOpen) return;
    const anterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = anterior;
      window.removeEventListener('keydown', onKey);
    };
  }, [gridMenu, mobileOpen]);

  // Telas como o wizard pedem o menu encolhido só enquanto estão abertas (desktop). `prev` guarda
  // o estado de antes; se o usuário mexer no menu nesse meio tempo (`touched`), a escolha dele
  // prevalece e nada é restaurado ao sair.
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  const autoCollapse = useRef({ holders: 0, prev: false, touched: false });
  const sidebarControl = useMemo<PanelSidebarControl>(
    () => ({
      collapseWhileMounted: () => {
        const isDesktop =
          typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches;
        if (!isDesktop) return () => {};
        const auto = autoCollapse.current;
        if (auto.holders === 0) {
          auto.prev = collapsedRef.current;
          auto.touched = false;
          setCollapsed(true);
        }
        auto.holders += 1;
        return () => {
          auto.holders -= 1;
          if (auto.holders === 0 && !auto.touched) setCollapsed(auto.prev);
        };
      },
    }),
    []
  );

  const isDevEnvironment = process.env.NODE_ENV !== 'production';
  const fullBleed = isFullBleedRoute?.(pathname) ?? false;

  // Tag ao lado do nome: ROOT tem precedência sobre ADMIN (tenant_type).
  const roleTag = user?.is_root
    ? 'Root'
    : (user?.tenant_type ?? '').toUpperCase() === 'ADMIN'
      ? 'Admin'
      : null;

  const passesAccessGate = (item: PanelNavItem) => isPanelNavItemAccessible(item, user);

  const visibleNavigationGroups = navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          passesAccessGate(item) && (!item.devOnly || isDevEnvironment) && !item.sidebarHidden
      ),
    }))
    .filter((group) => group.items.length > 0);

  // Um único item ativo: o mais específico que casa com a rota (ver activeNavHref).
  const activeHref = activeNavHref(
    pathname ?? '',
    visibleNavigationGroups.flatMap((group) => group.items.map((item) => item.href))
  );

  const checkPagePermission = (path: string = pathname) => {
    // O item que decide é o de href mais específico que casa com a rota (por segmento). Sem isso,
    // um item genérico como "/painel" liberava qualquer subrota, inclusive as rootOnly.
    const matches = (href: string) =>
      !!path && (path === href || path.startsWith(href.endsWith('/') ? href : `${href}/`));
    const item = navGroups
      .flatMap((group) => group.items)
      .filter((candidate) => matches(candidate.href))
      .sort((a, b) => b.href.length - a.href.length)[0];

    if (item && passesAccessGate(item)) return;
    notFound();
  };

  // Só aplica o gate quando já sabemos quem é o usuário. `user` null aqui =
  // hidratação pendente (o layout de /painel já redireciona pra /login se não há
  // sessão), não "acesso negado" — bloquear nesse estado manda pra notFound() no F5.
  if (enforcePagePermission && user) {
    void checkPagePermission();
  }

  const renderDrawer = (overlayOnly: boolean) => (
    <>
      {mobileOpen ? (
        <button
          type="button"
          aria-label="Fechar menu lateral"
          className={cn(
            'fixed inset-0 z-40 bg-black/40',
            !overlayOnly && 'lg:hidden',
            gridMenu && 'max-lg:hidden'
          )}
          onClick={() => setMobileOpen(false)}
        />
      ) : null}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex border-r border-border bg-background transition-transform duration-200',
          !overlayOnly && 'lg:fixed lg:translate-x-0',
          'w-full min-[400px]:w-72',
          collapsed && 'lg:w-24',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
          // Menu em grade: no celular quem aparece é a grade (`renderMobileGrid`), não a gaveta.
          gridMenu && 'max-lg:hidden'
        )}
      >
        <div className="flex h-full w-full flex-col">
          <div className="px-4 py-4">
            <div className="flex items-center justify-between gap-3">
              {/* Espaçador do tamanho do botão de fechar (só no mobile): mantém a logo no centro. */}
              {branding.logo ? <span className="w-9 shrink-0 lg:hidden" aria-hidden="true" /> : null}
              <Link
                href="/"
                className={cn(
                  'flex min-w-0 items-center gap-3',
                  branding.logo && 'flex-1 flex-col justify-center gap-1 text-center',
                  collapsed && 'lg:justify-center'
                )}
              >
                {branding.logo ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={branding.logo}
                      alt={branding.fullLabel}
                      className={cn(
                        'h-12 w-auto max-w-[11rem] object-contain',
                        collapsed && 'lg:h-11 lg:w-11'
                      )}
                    />
                    {branding.caption ? (
                      <span
                        className={cn(
                          'text-[10px] font-semibold uppercase tracking-[0.24em] text-muted-foreground',
                          collapsed && 'lg:hidden'
                        )}
                      >
                        {branding.caption}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <>
                    <span
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary text-sm font-bold text-primary-foreground"
                      aria-hidden="true"
                    >
                      {branding.shortLabel}
                    </span>
                    <span className={cn('min-w-0', collapsed && 'lg:hidden')}>
                      <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-primary">
                        {branding.kicker}
                      </p>
                      <p className="truncate text-base font-bold tracking-tight text-foreground">
                        {branding.fullLabel}
                      </p>
                    </span>
                  </>
                )}
              </Link>

              <CloseButton
                aria-label="Fechar menu lateral"
                className="lg:hidden"
                onClick={() => setMobileOpen(false)}
              />
            </div>

            {branding.logo ? <div className="mt-4 h-px bg-border" /> : null}

            {topActions && topActions.length > 0 ? (
              <div className={cn('mt-4 grid grid-cols-3 gap-2', collapsed && 'lg:grid-cols-1')}>
                {topActions.map((action) => {
                  const Icon = action.icon;
                  const className = topActionClassName(action.isActive ?? false, collapsed);
                  const content = (
                    <>
                      <Icon className="h-5 w-5 shrink-0" />
                      {topActionsIconOnly ? null : (
                        <span className={cn('truncate', collapsed && 'lg:hidden')}>{action.title}</span>
                      )}
                    </>
                  );

                  if (action.href) {
                    return (
                      <Link
                        key={action.title}
                        href={action.href}
                        onClick={() => setMobileOpen(false)}
                        className={className}
                        aria-label={topActionsIconOnly ? action.title : undefined}
                        title={topActionsIconOnly ? action.title : undefined}
                      >
                        {content}
                      </Link>
                    );
                  }

                  return (
                    <button
                      key={action.title}
                      type="button"
                      onClick={action.onClick}
                      className={className}
                      aria-label={topActionsIconOnly ? action.title : undefined}
                      title={topActionsIconOnly ? action.title : undefined}
                    >
                      {content}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <div className="mx-4 h-px bg-border" />

          <nav className="panel-menu-scroll flex flex-1 flex-col gap-6 overflow-y-auto px-3 py-4">
            {/* Sessão ainda carregando: linhas no formato dos itens em vez de uma barra vazia. */}
            {!user ? (
              <div aria-busy="true" aria-label="Carregando o menu" className="space-y-2 px-3">
                {Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className="flex items-center gap-3 py-1.5">
                    <span className="size-8 shrink-0 animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
                    <span
                      className={cn(
                        'h-3 w-32 animate-pulse rounded bg-muted motion-reduce:animate-none',
                        collapsed && 'lg:hidden'
                      )}
                    />
                  </div>
                ))}
              </div>
            ) : null}
            {visibleNavigationGroups.map((group, groupIndex) => (
              <div key={`${groupIndex}:${group.title}`} className="space-y-1.5">
                {/* Título do grupo legível: sem caixa alta espaçada, mínimo de 13 px. Grupo sem
                    título (ex.: um atalho sozinho no topo) não ganha linha vazia. */}
                {group.title ? (
                  <p
                    className={cn(
                      'font-titulo px-3 text-[0.8125rem] font-medium text-muted-foreground',
                      collapsed && 'lg:hidden'
                    )}
                  >
                    {group.title}
                  </p>
                ) : null}

                <div className="space-y-1">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = item.href === activeHref;

                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        title={collapsed ? item.title : undefined}
                        onClick={() => setMobileOpen(false)}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'flex items-center gap-3 rounded-2xl px-3 py-2 text-sm font-medium transition',
                          // Ativo suave (fundo da marca clarinho), no lugar da pílula cheia.
                          active
                            ? 'bg-primary/10 text-primary'
                            : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                          collapsed && 'justify-center lg:px-0'
                        )}
                      >
                        <span
                          className={cn(
                            'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
                            active ? 'bg-primary/15 text-primary' : 'bg-muted/60'
                          )}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className={cn('truncate', collapsed && 'lg:hidden')}>{item.title}</span>
                        {renderItemBadge?.(item, collapsed) ?? null}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          {navFooter && user ? (
            <div className="border-t border-border px-3 py-3">{navFooter(collapsed)}</div>
          ) : null}
        </div>
      </aside>
    </>
  );

  const renderAvatar = (className: string) => (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary font-bold text-primary-foreground',
        className
      )}
    >
      {showAvatar ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt=""
          className="h-full w-full object-cover"
          {...avatarImgProps(() => setFailedAvatar(avatarUrl))}
        />
      ) : cartaoInicial ? (
        cartaoInicial
      ) : (
        // Nome sem letra no começo (ex.: celular mascarado): ícone, não "(".
        <UserRound className="h-1/2 w-1/2" aria-hidden />
      )}
    </div>
  );

  /**
   * Menu do celular em grade (`mobileMenu="grid"`): tela cheia, a pessoa no topo, cada grupo com
   * título e os itens em 4 colunas (ícone grande + nome em até 2 linhas, alvo ≥ 44 px), "Sair" no
   * fim. Sem caixa alta espaçada; o título do grupo usa a fonte de títulos do app (`font-titulo`).
   */
  const renderMobileGrid = () =>
    gridMenu && mobileOpen ? (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        className="fixed inset-0 z-50 flex flex-col overflow-y-auto overscroll-contain bg-background lg:hidden"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-background/95 px-4 py-2 shadow-sm backdrop-blur">
          <p className="font-titulo text-lg font-medium">Menu</p>
          <CloseButton aria-label="Fechar menu" onClick={() => setMobileOpen(false)} />
        </div>

        <div className="flex flex-col gap-7 px-4 pt-4 pb-[calc(env(safe-area-inset-bottom)+1.5rem)]">
          <div className="flex items-center gap-3 rounded-[var(--ui-radius-card,1rem)] bg-card p-4 shadow-[var(--shadow-soft-2)]">
            {renderAvatar('size-14 text-lg')}
            <div className="min-w-0 flex-1">
              <p className="truncate text-lg font-medium text-foreground">{cartaoNome}</p>
              {cartaoDetalhe ? (
                <p className="truncate text-[0.9375rem] text-muted-foreground">{cartaoDetalhe}</p>
              ) : null}
            </div>
            {userProfileHref ? (
              <Link
                href={userProfileHref}
                onClick={() => setMobileOpen(false)}
                className="inline-flex min-h-11 shrink-0 items-center gap-0.5 rounded-full px-2 text-[0.9375rem] font-medium text-primary"
              >
                Ver perfil
                <ChevronRight className="size-4" aria-hidden />
              </Link>
            ) : null}
          </div>

          {mobileMenuTop ? (
            // Um link dentro do conteúdo do app navega: fecha a grade, como os itens do menu.
            <div
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('a')) setMobileOpen(false);
              }}
            >
              {mobileMenuTop}
            </div>
          ) : null}

          {/* Sessão ainda carregando (celular lento, 1º acesso): blocos no formato da grade em vez
              de um menu vazio só com "Sair". */}
          {!user ? (
            <div aria-busy="true" aria-label="Carregando o menu" className="flex flex-col gap-3">
              <span className="h-5 w-28 animate-pulse rounded bg-muted motion-reduce:animate-none" />
              <div className="grid grid-cols-4 gap-x-1 gap-y-4">
                {Array.from({ length: 8 }, (_, i) => (
                  <div key={i} className="flex flex-col items-center gap-1.5">
                    <span className="size-14 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
                    <span className="h-3 w-12 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {visibleNavigationGroups.map((group, groupIndex) => {
            const tituloId = `menu-grade-${groupIndex}`;
            return (
              <section
                key={`${groupIndex}:${group.title}`}
                aria-labelledby={group.title ? tituloId : undefined}
              >
                {group.title ? (
                  <h2
                    id={tituloId}
                    className="mb-3 font-titulo text-base font-medium text-foreground"
                  >
                    {group.title}
                  </h2>
                ) : null}
                <ul className="grid grid-cols-4 gap-x-1 gap-y-4">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = item.href === activeHref;
                    const badge = renderItemBadge?.(item, false) ?? null;
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          onClick={() => setMobileOpen(false)}
                          aria-current={active ? 'page' : undefined}
                          className="group flex min-h-11 flex-col items-center gap-1.5 rounded-2xl px-0.5 py-1 text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                        >
                          <span
                            className={cn(
                              'relative grid size-14 place-items-center rounded-2xl transition group-active:scale-95 motion-reduce:group-active:scale-100',
                              active
                                ? 'bg-primary text-primary-foreground shadow-[var(--shadow-soft-1)]'
                                : 'bg-primary/10 text-primary group-hover:bg-primary/15'
                            )}
                          >
                            <Icon className="size-6" />
                            {badge ? (
                              <span className="absolute -top-1.5 -right-1.5 flex">{badge}</span>
                            ) : null}
                          </span>
                          <span
                            className={cn(
                              'line-clamp-2 text-[0.8125rem] leading-tight font-medium',
                              active ? 'text-primary' : 'text-foreground'
                            )}
                          >
                            {item.title}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}

          <button
            type="button"
            onClick={() => void logout()}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-muted/70 text-base font-medium text-foreground transition hover:bg-accent"
          >
            <LogOut className="size-5" aria-hidden />
            Sair
          </button>
        </div>
      </div>
    ) : null;

  if (fullBleed) {
    return (
      <div className="flex h-full min-h-full flex-1 flex-col bg-background">
        {renderDrawer(true)}
        {renderMobileGrid()}
        <header
          className={cn(
            'sticky top-0 z-30 shrink-0 bg-background/95 shadow-sm backdrop-blur',
            HIDE_WHEN_IMMERSIVE
          )}
        >
          <div className="flex h-16 items-center gap-3 px-4 md:px-6">
            <MobileMenuButton onClick={() => setMobileOpen(true)} aria-label="Abrir menu" />
            <Link href="/painel" className="inline-flex items-center gap-3">
              {branding.logo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={branding.logo}
                  alt={branding.fullLabel}
                  className="h-9 w-auto max-w-[9rem] object-contain"
                />
              ) : (
                <>
                  <span
                    className="inline-flex h-9 w-9 items-center justify-center rounded-2xl bg-primary text-sm font-bold text-primary-foreground"
                    aria-hidden="true"
                  >
                    {branding.shortLabel}
                  </span>
                  <span className="hidden text-sm font-semibold tracking-[0.2em] text-foreground uppercase sm:inline">
                    {branding.fullLabel}
                  </span>
                </>
              )}
            </Link>
            <div id="wz-header-slot" className="ml-auto flex min-w-0 items-center gap-2">
              {fullBleedHeaderExtra}
            </div>
          </div>
        </header>

        {/* Sem `overflow` aqui: a página rola no documento, e um contêiner de rolagem que não rola
            prende o `sticky` dos filhos (o menu de passos do wizard subia com a página). */}
        <div className="min-h-0 flex-1">{children}</div>
      </div>
    );
  }

  return (
    <PanelSidebarContext.Provider value={sidebarControl}>
    <div
      className="flex h-full min-h-0 overflow-x-clip bg-muted/20"
      // Largura do menu fixo (w-24 / w-72) — barras `fixed` de telas filhas (rodapé do wizard)
      // começam depois dele em vez de ficarem por baixo.
      style={{ ['--panel-sidebar-w' as string]: collapsed ? '6rem' : '18rem' }}
    >
      {renderDrawer(false)}
      {renderMobileGrid()}

      <div
        className={cn(
          'flex h-full min-h-0 min-w-0 flex-1 flex-col',
          collapsed ? 'lg:pl-24' : 'lg:pl-72'
        )}
      >
        <header
          className={cn(
            'sticky top-0 z-30 bg-background/95 px-4 py-3 shadow-sm backdrop-blur md:px-6',
            HIDE_WHEN_IMMERSIVE
          )}
        >
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <MobileMenuButton
                aria-label={collapsed ? 'Expandir menu lateral' : 'Abrir ou retrair menu lateral'}
                onClick={() => {
                  const isDesktop =
                    typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches;
                  if (isDesktop) {
                    autoCollapse.current.touched = true;
                    setCollapsed((current) => !current);
                  } else {
                    setMobileOpen(true);
                  }
                }}
              />
            </div>

            <div className="ml-auto flex items-center gap-3">
              {headerExtra}
              <div className="flex min-w-0 items-center gap-3 rounded-full bg-muted/60 py-1.5 pr-2 pl-1.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary text-sm font-bold text-primary-foreground">
                  {showAvatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={avatarUrl}
                      alt=""
                      className="h-full w-full object-cover"
                      {...avatarImgProps(() => setFailedAvatar(avatarUrl))}
                    />
                  ) : cartaoInicial ? (
                    cartaoInicial
                  ) : (
                    // Nome sem letra no começo (ex.: celular mascarado): ícone, não "(".
                    <UserRound className="h-5 w-5" aria-hidden />
                  )}
                </div>
                <div className="hidden min-w-0 sm:block">
                  <div className="flex min-w-0 items-center gap-2">
                    {userProfileHref ? (
                      <Link
                        href={userProfileHref}
                        className="block truncate rounded-sm text-sm font-semibold text-primary underline decoration-primary/60 underline-offset-2 transition-colors hover:decoration-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {cartaoNome}
                      </Link>
                    ) : (
                      <p className="truncate text-sm font-semibold text-foreground">{cartaoNome}</p>
                    )}
                    {roleTag ? (
                      <span className="shrink-0 rounded bg-muted px-1.5 py-px text-[9px] font-medium uppercase leading-none tracking-wide text-muted-foreground">
                        {roleTag}
                      </span>
                    ) : null}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {cartaoDetalhe}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Sair"
                  onClick={() => void logout()}
                  className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'rounded-full shrink-0')}
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </header>

        {/* Sem `overflow` (ver o ramo full-bleed): o `sticky` dos filhos precisa do documento. */}
        <div className="min-h-0 min-w-0 flex-1">{children}</div>
      </div>
    </div>
    </PanelSidebarContext.Provider>
  );
}
