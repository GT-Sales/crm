# syntax=docker/dockerfile:1
#
# The staff admin's image for Coolify (application `crm-admin`). It builds
# nothing: CI's `release` job has saved the finished files of this commit on
# the `admin-builds` release before it moves `live`, and this downloads them.
# So a deploy needs no memory to speak of on the server that also runs the
# other sites. A missing download fails the deploy and the running version stays.
#
# Coolify passes SOURCE_COMMIT when "Include Source Commit in Build" is on.
FROM node:22.24.0-alpine AS download
ARG SOURCE_COMMIT
ADD https://github.com/GT-Sales/crm/releases/download/admin-builds/admin-${SOURCE_COMMIT}.tar.gz /admin.tar.gz
RUN mkdir /app && tar -xzf /admin.tar.gz -C /app && test -f /app/apps/admin/server.js

FROM node:22.24.0-alpine
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=download --chown=root:root /app ./
USER node
EXPOSE 3000
CMD ["node", "apps/admin/server.js"]
