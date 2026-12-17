# syntax=docker/dockerfile:1
FROM node:24.24.0-bookworm-slim AS node-tools
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS ui
COPY --from=node-tools /usr/local/bin/node /usr/local/bin/node
ENV PATH="/opt/ark-toolchain/node_modules/.bin:${PATH}"
WORKDIR /src
COPY package.json bun.lock bunfig.toml ./
COPY ark/ui/package.json ./ark/ui/package.json
RUN bun install --frozen-lockfile
COPY ark/pipeline/toolchain/package.json /opt/ark-toolchain/package.json
COPY ark/pipeline/toolchain/bun.lock /tmp/ark-toolchain-original.lock
COPY scripts/portable-lock.ts ./scripts/portable-lock.ts
# The export's protected lockfile contains cluster-local registry URLs.
# Normalize a build-only copy; preserve versions, integrity and protected source.
RUN bun scripts/portable-lock.ts /tmp/ark-toolchain-original.lock /opt/ark-toolchain/bun.lock \
    && cd /opt/ark-toolchain && bun install --frozen-lockfile
COPY ark ./ark
COPY ui ./ui
COPY LICENSE ./LICENSE
COPY docs/licenses/milsymbol.md ./docs/licenses/milsymbol.md
COPY scripts/bind-tools.ts ./scripts/bind-tools.ts
# Protected builders resolve their tools from ark/node_modules. Keep the
# framework and lockfiles unchanged; no installed Ark CLI is needed to package.
RUN ln -s /opt/ark-toolchain/node_modules ark/node_modules \
    && bun scripts/bind-tools.ts /opt/ark-toolchain \
    && NODE_ENV=production bun --no-env-file --config=ark/pipeline/bunfig.toml ark/pipeline/build-ui.ts

FROM golang:1.27.5-bookworm AS go
WORKDIR /src
ENV CGO_ENABLED=0 GOWORK=off
COPY go.mod go.sum ./
COPY ark/go/go.mod ark/go/go.sum ./ark/go/
RUN go mod download
COPY . .
COPY --from=ui /src/ui/build ./ui/build
RUN go build -mod=readonly -trimpath -ldflags='-s -w' -o /out/watch-desk . \
    && go build -mod=readonly -trimpath -ldflags='-s -w' -o /out/healthcheck ./cmd/healthcheck \
    && mkdir /out/data

# Portable diagnostics using the exported toolchain, independent of a host CLI.
# Canonical Ark jobs remain the release validation entry points.
FROM go AS go-test
RUN go test -count=1 -v ./... && go vet ./...

FROM ui AS ui-test
RUN bun --no-env-file --config=/src/ark/pipeline/bunfig.toml \
    --tsconfig-override=/src/ark/pipeline/tsconfig.json test \
    --preload ./ark/pipeline/test-setup.ts ./ui/src/

FROM nginx:1.30.9-alpine-slim@sha256:2192246648c6f5e77d39051cc572201eca0eb006a4bad0347eeab4768415b682 AS runtime
COPY --from=ui /src/ui/build /usr/share/nginx/html
COPY --chmod=0644 deploy/nginx.conf /etc/nginx/nginx.conf
# The base nginx entrypoint reads /etc/resolv.conf and renders the DNS include
# on the writable tmpfs, even with a non-root user and read-only root filesystem.
COPY --chmod=0644 deploy/resolver.conf.template /etc/nginx/templates/resolver.conf.template
# COPY can create the parent without search permission for the non-root user.
RUN chmod 0755 /etc/nginx/templates
ENV NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1 NGINX_ENVSUBST_OUTPUT_DIR=/tmp
USER 65532:65532
RUN test -x /etc/nginx/templates && test -r /etc/nginx/templates/resolver.conf.template
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=6 CMD wget -Y off -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
