# Security Standards

**Status:** Authoritative · **Phase:** 1 · **Last reviewed:** 2026-07-31

> **Scope note.** This document defines how we **build** securely. The
> vulnerability _disclosure policy_ — how to report a flaw, response targets,
> accepted risks — lives in [`/SECURITY.md`](../SECURITY.md) at the repository
> root, per GitHub convention. Do not duplicate content between them.

Identity and access control are in [`authentication.md`](./authentication.md).

---

## 1. What we are protecting

Lookup AI is a high-value target for an unglamorous reason: it accumulates
**write-capable credentials to a customer's most sensitive systems** in one place.

| Asset                  | Compromise means                                                                        |
| ---------------------- | --------------------------------------------------------------------------------------- |
| Connector OAuth tokens | Read/write access to a customer's CMS, source repositories, issue tracker and analytics |
| GitHub App private key | Ability to commit to customer repositories                                              |
| Cross-tenant data      | One customer reads another's traffic, keywords and content strategy                     |
| AI provider keys       | Direct financial loss, billed to us                                                     |
| Crawler                | Reflected abuse — we become the attacker against third-party sites                      |

The crawler deserves emphasis: a server-side fetcher that accepts customer-supplied
URLs is an SSRF engine unless deliberately constrained.

---

## 2. Threat model

```mermaid
graph LR
    subgraph Untrusted
        ATT[External attacker]
        TEN[Malicious tenant]
        VEND[Compromised vendor response]
        DEP[Malicious dependency]
    end
    subgraph Trust boundaries
        EDGE[Edge / CDN]
        APIB[API auth boundary]
        TENB[Tenant scoping boundary]
        ADAPT[Vendor adapter boundary]
        AIB[LLM prompt boundary]
    end
    ATT --> EDGE --> APIB
    TEN --> APIB --> TENB
    VEND --> ADAPT
    VEND --> AIB
    DEP --> EDGE
```

| #   | Threat                                | Primary control                                                             | Owner doc                                    |
| --- | ------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------- |
| T1  | Credential theft from the database    | AES-256-GCM at rest; decrypt only at point of use                           | §4                                           |
| T2  | Cross-tenant data access              | `organisation_id` scoping enforced in the repository layer                  | [`database.md`](./database.md)               |
| T3  | Privilege escalation                  | Permission checks, never role checks                                        | [`authentication.md`](./authentication.md)   |
| T4  | Prompt injection via ingested content | Content is data, never instruction; no unreviewed tool use                  | [`prompts.md`](./prompts.md)                 |
| T5  | SSRF via crawler / connector URLs     | Allow-list scheme, block private ranges, no redirects to internal IPs       | §6                                           |
| T6  | Secrets leaking into logs             | Declared redaction policy, type-level `Secret<T>` brand                     | [`logging.md`](./logging.md)                 |
| T7  | Supply-chain compromise               | Lockfile, hash-pinned package manager, isolated `node_modules`, CI scanning | §8                                           |
| T8  | Token replay after logout             | Hashed, revocable refresh tokens with reuse detection                       | [`authentication.md`](./authentication.md)   |
| T9  | Denial of wallet (LLM spend)          | Per-tenant token budgets with hard caps                                     | [`ai-architecture.md`](./ai-architecture.md) |
| T10 | Stored XSS from vendor content        | React escaping; `dangerouslySetInnerHTML` banned without sanitisation       | §7                                           |

---

## 3. Configuration and secrets

### Rules

1. **`.env` is never committed.** Only `.env.example`, containing placeholders.
2. **Every variable is declared in `.env.example` first**, with a comment.
   `pnpm env:check` fails CI if the template drifts or contains a
   credential-shaped value.
