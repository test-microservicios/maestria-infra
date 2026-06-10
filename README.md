# maestria-infra

Shared local infrastructure for the `maestria-*` polyrepo platform.
This repo owns the **only** `docker-compose.yml` for the platform's
shared infrastructure: PostgreSQL (per-service databases), RabbitMQ, and
MinIO. Every other repo runs its own service and joins the external
`maestria_network` defined here.

See [`maestria-architecture`](../maestria-architecture/README.md) for the
full repo map, dependency graph, and migration order.

## Contents

| Path | Purpose |
|------|---------|
| `docker-compose.yml` | Shared infra: postgres, pgadmin (tooling), rabbitmq, minio, minio-create-bucket |
| `postgres/init/01-create-databases.sql` | First-boot init that creates the three per-service databases |
| `.github/workflows/ci.yml` | Validates the compose file + runs the structural test suite |
| `test/*.test.js` | Jest suites that enforce the `infra-composition` spec invariants |
| `scripts/` | Convenience wrappers, including the live verification gate for task 2.4 (`verify-up.sh`) |

## What this repo provides

| Service | Image | Purpose |
|---------|-------|---------|
| `postgres` | `postgres:15` | Shared PG instance. Per-service DBs are provisioned by `postgres/init/01-create-databases.sql` on first boot. |
| `pgadmin` | `dpage/pgadmin4` | UI for inspecting the PG instance. Brought up under the `tooling` profile so it does not auto-start. |
| `rabbitmq` | `rabbitmq:3-management` | Message broker. Management UI on `15672`. |
| `minio` | `cgr.dev/chainguard/minio:latest` | S3-compatible local object store for media. Minimal image: no `wget`, `curl`, or `nc` inside the container. |
| `minio-create-bucket` | `alpine:latest` | One-shot bootstrap that creates the `udemy-media` bucket and makes it world-readable. |

## Per-service databases

The init script creates one database per service that owns a Prisma
schema. Services connect with `DATABASE_URL=postgresql://udemy_admin:udemy_password@postgres:5432/<db>`.

| Database | Owner repo |
|----------|-----------|
| `maestria_catalog` | [`maestria-catalog-service`](../maestria-catalog-service) |
| `maestria_enrollment` | [`maestria-enrollment-service`](../maestria-enrollment-service) |
| `maestria_sales` | [`maestria-sales-service`](../maestria-sales-service) |

`maestria-user-service` does **not** get a database here on purpose.
Per the `infra-composition` spec ("Academic persistence boundary"),
user-service keeps its `user_profiles.json` / `upgraded_roles.json`
persistence in this change. A future change may provision
`maestria_user` and migrate it.

## Bootstrap sequence

The `maestria_network` is declared as `external: true` so service repos
can attach to it without coupling to this compose file. You must create
it once on the host before bringing the infra up:

```bash
# 1. Create the external network
docker network create maestria_network

# 2. Bring up the shared infrastructure
cd maestria-infra
docker compose up -d

# 3. (optional) Bring up pgAdmin for inspection
docker compose --profile tooling up -d pgadmin
```

Health checks:

```bash
# PostgreSQL
docker compose exec postgres pg_isready -U udemy_admin -d udemy_db

# All three per-service databases
docker compose exec postgres psql -U udemy_admin -d udemy_db -c '\l'

# RabbitMQ
docker compose exec rabbitmq rabbitmq-diagnostics ping

# MinIO liveness (run from the host, not inside the minimal MinIO container)
curl -fsS http://127.0.0.1:9000/minio/health/live

# Optional: confirm the bootstrap bucket job finished successfully
docker compose logs minio-create-bucket --tail=20
```

For the full slice-2 runtime gate, run:

```bash
./scripts/verify-up.sh
```

That script waits for PostgreSQL and RabbitMQ container health, then polls the
MinIO live endpoint from the host (instead of relying on shell tools inside the
minimal MinIO image), and also requires the `minio-create-bucket` one-shot to
show an `exited` / `ExitCode=0` result via `docker compose ps -a --format json`
before running live verification for PostgreSQL DB reachability plus RabbitMQ
and MinIO connectivity.

## MinIO bucket bootstrap

The `minio-create-bucket` one-shot service starts after MinIO and performs its
own HTTP wait loop against `http://minio:9000/minio/health/live`, then
downloads the `mc` client and creates a public bucket named `udemy-media`.
`maestria-media-service` (and the api-gateway's local presign flow) point at
this bucket. Re-running the stack is a no-op (`--ignore-existing`).

## Connecting a service repo

A service repo's own `docker-compose.yml` should:

1. Declare `networks: maestria_network: external: true` at the top level.
2. Attach every service to `maestria_network`.
3. Reference the postgres / rabbitmq / minio containers by name
   (`postgres`, `rabbitmq`, `minio`) — those are the hostnames services
   see on the shared network.

The pattern is documented in the `docker-compose.yml` of each service
repo when it lands in slices 3–5.

## Why no service blocks here?

Service blocks (user-service, catalog-service, etc.) used to live in the
monorepo's single `docker-compose.yml`. They were removed in this slice
because:

- Each service is now its own polyrepo with its own build, test, and
  image lifecycle.
- Coupling service startup to this compose file would re-create the
  monorepo coupling we are dismantling.
- A regression that re-introduces a service block here is caught by
  `test/compose-structure.test.js`.

## CI

`maestria-infra` is a non-runtime repo, so the `ci-pipeline` spec's
mandatory lint → test → build → docker build chain is replaced by:

- `docker compose -f docker-compose.yml config -q` — schema/parse gate.
- `npm test` — structural tests that enforce the spec invariants
  (external network, no service blocks, postgres:15, init SQL, README
  contract).

This is documented in `.github/workflows/ci.yml` and the omission of
"build" / "docker build" is intentional per the `ci-pipeline` spec
("Non-runtime repo tailoring").

## Relationship to other repos

| Concern | Owner |
|---------|-------|
| Repo topology, dependency graph, migration order | [`maestria-architecture`](../maestria-architecture) |
| gRPC contract source of truth (`.proto` files) | [`maestria-grpc-contracts`](../maestria-grpc-contracts) |
| Service code, Dockerfile, own CI | each `maestria-*-service` |
| Auth0 JWT validation | `maestria-api-gateway` **only** |
| Media storage + presigned flow | `maestria-media-service` (architectural owner) |
| Shared local infra (this repo) | `maestria-infra` |
