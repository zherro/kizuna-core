export {
  SESSION_COOKIE_NAME,
  signSession,
  verifySession,
  getTokenFromCookies,
  getAuthHeaderFromCookies,
  getServiceAuthHeader,
  getSession,
  sessionCookieOptions,
  maskEmail,
  getDisplayNameFromEmail,
  isValidEmail,
  getDisplayName,
  isConfigError,
  type SessionPayload,
} from './auth';

export {
  VER_COMO_COOKIE_ROOT,
  VER_COMO_TTL,
  VER_COMO_ALLOWLIST,
  ehImpersonada,
  verComoBloqueia,
  mensagemSoLeitura,
} from './ver-como';
export {
  createVerComoInicioHandler,
  createVerComoSairHandler,
  restaurarRoot,
} from './ver-como-handlers';

export {
  createLoginHandler,
  createRegisterHandler,
  createLogoutHandler,
  createMeHandler,
  type LoginRequestBody,
  type RegisterRequestBody,
  type RegisterHandlerOptions,
  type LogoutRequestBody,
} from './auth-handlers';

export {
  createOAuthStartHandler,
  createOAuthCallbackHandler,
  createOAuthOneTapHandlers,
  createAuthProvidersHandler,
} from './oauth-handlers';
export { listEnabledOAuthProviders } from './oauth/providers';
export type { OAuthProvider, OAuthProfile } from './oauth/types';
export { sanitizeReturnTo } from './app-url';
export {
  createOtpRequestHandler,
  createOtpVerifyHandler,
  type OtpRequestBody,
  type OtpVerifyBody,
} from './otp-handlers';
export { registerOtpProvider, isPhoneLoginEnabled, logOtpProvider } from './otp/registry';
export {
  registerPhoneChannel,
  getPhoneChannel,
  resolvePhoneChannels,
  sendMessageWithFallback,
} from './channel/registry';
export { logChannel } from './channel/log';
export {
  createTwilioChannel,
  twilioWhatsAppChannel,
  twilioSmsChannel,
  TWILIO_ENV,
  type TwilioChannel,
  type TwilioChannelOptions,
  type TwilioStatusResult,
  type TwilioTransport,
} from './channel/twilio';
export {
  ERROS_DESTINATARIO,
  memoryAddressBook,
  outraFormaBr,
  twilioSignatureOk,
  type WhatsAppAddressBook,
} from './channel/whatsapp-endereco';
export type {
  PhoneChannel,
  ChannelCapability,
  ChannelMessage,
  ChannelMessageInput,
  ChannelSendResult,
} from './channel/types';
export {
  createSetPasswordHandler,
  MIN_PASSWORD_LENGTH,
  type SetPasswordRequestBody,
} from './password-set';
export { issueSessionFromLoginResult, type IssuedSession } from './session-issue';
export {
  hasServiceAccess,
  serviceTable,
  serviceRpc,
  serviceDb,
  ServiceUnavailableError,
  type ServiceDb,
} from './service-db';
export { deleteAccount } from './account/delete-account';
export { forgetSessionStatus } from './account/session-revocation';
export {
  createDeleteAccountHandler,
  RECENT_LOGIN_MAX_AGE_SEC,
} from './account/delete-account-handler';
export {
  parseLocationConfig,
  listLocationCities,
  resolveLocation,
  type LocationConfig,
  type LocationCityItem,
  type ResolvedLocation,
} from './location';
export { createRouteHandler, type RouteHandlerOptions } from './location/route-handler';
export { searchAddress, photonToPlaces, type AddressPlace } from './location/address-search';
export type { OtpProvider, OtpPayload, OtpSendResult, OtpConfig, OtpPurpose } from './otp/types';
export { normalizeBrMobile, maskPhone } from './otp/phone';
export {
  getAccountFacts,
  getAccountStatus,
  getAccountLevelView,
  canDoServer,
  createAccountLevelHandler,
  usesListings,
  type AccountLevelsSetup,
  type AccountLevelView,
} from './account-levels';
export { RequireLevel } from './require-level';

