# kizuna-core

Reusable core for new projects: auth (JWT + RBAC), multi-tenancy, a generic PostgREST resource
layer, a JSON-driven screen-engine, and a UI kit. Genuinely independent of any one app — no
project-specific env var names, no app-specific imports. `sql/` + `plugins/` is the DB side;
`src/` is the TS side. Consumed via a tsconfig path alias (`@kizuna/core/*`), not an npm package.

## CLI + template/ (starter)

O core não é só biblioteca: ele carrega a **casca base** de um app Next.js e um **CLI Node** que
a materializa num projeto e mantém projeto ↔ core alinhados. Ver **`docs/comecando/cli.md`**.

- `VERSION` — string semver única (hoje `0.5.0`); sinal do version-gate. Bumpa só em mudança
  relevante pro consumidor (`template/`, shell de plugin, migration nova, API pública). `git log`
  é o changelog — sem `CHANGELOG`.
- `cli/` — `index.mjs` (dispatcher) + `commands/{install,update,sync,lock,check,adopt,plugin,db,token}.mjs`
  - `lib/*.mjs`. Zero deps, ESM, Node ≥ 20. Testes: `npx vitest run cli/`.
- `template/` — `kizuna.manifest.json` (~100 paths em 3 modos — `managed` / `seed` / `install` —
  + `merge` do `package.json`) + os arquivos da casca base. A casca genérica inteira vive aqui:
  login/cadastro, home, páginas por cidade (`[cidade]`), detalhe de anúncio, painel (home,
  métricas, onboarding, root/security, revisão por IA), rotas de API (auth, resources, IA,
  storage, location, onboarding…). O projeto consumidor só guarda o que é dele (seeds editados,
  arquivos `install` — imagens, artes, páginas de conteúdo — e os pacotes próprios).
- `plugins/<n>/shell/` — fragmento de casca por plugin (rotas limpas + registry): hoje
  `agenda`, `location`, `onboarding`, `pages`, `search`, `services`, `storage`, `swipe`,
  `tickets`, `weather`.
- `kizuna.lock` (no projeto consumidor, não aqui) — hashes + versões do que foi instalado.

## Docs

- `docs/comecando/cli.md` — o CLI (`install`/`update`/`sync`/`plugin`/`lock`/`check`/`adopt`/`db`), o `kizuna.lock`, managed/seed/install/merge, regra de bump do `VERSION`.
- `docs/arquitetura/README.md` — folder layout, `ResourceConfig`/`ScreenConfig` split, context refs.
- `docs/arquitetura/auth.md` — JWT/session, login/register/logout, `is_root`, RBAC, route protection (proxy).
- `docs/plugins/README.md` — what a plugin is, the plugins that exist today, how to activate them.
- `docs/interface/componentes.md` — map of `ui/`, `ui-better-soft/`, `screen-engine/`, `showcase/`, hooks, providers.
- `docs/arquitetura/schemas.md` — worked examples of `ResourceConfig` and `ScreenConfig`.
- `docs/arquitetura/api.md` — PostgREST layer, the generic `/api/resources/[resource]` route, `ResourceConfig`/`RpcConfig` type, client hooks, error handling.
- `docs/interface/screen-engine.md` — full screen-engine manual (pt): `createScreenPage`, context refs, `ResourceScreen`, `DynamicField`, limits, worked examples.
- `docs/servicos/storage.md` — `getStorageService()`, bytea, `optimizeImageBuffer`, routes, env.
- `docs/arquitetura/utils.md` — `lib/utils`, `api-error-message`, `temporal-global`, BR helpers (UFs, currency mask, CPF/CNPJ).
- `docs/servicos/email.md` — nodemailer transport in the core (`@kizuna/core/server/email` → `sendEmail` / `EmailTemplate`); templates stay in the app.
- `docs/servicos/ai.md` — "no SDK, template fallback" pattern + env.
- `docs/interface/wizard.md` — engine de wizard multi-step (contrato de step, `defineWizard`, persistência read-merge-write, chrome layout-foco, slot de IA).

Índice oficial da documentação: `docs/README.md` (sumário GitBook em `docs/SUMMARY.md`).

## Public API

- `@kizuna/core` → `./types` + `./client`
- `@kizuna/core/types`: `ResourceConfig`, `RpcConfig`, `parseActive`, `makeSlug`, `ScreenBlock`,
  `ScreenConfig`, `ScreenContext`, `ResourceScreenConfig` (+ field variants), `UserSession`,
  `AuthContext`, `LoginCredentials`, `RegisterData`, `AuthResponse`, `PermissionCheck`,
  `PermissionResult`, `PermissionMap`
