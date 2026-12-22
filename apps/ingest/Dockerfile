FROM node:24-alpine AS ui-builder

WORKDIR /build

COPY package.json package-lock.json ./
COPY packages/domain/package.json packages/domain/package.json
COPY apps/forge/package.json apps/forge/package.json
COPY apps/ingest/package.json apps/ingest/package.json

RUN npm ci --workspace=@changemap/domain --workspace=@changemap/forge --include-workspace-root=false

COPY packages/domain packages/domain
COPY apps/forge apps/forge
RUN npm run build -w @changemap/forge

FROM node:24-alpine

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/domain/package.json packages/domain/package.json
COPY apps/forge/package.json apps/forge/package.json
COPY apps/ingest/package.json apps/ingest/package.json

RUN npm ci --workspace=@changemap/domain --workspace=@changemap/ingest --include-workspace-root=false

COPY packages/domain packages/domain
COPY apps/ingest apps/ingest
COPY --from=ui-builder /build/apps/forge/static/dist apps/forge/static/dist

ENV NODE_ENV=production
ENV PORT=3001
ENV HOST=0.0.0.0

EXPOSE 3001

CMD ["node", "apps/ingest/src/server.js"]
