export {
  bootstrapSystemTables,
  SYSTEM_TABLE_NAMES,
  type PolicyRuleDefinition,
  type SystemApiTokenRow,
  type SystemFileRow,
  type SystemPolicyRow,
  type SystemRoleRow,
  type SystemTableName,
  type SystemUserRow,
} from './system-tables.js';

export { hashPassword, verifyPassword } from './password-hash.js';

export { signAccessToken, verifyAccessToken, type VerifiedAccessToken } from './jwt.js';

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
  type LoginResult,
  type MintApiTokenInput,
  type MintApiTokenResult,
  type RefreshResult,
  type SignInProvider,
  type VerifiedUser,
} from './auth-service.js';
