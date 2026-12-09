# VSI Super Admin: production image (Coolify: Build Pack = Dockerfile, port 3100).
# The gateway has no dependencies and no database: it only serves the console and forwards /api/* to VSI (VSI_URL).
# Required environment: VSI_URL (for example https://vsi.valgrowlabs.com). Optional: PORT (default 3100).
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PORT=3100

WORKDIR /app

COPY --chown=node:node package.json ./
COPY --chown=node:node server ./server
COPY --chown=node:node app ./app

USER node
EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3100)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/server.js"]
