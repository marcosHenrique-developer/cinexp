# Uma imagem só para api e worker (mesmo monorepo, comandos diferentes no compose).
# Rodamos o TypeScript direto com tsx, igual ao desenvolvimento.
FROM node:22-slim

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

WORKDIR /app

# Dependências primeiro (cache de camadas): só manifests + lockfile.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY packages/db/package.json packages/db/
COPY packages/ml/package.json packages/ml/
COPY packages/catalog/package.json packages/catalog/
RUN pnpm install --frozen-lockfile

COPY . .

# O comando real vem do docker-compose (api ou worker).
CMD ["pnpm", "--filter", "@cinex/api", "start"]
