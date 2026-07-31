# Authentication & Authorisation

**Status:** Authoritative · **Phase:** 1 (spec) → implemented in **Phase 2** · **Last reviewed:** 2026-07-31

Contracts already exist in `@lookup-ai/auth`. **No implementation exists yet, and
that is deliberate** — half-built authentication gets imported, trusted, and then
quietly ships. This document is the specification Phase 2 implements.

Hardening beyond identity is in [`security.md`](./security.md).

---

## 1. Model

Three concerns, kept separate because they change for entirely different reasons.

| Concern            | Question            | Changes when                           |
| ------------------ | ------------------- | -------------------------------------- |
| **Authentication** | Who are you?        | Rarely — an identity provider is added |
| **Authorisation**  | What may you do?    | With **every** feature                 |
| **Tenancy**        | Whose data is this? | Never                                  |

```mermaid
graph LR
    U[User] -->|belongs to many| M[Membership]
    M -->|in one| O[Organisation]
    M -->|carries one| R[Role]
    R -->|maps to many| P[Permission]
    O -->|owns| D[All tenant data]
```

A user may belong to several organisations with a **different role in each** —
essential for agencies managing multiple clients. The role therefore lives on the
membership, not on the user.

### Identifiers

Branded so they cannot be interchanged. A `UserId` passed where an
`OrganisationId` is expected would be a cross-tenant leak; the compiler prevents
it.

```ts
export type UserId = Brand<string, 'UserId'>;
export type OrganisationId = Brand<string, 'OrganisationId'>;
export type SessionId = Brand<string, 'SessionId'>;
```

---

## 2. Roles and permissions

**Roles are granted. Permissions are checked.** This is the load-bearing rule.

```ts
export const ROLES = ['owner', 'admin', 'editor', 'analyst', 'viewer'] as const;
```

| Role      | Intent                                                           |
| --------- | ---------------------------------------------------------------- |
| `owner`   | Billing and organisation lifecycle. Exactly one per organisation |
| `admin`   | Full operational control; manages members and integrations       |
| `editor`  | Creates and publishes content changes                            |
| `analyst` | Reads everything, exports reports, runs AI analysis              |
| `viewer`  | Read-only                                                        |

Permissions are `<resource>:<action>` and form a **literal union**, so a typo is
a compile error rather than a check that silently never passes — historically one
of the most dangerous classes of security bug.

```ts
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
```

### The mapping lives in exactly one place

```ts
// Phase 2 — the ONLY place role→permission policy is expressed.
const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  owner: [...ALL_PERMISSIONS],
  admin: [...ALL_PERMISSIONS.filter((p) => p !== 'billing:manage')],
  editor: [
    'project:read',
    'project:write',
    'integration:read',
    'report:read',
    'report:export',
    'ai:invoke',
  ],
  analyst: ['project:read', 'integration:read', 'report:read', 'report:export', 'ai:invoke'],
  viewer: ['project:read', 'integration:read', 'report:read'],
};
```

```ts
// ✗ un-auditable: policy scattered across call sites
if (user.role === 'admin' || user.role === 'owner') { … }

// ✓ one policy, one place, greppable
authorisation.assertCan(user, 'integration:disconnect');
```

`assertCan` throws rather than returning `false`, so a caller who forgets to
inspect a return value cannot silently skip the check.

---

## 3. Password authentication

| Decision          | Value                                   | Why                                                                                                       |
| ----------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Algorithm         | **Argon2id**                            | Memory-hard; resists GPU and side-channel attacks. Winner of the PHC and the current OWASP recommendation |
| Memory            | 19 MiB minimum                          | OWASP baseline; tune upward against real hardware                                                         |
| Iterations        | 2                                       | Paired with the memory cost above                                                                         |
| Parallelism       | 1                                       |                                                                                                           |
| Salt              | 16 bytes, per password, CSPRNG          |                                                                                                           |
| Minimum length    | 12 characters                           | Length beats composition rules                                                                            |
| Composition rules | **None**                                | They push users to `Password1!` and reduce real entropy                                                   |
| Breach check      | Have I Been Pwned k-anonymity range API | Rejects known-compromised passwords without sending the password                                          |
| Comparison        | Constant-time, via the Argon2 verifier  |                                                                                                           |

Never truncate or pre-hash with a fast hash. Never log the password, even at
`trace`.

### Timing and enumeration

Login must take indistinguishable time and return an identical error whether the
account exists or not:

