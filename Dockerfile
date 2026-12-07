# Execution environment for the harness. Data stays on the host via volumes.
FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NODE_ENV=development
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS dev
COPY . .
EXPOSE 3000 3100 3200
CMD ["npm", "run", "dev:container"]

FROM base AS compile
COPY . .
RUN npx tsc -p tsconfig.json

FROM node:22-bookworm-slim AS app
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=compile /app/dist ./dist
COPY src/chat ./src/chat
COPY src/dashboard ./src/dashboard
EXPOSE 3000 3100 3200
CMD ["node", "dist/init.js"]