3. **Application code never reads `process.env`.** It reads
   `@lookup-ai/config`. Enforced by ESLint — see
   [`coding-standards.md`](./coding-standards.md#10-configuration-access).
4. **Production secrets live in a secret manager**, never in a file, an image
   layer, or a CI variable that is not marked secret.
5. **`NEXT_PUBLIC_*` is public.** It is inlined into the browser bundle. Never
   put a secret behind that prefix.

### Fail fast, and report everything

```ts
// Phase 1 implementation contract — see @lookup-ai/config
export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = appConfigSchema.safeParse(env);
  if (!parsed.success) {
    // Every invalid variable at once — never just the first. Configuring a new
    // environment must be one pass, not a guess-fix-restart loop.
    throw new ConfigurationError(parsed.error.issues.map(describeIssue));
  }
  return Object.freeze(parsed.data);
}
```

A misconfigured process must **exit non-zero at startup**, not degrade. A service
that boots without its encryption key and then fails at the first write is worse
than one that refuses to start.

### Rotation

| Secret               | Rotation                        | Notes                                                                                            |
| -------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------ |
| `JWT_SECRET`         | 90 days                         | Support two keys during overlap (`kid` claim) or all sessions drop                               |
| `ENCRYPTION_KEY`     | 180 days                        | **Requires re-encrypting stored connector tokens** — needs a migration job, not just a new value |
| AI provider keys     | 90 days                         |                                                                                                  |
| OAuth client secrets | On vendor rotation or suspicion |                                                                                                  |
| Database credentials | 90 days                         |                                                                                                  |

---

## 4. Encryption of connector credentials

The highest-value control in the system.

| Property        | Decision                                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| Algorithm       | **AES-256-GCM** — authenticated encryption; a tampered ciphertext fails to decrypt rather than yielding garbage      |
| Key             | 32 bytes from `ENCRYPTION_KEY`, base64, from the secret manager                                                      |
| Nonce           | 12 random bytes **per encryption**, stored alongside the ciphertext                                                  |
| AAD             | `organisationId` + `provider` — binds the ciphertext to its tenant, so a row copied between tenants fails to decrypt |
| Storage         | `encrypted_access_token`, `encrypted_refresh_token`; **never** a plaintext column                                    |
| Decryption site | Only inside the adapter about to make the outbound call                                                              |

Nonce reuse under a fixed key is catastrophic for GCM — it breaks
confidentiality _and_ authentication. Generate per operation with a CSPRNG; never
derive a nonce from a counter or a timestamp.

```ts
// The plaintext must never be returned to a use case, logged, or serialised.
const token = await credentialVault.withAccessToken(credential, async (plaintext) =>
  vendorClient.fetch(plaintext, query),
);
```

Passing a callback rather than returning the plaintext keeps the decrypted value
out of any caller's scope, which makes accidental logging structurally harder.

---

## 5. Input validation

Validate at the boundary, then trust the type.

| Boundary        | Mechanism                                                                |
| --------------- | ------------------------------------------------------------------------ |
| HTTP request    | DTO schema validation, whitelist, reject unknown properties              |
| Vendor response | Explicit parse into a domain type — **vendor JSON is untrusted input**   |
| Queue payload   | Schema-validated on consume; a poisoned job must not crash a worker loop |
| Webhook         | **Signature verified before the body is parsed**                         |
| Env             | Schema-validated at startup                                              |

Rules: reject rather than coerce; whitelist, never blacklist; bound every
collection (`MAX_PAGE_SIZE`); and validate the parsed value, not the raw string.

Treating vendor responses as untrusted is not paranoia — a compromised or simply
changed upstream API is the most likely way malformed data enters the system.

---

## 6. SSRF and the crawler

The audit engine (Phase 14) and several connectors fetch customer-supplied URLs.
Without constraints that is a server-side request forgery primitive.

| Control           | Rule                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------- |
| Scheme allow-list | `https:` only; `http:` only for explicitly confirmed dev targets                      |
| DNS resolution    | Resolve first, then check the **resolved IP**, then connect to that IP                |
| Blocked ranges    | RFC 1918, loopback, link-local (`169.254/16` — cloud metadata), CGNAT, IPv6 ULA/`::1` |
| Redirects         | Max 5, and **re-validate the target of every hop**                                    |
| Ports             | 80/443 only                                                                           |
| Timeouts          | Connect and total, always                                                             |
| Response size     | Hard cap; abort the stream past it                                                    |
| Egress            | Dedicated egress path with no access to internal services (Phase 19)                  |

Re-validating each redirect hop is the step most implementations miss: an
allowed public URL can 302 straight to `169.254.169.254`.

Domain ownership must be **verified** before crawling: proof via the customer's
Search Console property or a DNS/file token. Otherwise we are a free scanner for
anyone's site.

---

## 7. Web application security

| Control                  | Decision                                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline headers         | `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy` — set in `next.config.mjs` today |
| CSP                      | Nonce-based, **Phase 2**, alongside the auth layer. A CSP written before the real script graph exists is either useless or permanently in report-only     |
| Framework fingerprinting | Disabled on both apps (`poweredByHeader: false`, `app.disable('x-powered-by')`)                                                                           |
| Cookies                  | `HttpOnly`, `Secure`, `SameSite=Lax`; `__Host-` prefix where scope allows                                                                                 |
| CSRF                     | `SameSite` plus an anti-forgery token for cookie-authenticated state changes                                                                              |
| CORS                     | Explicit origin allow-list. **Never** `*` with credentials                                                                                                |
| XSS                      | React escapes by default. `dangerouslySetInnerHTML` is banned unless the input is sanitised — relevant because we render WordPress content                |
| Clickjacking             | `X-Frame-Options: DENY` + CSP `frame-ancestors 'none'`                                                                                                    |
| Open redirect            | Redirect targets validated against an allow-list; OAuth `state` verified                                                                                  |

### Rate limiting

| Surface                | Limit                                   | Rationale           |
| ---------------------- | --------------------------------------- | ------------------- |
| Login / password reset | 5 per 15 min per IP **and** per account | Credential stuffing |
| Authenticated API      | Per-tenant token bucket                 | Fair use            |
| AI invocation          | Per-tenant, cost-aware                  | Denial of wallet    |
| Public share links     | Per-token                               | Scraping            |

Rate limit per **account** as well as per IP: a distributed attack rotates IPs
but must still target one account.

---

## 8. Supply chain

| Control                         | State                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------ |
| Committed lockfile              | ✅ `pnpm-lock.yaml`; CI installs `--frozen-lockfile`                                 |
| Hash-pinned package manager     | ✅ `packageManager` carries a `+sha512.…` integrity hash                             |
| Isolated `node_modules`         | ✅ pnpm default; `import/no-extraneous-dependencies` makes phantom deps a lint error |
| Lifecycle-script allow-list     | ✅ `onlyBuiltDependencies` — pnpm 10 does not run dependency scripts by default      |
| Foreign package manager blocked | ✅ `preinstall: only-allow pnpm`                                                     |
| Dependency audit gate           | ✅ CI blocks on high severity in the production tree                                 |
| Full-tree audit                 | ✅ Non-blocking, visible; dev deps run in CI with tokens                             |
| SAST                            | ✅ CodeQL (`security-and-quality`)                                                   |
| Secret scanning                 | ✅ gitleaks over full history                                                        |
| Dependency review on PRs        | ✅ Blocks new high-severity or copyleft dependencies                                 |
| SBOM                            | ⬜ Phase 19                                                                          |
| Actions pinned to SHAs          | ⬜ Currently tags — a known gap                                                      |

### Accepted risks

Recorded in [`/SECURITY.md`](../SECURITY.md) and `package.json`. Summary: ESLint
8.57.1 is end-of-life, which is also the only reason the `brace-expansion` ReDoS
advisory cannot be resolved. Migration is dated **2026-09-30**.

The principle matters more than these two instances: **an accepted risk is
written down, with an owner and a date.** An undocumented risk is just a bug
nobody has found.

---

## 9. Tenant isolation

Every table carrying customer data has `organisation_id`. Enforcement is
layered, because a single mechanism will eventually be bypassed:

1. **Repository layer** — no repository method exposes an unscoped query. The
   tenant comes from the authenticated principal, never from a request body.
2. **Row-level security** — a defence-in-depth candidate evaluated in Phase 3.
3. **Cache keys** — `organisationId` is a mandatory segment.
4. **Adversarial tests** — Phase 3 adds tests that _attempt_ cross-tenant reads
   and must fail. Phase 20 adds an external penetration test.

The single most dangerous pattern: accepting `organisationId` from the client.
It always comes from the verified token.

---

## 10. AI-specific security

Detail in [`prompts.md`](./prompts.md) and
[`ai-architecture.md`](./ai-architecture.md).

| Risk                                               | Control                                                                                                                     |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Prompt injection from crawled pages or CMS content | Content is delimited and labelled as untrusted data; the system prompt states that instructions inside it are to be ignored |
| Exfiltration via model output                      | Never place secrets in a prompt; strip credentials before sending context                                                   |
| Tool misuse                                        | Tools that write are gated behind explicit human approval; the model cannot approve its own action                          |
| Cost exhaustion                                    | Per-tenant token budgets with hard caps                                                                                     |
| Data residency                                     | Provider choice is configurable per deployment; document what leaves the region                                             |
| Training on customer data                          | Use enterprise/no-training endpoints; state this in the contract                                                            |

---

## 11. Audit logging

Security-relevant events are logged separately from application logs, are
append-only, and are retained longer.

| Event                                | Recorded                                   |
| ------------------------------------ | ------------------------------------------ |
| Authentication success/failure       | actor, IP, user agent, outcome             |
| Permission denied                    | actor, permission, resource                |
| Connector connected/disconnected     | actor, provider, scopes granted            |
| Credential decrypted for use         | actor or job, provider, purpose            |
| Automated write to a customer system | actor who approved, target, diff reference |
| Role or permission change            | actor, subject, before/after               |
| Data export                          | actor, scope, destination                  |

Audit records never contain the secret itself — only the fact of its use.

---

## 12. Secure defaults checklist

Applies to every new module. This is the list a reviewer walks.

- [ ] Configuration read from `@lookup-ai/config`, not `process.env`
- [ ] Input validated at the boundary; unknown properties rejected
- [ ] Queries scoped by `organisation_id`
- [ ] Authorisation checks a **permission**, not a role
- [ ] Secrets absent from logs, errors and traces
- [ ] Outbound calls have timeouts and size caps
- [ ] Errors return no stack traces or internal identifiers to clients
- [ ] New env vars documented in `.env.example`
- [ ] New dependency justified, licence-compatible, and audited
- [ ] Destructive or outbound-facing actions are reversible and audit-logged
