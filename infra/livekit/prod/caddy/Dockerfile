# Caddy with the layer-4 module (TURN over TLS and signalling share 443), as LiveKit's own livekit/caddyl4
# image builds it (github.com/livekit/deploy, caddyl4/Dockerfile: Caddy v2.11.4 + github.com/mholt/caddy-l4).
# Built here so the versions are pinned in this repo. caddy-l4 is pinned to the last commit built on Caddy v2.11.4
# and Go 1.25.1 (2026-07-15); its main branch now needs Caddy v2.11.7 and Go 1.26.9, which this builder cannot build.
# It must include 14d84c81 (2026-07-06, "proxy: Fix duplicate metrics registration panic"): our config has two
# proxy handlers, and older commits panic on `caddy validate`. Move both pins together.
ARG CADDY_L4_COMMIT=42db5690dea199f930a6f08005fe2e4aab10dcc9
ARG CADDY_VERSION=2.11.4
FROM caddy:${CADDY_VERSION}-builder AS build
ARG CADDY_VERSION
ARG CADDY_L4_COMMIT
RUN xcaddy build v${CADDY_VERSION} --with github.com/mholt/caddy-l4@${CADDY_L4_COMMIT}

FROM caddy:${CADDY_VERSION}
COPY --from=build /usr/bin/caddy /usr/bin/caddy