```ts
// ✗ leaks account existence by both message and timing
const user = await users.findByEmail(email);
if (!user) return fail('No account with that email');
if (!(await verify(user.hash, password))) return fail('Wrong password');

// ✓ same error, and a dummy verify so timing does not diverge
const user = await users.findByEmail(email);
const hash = user?.passwordHash ?? DUMMY_ARGON2_HASH;
const ok = await argon2.verify(hash, password);
if (user === undefined || !ok) return fail(INVALID_CREDENTIALS);
```

---

## 4. Tokens and sessions

Two token types with deliberately opposite properties.

|                     | Access token                               | Refresh token                                          |
| ------------------- | ------------------------------------------ | ------------------------------------------------------ |
| Format              | JWT (`EdDSA`/`Ed25519` or `RS256`)         | Opaque, 32 random bytes, base64url                     |
| Lifetime            | **15 minutes**                             | **30 days**                                            |
| Stored server-side? | No — stateless                             | **Yes, hashed** (SHA-256)                              |
| Revocable?          | No (short life is the mitigation)          | **Yes**                                                |
| Sent on             | Every API request, `Authorization: Bearer` | Only the refresh endpoint                              |
| Browser storage     | In memory                                  | `HttpOnly` `Secure` `SameSite=Lax` cookie, path-scoped |

Access tokens are stateless so the API scales without a session lookup per
request; the 15-minute window bounds the damage. Refresh tokens are stateful
because **revocation is otherwise impossible** — and revocation on logout,
password change or suspected compromise is mandatory.

Refresh tokens are stored **hashed**: the database is exactly where an attacker
looks, and a plaintext refresh token there is permanent account takeover.

### Access token claims

Registered claims per RFC 7519 — standard names mean any gateway or sidecar can
validate without custom code.

```jsonc
{
  "iss": "https://api.lookup-ai.example",
  "aud": "lookup-ai-api",
  "sub": "usr_01H…", // UserId
  "org": "org_01H…", // tenant scope (custom, namespaced)
  "role": "editor",
  "iat": 1785484800,
  "exp": 1785485700,
  "jti": "tok_01H…", // identifies this token in the audit log
}
```

Never put permissions in the token: the list is long, and a permission change
must take effect immediately rather than after expiry. Resolve permissions from
the role at verification time.

### Rotation with reuse detection

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant DB as Session store

    C->>A: POST /v1/auth/refresh (token R1)
    A->>DB: Look up hash(R1)
    alt R1 valid and unused
        A->>DB: Mark R1 rotated → R2
        A-->>C: New access + refresh (R2)
    else R1 already rotated (replay)
        A->>DB: REVOKE THE ENTIRE TOKEN FAMILY
        A-->>C: 401
        Note over A,DB: Reuse means the token was stolen.<br/>Both parties are logged out. Audit-logged.
    end
```

`rotatedFrom` on `RefreshTokenRecord` makes the family traversable. Presenting an
already-rotated token is proof of theft — the only safe response is to revoke the
whole chain, not just that token.

---

## 5. Dashboard session handling

| Concern                 | Decision                                                                                 |
| ----------------------- | ---------------------------------------------------------------------------------------- |
| Where the session lives | `HttpOnly` cookie, read by Server Components — never in `localStorage`                   |
| Why not `localStorage`  | Any XSS reads it. `HttpOnly` is the one control JavaScript cannot bypass                 |
| Route protection        | Middleware plus a server-side check in the layout. Middleware alone is not authorisation |
| Refresh                 | Server-side on expiry, transparent to the client                                         |
| Logout                  | Revokes the refresh token server-side **and** clears the cookie                          |
| CSRF                    | `SameSite=Lax` plus an anti-forgery token on cookie-authenticated mutations              |

A client-side redirect is a UX affordance, not a security control: the data
fetch itself must be authorised.

---

## 6. Connector OAuth (third-party credentials)

Distinct from user authentication: here _we_ are the client.

| Control           | Rule                                                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Flow              | Authorisation Code **with PKCE**, always — even for confidential clients                                                                                                  |
| `state`           | Random, single-use, bound to the session, verified on callback. Missing `state` verification is a CSRF hole that grants an attacker's account access to a victim's tenant |
| Scopes            | Incremental and minimal — request only what the feature being enabled needs                                                                                               |
| Token storage     | AES-256-GCM at rest, AAD-bound to tenant + provider ([`security.md`](./security.md#4-encryption-of-connector-credentials))                                                |
| Refresh           | **Proactive**, scheduled before expiry — never discovered through a customer-facing failure                                                                               |
| Revocation        | Call the provider's revoke endpoint on disconnect, then delete locally                                                                                                    |
| Failure semantics | A revoked grant surfaces as `needs-reauthorisation`, not a stack trace ([`connectors.md`](./connectors.md))                                                               |

Scope creep is the most common mistake: requesting `repo` when `public_repo`
suffices makes a token far more dangerous, and enterprise customers refuse to
grant it.

---

## 7. Multi-factor and enterprise SSO

| Feature             | Phase   | Notes                                                                           |
| ------------------- | ------- | ------------------------------------------------------------------------------- |
| TOTP MFA            | 2       | RFC 6238; encrypted secret; single-use recovery codes; **required for `owner`** |
| WebAuthn / passkeys | Post-20 | Phishing-resistant; the direction of travel                                     |
| SAML 2.0 / OIDC SSO | 20      | Enterprise requirement; per-organisation IdP config                             |
| SCIM provisioning   | Post-20 | Follows SSO                                                                     |

When SSO is enabled for an organisation, password login must be **disabled** for
its members — otherwise SSO is bypassable and the enterprise control is theatre.

---

## 8. Ports Phase 2 implements

Already defined in `@lookup-ai/auth`, so the API depends on interfaces and its use
cases can be tested with in-memory fakes.

```ts
export interface AuthenticationService {
  readonly verifyAccessToken: (token: string) => Promise<AuthenticatedUser>;
  readonly rotateRefreshToken: (refreshToken: string) => Promise<{
    readonly accessToken: string;
    readonly refreshToken: string;
  }>;
  readonly revokeSession: (sessionId: SessionId) => Promise<void>;
}

