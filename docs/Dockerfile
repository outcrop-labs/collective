FROM caddy:2-alpine

WORKDIR /srv/docs

COPY Caddyfile /etc/caddy/Caddyfile
COPY index.html styles.css docs.js favicon.svg /srv/docs/
COPY images /srv/docs/images

RUN caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile

ENV PORT=8080
EXPOSE 8080

CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
