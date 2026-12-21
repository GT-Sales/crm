# The restore drill's runner (docs/RUNBOOKS/restore-drill.md): the PostgreSQL
# 17 client tools of the same Supabase image the drill restores into, Node 22
# for the restore CLI, and age to decrypt the archive. Nothing is installed
# from a package mirror, so it builds the same way everywhere.
ARG SUPABASE_POSTGRES_IMAGE=supabase/postgres:17.6.1.141
FROM node:22-alpine AS node

FROM alpine:3 AS age
ARG TARGETARCH
ARG AGE_VERSION=v1.2.1
# SHA-256 of the official release archives (github.com/FiloSottile/age).
ARG AGE_SHA256_AMD64=7df45a6cc87d4da11cc03a539a7470c15b1041ab2b396af088fe9990f7c79d50
ARG AGE_SHA256_ARM64=57fd79a7ece5fe501f351b9dd51a82fbee1ea8db65a8839db17f5c080245e99f
ADD https://github.com/FiloSottile/age/releases/download/${AGE_VERSION}/age-${AGE_VERSION}-linux-amd64.tar.gz /tmp/age-amd64.tar.gz
ADD https://github.com/FiloSottile/age/releases/download/${AGE_VERSION}/age-${AGE_VERSION}-linux-arm64.tar.gz /tmp/age-arm64.tar.gz
RUN set -eu; \
    arch="${TARGETARCH:-amd64}"; \
    if [ "$arch" = arm64 ]; then sum="$AGE_SHA256_ARM64"; else sum="$AGE_SHA256_AMD64"; fi; \
    echo "$sum  /tmp/age-$arch.tar.gz" | sha256sum -c -; \
    tar -xzf "/tmp/age-$arch.tar.gz" -C /tmp; \
    install -m 0755 /tmp/age/age /usr/local/bin/age

FROM ${SUPABASE_POSTGRES_IMAGE}
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
COPY --from=node /usr/lib/libstdc++.so.6* /usr/lib/libgcc_s.so.1 /usr/lib/
COPY --from=age /usr/local/bin/age /usr/local/bin/age
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && ln -s ../lib/node_modules/corepack/dist/corepack.js /usr/local/bin/corepack \
 && node --version && age --version && psql --version
ENTRYPOINT []
CMD ["sh"]
