# Local staging

Use a separate checkout of the branch under test, a fresh PostgreSQL 17 database, and synthetic data. Keep the database and both application ports inside the local test environment. Use the Node and pnpm versions in the repository's CI workflow.

## Build and start the CRM branch

Create `gt_sales_staging_test` in a disposable PostgreSQL cluster listening on loopback. The example uses port `55432` and a local administrator named `postgres`. Use this cluster only for synthetic tests. The migration creates the restricted `app_runtime` role. Configure a password for that role in the disposable cluster if it requires password authentication.

Run the following from the CRM checkout. Use the branch's migration and synthetic seed commands on the same local database.

```sh
git rev-parse HEAD
pnpm install --frozen-lockfile
env -i PATH="$PATH" pnpm --filter backend... build

STAGING_MIGRATION_URL=postgresql://postgres@127.0.0.1:55432/gt_sales_staging_test
STAGING_RUNTIME_URL=postgresql://app_runtime:local_ci_runtime_password@127.0.0.1:55432/gt_sales_staging_test

env -i PATH="$PATH" NODE_ENV=staging MIGRATION_DATABASE_SSL_MODE=disable \
  MIGRATION_DATABASE_URL="$STAGING_MIGRATION_URL" pnpm --filter @gt-sales/db db:migrate
env -i PATH="$PATH" NODE_ENV=staging MIGRATION_DATABASE_SSL_MODE=disable \
  MIGRATION_DATABASE_URL="$STAGING_MIGRATION_URL" DB_SEED_ALLOW_SYNTHETIC=1 \
  pnpm --filter @gt-sales/db db:seed

env -i PATH="$PATH" NODE_ENV=staging DEPLOYMENT_ENV=preview PORT=14000 \
  DATABASE_URL="$STAGING_RUNTIME_URL" DATABASE_SSL_MODE=disable \
  EMAIL_PROVIDER=fake OUTBOX_ADAPTERS=fake ENABLE_SCHEDULER=0 \
  EMAIL_CONTACT_HASH_SECRET=local-synthetic-staging-only \
  node apps/backend/dist/src/server.js
```

In another terminal, `curl -fsS http://127.0.0.1:14000/api/v1/ready` should succeed. Use an unforwarded port and check that the host or container limits access to the local workspace. The seed creates synthetic workspaces and memberships. Hosted staff sign-in and document storage require separately provisioned staging services.

## Safety and verification

- Start the CRM and any storefront with a clean environment. Allow only disposable database settings and synthetic credentials. Keep production environment files, keys, customer data, external webhooks, and real mail and ad provider settings out of the checkout and processes.
- For a storefront branch, use its normal build, point `CRM_API_URL` at this CRM and issue a site key for the synthetic workspace. For a server-to-server storefront such as CanadaWide, start the local CRM with `WEBSITE_BOT_CHECK=delegated`. Point fallback and storage only at disposable local services when exercising those paths. Run the tests before starting the storefront.
- For a mail and worker check, use a **second** disposable database ending in `_test` and run `apps/backend/tests/order-flow.integration.test.ts` and `apps/backend/tests/outbox-store.integration.test.ts` with the integration environment documented in `AGENTS.md`. The order flow captures email in a fake adapter. The outbox suite exercises lease recovery and retry state.
- Record the checked-out commit, database readiness, and the synthetic outcomes. Shut down both apps and the disposable database when the rehearsal is complete.