- `@kizuna/core/client`: `AuthProvider`, `useAuth`, `AuthUser`, `PublicSession`,
  `LoginPageContent`, `RegisterPageContent`, `ProtectedRoute`, `useTable`, `useForm`, `useDelete`,
  `useResourceOptions`, `useToggleActive`
- `@kizuna/core/client/components/screen-engine/*`: `RenderScreen`, `createScreenPage`,
  `ResourceScreen`, `ListBlock`, `PageHeaderBlock`, `DynamicField`, `DynamicStepForm`, `screens/*`,
  `resources/forms`, `resources/form-results`, `resources/pages`, `resources/taxonomy`
  (`resourceTaxonomy` — `categories` / `categories_group` / `subcategories` / `categories_sub_tags`
  - `*_public` read variants; the `taxonomy` plugin owns them, a consuming project just spreads
    `resourceTaxonomy` into its `postgrestResources`), `resources/reviews` (`resourceReviews` —
    `reviews` / `review_tags` / `review_moderation_requests` / `review_moderation_events` /
    `review_stats`; the `reviews` plugin owns them). Registry also has the `review-moderation` block.
    `resources/services` (`resourceServices` — `services` / `service_categories_sub` /
    `service_moderations`; the `services` plugin owns them, writes to `service_moderations` go
    through the `fn_service_moderate` RPC).
    `resources/analytics` (`resourceAnalytics` — `analytics_events`, read-only; `rpcAnalytics` —
    `fn_analytics_track`, public write with optional session; the `analytics` plugin owns them).
    `resources/ai-review` (`resourceAiReview` — `ai_credentials` (sem `key_cipher`) / `ai_prompts` /
    `service_text_revisions` / `ai_review_runs`; `rpcAiReview` — `fn_service_revision_apply` /
    `fn_service_revision_reject`; the `ai_review` plugin owns them).
    `resources/agenda-config` (`resourceAgendaConfig` — `agenda_schedule` / `agenda_schedule_hours` /
    `agenda_booking_preferences` / `agenda_notification_preferences`; the `agenda` plugin v1.1.0 owns
    them, a consuming project spreads `resourceAgendaConfig` into its `postgrestResources`).
- `@kizuna/core/client/components/agenda-config/*`: `AgendaConfigPage` (tenant agenda
  configuration screen — schedule list + booking rules + notification preferences; `timezone?`
  = zone given to new schedules, default `America/Sao_Paulo`),
  `useAgendaSchedules`, `ScheduleSheet`, `ScheduleForm`, `ScheduleCard`, `SchedulesEmptyState`,
  and pure helpers `summarizeSchedule` / `suggestScheduleName` / `validateSchedule` /
  `crossesMidnight` / `hmToMinutes`. Backed by the `agenda` plugin v1.1.0.
- `@kizuna/core/client/components/form-builder/*`: `FormBuilder`, `FormRenderer`, `FieldEditor`,
  `FormResultViewer`, `validate`, `collectOutput`, `isFieldVisible`, `evalVisibleWhen`, plus the
  schema model types (`FormSchema`, `FormField`, `FieldType`, `VisibleWhen`, `OptionsSource`,
  `createField`, `FIELD_TYPE_LABELS`, `DEFAULT_GRID`, …). Engine only — persistence is the `forms` plugin.
- `@kizuna/core/client/components/forms/*`: `FormsAdmin`, `FormResultsPanel`, `DynamicFormStep`
  (`DynamicFormStepHandle`), `useFormAnswers`. Backed by the `forms` plugin
  (`public.forms` / `public.form_results` / `fn_form_result_upsert`).
- `@kizuna/core/client/components/pages/*`: `PageView` (server component), `PagesAdmin`,
  `DEFAULT_RESERVED_SLUGS`, `isReservedSlug`, `slugify`. Backed by the `pages` plugin (`public.pages`,
  - `0002_pages_seed.sql` project-neutral default pages: `sobre` / `quem-somos` / `termos-de-uso`).
