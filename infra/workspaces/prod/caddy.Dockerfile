# Every screen and preview has a host name of its own, so the certificate is for *.LAB_DOMAIN. That needs a DNS check,
# and Caddy needs the module of the DNS provider (https://github.com/caddy-dns).
FROM caddy:2.10-builder AS builder
ARG DNS_PROVIDER=cloudflare
RUN xcaddy build --with github.com/caddy-dns/${DNS_PROVIDER}
FROM caddy:2.10-alpine
COPY --from=builder /usr/bin/caddy /usr/bin/caddy
