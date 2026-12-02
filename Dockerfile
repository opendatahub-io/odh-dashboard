# Build arguments
ARG SOURCE_CODE=.
ARG BUILD_MODE=ODH

# Use ubi9/nodejs-22 as default base image
ARG BASE_IMAGE="registry.access.redhat.com/ubi9/nodejs-22:latest"
ARG MINIMAL_IMAGE="registry.access.redhat.com/ubi9/nodejs-22-minimal:latest"

FROM --platform=$BUILDPLATFORM ${BASE_IMAGE} AS builder

## Build args to be used at this step
ARG SOURCE_CODE
ARG BUILD_MODE

WORKDIR /usr/src/app

# Install the pinned pnpm CLI from the npm-prefetched bootstrap package.
COPY --chown=default:root prefetch/pnpm/package.json prefetch/pnpm/package-lock.json ./prefetch/pnpm/
ENV PATH="/usr/src/app/prefetch/pnpm/node_modules/.bin:${PATH}"
RUN npm ci --prefix ./prefetch/pnpm --prefer-offline --ignore-scripts --no-audit --no-fund --no-progress \
    && test "$(pnpm --version)" = "11.22.0"

# Change file ownership to the assemble user
USER default

# Dependency layer: depends only on the lockfile, workspace config and patches, so
# source edits don't re-download packages. pnpm fetch fills the store from the
# lockfile alone (in Konflux, from the Hermeto-prefetched dependencies).
COPY --chown=default:root ${SOURCE_CODE}/pnpm-lock.yaml ${SOURCE_CODE}/pnpm-workspace.yaml ${SOURCE_CODE}/.npmrc ./
COPY --chown=default:root ${SOURCE_CODE}/patches ./patches/
# pnpm fetch also links node_modules and runs lifecycle scripts. Skip the scripts (some
# download binaries, which fails in hermetic builds) and drop node_modules, so that
# pnpm install below links everything and runs the scripts exactly as before.
RUN CYPRESS_INSTALL_BINARY=0 pnpm fetch --prefer-offline --ignore-scripts && rm -rf node_modules

## Copying in source code
COPY --chown=default:root ${SOURCE_CODE} /usr/src/app

RUN CYPRESS_INSTALL_BINARY=0 pnpm install --frozen-lockfile --offline

ENV TURBO_TELEMETRY_DISABLED=1
ARG NODE_MAX_OLD_SPACE_SIZE=8192
ENV NODE_OPTIONS=--max-old-space-size=${NODE_MAX_OLD_SPACE_SIZE}
RUN if [ "$BUILD_MODE" = "RHOAI" ]; then \
      echo "Setting up RHOAI vars.."; \
      echo '#!/bin/sh' > /tmp/env.sh; \
      echo 'export ODH_LOGO=../images/rhoai-logo.svg' >> /tmp/env.sh; \
      echo 'export ODH_LOGO_DARK=../images/rhoai-logo-dark-theme.svg' >> /tmp/env.sh; \
      echo 'export ODH_PRODUCT_NAME="Red Hat OpenShift AI"' >> /tmp/env.sh; \
      echo 'export ODH_FAVICON="rhoai-favicon.svg"' >> /tmp/env.sh; \
      echo 'export DOC_LINK="https://docs.redhat.com/en/documentation/red_hat_openshift_ai/"' >> /tmp/env.sh; \
      echo 'export SUPPORT_LINK="https://access.redhat.com/support/cases/#/case/new/open-case?caseCreate=true"' >> /tmp/env.sh; \
      echo 'export COMMUNITY_LINK=""' >> /tmp/env.sh; \
    else \
      echo "Sticking to ODH vars.."; \
      echo '#!/bin/sh' > /tmp/env.sh; \
    fi
RUN . /tmp/env.sh && pnpm run build


FROM ${MINIMAL_IMAGE} AS runtime

# The base image includes curl for liveness and readiness probes.
RUN curl --version
USER 1001:0

WORKDIR /usr/src/app

RUN mkdir /usr/src/app/logs && chmod 775 /usr/src/app/logs

COPY --chown=1001:0 --from=builder /usr/src/app/frontend/public /usr/src/app/frontend/public
COPY --chown=1001:0 --from=builder /usr/src/app/backend/dist /usr/src/app/backend/dist
COPY --chown=1001:0 --from=builder /usr/src/app/.env /usr/src/app/.env
COPY --chown=1001:0 --from=builder /usr/src/app/data /usr/src/app/data

WORKDIR /usr/src/app/backend

# Mirrors backend package.json "start"
ENV NODE_ENV=production
ENV IP=127.0.0.1
CMD ["node", "./dist/server.js"]

LABEL io.opendatahub.component="odh-dashboard" \
      io.k8s.display-name="odh-dashboard" \
      name="open-data-hub/odh-dashboard-ubi9" \
      summary="odh-dashboard" \
      description="Open Data Hub Dashboard"
