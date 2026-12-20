# Auth & Permissions

JWT-based session + RBAC. Two RPCs in the project's Postgres schema drive login/register; the
core wraps them into route handlers and client hooks.

## Session

- JWT signed/verified server-side (`server/auth.ts`): `signSession`, `verifySession`,
  `getSession`, `getTokenFromCookies`, `getAuthHeaderFromCookies`.
- Env var: `PGRST_JWT_SECRET` (preferred) or `JWT_SECRET` — must match the secret PostgREST itself
  verifies JWTs with.
- Cookie: `SESSION_COOKIE_NAME`, `httpOnly`, `sameSite: 'lax'`, `secure` in production, `path: '/'`.
- JWT payload: `user_id`, `tenant_id`, `tenant_type?`, `role?`, `login?`, `display_name?`,
  `perms?` (`PermissionMap`), `is_root?`.

## Login / register / logout

Real, dogfooded factories in `server/auth-handlers.ts` — a project wires them directly, no
copy-paste:

```ts
// src/app/api/auth/login/route.ts
import { createLoginHandler, pgrstRpc } from '@kizuna/core/server';
export const POST = createLoginHandler(pgrstRpc);
```

`createRegisterHandler` and `createLogoutHandler()` follow the same shape for
`/api/auth/register` and `/api/auth/logout`. `createRegisterHandler(pgrstRpc, opts)` takes
`requireTerms` (default `true`: body must carry `acceptTerms: true`) and `requireName` (default
`true`: body must carry `name`). An app that collects the terms and the name in a later welcome
step passes `{ requireTerms: false, requireName: false }`; without a name the session
`display_name` falls back to the e-mail's local part, same as the login handler.

Requires two RPCs in the project's Postgres schema:

- `fun_auth__login_with_perms(p_login, p_password)` — validates the password, returns
  `{ user_id, tenant_id, tenant_type, perms, is_root }` (see `sql/0010_login_functions.sql`). It
  calls `fun_auth__login_verify` internally, which since `sql/0110_login_checks_active.sql`
  rejects an inactive account (`auth.users.is_active = false`, or `NULL`) exactly like a wrong
  password — no session is issued, no distinct error surfaced.
- `fun_auth__signup_bootstrap(p_login, p_password)` — creates the user + tenant row.

Client side: `AuthProvider` (wraps the app, takes `initialUser` from `getSession()`), `useAuth()`
→ `{ user, loading, logout, setUser }` (`loading` = sessão ainda hidratando via `/api/auth/me`), `ProtectedRoute` (client-side route gate by permission).
`LoginPageContent`/`RegisterPageContent` are **unstyled layout templates only** — no `onSubmit`,
no state wiring; a project either extends them or writes its own page calling
`POST /api/auth/login` + `useAuth().setUser(data.user)`.

App que guarda dados da pessoa no aparelho (IndexedDB, caches) registra
`registrarAoSair({ podeSair, limpar })` de `@kizuna/core/client/lib/ao-sair`: `logout()` pergunta a
`podeSair` (pode segurar a saída) e chama `limpar` depois que a sessão acabou; excluir a conta só limpa.

## Recuperar senha

`@kizuna/core/server/password-reset` → `createForgotPasswordHandler(pgrstRpc, opts?)` e
`createResetPasswordHandler(pgrstRpc)`, ligados em `/api/auth/forgot-password` e
`/api/auth/reset-password`. Um token aleatório vai por e-mail, e o banco guarda só o SHA-256
(`auth.password_reset_tokens`, `sql/0112_password_reset.sql`). As RPCs
`fun_auth__password_reset_request` / `fun_auth__password_reset_confirm` exigem o claim
`purpose: "password_reset"` num JWT que só o servidor assina. Guia completo, envs e
personalização: [Recuperar senha](../comecando/recuperar-senha.md).

## Login com Google e com telefone

Métodos sem senha, no mesmo modelo de sessão (JWT no cookie `session`).

- **OAuth / Google** (`server/oauth-handlers.ts`, `server/oauth/*`):
  - `createOAuthStartHandler()` e `createOAuthCallbackHandler(pgrstRpc, { pgrstTable })`, em
    `/api/auth/oauth/[provider]/start` e `/callback`. Usa Authorization Code + PKCE, com state e
    nonce num cookie assinado.
  - A RPC `auth.fun_auth__external_login` acha a identidade em `auth.user_identities`; se não
    achar, vincula pelo email verificado; se não houver conta, cria uma sem senha.
  - Proteção contra pre-hijack: se a conta vinculada nunca teve o email verificado, a senha dela
    é anulada.
  - Migration: `sql/0113_external_identities.sql`.