- `@kizuna/core/client/components/reviews/*`: `RatingInput`, `RatingDisplay`, `ReviewTags`,
  `ReviewSummary`, `ReviewCard`, `ReviewList`, `ReviewModal`, `ReviewModerationRequestModal`,
  `ReviewModerationTable`; hooks `useReviewStats` / `useReviewList` / `useReviewTags` / `useMyReview`
  - `submitReview` / `requestModeration` / `moderateReview` / `coerceReview`; types `ReviewView`,
    `ReviewStats`, `ReviewTagOption`, `ReviewStatus`, `ModerationAction`, `ReviewModerationEvent`,
    … (re-exported from the folder barrel; NOT yet in the `@kizuna/core/types` barrel). Backed by the
    `reviews` plugin (`public.reviews` + 5 sibling tables + `fn_review_*` RPCs, incl.
    `fn_review_moderate`). The `services` wizard writes moderation decisions through the
    `fn_service_moderate` RPC (see `docs/plugins/README.md`).
- `@kizuna/core/client/components/wizard/*`: `Wizard`, `defineWizard`, `useWizardState`,
  `resolveSteps`, `applyAssistPatch`, `createResourcePersister`, `WizardShell`,
  `WizardScrollShell`, `WizardLayoutToggle`, `useWizardLayout`, `WizardLayoutContext`,
  `layoutStorageKey` / `readStoredLayout` / `writeStoredLayout` / `isWizardLayout` /
  `WIZARD_LAYOUTS`, plus the contract types `WizardStep`, `WizardStepProps`,
  `WizardStepContext`, `WizardConfig`, `WizardMode`, `WizardEntities`, `WizardAssistant`,
  `WizardLayout`. Conversational Naví (additive, beside the frozen `WizardAssistant`):
  `useWizardConversation`, `WizardConversationView`, `NaviLayer`, `NaviDock`, `NaviPanel`,
  `NaviComposer`, `NaviIcon`, `WizardHeaderPortal` + types `WizardConversation*` —
  `<Wizard conversation={…}>` renders a persistent, step-by-step interview layer (scroll-following
  dock + side/full-screen panel + accordion for answered steps) that fills fields and drives the
  advance. Generic config-driven multi-step engine against ONE PostgREST resource
  (read-merge-write persistence, optional AI slot). Two step layouts via the `Wizard` prop
  `variant?: 'stepper' | 'scroll'` — the classic layout-foco stepper and an immersive vertical
  questionnaire; the header toggle switches them live (create only) and the choice is remembered
  per resource in `localStorage`. Domain-agnostic — see `docs/interface/wizard.md`.
- `@kizuna/core/client/components/panel-shell`: `PanelShellBase` gained `fullBleedHeaderExtra`
  (right-of-header slot) + the `#wz-header-slot` portal target; the full-bleed header now carries
  the nav ("Menu" button → drawer) so a wizard route needs no second header.
- `@kizuna/core/client/components/services/*`: `ServiceConfigSummary`; from `service-type`
  `defaultPriceUnitForCategory`, `SERVICE_PRICE_UNIT_OPTIONS`, `ServiceWizardState`
  (+ `SERVICE_WIZARD_INITIAL_STATE`), `ServiceRecord`; from `service-labels`
  `SERVICE_STATUS_LABEL` / `SERVICE_LOCATION_LABEL` / `PRICE_UNIT_LABEL` (rótulos dos enums do
  plugin `services`); from `service-helpers` `coverImage` / `formatServicePrice` / `fileUrl`.
  `wizard-steps/*` exports `SERVICE_WIZARD_STEPS` — the ready-made 8-step registry for the
  services wizard (`start` / `category` / `location` / `price` / `images` / `description` /
  `dynamic-form` / `moderation`; `images` renders `ImageGalleryManager`). Backed by the
  `services` plugin.
- `@kizuna/core/client/components/storage/*`: `ImageGalleryManager` (+ `ImageGalleryManagerProps`)
  — client image gallery: upload (`POST /api/storage/files`, `purpose` field), preview
  (`/api/storage/files/{id}/content`), remove. `onPersist` required
  (`(referenceId, nextIds) => Promise<ids>`, returns the saved-id list). See `docs/servicos/storage.md`.
- `@kizuna/core/client/components/showcase/*`: `ShowcaseShell`, `ShowcaseSectionPage`,
  `showcase-sections` (`SHOWCASE_SECTIONS`, `DEFAULT_SHOWCASE_SECTION`, `normalizeShowcaseSection`)
- `@kizuna/core/client/components/account-levels`: `AccountLevelsPanel`, `LevelGateProvider`,
  `useLevelGate`, `LevelUpDialog`, `useAccountLevel`, `fetchAccountLevel`
- `@kizuna/core/client/components/auth/social-login-buttons` (`SocialLoginButtons`) and
  `auth/phone-login-form` (`PhoneLoginForm`, `purpose: 'login' | 'verify_phone'`) — already
  rendered by `LoginForm`/`RegisterForm`