export {
  listResource,
  createResource,
  getResourceById,
  updateResource,
  deleteResource,
  serverFetchResource,
  loadPublicResourceSeed,
  isRpcResource,
  executeRpcResource,
  PUBLIC_LISTS_TAG,
} from './postgrest-crud';

export { pgrstTable, pgrstRpc } from './postrest/conn';
export { isOnboardingCompletedServer } from './onboarding';
export {
  getStorageService,
  fileContentSizeFromRequest,
  storageContentHeaders,
  isBlockedUpload,
  type FileContentSize,
} from './storage-service';
export { handleSearchChat } from './search';
export {
  apiError,
  exposeErrorDetails,
  isAppRaisedPgError,
  publicPgError,
  GENERIC_PG_ERROR_MESSAGE,
  type PublicPgError,
} from './api-error';
export { isCaptchaEnabled, verifyCaptcha, type VerifyCaptchaResult } from './captcha';
// `sendEmail` / `EmailTemplate` are NOT re-exported here on purpose — import them from
// `@kizuna/core/server/email` so a project that doesn't send email never pulls `nodemailer`.
export type { PermissionMap } from '../types/auth';

export { checkKizunaEnv, type EnvCheck, type MissingEnv } from '../lib/env-guard';

export {
  checkLockout,
  recordLoginFailure,
  clearLoginFailures,
  LOCKOUT_TIERS_ENV,
} from './login-lockout';

export {
  getSeoSitemapCacheSeconds,
  SEO_SITEMAP_CACHE_ENV,
  getSeoSitemapPageSize,
  SEO_SITEMAP_PAGE_SIZE_ENV,
} from './seo-config';

export {
  absoluteUrl,
  buildMetadata,
  jsonLdScript,
  serviceJsonLd,
  breadcrumbJsonLd,
  stripHtml,
  type SeoSite,
  type SeoContext,
} from './seo/build';

export {
  loadServiceDetail,
  type ServiceDetailData,
  type ProviderProfile,
  type ServiceExtraFields,
  type RelatedResult,
  type ServiceTagRailResult,
  MAX_DETAIL_TAG_RAILS,
} from './services/service-detail-data';
export { fetchServiceSiblings, type ServiceSibling } from './services/service-siblings';
export {
  loadCategoryRail,
  DEFAULT_CATEGORY_RAIL_LIMIT,
  type CategoryRailData,
  type CategoryRailTarget,
} from './services/category-rail-data';
export {
  loadBrowseRails,
  BROWSE_RAILS_TAG,
  type LoadBrowseRailsOptions,
} from './services/browse-rails-data';
export {
  loadTodayFeed,
  localDayKey,
  startsOnDay,
  TODAY_TIME_ZONE,
  DEFAULT_TODAY_LIMIT,
  type TodaySection,
  type TodaySectionConfig,
  type LoadTodayFeedOptions,
} from './services/today-feed-data';
export {
  loadServicesByTags,
  buildTagSearchParams,
  type ServiceTagRailData,
  type LoadServicesByTagsOptions,
} from './services/tag-rail-data';
export { createContactHandler } from './tickets/contact-handler';
export {
  createAnalyticsPageViewHandler,
  type AnalyticsPageViewHandlerOptions,
  createAnalyticsTrackHandler,
  lookupIpRegion,
  revealAnalyticsIp,
  type AnalyticsTrackHandlerOptions,
  type IpRegion,
} from './analytics';
export {
  createContactTicket,
  validateContactInput,
  type ContactInput,
} from './tickets/contact-ticket';

export { sealToken, openToken, generateAppEncryptionKey, encryptValue, decryptValue, hmacValue } from './app-crypto';
export {
  createEmailCodeRequestHandler,
  resolveEmailVerificationCode,
  buildEmailVerificationEmail,
  buildEmailVerificationUrl,
  EMAIL_VERIFY_PURPOSE,
} from './email-verification';
export type { EmailCodeRequestOptions, EmailVerificationEmailInput } from './email-verification';

export * from './marketing';