- **Telefone / OTP** (`server/otp-handlers.ts`, `server/otp/*`):
  - `createOtpRequestHandler` e `createOtpVerifyHandler`, em `/api/auth/otp/request` e `/verify`.
  - O envio sai pela porta `OtpProvider` (`registerOtpProvider`). O banco guarda só um HMAC do
    código, em `auth.otp_challenges`.
  - Migration: `sql/0114_phone_otp.sql`.
  - Propósitos: `login` (acha/cria a conta pelo celular), `verify_phone` (liga o celular à conta
    logada; telefone é único em `auth.users`) e `signup` (`sql/0121`): só prova que a pessoa tem o
    celular, antes de criar uma conta que **não** entra por ele (ex.: empresa com login = CNPJ).
    Não cria nem altera conta; o verify devolve `{ phone, verified: true }` e quem chamou cria a
    conta na mesma requisição (use `issueSessionFromLoginResult` para abrir a sessão).
- **Criar/trocar senha da conta logada** (`server/password-set.ts`, `sql/0121`):
  `createSetPasswordHandler(pgrstRpc)` → `{ GET, POST }` em `/api/auth/password`. GET diz
  `{ hasPassword }`; POST `{ password, currentPassword? }` cria a senha de quem nasceu sem
  (celular, Google) ou troca (exige a atual; erro repetido trava como no login). RPCs
  `auth.fun_auth__has_password` / `auth.fun_auth__set_password` leem o usuário do JWT.
- **Login por outro identificador**: `LoginForm`/`LoginPageContent` aceitam `loginIdentifier`
  (`{ label, placeholder?, pattern, invalidMessage }`): o campo de login vira texto e aceita, além
  do e-mail, o que casar inteiro com `pattern` (ex.: matrícula `[0-9]{6}`). O servidor não muda —
  o login por senha autentica pelo `auth.users.login` da conta.
- `createAuthProvidersHandler({ otp })` → `GET /api/auth/providers`. Diz à UI o que está
  configurado, e o `LoginForm` esconde o que não vier.

Assim como no reset de senha, as RPCs exigem um claim `purpose` (`external_login` ou `otp`) que só
o servidor assina. `auth.users.password` passou a ser opcional, e `fun_auth__login_verify` nunca
autentica uma conta sem senha.

Configuração: [Login com Google e telefone](../comecando/login-social-telefone.md). Liberação de
ações por nível de conta: [Níveis de conta](niveis-de-conta.md).

## `is_root`

`auth.users.is_root` marks a super-admin. `fun_auth_has_perm` (see below) short-circuits to `true`
for any resource/action the moment `is_root = true` is on the JWT — no `role_grants` row needed.
Root can manage any plugin's data as soon as that plugin's permission exists in the catalog.

Only ever set automatically once: `fun_auth__signup_bootstrap` makes the very first user created
in the database root (`auth.users` empty at signup time); every signup after that gets
`is_root = false` (still ADMIN of the tenant they create, a separate axis). Self-signup can never
mint a second root — granting it to anyone else is a deliberate `UPDATE auth.users SET is_root =
true` by whoever administers the project.

## RBAC

Normalized permission model:

- `auth.permissions` — resource/action catalog (e.g. `onboarding_steps.manage`). Existing here
  does not grant it to anyone — it's just a declared, gate-able permission.
- `auth.role_grants` — role → permission. Granting a catalog permission to a role (tenant ADMIN,
  a new role, etc.) is a decision for whoever installs/administers the consuming project — nothing
  in the core or in a plugin inserts into `role_grants` automatically.
- `auth.user_tenant_permissions` — per-user allow/deny override on top of the role grant. A deny
  here is subtracted last and always wins.

Both this RBAC layer and a legacy jsonb layer (`auth.group_permissions` /
`auth.role_permissions` / `auth.tenant_role_permissions`) are aggregated by
`auth.get_auth__effective_permissions()` into the JWT's `perms` claim at login. The two coexist —
see `STATUS.md` for the open decision on cutover.

## RBAC admin delegation (`sql/0111_rbac_admin_delegation.sql`)

Guards what a **non-root** admin can hand out. A tenant admin may only `allow`/grant a permission
they currently hold themselves (`auth.fun_auth_can_grant`), and may only assign a role whose
entire grant set is within that ceiling (`auth.fun_auth_can_assign_role`). `deny` and role
_removal_ are unrestricted beyond the `tenant_member.manage` gate. `is_root` can edit the global
template roles' grants; a tenant admin cannot.

