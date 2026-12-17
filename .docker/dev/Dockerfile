FROM node:26-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git \
    && rm -rf /var/lib/apt/lists/*

# Run as the host user (uid 1000, `node`) so files written to the bind mount are not root-owned.
USER node
WORKDIR /workspace
