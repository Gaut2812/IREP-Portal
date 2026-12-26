# Caddy with the layer-4 module (TURN over TLS and signalling share 443), as LiveKit's own livekit/caddyl4
# image builds it (github.com/livekit/deploy, caddyl4/Dockerfile: Caddy v2.11.4 + github.com/mholt/caddy-l4).
# Built here so the version is pinned in this repo. A reviewer may pin caddy-l4 to a commit: @<sha>.
ARG CADDY_VERSION=2.11.4
FROM caddy:${CADDY_VERSION}-builder AS build
ARG CADDY_VERSION
RUN xcaddy build v${CADDY_VERSION} --with github.com/mholt/caddy-l4

FROM caddy:${CADDY_VERSION}
COPY --from=build /usr/bin/caddy /usr/bin/caddy
