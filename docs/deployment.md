# Deployment

**Status:** Authoritative · **Phase:** 1 (spec) → implemented in **Phase 19** · **Last reviewed:** 2026-07-31

**Goal: ship safely, repeatedly, and roll back in minutes.**

Deliberately **platform-agnostic**. The hosting decision is Phase 19; everything
here holds whether we land on a managed container platform, Kubernetes, or a
PaaS.

---

## 1. Environments

| Environment    | Purpose                  | Data                    | Deploys from |
| -------------- | ------------------------ | ----------------------- | ------------ |
| **Local**      | Development              | Seeded, synthetic       | Working tree |
| **CI**         | Verification             | Ephemeral per run       | Any branch   |
| **Preview**    | Per-PR review            | Seeded, synthetic       | PR branch    |
| **Staging**    | Pre-production rehearsal | Anonymised or synthetic | `develop`    |
| **Production** | Live                     | Customer data           | `main`       |

Rules:

- **Never** copy production data into a lower environment. It puts customer data
  outside its controls and turns every developer laptop into a breach surface.
  Use generated data that matches the _shape_ of production, including its
  awkward edges — very large sites, unusual character sets.
- Staging runs the **same** image, migrations and configuration mechanism as
  production. A staging environment that differs structurally validates nothing.
- Preview environments never hold real credentials; connectors point at vendor
  sandboxes or recorded fixtures.

---

## 2. Build artefacts

| App         | Artefact                          | Produced by                                    |
| ----------- | --------------------------------- | ---------------------------------------------- |
| `dashboard` | Standalone Next.js server bundle  | `next build` with `NEXT_BUILD_STANDALONE=true` |
| `api`       | `dist/` CommonJS + `node_modules` | `nest build`                                   |
| `worker`    | `dist/` CommonJS + `node_modules` | `tsc -p tsconfig.build.json`                   |

Standalone output is **opt-in via an environment variable** rather than always on.
Its file-tracing step creates symlinks, which Windows refuses without Developer
Mode or elevation — so an unconditional setting simply breaks `pnpm build` for part
of the team. CI and the Dockerfile set the flag, so the deployment artefact is
still exercised on every pull request.

