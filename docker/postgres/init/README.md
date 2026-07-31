# PostgreSQL initialisation scripts

Files in this directory are mounted read-only into the `postgres` container at
`/docker-entrypoint-initdb.d` and executed **once**, in alphabetical order, the
first time the data volume is created.

## What belongs here

Only things that must exist before the application connects, and that migrations
cannot create themselves:

- extensions requiring superuser privileges (`CREATE EXTENSION pg_trgm;`,
  `citext`, `pgcrypto`, ...)
- additional roles or databases (for example a dedicated test database)
- cluster-level settings

Name files with a numeric prefix so ordering is explicit: `01-extensions.sql`,
`02-test-database.sql`.

## What does NOT belong here

**Schema and seed data.** Tables, indexes and constraints are created by
migrations (Phase 3), which run identically in local development, CI and
production. Anything defined only here would exist on developer machines and
nowhere else — the single most reliable way to produce a "works locally" bug.

## Important: these scripts do not re-run

The entrypoint executes them only when the data directory is empty. After you add
or change a file here you must recreate the volume:

```bash
pnpm infra:reset     # docker compose down --volumes && docker compose up -d
```

This directory is intentionally empty in Phase 0 — there is nothing to initialise
yet. It is committed so the bind mount in `docker-compose.yml` resolves on a
fresh clone.