- `@kizuna/core/shared/account-levels`: `parseAccountLevelsConfig`, `defineCapabilities`,
  `computeAccountStatus`, `canDo`, `REQUIREMENTS`, `REQUIREMENT_IDS`
- `@kizuna/core/client/components/ui/*` and `ui-better-soft/*` — see `docs/interface/componentes.md`
- `@kizuna/core/server`: `SESSION_COOKIE_NAME`, `signSession`, `verifySession`,
  `getTokenFromCookies`, `getAuthHeaderFromCookies`, `getServiceAuthHeader`, `getSession`,
  `maskEmail`, `getDisplayNameFromEmail`, `isValidEmail`, `getDisplayName`, `isConfigError`,
  `createLoginHandler`, `createRegisterHandler`, `createLogoutHandler`, `pgrstTable`, `pgrstRpc`,
  `getStorageService`, `apiError`, `PermissionMap`, `isOnboardingCompletedServer`,
  `checkKizunaEnv`, `EnvCheck`, `MissingEnv`, `checkLockout`, `recordLoginFailure`,
  `clearLoginFailures`, `LOCKOUT_TIERS_ENV`, `isCaptchaEnabled`, `verifyCaptcha`,
  `VerifyCaptchaResult`, `getSeoSitemapCacheSeconds`, `SEO_SITEMAP_CACHE_ENV`,
  `sessionCookieOptions`, `sanitizeReturnTo`,
  `createOAuthStartHandler`, `createOAuthCallbackHandler`, `createAuthProvidersHandler`,
  `listEnabledOAuthProviders`, `OAuthProvider`, `OAuthProfile` (login Google — `sql/0113`),
  `createOtpRequestHandler`, `createOtpVerifyHandler`, `registerOtpProvider`,
  `isPhoneLoginEnabled`, `logOtpProvider`, `normalizeBrMobile`, `maskPhone`, `OtpProvider`,
  `OtpPayload`, `OtpSendResult`, `OtpConfig`, `OtpPurpose` (login por telefone — `sql/0114`;
  propósito `signup` — `sql/0121`), `registerPhoneChannel`, `getPhoneChannel`,
  `resolvePhoneChannels`, `sendMessageWithFallback`, `logChannel`, `createTwilioChannel`,
  `twilioWhatsAppChannel`, `twilioSmsChannel`, `TWILIO_ENV`, `PhoneChannel`, `ChannelMessage`,
  `ChannelMessageInput`, `ChannelSendResult`, `ChannelCapability` (canais de celular: código e
  avisos por WhatsApp/SMS, motores `log`/`twilio-*` por nome na config —
  `docs/servicos/canais-celular.md`), `createSetPasswordHandler`, `MIN_PASSWORD_LENGTH`,
  `SetPasswordRequestBody` (criar/trocar senha da conta logada — `sql/0121`),
  `issueSessionFromLoginResult`, `IssuedSession` (abre sessão a partir do jsonb de
  `fun_auth__build_login_result` — cadastro próprio do projeto),
  `getAccountFacts`, `getAccountStatus`, `canDoServer`, `createAccountLevelHandler`,
  `AccountLevelsSetup` (níveis de conta — `sql/0115`, ver `docs/arquitetura/niveis-de-conta.md`),
  `getSeoSitemapPageSize`, `SEO_SITEMAP_PAGE_SIZE_ENV` (SEO — `server/seo-config.ts`, env
  `SEO_SITEMAP_CACHE`/`SEO_SITEMAP_PAGE_SIZE`, TTL e teto de itens do `sitemap.ts` do projeto
  consumidor)
- `@kizuna/core/server/email`: `sendEmail`, `EmailTemplate` — nodemailer transport. Its own
  subpath (NOT in the `./server` barrel) so a project that doesn't send email never pulls
  `nodemailer` (an optional peer dep). Templates are pure builders in the consuming app.
- `@kizuna/core/server/password-reset`: `createForgotPasswordHandler`,
  `createResetPasswordHandler`, `buildPasswordResetEmail`, `ForgotPasswordOptions`,
  `PasswordResetEmailInput` — "esqueci minha senha" (`sql/0112_password_reset.sql`, envs
  `APP_URL`/`APP_NAME`/`PASSWORD_RESET_TTL_MINUTES`). See `docs/comecando/recuperar-senha.md`.
