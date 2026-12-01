export {
  bootstrapSystemTables,
  isSystemTablesSyncedTableName,
  loadWebsocketsSystemState,
  syncSystemTables,
  SYSTEM_TABLE_NAMES,
  type PolicyRuleDefinition,
  type SystemApiTokenRow,
  type SystemEmailRow,
  type SystemFileRow,
  type SystemPolicyRow,
  type SystemRoleRow,
  type SystemSettingsRow,
  type SystemTableName,
  type SystemTableRow,
  type SystemUserRow,
  type WebsocketsSystemState,
} from './system-tables.js';

export { hashPassword, verifyPassword } from './password-hash.js';

export {
  signAccessToken,
  verifyAccessToken,
  type AccessTokenClaims,
  type VerifiedAccessToken,
} from './jwt.js';

export {
  createDatabasePolicyProvider,
  createJwtAuthResolver,
  type DatabasePolicyProvider,
  type DatabasePolicyProviderOptions,
} from './db-policy-provider.js';

export {
  API_TOKEN_PREFIX,
  createAuthService,
  createPasswordSignInProvider,
  PasswordSignInProvider,
  sha256Hex,
  type AuthService,
  type AuthServiceOptions,
  type AuthTriggerEvent,
  type LoginResult,
  type MintApiTokenInput,
  type MintApiTokenResult,
  type RefreshResult,
  type SignInProvider,
  type VerifiedUser,
} from './auth-service.js';
