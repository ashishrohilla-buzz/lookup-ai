# Branching Strategy

**Status:** Authoritative · **Phase:** 1 · **Last reviewed:** 2026-07-31

Short-lived branches off `develop`, squash-merged, released through `main`.

Commit format is enforced by commitlint in the `commit-msg` hook and again in CI.

---

## 1. The model

```mermaid
gitGraph
    commit id: "v0.1.0"
    branch develop
    commit
    branch feat/gsc-query-builder
    commit
    commit
    checkout develop
    merge feat/gsc-query-builder
    branch fix/token-rotation
    commit
    checkout develop
    merge fix/token-rotation
    checkout main
    merge develop tag: "v0.2.0"
```

| Branch                 | Role                               | Protected | Deploys to                   |
| ---------------------- | ---------------------------------- | --------- | ---------------------------- |
| `main`                 | Released code. Always deployable   | ✅        | Production                   |
| `develop`              | Integration. Always green          | ✅        | Staging                      |
| `<type>/<description>` | One unit of work                   | —         | Preview                      |
| `hotfix/<description>` | Urgent production fix, from `main` | —         | Production, then back-merged |

### Why two long-lived branches, not trunk-based?

Trunk-based development with feature flags is the stronger model at scale, and it
is where this should end up. It requires mature flag infrastructure, fast CI, and
a well-tested rollback path — none of which exist yet at Phase 1.

`develop` gives a place to integrate and rehearse migrations on staging before
anything reaches customers. **Revisit at Phase 19**, once feature flags and
automated rollback land; at that point `develop` becomes friction rather than
safety.

---

## 2. Branch naming

`<type>/<short-kebab-description>`, matching the commit types.

| Prefix      | For                                       |
| ----------- | ----------------------------------------- |
| `feat/`     | New capability                            |
| `fix/`      | Bug fix                                   |
| `refactor/` | Behaviour-preserving restructuring        |
| `perf/`     | Performance                               |
| `docs/`     | Documentation only                        |
| `test/`     | Tests only                                |
| `build/`    | Dependencies, Docker, build configuration |
| `ci/`       | Pipeline                                  |
| `chore/`    | Repository housekeeping                   |
| `hotfix/`   | Urgent production fix                     |

```
✓ feat/gsc-query-builder
✓ fix/refresh-token-reuse-detection
✗ my-branch          (says nothing)
✗ feature/AddThing   (wrong prefix, wrong case)
✗ ashish-wip         (name, not content)
```

Include an issue number where one exists: `feat/142-gsc-query-builder`.

---

## 3. Lifespan

**Target: under two days. Hard limit: five.**

A long-lived branch is a merge conflict accumulating interest. If work cannot be
finished in two days, it should be split — behind a feature flag if necessary —
rather than held open.

| Rule                                                 | Detail                                                                    |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| Rebase onto `develop` daily                          | Keeps conflicts small and the history linear                              |
| **Rebase, do not merge, `develop` into your branch** | Merge commits from `develop` make the branch history unreadable in review |
| Never rebase a branch someone else is working on     | Force-push rewrites their history                                         |
| Delete after merge                                   | Automatically                                                             |

---

## 4. Commits

