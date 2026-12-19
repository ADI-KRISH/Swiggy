# One image: the API serves the static web app too, so there is a single public URL.
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/engine/package.json packages/engine/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
# Production dependencies of the API and the engine only (no jsdom, eslint or embedded Postgres).
RUN npm ci --omit=dev --workspace=apps/api --workspace=packages/engine --workspace=apps/web

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages/engine ./packages/engine
COPY apps/api ./apps/api
COPY apps/web ./apps/web
# Unprivileged user (the node image ships one).
USER node
EXPOSE 8080
ENV PORT=8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Migrations and the sample catalogue are applied on every start; both are safe to repeat.
CMD ["sh", "-c", "node apps/api/scripts/migrate.js && node apps/api/scripts/seed.js && node apps/api/src/index.js"]
