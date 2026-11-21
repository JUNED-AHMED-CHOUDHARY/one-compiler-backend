# ---- build: install everything, generate Prisma client, compile TS ----
FROM node:22-bookworm-slim AS build
# Prisma's migrate engine links against libssl, which the slim image leaves out
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
# prisma.config.ts requires DATABASE_URL to exist; generate never connects, so a placeholder is enough
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npx prisma generate && npm run build

# ---- runtime: production deps + compiled output only ----
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/dist ./dist
RUN mkdir -p logs temp && chown node:node logs temp
USER node
EXPOSE 7000
CMD ["node", "dist/index.js"]