- `@kizuna/core/client`: `ForgotPasswordPageContent`, `ResetPasswordPageContent`
  (`/esqueci-senha`, `/redefinir-senha`); `LoginPageContent` ganhou `forgotPasswordHref`.
  `LoginForm`/`LoginPageContent` ganharam `loginIdentifier` (aceitar matrícula etc. além do e-mail;
  tipo `LoginIdentifier`, função `isValidLoginIdentifier` em `auth/login-form`).
- `@kizuna/core/server/ai/*`: `runSkill`, `registerSkill`, `getSkill`, `listSkillContexts`,
  `AiSkill`, `AiSkillContext`, `AiProvider` (+ `AiStructuredRequest`), `resolveProvider`,
  `AiUnavailableError`, `classifyAiError`, `isRecoverableAiError`, `checkRateLimit`,
  `readSystemConfig`. Server-only mechanism for the `ai_assistant` plugin — provider abstraction
  (`GeminiProvider` real; `openai`/`claude` = `NotImplementedProvider`), `runSkill` orchestrator
  (context toggle + rate limit + graceful degradation via `AiUnavailableError` → route returns
  503 `{ fallback, reason }`). Skills live in the consuming app.
  `setSkillRunner(runner | null)`: the app replaces the `runSkill` pipeline with its own (vendor, limits, log).
- `@kizuna/core/client/components/ai-assistant`: `AiAssistantConfigPage` (+ `AiAssistantConfigPageProps`,
  `AiAssistantConfigValue`) — provider/model/contexts config form; core does NOT touch
  `system_config`, takes `value` + `onSave` by prop.
- `@kizuna/core/client/hooks/use-ai-degradation`: `useAiDegradation(contextKey)` →
  `{ status: 'ready'|'degraded'|'unavailable', report, retry, reset }` — sticky per-session
  degradation state machine.
- `@kizuna/core/shared/ai-error`: `classifyAiError`, `AiUnavailableReason` — isomorphic
  (server + client) AI error classifier.
- `@kizuna/core/server/content`: `defineCollection`, `loadEntries`, `getEntry`, `isValidSlug`,
  `parseFrontmatter`, `FrontmatterError` + types `CollectionDef`, `FieldDef`, `FieldValue`, `Entry`,
  `EntryData`, `EntryError`, `LoadOptions`, `LoadResult` — coleção de artigos em Markdown
  (frontmatter validado, fotos ao lado). See `docs/arquitetura/modelo-de-conteudo.md`.
- `@kizuna/core/shared/maps`: `directionsLinks`, `distanceKm`, `formatDistanceKm`, `osmEmbedUrl`,
  `osmViewUrl` + types `LatLng`, `DirectionsInput`, `DirectionsLinks` — pure, no API key.
- `@kizuna/core/client/hooks/use-current-position`: `useCurrentPosition()` →
  `{ status: 'idle'|'asking'|'granted'|'denied'|'unavailable', position, request }` (+ types
  `PositionStatus`, `CurrentPosition`); position only on `request()`, in memory only.
- `@kizuna/core/client/lib/ao-sair`: `registrarAoSair({ podeSair?, limpar? })` — gancho chamado por
  `logout()` (segura a saída e/ou apaga o que o app guardou no aparelho); excluir a conta só limpa.
- `@kizuna/core/client/hooks/use-email-code`: `useEmailCode({ requestUrl?, verifyUrl?, onUnauthorized?,
  initiallyVerified? })` → `{ requested, verified, resendIn, sending, verifying, error, request, verify,
  clearError }` (+ `EMAIL_CODE_RESEND_KEY`, `EMAIL_CODE_RESEND_SECONDS`, types `UseEmailCode`,
  `UseEmailCodeOptions`) — lógica da confirmação de e-mail por código (espera de reenvio no
  localStorage), sem visual; `EmailVerificationPage` usa, e o app pode desenhar a sua por cima.
- `@kizuna/core/client/components/content`: `ArticleLayout`, `ArticleHeader` (`formatDateBR`),
  `ArticleBody`, `ArticleCredits`, `FactSheet`, `QuickActions`, `LocationMap`, `DirectionsCard`
  (+ types `ArticleLayoutProps`, `ArticleHeaderProps`, `FactRow`, `QuickAction`, `DirectionsCardProps`).
  Showcase sections: `article-layout`, `article-header`, `article-body`, `article-credits`,
  `fact-sheet`, `quick-actions`, `location-map`, `directions-card`.