export interface AuthorisationService {
  readonly can: (user: AuthenticatedUser, permission: Permission) => boolean;
  readonly assertCan: (user: AuthenticatedUser, permission: Permission) => void;
}
```

`AuthenticatedUser` deliberately carries **no credential material**. Once a token
is verified the token itself must not be passed around — anything carried gets
logged eventually.

---

## 9. Endpoints (Phase 2)

| Method | Path                              | Auth           | Notes                                                         |
| ------ | --------------------------------- | -------------- | ------------------------------------------------------------- |
| `POST` | `/v1/auth/register`               | none           | Rate-limited; email verification required                     |
| `POST` | `/v1/auth/login`                  | none           | Rate-limited per IP **and** per account                       |
| `POST` | `/v1/auth/refresh`                | refresh cookie | Rotates; detects reuse                                        |
| `POST` | `/v1/auth/logout`                 | access         | Revokes server-side                                           |
| `POST` | `/v1/auth/logout-all`             | access         | Revokes every session for the user                            |
| `POST` | `/v1/auth/verify-email`           | token          | Single-use, expiring                                          |
| `POST` | `/v1/auth/password-reset`         | none           | Always returns 202 — never reveals whether the account exists |
| `POST` | `/v1/auth/password-reset/confirm` | token          | Single-use; revokes all sessions                              |
| `GET`  | `/v1/auth/me`                     | access         | Current principal and resolved permissions                    |

Password reset returns the same response regardless of account existence, for the
same enumeration reason as login.

---

## 10. Security decisions and trade-offs

| Decision                                | Alternative rejected                | Why                                                                   |
| --------------------------------------- | ----------------------------------- | --------------------------------------------------------------------- |
| Short access + long refresh             | Long-lived access tokens            | Revocation would be impossible                                        |
| Stateless access tokens                 | Server-side sessions for everything | A store lookup per request does not scale; 15 minutes bounds the risk |
| Refresh tokens hashed at rest           | Plaintext                           | The database is the first place an attacker looks                     |
| Rotation with reuse detection           | Static refresh tokens               | Reuse is the only reliable theft signal available                     |
| Permissions checked, roles granted      | Role checks at call sites           | Role checks make authorisation un-auditable and unchangeable          |
| Argon2id                                | bcrypt                              | Memory-hardness; bcrypt is acceptable but weaker against GPUs         |
| Permissions resolved at verification    | Permissions in the JWT              | Changes must be immediate, not deferred to expiry                     |
| Cookie for refresh, memory for access   | `localStorage`                      | `HttpOnly` is the only XSS-proof storage                              |
| MFA required for `owner` only (Phase 2) | Mandatory for all                   | Adoption friction; revisit for enterprise tiers                       |

---

## 11. What must be true before Phase 2 ships

- [ ] A revoked session is rejected on the very next request
- [ ] A replayed refresh token revokes the entire family, and it is audit-logged
- [ ] Login and password reset are indistinguishable for existing vs. missing accounts, in both response and timing
- [ ] Every protected route checks a **permission**; no role comparison exists in feature code
- [ ] No token, password or hash appears in any log at any level
- [ ] Rate limits are enforced per IP and per account
- [ ] `organisationId` is only ever read from the verified token
- [ ] Argon2id parameters are tuned against production hardware and recorded
- [ ] Adversarial cross-tenant tests exist and pass
