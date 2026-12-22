FROM node:26-bookworm

# Must match @playwright/test in apps/web/package.json.
ARG PLAYWRIGHT_VERSION=1.66.1
# A path the `node` user can read, outside of the home directory.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

RUN mkdir /ms-playwright \
    && npx --yes playwright@${PLAYWRIGHT_VERSION} install --with-deps chromium \
    && chown -R node:node /ms-playwright \
    && rm -rf /var/lib/apt/lists/* /root/.npm

# Run as the host user (uid 1000, `node`) so files written to the bind mount are not root-owned.
USER node
WORKDIR /workspace
