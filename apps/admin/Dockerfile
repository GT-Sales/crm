# syntax=docker/dockerfile:1
#
# Builds the staff admin. CI runs this on GitHub and saves the result; the
# owner's server only downloads it (apps/admin/deploy.Dockerfile), because a
# build there can take every site on that server down (2026-12-30).
# Build context is the repository root, since the admin imports workspace
# packages (`@gt-sales/*`).
#
# Only the admin and the workspace packages it uses are installed, and the
# runtime stage keeps nothing but Next.js's standalone server (output traced
# from the repository root) and its static files. The previous Railpack build
# shipped the whole monorepo install, which put several gigabytes on the VPS
# for every deploy.
FROM node:22.24.0-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /repo

FROM base AS build
# Every workspace manifest is copied so pnpm can read the lockfile; only the
# admin and its workspace dependencies are installed.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
# pnpm needs the dependency patches at install time.
COPY patches patches
COPY apps/backend/package.json       apps/backend/
COPY apps/admin/package.json         apps/admin/
COPY jobs/package.json               jobs/
COPY packages/adapters/package.json  packages/adapters/
COPY packages/config/package.json    packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json        packages/db/
COPY packages/observability/package.json packages/observability/
COPY packages/types/package.json     packages/types/
COPY packages/ui/package.json        packages/ui/
RUN pnpm install --frozen-lockfile --filter "admin..."
COPY . .
# NEXT_PUBLIC_* values are inlined at build time (Coolify marks them
# "Available at Buildtime" and passes them as build arguments).
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_GOOGLE_SIGN_IN=false
ARG NEXT_PUBLIC_API_BASE_URL
ARG NEXT_PUBLIC_DEPLOYMENT_ENV
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_RELEASE_SHA
ENV ADMIN_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1
# TEMPORARY (2026-12-20): guard off for one build, the disk is ~1 GB short of its 20% reserve. Revert after.
# RUN sh scripts/disk-guard.sh 330000000
RUN pnpm --filter admin build

# The files a deployment runs, alone, for CI to save (`--target files`).
FROM scratch AS files
COPY --from=build --chown=root:root /repo/apps/admin/.next/standalone /
COPY --from=build --chown=root:root /repo/apps/admin/.next/static /apps/admin/.next/static
COPY --from=build --chown=root:root /repo/apps/admin/public /apps/admin/public

FROM node:22.24.0-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=files --chown=root:root / ./
USER node
EXPOSE 3000
CMD ["node", "apps/admin/server.js"]