The ready-made RBAC admin screens (`@kizuna/core/client/components/rbac/*` — `RolesManagerScreen`,
`UserAccessManagerScreen`) drive this. Their mutations go through `POST /api/postgrest/rpc`
(`schema: 'auth'`, functions `fn_rbac__set_role_grant`, `fn_rbac__set_user_role`,
`fn_rbac__set_user_override`, `fn_rbac__copy_user_access`), not `/api/resources`. A consuming
project wires them into two routes it owns (e.g. `/painel/root/papeis`,
`/painel/administracao/acessos`) and picks the nav gating. `RolesManagerScreen` pede confirmação
antes de cada marcação (quantas pessoas o perfil tem) e aceita `accountTypesHref` (atalho para a
tela de módulos por tipo de conta do projeto). As mudanças valem na hora (ver "Revogação de sessão
e permissões na hora").

## Route protection (proxy)

Next.js 16 renamed `middleware.ts` → `proxy.ts` (exported function named `proxy`). The consuming
project owns this file (normally just `createKizunaProxy(...)` from `@kizuna/core/server/proxy`)
and:

- request to a protected prefix (`/painel/*`) with no valid session → redirect to `/login`
- request to an auth page (`/login`, `/registre-se`) with a valid session → redirect to `/painel`

A `createKizunaProxy({ protectedPrefixes, authPages })` helper is a Fase A promotion target — see
`STATUS.md` for whether it has landed. The proxy is a fast cookie/signature gate only; the real
boundary is still RLS + `fun_auth_has_perm`, and the panel layout re-verifies expiry.

### Revogação de sessão e permissões na hora

A sessão é um JWT de 7 dias: sozinho, ele não "sabe" que a conta foi excluída ou bloqueada, nem que
as permissões mudaram. Com acesso de serviço (`PGRST_JWT_SECRET`), o `createKizunaProxy` consulta
`auth.fn_auth__session_status(user)` (`sql/0122`, só `service_role`; banco sem a 0122 cai na
leitura antiga de `auth.users`) e decide (`src/server/account/session-revocation.ts`):

- `is_active = false` ou `sessions_revoked_at` depois do `iat` → **revogada**: o cookie é apagado e
  a requisição segue como deslogada (página protegida → `/login`, API → sem sessão);
- `perms_changed_at` depois do `pv` do token (ou do `iat`) → **refresh**: o proxy relê as permissões
  com `auth.fn_auth__session_refresh(user, tenant)` (mesmo cálculo do login), reemite o JWT
  **mantendo `iat` e `exp`** (a sessão não ganha prazo e o "login recente" não muda) com `pv` = agora,
  grava o cookie novo e passa o token novo nesta mesma requisição. Conta inativa no refresh = revogada.

Cache por usuário de **5 s** (`KIZUNA_SESSION_CHECK_TTL_MS` muda) — uma consulta por chave primária
por usuário a cada 5 s, por instância. O cache fica no `globalThis`: `forgetSessionStatus(userId)`
(de `@kizuna/core/server`) faz a próxima requisição daquele usuário consultar o banco, na hora,
nesta instância (as outras pegam no fim do TTL). Falha ao consultar não derruba ninguém
(fail-open). Sem o token, o check fica desligado (aviso único no log). O proxy roda no runtime Node
do Next 16, então importar o core aqui é seguro.

`perms_changed_at` vem de dois carimbos gravados por trigger: global (`auth.rbac_state`, a cada
mudança em `auth.role_grants` ou `auth.account_type_permissions`) e por usuário
(`auth.users.perms_changed_at`, a cada mudança em `auth.user_roles` ou
`auth.user_tenant_permissions`). A mesma RPC registra o último acesso em `auth.users.last_seen_at`
(no máximo uma gravação a cada 10 min por usuário).

`createKizunaProxy({ guard })`: trava do projeto que roda depois da sessão conferida (já com as
permissões relidas) e recebe a `ProxySession`; devolve uma resposta para barrar (redirect, 403) ou
nada para seguir. O cookie reemitido vai junto da resposta da trava.

## Módulos por tipo de conta (`sql/0122`)

Todo cadastro é ADMIN do próprio tenant, então tirar uma permissão do papel tira de todo mundo. A
matriz `auth.account_type_permissions(account_type, permission_id, allowed)` resolve isso: uma
linha `allowed = false` **tira** a permissão de todas as contas daquele tipo, subtraída por último
em `get_auth__effective_permissions` (vence papel e override "allow", como o deny por usuário). Ela
só restringe — `allowed = true` ou sem linha deixa valer o que os papéis dão.

- Tipo de conta: `auth.fn_auth__account_type(user, tenant)` → `ROOT` para `is_root`; senão o hook do
  projeto `public.fn_app__account_type(uuid, uuid) RETURNS text` se existir e devolver algo; senão o
  tipo do tenant. O projeto usa o hook para separar tipos dentro do mesmo tenant (ex.: cliente ×
  prestador).
- RPCs (root ativo, conferido no banco por `auth.fn_rbac__is_root_now()` — não só no JWT):
  `auth.fn_rbac__set_account_type_permissions(p_account_type, p_permission_ids[], p_allowed)`
  (devolve quantas contas ativas são do tipo) e `auth.fn_rbac__account_type_overview()` (contas por
  tipo). Leitura da tabela: só root (RLS).
- Tela pronta: `AccountTypeMatrix` (`@kizuna/core/client/components/rbac/account-type-matrix`) —
  linhas = módulos (cada um um conjunto de `permissionIds`), colunas = tipos de conta, confirmação
  "Isto tira “Agenda” de 31 prestadores", um tipo por vez no celular. Dados:
  `getAccountTypePermissions` / `getAccountTypeOverview` (`account-type-data.ts`). O projeto escolhe os
  módulos e o que fazer quando um está desligado (página amigável, 403 na API — via `guard`).

## Token de serviço (`service_role`)

`sql/0117_service_role_and_account_deletion.sql` cria o papel `service_role` (`BYPASSRLS`, só
GRANTs mínimos — nenhuma função). O servidor usa o JWT `{ "role": "service_role" }` para o que a
sessão do usuário não pode fazer: excluir conta, abrir ticket do sistema, checar revogação.

O app assina esse token sozinho com `PGRST_JWT_SECRET`, com validade de 5 minutos, e o troca
antes de vencer. Não é preciso configurar nada. Um `POSTGREST_SERVICE_TOKEN` fixo no `.env` ainda
vale e tem prioridade (`kizuna token service` gera um, sem expiração): remova a variável para usar
o token curto. O token fixo antigo só deixa de ser aceito quando o `PGRST_JWT_SECRET` é trocado.
No código: `serviceTable` / `serviceRpc` / `serviceDb` de `@kizuna/core/server`
(lançam `ServiceUnavailableError` sem o segredo). Plugins concedem as próprias tabelas ao papel
(ex.: `plugins/services/0007_*`, `plugins/notifications/0003_*`, `plugins/tickets/0001_*`).

## Excluir conta

`POST /api/account/delete` `{ email }` (`createDeleteAccountHandler`; o projeto liga em
`src/app/api/account/delete/route.ts`) e o bloco `delete-account` em Minha conta. Regras:

- confirma digitando o próprio e-mail; exige login com no máximo 15 min (`reauth_required`
  senão — vale também para quem só entra com Google, sem senha); root não se exclui por aqui;
- passos, na ordem: desativa os anúncios (`services.active = false`), apaga os vínculos de login
  social (`auth.user_identities`) e, por último, marca a conta: `deleted_login = e-mail`,
  `login = deleted:<uid>:<e-mail>`, `is_active = false`, `deleted_at`, `phone = null`,
  `sessions_revoked_at`. O e-mail fica livre para um cadastro novo, que começa do zero;
- perfil, avaliações e o resto ficam guardados, sem acesso.

**Conta recriada:** um cadastro (senha ou OAuth) com o e-mail de uma conta excluída abre um ticket
`account_recreated` para o root (plugin [tickets](../plugins/tickets.md)) e grava um aviso em
`notifications` para cada root. Falhar nisso nunca falha o cadastro.

## Enforcement: UI-only vs real

- **Real**: `auth.fun_auth_has_perm(resource, action)` — reads `perms`/`is_root` straight from JWT
  claims, no query. Used inside RLS policies; this is the actual authorization boundary. The
  legacy `auth.fun_auth__has_permission` (jsonb, does a live query) still exists in parallel,
  superseded but not removed.
- **UI-only**: client `user.hasPerm(resource, action = 'view')` — plain object lookup against the
  JWT's `perms`, no network call. Controls nav/step visibility only. A resource with no
  `permResource` configured in nav is implicitly visible to any authenticated user (fail-open by
  design) — never rely on a hidden nav item as real protection. Real enforcement is always RLS +
  `fun_auth_has_perm`.

## Ver como usuário (impersonação só leitura)

Root pode abrir o painel como outra conta, só para leitura, por 30 minutos (sem renovação). O
`session` do alvo leva `impersonado_por`, `impersonado_por_nome` e `impersonacao_log_id`; o JWT
do root fica guardado em `session_root` (httpOnly, lax, `secure` em produção). O proxy bloqueia
escrita (tudo fora de GET/HEAD/OPTIONS) com "Modo só leitura: você está vendo como <nome>. Nada
foi salvo.", exceto `POST /api/admin/ver-como/sair` e `POST /api/auth/logout`. Proibido: alvo
root, inativo, o próprio root ou iniciar de dentro de outra visão. Handlers
`createVerComoInicioHandler` / `createVerComoSairHandler` (`@kizuna/core/server`), faixa
`VerComoFaixa` (`client/components/ver-como-faixa`). Migração `0123_ver_como_usuario.sql`: tabela
`auth.impersonacao_log` e RPCs `auth.fn_auth__ver_como_inicio(root, alvo, ip, ua)`,
`auth.fn_auth__ver_como_fim(log_id, motivo)` (só `service_role`); `fn_auth__session_status`
passou a aceitar `p_touch` (leitura sem atualizar último acesso).