> CI asserts build artefacts are **non-empty**. This is not theoretical: a shared
> `.tsbuildinfo` between the type-check and build passes once produced an empty
> `dist/` while the command exited 0. See
> [`architecture.md`](./architecture.md#4-workspace-topology).

---

## 3. Container images

Multi-stage, minimal, non-root. One image per app.

```dockerfile
# syntax=docker/dockerfile:1

# ---- deps: install once, cached on the lockfile -----------------------------
FROM node:22-alpine AS deps
RUN corepack enable
WORKDIR /repo
# Copy only manifests first so a source change does not invalidate the install layer.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json ./apps/api/
COPY packages/ ./packages/
# HUSKY=0 skips Git hook installation — there is no .git in a build context.
ENV HUSKY=0
RUN pnpm install --frozen-lockfile

# ---- build ------------------------------------------------------------------
FROM deps AS build
COPY . .
RUN pnpm --filter @lookup-ai/api... build

# ---- runtime: production dependencies only ----------------------------------
FROM node:22-alpine AS runtime
RUN corepack enable && addgroup -S app && adduser -S app -G app
WORKDIR /app
ENV NODE_ENV=production HUSKY=0
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/packages ./packages
# Non-root: a container escape should not start as uid 0.
USER app
EXPOSE 4000
# Signals reach PID 1 directly, so the graceful-shutdown handler actually runs.
CMD ["node", "dist/main.js"]
```

| Requirement                | Reason                                                        |
| -------------------------- | ------------------------------------------------------------- |
| Non-root user              | A compromised process should not be uid 0                     |
| No secrets in any layer    | Layers are inspectable; `docker history` reveals build args   |
| `.dockerignore` maintained | Already excludes `.env`, `node_modules`, `.git`, build output |
| Pinned base image digest   | `node:22-alpine` by tag is mutable                            |
| Signals reach the process  | No shell wrapper swallowing `SIGTERM`                         |
| Vulnerability scan in CI   | Trivy or equivalent; block on high                            |
| SBOM generated             | Phase 19                                                      |
| Read-only root filesystem  | With `tmpfs` for scratch                                      |

`HUSKY=0` appears twice deliberately: the `prepare` script skips hook installation
when there is no `.git`, and the explicit variable makes the intent legible rather
than relying on that fallback.

---

## 4. Configuration injection

| Rule                                      | Detail                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| Configuration comes from the environment  | Never baked into an image                                                      |
| Secrets come from a secret manager        | Injected at runtime, never in an image or a plain env var in a manifest        |
| Validated at startup                      | `loadConfig()` fails fast, listing **every** problem                           |
| One image, many environments              | The same artefact is promoted; only configuration differs                      |
| `NEXT_PUBLIC_*` is a build-time exception | Inlined into the client bundle, so the dashboard image is environment-specific |

That last row is a genuine wrinkle: because Next inlines public variables at build
time, the dashboard cannot use one image across environments with differing public
URLs. Either build per environment or resolve those values at runtime through a
server-provided config endpoint. **Decide in Phase 19 and document the choice.**

---

## 5. Migrations

Migrations run as a **separate step before** the new application version starts —
never from application startup, where N instances would race.

```mermaid
sequenceDiagram
    participant CI
    participant MIG as Migration job
    participant OLD as Old version
    participant NEW as New version

    CI->>MIG: run pending migrations
    Note over MIG: expand-only, backward compatible
    MIG-->>CI: complete
    CI->>NEW: start instances
    NEW-->>CI: /ready passes
    CI->>OLD: drain and stop
    Note over CI: contract migration ships in a LATER release
```

| Rule                                                      | Reason                                                                              |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Forward-only                                              | A down migration is written once, never tested, and destroys data when finally used |
| Expand/contract for anything destructive                  | Old and new code run simultaneously during a rollout                                |
| A migration must be safe against the **previous** version | Otherwise a rollback breaks                                                         |
| `CREATE INDEX CONCURRENTLY`                               | A plain `CREATE INDEX` locks writes for its duration                                |
| Backfills are batched, resumable, throttled               | And run outside the deploy                                                          |
| Rehearsed on staging with production-scale data           | Volume is what makes locks bite                                                     |

Detail in [`database.md`](./database.md#5-migrations).

---

## 6. Rollout and rollback

| Aspect            | Decision                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| Strategy          | Rolling with health gating; new instances must pass `/ready` before old ones drain             |
| Gate              | `/ready` — dependency checks. Not `/health`                                                    |
| Drain             | Stop accepting new work, finish in-flight, then exit within the grace period                   |
| Worker            | Finishes its current job (≤ 10 s grace) and re-queues nothing in flight                        |
| Rollback          | Redeploy the previous image. **Target: under 5 minutes**                                       |
| Database rollback | Never automatic. Expand/contract means the previous version still works against the new schema |
| Feature flags     | Decouple deploy from release; risky features ship dark                                         |

**The rollback constraint drives the migration policy.** Because code can be
rolled back in minutes but a schema cannot, every migration must be compatible
with the version before it. That single rule is what makes fast rollback safe.

---

## 7. Zero-downtime checklist

- [ ] Migration is expand-only and backward compatible
- [ ] New code tolerates both old and new schema
- [ ] `/ready` genuinely reflects readiness
- [ ] Graceful shutdown honours `SIGTERM` within the grace period
- [ ] Grace period is shorter than the orchestrator's kill timeout
- [ ] In-flight jobs complete or return to the queue safely
- [ ] Long-lived connections (SSE streams) are handled on drain
- [ ] Static assets are content-hashed and cached immutably, so an old client can still fetch its chunks

The last point causes a real, confusing class of error: after a deploy, a browser
running the previous bundle requests chunks that no longer exist. Keep previous
assets available for a rollover window.

---

## 8. Secret management

| Requirement               | Detail                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Store                     | A real secret manager. Never a repo, an image, or a plain CI variable                                                          |
| Access                    | Least privilege per service; the worker does not need the dashboard's secrets                                                  |
| Rotation                  | Per the schedule in [`security.md`](./security.md#3-configuration-and-secrets)                                                 |
| `ENCRYPTION_KEY` rotation | **Requires a re-encryption job** over stored connector tokens — not just a new value. Plan for dual-key reads during migration |
| Audit                     | Secret access is logged                                                                                                        |
| Local                     | `.env`, git-ignored, placeholders only in `.env.example`                                                                       |

`ENCRYPTION_KEY` rotation is the one that will surprise someone. Rotating it
without re-encrypting makes every stored connector credential undecryptable —
every integration in the platform breaks at once.

---

## 9. Infrastructure

| Component   | Requirement                                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------ |
| PostgreSQL  | Managed, automated backups, PITR ≥ 7 days, encryption at rest, private networking                                              |
| Redis       | Managed, persistence enabled (`appendonly`), `noeviction` — it holds the queue                                                 |
| CDN         | Static assets, TLS 1.3, HTTP/2 or 3                                                                                            |
| Egress      | Dedicated path for the crawler, with **no route to internal services** ([`security.md`](./security.md#6-ssrf-and-the-crawler)) |
| Networking  | Datastores never publicly reachable                                                                                            |
| IaC         | Everything declared in code and reviewed. No console changes                                                                   |
| Autoscaling | API/dashboard on request rate; worker on **queue depth**                                                                       |

Infrastructure as code is not optional: an undocumented console change is
invisible in review, absent from staging, and lost in a rebuild.

---

## 10. Disaster recovery

| Metric              | Target                                                    |
| ------------------- | --------------------------------------------------------- |
| **RPO** (data loss) | ≤ 5 minutes                                               |
| **RTO** (restore)   | ≤ 1 hour                                                  |
| Backup verification | Automated daily                                           |
| **Restore drill**   | **Quarterly, recorded**                                   |
| Region failure      | Documented manual failover (Phase 20 evaluates automatic) |

The drill is the deliverable. Backup configuration is easy; the first real restore
is where teams discover the backup excluded a schema or the restore takes six
hours. An untested backup is a hope, not a control — the same standard applied to
runbooks in [`monitoring.md`](./monitoring.md).

---

## 11. Deployment pipeline

```mermaid
graph LR
    PR[Pull request] --> CI[CI: format · lint · typecheck<br/>test · build · artefact assert<br/>audit · compose smoke]
    CI --> PREVIEW[Preview environment]
    PREVIEW --> MERGE[Merge to develop]
    MERGE --> STAGING[Deploy staging<br/>+ migrations]
    STAGING --> SMOKE[Smoke tests]
    SMOKE --> RELEASE[Merge develop → main<br/>tag vX.Y.Z]
    RELEASE --> MIGRATE[Production migrations]
    MIGRATE --> ROLLOUT[Health-gated rollout]
    ROLLOUT --> VERIFY[Verify SLIs]
    VERIFY -->|regression| ROLLBACK[Rollback]
```

Branch mechanics are in [`branching-strategy.md`](./branching-strategy.md).

| Gate                                   | Blocks            |
| -------------------------------------- | ----------------- |
| CI red                                 | Merge             |
| Missing migration rehearsal on staging | Production deploy |
| SLI regression after rollout           | Triggers rollback |
| Unresolved high-severity advisory      | Release           |

---

## 12. Post-deploy verification

Automated, not "someone clicks around".

- [ ] `/ready` passes on every instance
- [ ] Error rate within budget for 15 minutes
- [ ] p95 latency within budget
- [ ] A representative connector sync completes
- [ ] An AI invocation succeeds
- [ ] Queue depth is stable, not climbing
- [ ] No new error signatures in the tracker
- [ ] Migration applied on every replica

An automatic rollback on threshold breach is preferable to a human watching a
dashboard, and is the Phase 19 target.