- Lógica da casca genérica (importada pelos arquivos do `template/`, caminho profundo):
  `client/components/city/*` (`CityRouteMarker`, `CityInvite`, `CityCookieSync`),
  `server/location/cities` (`loadRoutableCities`, `resolveCitySlug`),
  `client/components/analytics/painel-home` (`PainelHero`, `PainelStats`) e `painel-metricas`
  (`PainelMetricas`), `shared/analytics/metrics` (`METRICS`, `METRIC_GROUPS`, `FEATURED_METRICS`,
  `PERIODS`, `formatMetric`, `SOURCE_LABELS`), `client/components/pages/static-page`
  (`StaticPage`), `client/components/auth/auth-split` (`AuthSplit`), `server/ai/gate`
  (`requireAiRoot`, `jsonError` — gate root das rotas `/api/ai/*`).
- `@kizuna/core/lib/utils`: `cn`, `isShowcaseEnabled`
- `@kizuna/core/lib/temporal-global`: side-effect import, polyfills `globalThis.Temporal`
- `@kizuna/core/lib/api-error-message`: `translateApiErrorMessage` (PostgREST/DB message → pt-BR)
- `@kizuna/core/lib/resource-submit`: `submitResource()` — generic create/update against
  `/api/resources/:resource` with default error/success feedback (wraps `translateApiErrorMessage`)
- `@kizuna/core/lib/ui-tone`: `ThemeTone` + `TONE_BORDER_L` / `TONE_BG` / `TONE_BADGE` /
  `TONE_BADGE_OUTLINE` / `TONE_TEXT` — theme-token-backed semantic row/badge colors for `/painel`
- `@kizuna/core/lib/validate-doc`: `validateCpf`, `validateCnpj`, `validateDocument` (BR CPF/CNPJ)

## Shell components (added Fase A — promoted from foco-total)

- `@kizuna/core/client/components/panel-shell`: `PanelShellBase` (+ `PanelNavGroup`, `PanelNavItem`,
  `PanelNavIcon`, `PanelShellBranding`, `PanelShellBaseProps`). Generic `/painel` chrome — sidebar,
  collapse, mobile drawer, `permResource`/`rootOnly`/`devOnly` gating via `useAuth`, topbar with
  user card + logout. Consumer passes `navGroups`, `branding`, optional `isFullBleedRoute`,
  `renderItemBadge`, `enforcePagePermission`. Consumer keeps its own nav list + any badge fetching.
- `@kizuna/core/client/components/topbar`: `Topbar` — public-site top bar (brand, home/dashboard
  links, `LocationTrigger`, auth actions, theme toggle). Hidden on `/painel`. Labels from
  `useAppPreferences().messages`.
- `@kizuna/core/client/components/preferences-fab`: `PreferencesFab` — floating theme / accent /
  language switcher over the `account_preferences` plugin.
- `@kizuna/core/client/components/login-page` / `register-page`: `LoginPageContent` /
  `RegisterPageContent` are now full working forms (formik + Yup + `useForm`, `POST
/api/auth/{login,register}`, themed `ui/` components). Props: `redirectTo`, `onLoginSuccess` /
  `onRegisterSuccess`, `loginEndpoint` / `registerEndpoint`, `registerHref` / `loginHref` /
  `termsHref`. A consuming project renders them directly inside its own page wrapper.
- `@kizuna/core/server/proxy`: `createKizunaProxy({ protectedPrefixes, authPages, loginPath,
panelPath, sessionCookie })` → a Next 16 `proxy` function. The consumer's `src/proxy.ts` is this
  call plus a static `export const config = { matcher: [...] }`.

## PostgREST layer

`pgrstTable(path, init?, opts?)` / `pgrstRpc(name, body, opts?)` (`server/postrest/conn.ts`) —
thin fetch wrappers, no query-builder abstraction; `path`/`name` build PostgREST's own querystring
filter syntax directly (`?select=...&id=eq.5`). A project's own `ResourceConfig` registry powers
the generic `/api/resources/[resource]` route via `listResource`/`createResource`/
`updateResource`/`deleteResource` (`server/postgrest-crud.ts`).

## SQL side

`sql/0001-0118` (auth schema, RBAC, plugin registry — apply in numeric order), all `SECURITY
DEFINER` functions in `auth` pinning `SET search_path = auth, public`. Recreate the whole thing
from scratch on a scratch DB any time — nothing here targets a live migration history, it's a
from-zero installer (`scripts/install.sh`).

## Open decisions (not core's to make alone)

- When to cut over the legacy jsonb permission tables to the RBAC ones, and what to do with
  `auth.fun_auth__has_permission` (legacy, superseded, still live).
