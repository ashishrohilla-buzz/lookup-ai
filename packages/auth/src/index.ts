import { type Brand, type IntegrationProvider } from '@lookup-ai/shared';

/**
 * =============================================================================
 * @lookup-ai/auth — authentication & authorisation contracts
 * =============================================================================
 * ⚠️  PHASE 0 CONTAINS NO IMPLEMENTATION, AND THAT IS DELIBERATE.
 *
 *   There is no token signing, no password hashing, no session store and no
 *   OAuth flow in this package yet. Half-built authentication is worse than
 *   none: it gets imported, trusted, and then quietly ships. Phase 2 delivers
 *   the implementation as one reviewable, testable change.
 *
 * WHAT PHASE 0 DOES DELIVER
 *   The vocabulary every later phase must agree on — identity, roles,
 *   permissions and the shape of a third-party credential. Getting these names
 *   right now is what stops nine connectors from inventing nine different token
 *   stores.
 *
 * SECURITY DECISIONS ALREADY ENCODED HERE
 *   * Roles are coarse; PERMISSIONS are what code checks. Checking a role at a
 *     call site (`if (role === 'admin')`) is how privilege logic becomes
 *     un-auditable and impossible to change.
 *   * Access tokens are short-lived and stateless; refresh tokens are
 *     long-lived, stored, and revocable. Revocation is impossible otherwise.
 *   * Third-party OAuth tokens are ENCRYPTED AT REST and never leave the server.
 *     A leaked connector token exposes a customer's analytics and repositories.
 * =============================================================================
 */

// -----------------------------------------------------------------------------
// Identity
// -----------------------------------------------------------------------------

/** Branded so a `UserId` can never be passed where an `OrganisationId` is
 *  expected — a mix-up that would be a cross-tenant data leak. */
export type UserId = Brand<string, 'UserId'>;

/** Tenant boundary. Every query in the system is scoped by this. */
export type OrganisationId = Brand<string, 'OrganisationId'>;

/** Opaque session identifier. Never derived from user data. */
export type SessionId = Brand<string, 'SessionId'>;

// -----------------------------------------------------------------------------
// Authorisation model (RBAC)
// -----------------------------------------------------------------------------

/**
 * Coarse-grained roles, ordered from most to least privileged.
 *
 * Roles exist to be *granted*, not to be *checked*. Code always asks about a
 * permission; the mapping from role to permissions lives in one place (Phase 2)
 * so an authorisation change is a single diff a reviewer can reason about.
 */
