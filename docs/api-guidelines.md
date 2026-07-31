# API Guidelines

**Status:** Authoritative · **Phase:** 1 · **Last reviewed:** 2026-07-31

The HTTP contract for `apps/api`. Naming rules are in
[`naming-conventions.md`](./naming-conventions.md#7-http-api); the error model is
in [`error-handling.md`](./error-handling.md).

**Today the API has zero routes** — Phase 0 delivered a bootable application that
404s everything by design. This document is what Phase 2 onwards implements.

---

## 1. Style

REST over JSON, resource-oriented. Not GraphQL, not tRPC.

| Considered | Why not (for now)                                                                                                                                                                               |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GraphQL    | Our consumers are our own dashboard and, later, a public API. GraphQL's cost — query complexity limits, N+1 resolvers, caching difficulty, auth per field — buys flexibility we do not yet need |
| tRPC       | Excellent for a TypeScript-only monorepo, but a **public API is a Phase 20 deliverable** and tRPC is not a language-agnostic contract                                                           |

Revisit if the dashboard starts over-fetching badly, or a customer needs
arbitrary query shapes.

---

## 2. Versioning

Path-based: `/v1/…`. Explicit, cache-friendly, trivially routable.

| Change                        | Breaking?                         |
| ----------------------------- | --------------------------------- |
| Adding an optional field      | No                                |
| Adding a new endpoint         | No                                |
| Adding an enum value          | **Yes** — clients switch on these |
| Removing or renaming a field  | Yes                               |
| Tightening validation         | Yes                               |
| Changing pagination semantics | Yes                               |

Breaking changes ship as `/v2` with `/v1` supported for **12 months**, and
`Deprecation` + `Sunset` headers (RFC 8594) on the old version from day one of
the overlap.

---

## 3. Resources and methods

```
GET    /v1/projects                    list
POST   /v1/projects                    create
GET    /v1/projects/{projectId}        read
PATCH  /v1/projects/{projectId}        partial update
DELETE /v1/projects/{projectId}        delete
GET    /v1/projects/{projectId}/pages  sub-collection
POST   /v1/integrations/{id}/sync      action on a resource
```

| Method   | Semantics                                | Idempotent?                                |
| -------- | ---------------------------------------- | ------------------------------------------ |
| `GET`    | Read. Never mutates — not even a counter | Yes                                        |
| `POST`   | Create, or a non-CRUD action             | No (unless an idempotency key is supplied) |
| `PATCH`  | Partial update. **Preferred over `PUT`** | Yes                                        |
| `PUT`    | Full replacement. Rare                   | Yes                                        |
| `DELETE` | Remove                                   | Yes — deleting twice returns 204, not 404  |

`PATCH` over `PUT` because full-replacement semantics invite lost updates when
two clients hold different versions of a resource.

---

## 4. Status codes

| Code    | When                                      | Notes                                                |
| ------- | ----------------------------------------- | ---------------------------------------------------- |
| 200     | Success with a body                       |                                                      |
| 201     | Created                                   | Include `Location`                                   |
| 202     | **Accepted** — queued                     | The standard response for anything touching a vendor |
| 204     | Success, no body                          | `DELETE`                                             |
| 400     | Malformed syntax                          |                                                      |
| 401     | Missing or invalid credentials            |                                                      |
| 403     | Authenticated but not permitted           | Also used where 404 would leak existence             |
| 404     | Not found, or not visible to this tenant  |                                                      |
| 409     | Conflict — version mismatch, duplicate    |                                                      |
| 410     | Gone — expired share link                 |                                                      |
| 422     | Syntactically valid, semantically invalid | Validation failures                                  |
| 429     | Rate limited                              | **Must** include `Retry-After`                       |
| 500     | Unexpected fault                          | Never leak internals                                 |
| 502/504 | Upstream vendor failed or timed out       | Distinguishes _their_ fault from ours                |
| 503     | Dependency unavailable                    | Include `Retry-After`                                |

**403 vs. 404 across tenants:** a resource belonging to another organisation
returns **404**, not 403. A 403 confirms the id exists, which is an enumeration
oracle.

---

## 5. Errors — RFC 9457 Problem Details

Every error response, without exception, uses `application/problem+json`.

```jsonc
{
  "type": "https://docs.lookup-ai.example/errors/validation-failed",
  "title": "Validation failed",
  "status": 422,
  "detail": "2 fields are invalid.",
  "instance": "/v1/projects",
  "requestId": "req_01H…", // always echoed, for support
  "errors": [
    // extension, only for 422
    { "field": "siteUrl", "code": "invalid_url", "message": "Must be an absolute https URL." },
    { "field": "pageSize", "code": "out_of_range", "message": "Must be between 1 and 100." },
  ],
}
```

Rules:

1. `type` is a stable, documented URI. **Clients branch on `type`, never on
   `title` or `detail`** — those are human-facing and may be reworded.
2. `detail` never contains a stack trace, SQL, internal hostname or vendor
   response body.
3. `requestId` is always present and always matches the logged `requestId`, so a
   support conversation resolves to one trace.
4. Field-level errors are reported **all at once**, never first-failure-only.

Mapping from internal error types is in
[`error-handling.md`](./error-handling.md#5-http-mapping).

---

## 6. Pagination

**Cursor-based by default.** Offset pagination degrades on large tables and skips
or duplicates rows when data shifts mid-traversal — guaranteed for metrics tables.

```
GET /v1/projects/{id}/pages?pageSize=25&cursor=eyJpZCI6…
```

```jsonc
{
  "items": [ … ],
  "pageInfo": {
    "hasNextPage": true,
    "endCursor": "eyJpZCI6…"
  },
  "total": 1432        // omitted when counting is too expensive
}
```

| Parameter  | Rule                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------- |
| `pageSize` | Default `25` (`DEFAULT_PAGE_SIZE`), max `100` (`MAX_PAGE_SIZE`). An unbounded limit is a DoS vector |
| `cursor`   | Opaque base64. **Never** document its structure — that is what lets us change it                    |
| `total`    | Best-effort. Omit rather than run a slow `COUNT(*)` on a large table                                |

The wire shape aligns with `Paginated<T>` from `@lookup-ai/shared`.

Offset pagination (`?page=`) is permitted only for small, bounded collections
such as organisation members.

---

## 7. Filtering, sorting, sparse fields

```
GET /v1/pages?filter[statusCode]=404&filter[updatedAt][gte]=2026-07-01
             &sort=-clicks,url
             &fields=url,clicks,impressions
```

| Feature       | Convention                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| Filter        | `filter[field]=value`; operators as `filter[field][op]=` with `gte`,`lte`,`gt`,`lt`,`in`,`contains`          |
| Sort          | Comma-separated; `-` prefix descending. Allow-list sortable fields — an arbitrary `ORDER BY` is a table scan |
| Sparse fields | `fields=` allow-list                                                                                         |
| Search        | `q=` for free text; documented per resource                                                                  |

Every filterable and sortable field must be **explicitly allow-listed and
indexed**. Accepting arbitrary field names is both an injection surface and a
performance cliff.

---

## 8. Long-running operations

Anything touching a vendor is asynchronous. This is the single most important
API-shape consequence of the architecture.

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant W as Worker
    C->>A: POST /v1/integrations/{id}/sync
    A-->>C: 202 + { jobId, status: "queued" }
    Note over A: Location: /v1/jobs/{jobId}
    A->>W: enqueue
    C->>A: GET /v1/jobs/{jobId}
    A-->>C: { status: "running", progress: 0.4 }
    C->>A: GET /v1/jobs/{jobId}
    A-->>C: { status: "succeeded", result: { … } }
```

```jsonc
{
  "jobId": "job_01H…",
  "status": "queued", // queued | running | succeeded | failed | partial
  "progress": 0.4, // 0–1 where known
  "startedAt": "2026-07-31T12:00:00Z",
  "completedAt": null,
  "error": null, // Problem Details object when failed
  "result": null,
}
```

`partial` is a first-class outcome, not a failure: a bulk sync of 500 pages where
3 fail must report both facts. See [`connectors.md`](./connectors.md).

---

## 9. Idempotency

Any unsafe request that causes an external side effect accepts:

```
Idempotency-Key: <client-generated UUID>
```

| Rule        | Detail                                                                   |
| ----------- | ------------------------------------------------------------------------ |
| Scope       | Key + endpoint + tenant                                                  |
| Retention   | 24 hours                                                                 |
| Replay      | Same key + same body → the **original response**, not a re-execution     |
| Conflict    | Same key + different body → `409`                                        |
| Required on | Anything writing to a customer system (publish, create PR, create issue) |

Without this, a client retry after a network blip creates two Jira tickets. See
also [`error-handling.md`](./error-handling.md).

---

## 10. Headers

### Request

| Header                        | Purpose                                                     |
| ----------------------------- | ----------------------------------------------------------- |
| `Authorization: Bearer <jwt>` | Authentication                                              |
| `Idempotency-Key`             | See above                                                   |
| `If-Match: <etag>`            | Optimistic concurrency on updates                           |
| `X-Lookup-Request-Id`         | Client-supplied correlation id; echoed. Generated if absent |
| `Accept-Language`             | Locale for formatted output                                 |

### Response

| Header                                                        | Purpose                                              |
| ------------------------------------------------------------- | ---------------------------------------------------- |
| `X-Lookup-Request-Id`                                         | Always present. The support handle                   |
| `ETag`                                                        | On individually-addressable resources                |
| `Cache-Control`                                               | Explicit on every response — never rely on a default |
| `RateLimit-Limit` / `RateLimit-Remaining` / `RateLimit-Reset` | Per IETF `ratelimit-headers`                         |
| `Retry-After`                                                 | Mandatory on 429 and 503                             |
| `Deprecation` / `Sunset`                                      | On deprecated versions                               |

---

## 11. Concurrency control

```
GET   /v1/projects/{id}      → ETag: "W/\"7\""
PATCH /v1/projects/{id}      If-Match: "W/\"7\""   → 200
PATCH /v1/projects/{id}      If-Match: "W/\"7\""   → 409 (someone else updated it)
```

Required wherever two humans might edit concurrently — content metadata above
all. Backed by a `version` column, not a timestamp: timestamps collide at
sub-millisecond resolution.

---

## 12. Webhooks (inbound)

Consumed from GitHub and Jira (Phases 10–11).

| Control                               | Rule                                                                                                       |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **Signature verified before parsing** | Constant-time HMAC compare. Parsing first means processing attacker-controlled JSON                        |
| Raw body preserved                    | Signatures cover bytes; a re-serialised body will not match                                                |
| Replay protection                     | Reject timestamps older than 5 minutes; store delivery ids                                                 |
| Idempotent handling                   | Providers retry; the same delivery must not act twice                                                      |
| Fast acknowledgement                  | Return 2xx immediately, enqueue the work. A slow handler causes vendor-side retries and eventual disabling |
| Failure response                      | Non-2xx only for signature failure; enqueue failures are ours to retry                                     |

---

## 13. Documentation

| Aspect          | Decision                                                                          |
| --------------- | --------------------------------------------------------------------------------- |
| Spec            | OpenAPI 3.1, **generated from code** — a hand-maintained spec drifts within weeks |
| Source of truth | DTO schemas                                                                       |
| Published at    | `/v1/openapi.json`, human docs at `/docs`                                         |
| Examples        | Every endpoint has a request and a response example, including an error           |
| CI              | Spec generation runs in CI; a diff without a version note fails review            |

---

## 14. Public API (Phase 20)

Deferred but shaped for now:

- API keys separate from user sessions, scoped to permissions, individually revocable
- Per-key rate limits and quotas
- Documented, versioned, with a deprecation policy
- Signed webhooks **outbound** so customers can react to our events
- Never expose an internal id shape that constrains our schema — ids are opaque

---

## 15. Checklist for a new endpoint

- [ ] Path is plural, `kebab-case`, versioned; no verbs
- [ ] Authenticated; checks a **permission**
- [ ] Scoped to the tenant from the token, never the body
- [ ] Input validated; unknown properties rejected
- [ ] Collections paginated with an enforced maximum
- [ ] Filter and sort fields allow-listed and indexed
- [ ] Errors are Problem Details with a stable `type`
- [ ] `Cache-Control` set explicitly
- [ ] Vendor-touching work returns 202 with a job id
- [ ] External side effects accept `Idempotency-Key`
- [ ] `requestId` logged and echoed
- [ ] OpenAPI regenerated; examples present
- [ ] Rate limit chosen and documented
