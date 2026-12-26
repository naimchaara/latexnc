# LaTeXNC Isolated Multi-Tenant Copilot Agent (Microsoft Copilot SDK 2.0)
# Intentionally separated from compiler/ (zero TeX/biber binaries, zero shell tools)
FROM node:22-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && update-ca-certificates \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV PORT=8788
ENV SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
ENV SSL_CERT_DIR=/etc/ssl/certs

WORKDIR /app
COPY package.json /app/package.json
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

COPY server.mjs /app/server.mjs
RUN chown -R node:node /app

USER node
EXPOSE 8788

CMD ["node", "/app/server.mjs"]