export const ROLES = ['owner', 'admin', 'editor', 'analyst', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

/**
 * Fine-grained permissions, named `<resource>:<action>`.
 *
 * The literal union is what makes authorisation type-safe: a typo'd permission
 * string is a compile error rather than a check that silently never passes —
 * historically one of the most dangerous classes of security bug.
 */
export const PERMISSIONS = [
  'project:read',
  'project:write',
  'project:delete',
  'integration:read',
  'integration:connect',
  'integration:disconnect',
  'report:read',
  'report:export',
  'ai:invoke',
  'member:invite',
  'member:remove',
  'billing:manage',
  'audit-log:read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

// -----------------------------------------------------------------------------
// Authenticated principal
// -----------------------------------------------------------------------------

/**
 * The authenticated caller, as resolved from a verified token.
 *
 * Deliberately contains NO credential material: once a token is verified, the
 * token itself must not be carried around, because anything carried gets logged
 * eventually.
 */
export interface AuthenticatedUser {
  readonly id: UserId;
  readonly organisationId: OrganisationId;
  readonly email: string;
  readonly role: Role;
  /** Resolved from the role at authentication time, so downstream code performs
   *  a set membership test instead of re-deriving policy on every request. */
  readonly permissions: readonly Permission[];
}

/**
 * JWT access-token payload.
 *
 * Field names follow RFC 7519 registered claims (`sub`, `iat`, `exp`, ...)
 * rather than inventing our own: standard claims are what let any library, gateway
 * or sidecar validate the token without custom code.
 */
export interface AccessTokenPayload {
  /** Subject — the user id. */
  readonly sub: string;
  /** Tenant scope. Custom claim, namespaced to avoid collision with registered ones. */
  readonly org: string;
  readonly role: Role;
  /** Issued-at, seconds since epoch. */
  readonly iat: number;
  /** Expiry, seconds since epoch. Short-lived by design (minutes, not days). */
  readonly exp: number;
  /** Token id, so a specific token can be identified in an audit log. */
  readonly jti: string;
}

/**
 * A persisted refresh token.
 *
 * Stored HASHED, never in plaintext: the database is the exact place an attacker
 * looks, and a plaintext refresh token there is a permanent account takeover.
 * `rotatedFrom` implements refresh-token rotation with reuse detection — if a
 * token that was already rotated is presented again, the whole family is revoked
 * because it means the token was stolen.
 */
export interface RefreshTokenRecord {
  readonly id: SessionId;
  readonly userId: UserId;
  readonly tokenHash: string;
  readonly expiresAt: string;
  readonly revokedAt?: string;
  readonly rotatedFrom?: SessionId;
  /** Captured for anomaly detection ("this session moved continents"). */
  readonly userAgent?: string;
  readonly ipAddress?: string;
}

// -----------------------------------------------------------------------------
// Third-party credentials (connectors)
// -----------------------------------------------------------------------------

/**
 * An OAuth credential for one external provider, for one organisation.
 *
 * One shape for all nine providers — WordPress, GitHub, Jira, GA4, Search
 * Console, Clarity, Semrush and both calendars — so token storage, refresh and
 * revocation are implemented once rather than per vendor.
 */
export interface IntegrationCredential {
  readonly provider: IntegrationProvider;
  readonly organisationId: OrganisationId;
  /** Ciphertext, not the token. Encrypted with `SecurityConfig.encryptionKey`
   *  (AES-256-GCM) before it is written, and decrypted only in the adapter that
   *  is about to make the outbound call. */
  readonly encryptedAccessToken: string;
  readonly encryptedRefreshToken?: string;
  /** Absolute expiry so a proactive refresh can be scheduled instead of
   *  discovering expiry through a failed customer-facing request. */
  readonly expiresAt?: string;
  /** Scopes actually granted — often narrower than what was requested, and the
   *  difference is what makes a feature mysteriously return 403. */
  readonly scopes: readonly string[];
  /** Provider's own account identifier, for reconnect and audit flows. */
  readonly externalAccountId?: string;
}

/**
 * Authentication port. Phase 2 provides the implementation; the API depends on
 * this interface so its use cases can be tested with an in-memory fake instead
 * of a real token service.
 */
export interface AuthenticationService {
  /** Verifies a bearer token and resolves the caller, or rejects. Never returns
   *  a partially-trusted result: the caller is authenticated or it is not. */
  readonly verifyAccessToken: (token: string) => Promise<AuthenticatedUser>;
  /** Exchanges a refresh token for a new pair, rotating the refresh token. */
  readonly rotateRefreshToken: (
    refreshToken: string,
  ) => Promise<{ readonly accessToken: string; readonly refreshToken: string }>;
  /** Revokes a session immediately (logout, password change, admin action). */
  readonly revokeSession: (sessionId: SessionId) => Promise<void>;
}

/**
 * Authorisation port — the only sanctioned way to ask "may this caller do this?".
 *
 * Kept separate from `AuthenticationService` (who you are vs. what you may do)
 * because the two change for entirely different reasons: identity providers
 * change rarely, permission policy changes with every feature.
 */
export interface AuthorisationService {
  readonly can: (user: AuthenticatedUser, permission: Permission) => boolean;
  /** Throws (rather than returning false) so a missing check cannot be silently
   *  ignored by a caller that forgot to inspect the return value. */
  readonly assertCan: (user: AuthenticatedUser, permission: Permission) => void;
}