[Conventional Commits](https://www.conventionalcommits.org/), enforced.

```
type(scope): subject

[body — the WHY, wrapped at 100 columns]

[footer — BREAKING CHANGE:, Closes #123, Co-Authored-By:]
```

| Rule                                           | Enforced        |
| ---------------------------------------------- | --------------- |
| Type from the allowed list                     | ✅ `type-enum`  |
| Scope `kebab-case`                             | ✅ `scope-case` |
| Subject not capitalised, no trailing full stop | ✅              |
| Header ≤ 100 characters                        | ✅              |
| Blank line before body                         | ✅              |
| Body lines ≤ 100 characters                    | ✅              |
| Imperative mood ("add", not "added")           | Review          |

```
✓ feat(connectors/gsc): add search-analytics query builder
✓ fix(api): reject refresh tokens that were already rotated
✓ build(deps): bump next from 15.3.1 to 15.3.2

✗ Update stuff                    no type, says nothing
✗ feat: Added the thing.          past tense, capitalised, trailing stop
✗ fix: fix bug                    which bug?
```

Write a body whenever the change is not self-evident. A reviewer in six months
needs the reason, not a restatement of the diff.

### Scopes

Workspace names (`api`, `dashboard`, `worker`, `ui`, `shared`, `config`, `logger`,
`auth`), a domain (`connectors/gsc`, `connectors/wordpress`, `ai`), or an area
(`deps`, `ci`, `docs`, `tooling`).

---

## 5. Merging

| Target             | Strategy         | Why                                                                             |
| ------------------ | ---------------- | ------------------------------------------------------------------------------- |
| Branch → `develop` | **Squash**       | One logical change, one commit. Keeps `develop` history readable and bisectable |
| `develop` → `main` | **Merge commit** | Preserves the set of changes in a release                                       |
| `hotfix` → `main`  | Squash           | Then back-merge to `develop` immediately                                        |

Squashing means work-in-progress commits ("fix typo", "wip") never reach shared
history, so `git log` on `develop` reads as a list of changes rather than a diary.

**The squash commit message becomes the permanent record** — it is the PR title,
so it must satisfy commitlint and actually describe the change.

Always back-merge a hotfix to `develop`. Forgetting means the next release
silently reverts the fix, which is a genuinely nasty class of incident.

---

## 6. Pull requests

| Requirement                                  |                                                              |
| -------------------------------------------- | ------------------------------------------------------------ |
| Template completed                           | Especially **how it was verified**                           |
| CI green                                     | The `CI` aggregate check                                     |
| One approving review                         | From a code owner for owned paths                            |
| Rebased onto current `develop`               |                                                              |
| Under ~400 lines of substantive diff         | Beyond that, review quality collapses                        |
| Mechanical and behavioural changes separated | A formatting sweep and a logic change do not belong together |
| Linked issue                                 | Where one exists                                             |

Draft PRs are encouraged for early feedback — mark them draft rather than opening
a PR nobody knows is unfinished.

### What reviewers check

Beyond correctness: is the failure path handled or only the happy path? Would a
revert be caught by a test? Any `any`, leaked secret, or dependency pointing the
wrong way? Do comments explain decisions rather than syntax? Would an on-call
engineer understand this at 3am?

Full criteria: [`definition-of-done.md`](./definition-of-done.md).

---

## 7. Branch protection

| Setting                         | `main`             | `develop` |
| ------------------------------- | ------------------ | --------- |
| Require PR                      | ✅                 | ✅        |
| Required status check           | `CI`               | `CI`      |
| Approvals                       | 1                  | 1         |
| Code owner review               | ✅                 | ✅        |
| Dismiss stale approvals on push | ✅                 | ✅        |
| Require branches up to date     | ✅                 | ✅        |
| Linear history                  | ❌ (merge commits) | ✅        |
| Force push                      | ❌                 | ❌        |
| Deletion                        | ❌                 | ❌        |
| Applies to administrators       | ✅                 | ✅        |

`CI` is a single aggregate job that depends on the others, so adding or renaming a
job never requires touching branch settings.

"Applies to administrators" is deliberate: a protection an admin can bypass is a
suggestion, and the exception always gets used under time pressure.

> **Not yet configured.** Protection rules and `CODEOWNERS` require a remote.
> `CODEOWNERS` currently contains placeholder handles and is inert until real
> teams replace them.

---

## 8. Releases

| Aspect     | Decision                                                      |
| ---------- | ------------------------------------------------------------- |
| Versioning | Semantic Versioning on the platform as a whole                |
| Tag        | `v<major>.<minor>.<patch>` on `main`                          |
| Changelog  | Generated from Conventional Commits                           |
| Tooling    | Changesets, evaluated in Phase 19                             |
| Cadence    | Continuous to staging; production releases as ready           |
| Pre-`1.0`  | Breaking changes may occur in a minor. `1.0` at GA (Phase 20) |

Packages are `private: true` and share the platform version. They are not
published, so independent versioning would be ceremony without benefit.

---

## 9. Hotfixes

```
main ──┬─────────────────────────── v0.2.1
       └── hotfix/expired-token ────┘
                    │
develop ────────────┴── back-merge
```

1. Branch from `main`, never `develop` — `develop` may contain unreleased work.
2. Minimal, targeted fix. No refactoring, no drive-by improvements.
3. Full CI still runs. **A hotfix is not an excuse to skip the gates** — the
   pressure to skip them is precisely when they matter most.
4. Merge to `main`, tag a patch release, deploy.
5. **Back-merge to `develop` immediately.**
6. Write a test that fails without the fix.
7. Post-incident note: what broke, why CI missed it, what gate now catches it.

Step 7 is what converts an incident into a durable improvement rather than a
repeated one.

---

## 10. Special cases

| Situation            | Approach                                                               |
| -------------------- | ---------------------------------------------------------------------- |
| Large refactor       | Split into behaviour-preserving steps, each independently mergeable    |
| Long-running feature | Merge continuously behind a feature flag; never a months-old branch    |
| Breaking API change  | New version path (`/v2`), old supported 12 months                      |
| Dependency major     | Its own PR with a migration note; never bundled with feature work      |
| Formatting sweep     | Its own PR, `style:` or `chore:`, so it does not obscure logic changes |
| Revert               | `git revert` (preserves history) rather than force-push                |
| Repo-wide rename     | Its own PR; announce it, because it conflicts with everything open     |
